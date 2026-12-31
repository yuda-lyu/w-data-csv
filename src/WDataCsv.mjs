import { Readable, Writable } from 'stream'
import { pipeline } from 'stream/promises'
import fs from 'fs'
import path from 'path'
import csvParse from 'csv-parser'
import stripBom from 'strip-bom-stream'
import get from 'lodash-es/get.js'
import chkPath from 'wsemi/src/chkPath.mjs'
import fsChkFileTarget from 'wsemi/src/fsChkFileTarget.mjs'
import fsGetEntryKind from 'wsemi/src/fsGetEntryKind.mjs'
import fsIsFile from 'wsemi/src/fsIsFile.mjs'
import genTmpFilePath from 'wsemi/src/genTmpFilePath.mjs'
import getDiag from 'wsemi/src/getDiag.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import pickDiagOpt from 'wsemi/src/pickDiagOpt.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isstr from 'wsemi/src/isstr.mjs'
import isarr from 'wsemi/src/isarr.mjs'
import ispm from 'wsemi/src/ispm.mjs'
import pm2resolve from 'wsemi/src/pm2resolve.mjs'
import ltdtkeysheads2mat from 'wsemi/src/ltdtkeysheads2mat.mjs'
import getCsvStrFromData from 'wsemi/src/getCsvStrFromData.mjs'


//csv-parser可透傳之選項
//排除raw(其值回傳Buffer, 破壞ltdt與mat之字串契約)與outputByteOffset(其改變回傳形狀為{row,byteOffset})
let ksOptCsvParse = [
    'headers', 'skipLines', 'skipComments', 'separator', 'quote',
    'escape', 'newline', 'strict', 'mapHeaders', 'mapValues', 'maxRowBytes',
]


//isByteChar, 是否為單一位元組之單字元字串: csv-parser僅取首個byte, 多字元或多位元組字元會被靜默截成首byte
let isByteChar = (v) => typeof v === 'string' && v.length === 1 && v.charCodeAt(0) < 0x80


//isBoolean, isFunction
let isBoolean = (v) => typeof v === 'boolean'
let isFunction = (v) => typeof v === 'function'


//isAny, 任何已給之值皆收(型別由其後之處理判定), 供只需「opt非一般物件或讀取拋錯即拒」之鍵使用
let isAny = () => true


//isHeaderItem, headers陣列之元素: 欄名字串、null(丟棄該欄)、undefined(以_i為欄名)、有限數字(以其文字為欄名)
let isHeaderItem = (v) => v === undefined || v === null || typeof v === 'string' || Number.isFinite(v)


//kpCheckOptCsvParse, 透傳鍵(整數類與headers以外者)之[檢測函式, 種類描述]
//quote給''為關閉引號; escape給''或false等同未給(逃逸字元同quote)
let kpCheckOptCsvParse = {
    skipComments: [(v) => isBoolean(v) || (isstr(v) && [...v].length === 1), 'a boolean or a single character'],
    separator: [isByteChar, 'a single-byte character'],
    quote: [(v) => v === '' || isByteChar(v), `a single-byte character or ''`],
    escape: [(v) => v === '' || v === false || isByteChar(v), `a single-byte character, '' or false`],
    newline: [isByteChar, 'a single-byte character'],
    strict: [isBoolean, 'a boolean'],
    mapHeaders: [isFunction, 'a function'],
    mapValues: [isFunction, 'a function'],
}


//readHeaders, headers須為布林或欄名陣列; 陣列以strictArr讀取: 檢測當下取複本並回傳該複本(檢測之值即使用之值), 空位為undefined(不取原型上之同名索引)
let readHeaders = (rd) => {
    let v = rd.read('headers')
    if (isBoolean(v)) {
        return v
    }
    return rd.strictArr('headers', undefined, { check: isHeaderItem }, 'false or an array of column names')
}


//readOptCsvParse, 讀一個透傳鍵: 未給回undefined, 給了而型別不合即拋錯, 讀取拋錯者視為未給(debug時警告)
let readOptCsvParse = (rd, k) => {
    if (rd.status(k) === 'unreadable') {
        return rd(k, undefined, isAny, 'a readable value')
    }
    if (k === 'headers') {
        return readHeaders(rd)
    }
    if (k === 'skipLines') {
        return rd.strictInt(k, undefined, { min: 0 }, 'a non-negative integer')
    }
    if (k === 'maxRowBytes') {
        return rd.strictInt(k, undefined, { min: 1 }, 'a positive integer')
    }
    let [check, desc] = kpCheckOptCsvParse[k]
    return rd.strict(k, undefined, check, desc)
}


//wrapCallback, 包裝使用端回呼(mapHeaders、mapValues), 其所拋之每一個錯誤記於errs(Set), 供判別失敗是否來自回呼
//回傳Promise者拋錯: csv-parser同步取用回傳值, Promise會成為格值(mapHeaders則整欄被丟棄); 該Promise先標記為已處理, 其拒絕不成為unhandledRejection
//拋出假值(null、undefined、0、''、false)時改拋Error: Node串流將假值之拋錯視為無錯誤, 末列走_flush者promise永不結束
let wrapCallback = (f, errs) => (arg) => {
    try {
        let r = f(arg)
        if (ispm(r)) {
            pm2resolve(() => r)() //不等待
            throw new Error('callback returned a Promise, it must return the value synchronously')
        }
        return r
    }
    catch (err) {
        let e = err || new Error('callback threw a falsy value')
        errs.add(e)
        throw e
    }
}


//readDiagOpt, 自讀取器取診斷輸出之兩鍵(funLog、logDetail)之快照: 只含自有屬性、各鍵只讀一次, 呼叫後改動opt不影響本次輸出; 於業務鍵之後呼叫
let readDiagOpt = (rd) => pickDiagOpt({ logDetail: rd.read('logDetail'), funLog: rd.read('funLog') })


//genOptCsvParse, 自opt取出csv-parser可用選項, 給了而型別不合即拋錯(決定如何切欄, 取預設會靜默得到錯誤之資料)
//只讀一般物件之自有屬性; 未給(undefined、null)與讀取拋錯之鍵不傳入, 以維持csv-parser之預設(明給undefined不得蓋掉其預設)
//回傳{ mode, optCsvParse, errsCallback, optDiag }, errsCallback為使用端回呼於本次解析所拋之錯誤(Set)
let genOptCsvParse = (tag, opt) => {
    let rd = getOptReader(tag, opt)

    //mode
    let mode = rd.enum('mode', 'ltdt', ['ltdt', 'mat'])

    //透傳, 以無原型物件傳入, 使csv-parser讀不到繼承鍵(其以(opts||{}).escape讀escape)
    let o = Object.create(null)
    for (let k of ksOptCsvParse) {
        let v = readOptCsvParse(rd, k)
        if (v !== undefined) {
            o[k] = v
        }
    }

    //headers給true會使csv-parser之headers成為布林值, 各列鍵將全為_0,_1...之溢出鍵而成壞資料, 故一律視為未給
    if (o.headers === true) {
        delete o.headers
    }

    //mat模式固定關閉標頭, 否則第1列會被取為標頭
    //且可避免headers給陣列時, 超出標頭數之欄位另生_N溢出鍵
    if (mode === 'mat') {
        o.headers = false
    }

    //使用端回呼
    let errsCallback = new Set()
    if (o.mapHeaders) {
        o.mapHeaders = wrapCallback(o.mapHeaders, errsCallback)
    }
    if (o.mapValues) {
        o.mapValues = wrapCallback(o.mapValues, errsCallback)
    }

    return { mode, optCsvParse: o, errsCallback, optDiag: readDiagOpt(rd) }
}


//readCode, 取原錯誤之系統錯誤碼(大寫字母、數字與底線), 無或讀不到回''
let readCode = (err) => {
    try {
        let c = get(err, 'code')
        return isstr(c) && /^[A-Z][A-Z0-9_]*$/.test(c) ? c : ''
    }
    catch (e) {
        return ''
    }
}


//toError, 固定詞彙之Error(不含輸入值與路徑), 原錯誤帶系統錯誤碼者保留code
let toError = (msg, err) => {
    let e = new Error(msg)
    let code = readCode(err)
    if (code !== '') {
        e.code = code
    }
    return e
}


//diagFail, 原錯誤僅於使用端要求(opt.funLog為函數或opt.logDetail為true)時經getDiag輸出, 否則靜默; optDiag為readDiagOpt之快照
let diagFail = (optDiag, label, err) => {
    if (optDiag.funLog === null && !optDiag.logDetail) {
        return
    }
    let diag = getDiag(optDiag)
    diag(label, diag.brief(err), () => err)
}


//msgsCsvParser, csv-parser自身之固定訊息(不含輸入值), 原樣沿用; 其餘(含使用端回呼所拋者)一律改為固定詞彙
let msgsCsvParser = ['Row length does not match headers', 'Row exceeds the maximum size']


//toErrorParse, 解析階段失敗之對外錯誤; 回呼所拋者(errsCallback)以錯誤本身判別, 其文字與固定訊息相同時亦不沿用
let toErrorParse = (err, errsCallback) => {
    let msg = ''
    try {
        msg = errsCallback.has(err) ? '' : get(err, 'message')
    }
    catch (e) {}
    return toError(msgsCsvParser.includes(msg) ? msg : 'can not parse csv', err)
}


//getRows, 以pipeline串接各段stream, 使來源與中段stream之錯誤皆能被捕獲; 錯誤起自來源stream者另以onErrSource告知
let getRows = async (rs, { mode, optCsvParse }, onErrSource = () => {}) => {

    let res = []
    let parser = csvParse(optCsvParse)

    //pipeline任一段失敗時會以同一錯誤destroy其餘段, 來源stream亦發error, 故僅解析段未先出錯者才是來源自身之錯誤
    let errParser = false
    parser.once('error', () => {
        errParser = true
    })
    rs.once('error', (err) => {
        if (!errParser) {
            onErrSource(err)
        }
    })

    let ws = new Writable({
        objectMode: true,
        write(row, enc, cb) {

            //mat模式時headers必為false, csv-parser依各列實際欄數自生0,1,2...之整數字串鍵,
            //物件之整數字串鍵本就依數值升序排列, 故直接取值即為正確順序
            res.push(mode === 'mat' ? Object.values(row) : row)

            cb()
        },
    })

    await pipeline(rs, stripBom(), parser, ws)

    return res
}


//getFpAbs, 將已通過字面判定之fp轉為絕對路徑, 於進入函數時(先於執行opt與data之getter等使用端程式)呼叫, 其後之檢查、開檔、暫存檔與改名都只用此路徑, 工作目錄改變亦不換檔
//'..'依字面收合, 不經連結解開(POSIX之系統呼叫會先解開連結, 不先收合則檢查與寫入可能不是同一檔); 取不到工作目錄(如已被刪除)回''
let getFpAbs = (fp) => {
    try {
        return path.resolve(fp)
    }
    catch (err) {
        return ''
    }
}


/**
 * 解析CSV字串
 *
 * opt須為一般物件且只讀其自有屬性。下列透傳鍵決定資料如何切欄：未給(undefined、null)與讀取拋錯之鍵維持csv-parser之預設；給了而型別不合者reject(訊息為'invalid opt.<鍵名>: must be <種類>'，不含傳入之值)；opt非一般物件(陣列、字串、類別實例、Object.create(自訂原型)等)或不可讀者reject('invalid opt: must be a readable object')。
 *
 * 失敗一律reject Error，訊息為固定詞彙，不含輸入值；不寫console。
 *
 * @param {String} inp 輸入CSV字串
 * @param {Object} [opt={}] 輸入設定物件，預設{}
 * @param {String} [opt.mode='ltdt'] 輸入回傳數據格式字串，可選ltdt(各數據列為物件)或mat(各數據列為陣列)，非預期之輸入視為未給，預設ltdt
 * @param {Boolean|Array} [opt.headers] 輸入標頭設定，給false代表無標頭列，給陣列代表無標頭列且以此陣列為欄名(元素可為字串、有限數字、null(丟棄該欄)、undefined(以_i為欄名))，不給則取第1列為標頭。因csv-parser於給true時會使各列成為_0,_1等溢出鍵之壞數據，故給true時視為不給。另mode為mat時本設定固定為false(仍檢測型別)
 * @param {Integer|String} [opt.skipLines] 輸入解析前跳過列數之非負整數(數字字串亦可)。因csv-parser之註解列不計入行號，故與skipComments併用時計數基準會位移，兩者不建議同時使用
 * @param {Boolean|String} [opt.skipComments] 輸入忽略註解列設定，給true代表跳過#開頭之列，給單一字元代表以該字元為註解符。因csv-parser僅比對首個byte，註解符宜用單位元組字元
 * @param {String} [opt.separator] 輸入欄位分隔字元，須為單一位元組之單字元字串
 * @param {String} [opt.quote] 輸入引號字元，須為單一位元組之單字元字串，給''代表關閉引號處理
 * @param {String|Boolean} [opt.escape] 輸入逃逸字元，須為單一位元組之單字元字串，給''或false代表同quote
 * @param {String} [opt.newline] 輸入行尾字元，須為單一位元組之單字元字串
 * @param {Boolean} [opt.strict] 輸入各列欄數是否須與標頭數相符布林值。因csv-parser於headers為false時會強制關閉本設定，故mode為mat時本設定無效
 * @param {Function} [opt.mapHeaders] 輸入標頭轉換函式，須同步回傳(拋錯或回傳Promise者reject 'can not parse csv')。因csv-parser僅於解析標頭列時呼叫，故headers給陣列或false時、mode為mat時不會被呼叫(headers給陣列者直接給轉換後之欄名)。另回傳null時該欄將被整欄丟棄
 * @param {Function} [opt.mapValues] 輸入欄值轉換函式，須同步回傳(拋錯或回傳Promise者reject 'can not parse csv')。mode為mat時其header參數恆為undefined
 * @param {Integer|String} [opt.maxRowBytes] 輸入單列位元組數上限之正整數(數字字串亦可)
 * @param {Function} [opt.funLog] 輸入診斷輸出函式，格式為(label, safe, detail)=>{}，給予時解析失敗之原錯誤交給它，預設不輸出
 * @param {Boolean} [opt.logDetail=false] 輸入失敗時是否於console輸出遮罩後之原錯誤，須為true才生效(opt.funLog已給時不作用)，預設false
 * @param {Boolean} [opt.debug=false] 輸入是否於選項非預期而改用預設時(mode非預期、解析選項讀取拋錯)輸出警告，須為true才生效，opt.funLog已給時以(警告訊息, 資訊物件)交給它，否則console.warn，預設false
 * @return {Promise} 回傳Promise，resolve回傳ltdt(各數據列為物件陣列)或mat(二維陣列)，reject回傳Error，訊息如'invalid inp: must be a non-empty string'、'invalid opt.separator: must be a single-byte character'、'Row length does not match headers'、'Row exceeds the maximum size'、'can not parse csv'
 * @example
 *
 * import fs from 'fs'
 * import wdc from './src/WDataCsv.mjs'
 *
 * let fp = './g-test-in.csv'
 *
 * let c = fs.readFileSync(fp, 'utf8')
 *
 * await wdc.parseCsv(c)
 *     .then((ltdt) => {
 *         console.log(ltdt)
 *         // => [ { NAME: 'Daffy Duck', AGE: '24' }, { NAME: 'Bugs 邦妮', AGE: '22' } ]
 *     })
 *     .catch((err) => {
 *         console.log(err)
 *     })
 *
 * await wdc.parseCsv(c, { mode: 'mat' })
 *     .then((mat) => {
 *         console.log(mat)
 *         // => [ [ 'NAME', 'AGE' ], [ 'Daffy Duck', '24' ], [ 'Bugs 邦妮', '22' ] ]
 *     })
 *     .catch((err) => {
 *         console.log(err)
 *     })
 *
 */
async function parseCsv(inp, opt = {}) {

    //check
    if (!isestr(inp)) {
        throw new Error('invalid inp: must be a non-empty string')
    }

    let o = genOptCsvParse('w-data-csv parseCsv', opt)

    return getRows(Readable.from([inp]), o)
        .catch((err) => {
            diagFail(o.optDiag, 'w-data-csv parseCsv failed', err)
            return Promise.reject(toErrorParse(err, o.errsCallback))
        })
}


/**
 * 讀取CSV檔，自動清除BOM
 *
 * fp須為一般檔案(連結、資料夾與特殊項目不收)，於呼叫時即轉為絕對路徑(相對路徑以當時之工作目錄解析，路徑中之..先依字面收合，不經連結解開)。fp無效時不讀取opt。opt之處理同parseCsv。失敗一律reject Error，訊息為固定詞彙，不含輸入值與路徑；檔案系統之原錯誤碼保留於err.code。不寫console。
 *
 * @param {String} fp 輸入檔案位置字串
 * @param {Object} [opt={}] 輸入設定物件，預設{}
 * @param {String} [opt.mode='ltdt'] 輸入回傳數據格式字串，可選ltdt(各數據列為物件)或mat(各數據列為陣列)，非預期之輸入視為未給，預設ltdt
 * @param {Boolean|Array} [opt.headers] 輸入標頭設定，給false代表無標頭列，給陣列代表無標頭列且以此陣列為欄名(元素可為字串、有限數字、null(丟棄該欄)、undefined(以_i為欄名))，不給則取第1列為標頭。因csv-parser於給true時會使各列成為_0,_1等溢出鍵之壞數據，故給true時視為不給。另mode為mat時本設定固定為false(仍檢測型別)
 * @param {Integer|String} [opt.skipLines] 輸入解析前跳過列數之非負整數(數字字串亦可)。因csv-parser之註解列不計入行號，故與skipComments併用時計數基準會位移，兩者不建議同時使用
 * @param {Boolean|String} [opt.skipComments] 輸入忽略註解列設定，給true代表跳過#開頭之列，給單一字元代表以該字元為註解符。因csv-parser僅比對首個byte，註解符宜用單位元組字元
 * @param {String} [opt.separator] 輸入欄位分隔字元，須為單一位元組之單字元字串
 * @param {String} [opt.quote] 輸入引號字元，須為單一位元組之單字元字串，給''代表關閉引號處理
 * @param {String|Boolean} [opt.escape] 輸入逃逸字元，須為單一位元組之單字元字串，給''或false代表同quote
 * @param {String} [opt.newline] 輸入行尾字元，須為單一位元組之單字元字串
 * @param {Boolean} [opt.strict] 輸入各列欄數是否須與標頭數相符布林值。因csv-parser於headers為false時會強制關閉本設定，故mode為mat時本設定無效
 * @param {Function} [opt.mapHeaders] 輸入標頭轉換函式，須同步回傳(拋錯或回傳Promise者reject 'can not parse csv')。因csv-parser僅於解析標頭列時呼叫，故headers給陣列或false時、mode為mat時不會被呼叫(headers給陣列者直接給轉換後之欄名)。另回傳null時該欄將被整欄丟棄
 * @param {Function} [opt.mapValues] 輸入欄值轉換函式，須同步回傳(拋錯或回傳Promise者reject 'can not parse csv')。mode為mat時其header參數恆為undefined
 * @param {Integer|String} [opt.maxRowBytes] 輸入單列位元組數上限之正整數(數字字串亦可)
 * @param {Function} [opt.funLog] 輸入診斷輸出函式，格式為(label, safe, detail)=>{}，給予時讀取或解析失敗之原錯誤交給它，預設不輸出
 * @param {Boolean} [opt.logDetail=false] 輸入失敗時是否於console輸出遮罩後之原錯誤，須為true才生效(opt.funLog已給時不作用)，預設false
 * @param {Boolean} [opt.debug=false] 輸入是否於選項非預期而改用預設時(mode非預期、解析選項讀取拋錯)輸出警告，須為true才生效，opt.funLog已給時以(警告訊息, 資訊物件)交給它，否則console.warn，預設false
 * @return {Promise} 回傳Promise，resolve回傳ltdt(各數據列為物件陣列)或mat(二維陣列)，reject回傳Error，訊息如'invalid fp: must be a non-empty string'、'invalid fp: must be an existing file'、'can not read file'、'can not parse csv'及opt之'invalid opt.…'
 * @example
 *
 * import wdc from './src/WDataCsv.mjs'
 *
 * let fp = './g-test-in.csv'
 *
 * wdc.readCsv(fp)
 *     .then((ltdt) => {
 *         console.log(ltdt)
 *         // => [ { NAME: 'Daffy Duck', AGE: '24' }, { NAME: 'Bugs 邦妮', AGE: '22' } ]
 *     })
 *     .catch((err) => {
 *         console.log(err)
 *     })
 *
 * wdc.readCsv(fp, { mode: 'mat' })
 *     .then((mat) => {
 *         console.log(mat)
 *         // => [ [ 'NAME', 'AGE' ], [ 'Daffy Duck', '24' ], [ 'Bugs 邦妮', '22' ] ]
 *     })
 *     .catch((err) => {
 *         console.log(err)
 *     })
 *
 */
async function readCsv(fp, opt = {}) {

    //check, 路徑無效與檔案不存在分為兩種訊息
    let msg = chkPath(fp, 'fp')
    if (msg !== '') {
        throw new Error(msg)
    }
    let fpAbs = getFpAbs(fp)
    if (!fsIsFile(fpAbs)) {
        throw new Error('invalid fp: must be an existing file')
    }

    //opt先於開檔判定, 無效者不開串流
    let o = genOptCsvParse('w-data-csv readCsv', opt)

    //errRs, 來源檔案串流自身之錯誤, 與解析錯誤分開回報
    let rs = fs.createReadStream(fpAbs)
    let errRs = null

    return getRows(rs, o, (err) => {
        errRs = err
    })
        .catch((err) => {
            diagFail(o.optDiag, 'w-data-csv readCsv failed', err)
            return Promise.reject(errRs !== null ? toError('can not read file', errRs) : toErrorParse(err, o.errsCallback))
        })
}


//每批編碼之估算字元數上限, 達此值即成一批; 單批字串遠低於V8 MAX_STRING_LENGTH(約5.4億字元)
let nBatchChars = 1000000


//msgRead, msgConv, 讀取data之列失敗, 與取格值或編碼失敗之固定訊息
let msgRead = 'invalid data: must be a readable array'
let msgConv = 'can not convert data to csv'


//msgEmptyRows, wsemi之getCsvStrFromData判整份data無效(僅含單一空列)時所回之固定訊息, 原樣沿用
let msgEmptyRows = 'invalid data: must be an array of non-empty rows'


//snapRow, 以索引逐格讀取一列並回傳複本: 各格僅讀一次, 其後之估算與編碼皆用此複本, 不再讀原列(與wsemi以索引讀取同, 不依賴iterator)
let snapRow = (row) => {
    let m = row.length
    let r = []
    for (let k = 0; k < m; k++) {
        r.push(row[k])
    }
    return r
}


//getRowChars, 估算一列(複本)編碼後之字元數(字串格取其長度, 其餘格取固定值, 另計引號與逗號), 僅供分批, 不影響輸出內容
let getRowChars = (row) => {
    let n = 2 //列尾\r\n
    for (let k = 0; k < row.length; k++) {
        let v = row[k]
        n += (isstr(v) ? v.length : 24) + 3
    }
    return n
}


//getBatch, 自第i列起取一批列並以wsemi之getCsvStrFromData編碼(不含BOM), 回傳{ c, j }(編碼字串, 下批起始列索引)或{ error }(固定訊息); mat為getMat所建之複本, 不含使用端之陣列
//以估算字元數達nBatchChars為批界, 且不留單列之尾批(併入前批): getCsvStrFromData視僅含單一空列之data(如[[]])為無效
//編碼拋錯(如單批仍超過字串上限)時wsemi回其原錯誤, 經診斷出口輸出; 所拋者可為字串, 故只認與固定訊息完全相同者為data無效
let getBatch = (mat, i, optDiag) => {
    let n = mat.length
    let j = i
    let rows = []
    let sz = 0
    while (j < n && sz < nBatchChars) {
        sz += getRowChars(mat[j])
        rows.push(mat[j])
        j++
    }
    if (n - j === 1) {
        rows.push(mat[j])
        j = n
    }
    let c = getCsvStrFromData(rows, false)
    if (isstr(c)) {
        return { c, j }
    }
    let err = get(c, 'error')
    if (err === msgEmptyRows) {
        return { error: msgEmptyRows }
    }
    diagFail(optDiag, 'w-data-csv writeCsv failed', err)
    return { error: msgConv }
}


//getMat, 檢查data並取得mat(各列之陣列), 回傳{ mat }或{ error }(固定訊息); 於開檔前讀完全部列與格, 其後不再讀data(呼叫後改動data不影響輸出)
//mat模式: data與各列須為陣列; ltdt模式: data須為陣列, 其餘(各列為物件、keys)由wsemi之ltdtkeysheads2mat判定並沿用其訊息
let getMat = (data, mode, keys, kphead, optDiag) => {
    if (!isarr(data)) {
        return { error: 'invalid data: must be an array' }
    }

    //fail, 原錯誤只經診斷出口輸出
    let fail = (msg, err) => {
        diagFail(optDiag, 'w-data-csv writeCsv failed', err)
        return { error: msg }
    }

    //rows, 取列, 各列僅讀取一次
    let rows = []
    try {
        let n = data.length
        for (let i = 0; i < n; i++) {
            let row = data[i]
            if (mode === 'mat' && !isarr(row)) {
                return { error: `invalid data[${i}]: must be an array` }
            }
            rows.push(row)
        }
    }
    catch (err) {
        return fail(msgRead, err)
    }

    //取格
    try {
        if (mode === 'mat') {
            return { mat: rows.map(snapRow) }
        }

        //wsemi對空陣列不看keys即回成功, 故無列時改以單欄之樣本列判定, 使無效之keys不因無資料而放行; 無列即無表頭, 不交出kphead(會讀取其內之鍵)
        let b = rows.length > 0
        let r = ltdtkeysheads2mat(b ? rows : [{ k: '' }], keys, b ? kphead : undefined, { returnWithStateAndMsg: true })
        if (r.state !== 'success') {
            return { error: r.msg }
        }
        return { mat: b ? r.msg : [] }
    }
    catch (err) {
        return fail(msgConv, err)
    }
}


//msgFpKind, 目標為資料夾、連結或特殊項目
let msgFpKind = 'invalid fp: must be a file or not exist'


//assertKind, 目標目前須為一般檔案或不存在(lstat, 不跟進連結), 否則拋錯; 讀不到狀態者拋出fsGetEntryKind所回之錯誤(保留錯誤碼), 不當成可寫入
let assertKind = (fp) => {
    let r = fsGetEntryKind(fp)
    if (r.error) {
        throw r.error
    }
    if (!['file', 'none'].includes(r.success)) {
        throw new Error(msgFpKind)
    }
}


//getFpTarget, 開檔前判定寫入目標, 可寫入回{ fpAbs }(絕對路徑), 否則回{ error }(固定訊息), 種類不合或讀不到狀態者另附其原錯誤err
//字面判定以原寫法為之: 轉為絕對路徑後看不出空字串、結尾之分隔字元與'.'、收合..後消失之純空白段; 其餘(名稱、檔名長度與目前狀態)以絕對路徑判定, 與寫入者為同一檔
//fsChkFileTarget放行指向一般檔之連結, 改名取代會換掉連結本身, 故另以不跟進連結之種類拒收; 其對讀不到狀態者只回種類不合之訊息而無錯誤碼, 故該訊息亦由assertKind取得原錯誤
let getFpTarget = (fp) => {
    let msg = chkPath(fp, 'fp', { nonBlank: true, file: true })
    if (msg !== '') {
        return { error: msg }
    }
    let fpAbs = getFpAbs(fp)
    if (fpAbs === '') {
        return { error: 'invalid fp: must be under a folder' }
    }
    msg = fsChkFileTarget(fpAbs)
    if (msg !== '' && msg !== msgFpKind) {
        return { error: msg }
    }
    try {
        assertKind(fpAbs)
    }
    catch (err) {
        return { error: msgFpKind, err }
    }
    return msg === '' ? { fpAbs } : { error: msg }
}


//ksBusyCode, 占用類錯誤碼: Windows下目標檔被他行程開著時, 改名與刪除暫時失敗
let ksBusyCode = ['EPERM', 'EBUSY', 'EACCES']


//retryBusy, 執行op, 遇占用類錯誤重試至多3次, 第n次重試前非阻塞等待50*n毫秒(次數與間隔同wsemi之fsWriteTextAtomic); 其餘錯誤或重試用盡即拋錯
let retryBusy = async (op) => {
    for (let n = 0; ; n++) {
        try {
            return await op()
        }
        catch (err) {
            if (n >= 3 || !ksBusyCode.includes(readCode(err))) {
                throw err
            }
            await new Promise((resolve) => setTimeout(resolve, 50 * (n + 1)))
        }
    }
}


//removeTmp, 刪除本次之暫存檔, 不存在視為已刪; 刪不掉只經診斷出口回報, 不蓋掉原失敗
let removeTmp = async (tmp, optDiag) => {
    try {
        await retryBusy(() => fs.promises.unlink(tmp))
    }
    catch (err) {
        if (readCode(err) !== 'ENOENT') {
            diagFail(optDiag, 'w-data-csv writeCsv can not remove temporary file', err)
        }
    }
}


//writeTmp, 以串流寫出暫存檔(排他建立): 分批編碼後逐段write, 撞backpressure時等drain, 避免在記憶體組出整段CSV字串撞V8 MAX_STRING_LENGTH(~512MB)
//全部寫完且串流關閉後才回傳; 任何失敗清除暫存檔並拋固定訊息之Error
let writeTmp = async (tmp, mat, b, bom, optDiag) => {
    let ws = fs.createWriteStream(tmp, { encoding: 'utf8', flags: 'wx' })
    let errWs = null
    ws.on('error', (err) => {
        errWs = err
    })
    let closed = new Promise((resolve) => ws.once('close', resolve))

    //put, 寫入一段, 撞backpressure時等drain; 等候中串流出錯(drain不會再來)亦結束等候並移除監聽器, 由呼叫端依ws.destroyed收尾
    //(串流出錯時會先destroy再發error, 故其後ws.destroyed為真; 首次write之後, 每次write前皆先檢查ws.destroyed, 不對已出錯之串流等候)
    let put = async (c) => {
        if (ws.write(c)) {
            return
        }
        await new Promise((resolve) => {
            let done = () => {
                ws.off('drain', done)
                ws.off('error', done)
                resolve()
            }
            ws.on('drain', done)
            ws.on('error', done)
        })
    }

    //msgData, 後批內容無法編碼之固定訊息
    let msgData = ''
    try {

        //BOM
        if (bom) {
            await put('\u{FEFF}')
        }

        //各批
        while (b && !ws.destroyed) {
            await put(b.c)
            if (ws.destroyed) {
                break
            }
            b = b.j < mat.length ? getBatch(mat, b.j, optDiag) : null
            if (b && b.error) {
                msgData = b.error
                ws.destroy()
                break
            }
        }

        if (!ws.destroyed) {
            ws.end()
        }

    }
    catch (err) {
        errWs = err
        ws.destroy()
    }
    await closed

    //check, 未寫完即關閉者亦視為失敗
    let e = null
    if (msgData !== '') {
        e = new Error(msgData)
    }
    else if (errWs !== null || !ws.writableFinished) {
        diagFail(optDiag, 'w-data-csv writeCsv failed', errWs)
        e = toError('can not write file', errWs)
    }
    if (e !== null) {
        //暫存檔非本次建立(排他建立遇同名)者不刪
        if (e.code !== 'EEXIST') {
            await removeTmp(tmp, optDiag)
        }
        throw e
    }
}


//replaceTarget, 以暫存檔改名取代目標; 每次嘗試前重判目標種類(寫入期間被換成資料夾或連結者, 與判不出種類者, 皆不取代), 失敗時清除暫存檔
let replaceTarget = async (tmp, fp, optDiag) => {
    try {
        await retryBusy(async () => {
            assertKind(fp)
            await fs.promises.rename(tmp, fp)
        })
    }
    catch (err) {
        await removeTmp(tmp, optDiag)
        if (get(err, 'message') === msgFpKind) {
            throw err
        }
        diagFail(optDiag, 'w-data-csv writeCsv failed', err)
        throw toError('can not replace target file', err)
    }
}


/**
 * 輸出數據至CSV檔案
 *
 * 格之編碼由wsemi之getCsvStrFromData負責，分批編碼後以串流逐段寫入(單批字串遠低於V8字串上限，撞backpressure時等drain)，本函數不另訂引號規則。分欄符號為逗號、分列符號為\r\n。字串格以雙引號包住，格內之雙引號寫為兩個雙引號(RFC 4180)，格內之換行(\r\n、\r、\n)移除；布林值為true、false，數值依原值轉字串，皆不加引號；其他型別之格依cstr轉字串(mat模式下，null、undefined、一般物件、陣列、Date、函式、NaN為空欄，String包裝物件、Symbol轉出其文字)，轉出之文字含逗號、雙引號或換行者(如new String('a,b')、Symbol('a,b'))比照字串格處理。mode為ltdt時，各格先由wsemi之ltdtkeysheads2mat轉為mat之格(null為字串null、undefined為空字串、Date為ISO字串、物件與陣列為JSON字串、布林為字串true或false、數值維持數值)，再依上述規則編碼，故ltdt模式下之null、Date、物件不是空欄。全部列與格於開檔前讀取，各僅一次，呼叫後改動data不影響輸出(mode為mat時為此另占一份各列之淺複本)。
 *
 * fp與data於開檔前檢查，無效時reject、不開檔，既有檔原樣保留；fp無效時不讀取opt與data。data須為陣列；mode為mat時各列須為陣列，mode為ltdt時各列須為物件(欄位由opt.keys指定，未指定則取各列之鍵；opt.keys無效者不論有無資料皆reject)；僅含單一空列之data(如[[]])亦無效。空陣列[]為合法資料，寫出只含BOM之檔(bom為false時為空檔)，不讀取opt.kphead內之鍵。
 *
 * 原子寫入：內容先寫到與目標同資料夾之暫存檔(檔名為「目標檔名.pid.亂數.tmp」)，全部寫完並關閉後才改名取代目標。任何失敗(後批無法編碼、磁碟空間不足、改名失敗)皆刪除暫存檔、目標維持原內容並reject。改名前重新確認目標仍為一般檔案或不存在：寫入期間被換成資料夾、連結或特殊項目者以'invalid fp: must be a file or not exist'reject(無err.code)，無法確認者以'can not replace target file'reject，皆不取代。改名遇占用類錯誤(EPERM、EBUSY、EACCES，例如目標被他行程開著)重試3次(間隔50、100、150毫秒)，用盡即reject，不退回就地覆寫。fp於呼叫時即轉為絕對路徑(相對路徑以當時之工作目錄解析，路徑中之..先依字面收合，不經連結解開)，檢查、暫存檔與改名都只用此路徑。上層資料夾不存在時reject(不建立)。同一目標同時多次呼叫時，結果為其中一次之完整內容。取代會建立新檔：原檔之權限與屬性不沿用，原檔之其他硬連結仍指向舊內容；行程於寫入中途被終止時可能留下暫存檔。
 *
 * 失敗一律reject Error，訊息為固定詞彙，不含輸入值與路徑；檔案系統之原錯誤碼保留於err.code。開檔前讀不到目標之種類(如無權限)者，訊息同種類不符者('invalid fp: must be a file or not exist')而有err.code，種類不符者沒有。不寫console。
 *
 * @param {String} fp 輸入檔案位置字串，須為可寫入之檔案路徑，目標須不存在或為一般檔案(資料夾、連結與特殊項目不收)
 * @param {Array} data 輸入數據陣列，為mat(二維陣列)或ltdt(物件陣列)格式，無效時reject且不動既有檔
 * @param {Object} [opt={}] 輸入設定物件，預設{}
 * @param {String} [opt.mode='ltdt'] 輸入數據格式字串，可選ltdt或mat，非預期之輸入視為未給，預設ltdt
 * @param {Array} [opt.keys=[]] 輸入指定欲輸出鍵值陣列，預設[]
 * @param {Object} [opt.kphead={}] 輸入指定鍵值轉換物件，預設{}
 * @param {Boolean} [opt.bom=true] 輸入是否添加開頭BOM符號，須為布林值，其他輸入(含null)視為未給，預設true
 * @param {Function} [opt.funLog] 輸入診斷輸出函式，格式為(label, safe, detail)=>{}，給予時讀取data、編碼或寫入失敗之原錯誤交給它，預設不輸出
 * @param {Boolean} [opt.logDetail=false] 輸入失敗時是否於console輸出遮罩後之原錯誤，須為true才生效(opt.funLog已給時不作用)，預設false
 * @param {Boolean} [opt.debug=false] 輸入是否於選項非預期而改用預設時(mode、bom非預期)輸出警告，須為true才生效，opt.funLog已給時以(警告訊息, 資訊物件)交給它，否則console.warn，預設false
 * @return {Promise} 回傳Promise，resolve回傳成功訊息'finish'，reject回傳Error(訊息如'invalid fp: must be a non-empty string'、'invalid fp: must be a file or not exist'、'invalid data: must be an array'、'invalid data[2]: must be an array'、'invalid ltdt[1]: must be an object'、'invalid keys: must be an array'、'invalid data: must be an array of non-empty rows'、'invalid data: must be a readable array'(讀取data之列時拋錯)、'can not convert data to csv'(取格值或編碼時拋錯)、'can not write file'、'can not replace target file')
 * @example
 *
 * import wdc from './src/WDataCsv.mjs'
 *
 * let ltdt = [{ name: '大福 Duck', value: 2.4 }, { name: 'Bugs 邦妮', value: '2.2' }]
 *
 * let fp = './g-test-out.csv'
 *
 * wdc.writeCsv(fp, ltdt)
 *     .then((res) => {
 *         console.log(res)
 *         // => finish
 *     })
 *     .catch((err) => {
 *         console.log(err)
 *     })
 *
 */
async function writeCsv(fp, data, opt = {}) {

    //check, fp無效者不讀取opt與data(同parseCsv、readCsv)
    let rt = getFpTarget(fp)
    if (rt.error) {
        throw toError(rt.error, rt.err)
    }
    let fpAbs = rt.fpAbs

    //opt
    let rd = getOptReader('w-data-csv writeCsv', opt)

    //mode
    let mode = rd.enum('mode', 'ltdt', ['ltdt', 'mat'])

    //bom
    let bom = rd('bom', true, isBoolean, 'a boolean', 'true')

    //keys, kphead(僅ltdt模式使用), 決定輸出欄位, opt非一般物件或讀取拋錯即拒; 型別由ltdtkeysheads2mat判定
    let keys
    let kphead
    if (mode === 'ltdt') {
        keys = rd.strict('keys', undefined, isAny, 'an array')
        kphead = rd.strict('kphead', undefined, isAny, 'an object')
    }

    //optDiag, 診斷輸出之兩鍵, 於業務鍵之後讀取
    let optDiag = readDiagOpt(rd)

    //getMat, 開檔前檢查data並取得mat, 無效者不開檔(既有檔原樣保留)
    let rm = getMat(data, mode, keys, kphead, optDiag)
    if (rm.error) {
        throw new Error(rm.error)
    }
    let mat = rm.mat

    //首批於開檔前編碼: 取得wsemi對data之整體判定, 有誤者不開檔
    let b = null
    if (mat.length > 0) {
        b = getBatch(mat, 0, optDiag)
        if (b.error) {
            throw new Error(b.error)
        }
    }

    //暫存檔與目標同資料夾
    let tmp = genTmpFilePath('tmp', { fd: path.dirname(fpAbs), prefix: `${path.basename(fpAbs)}.` })

    await writeTmp(tmp, mat, b, bom, optDiag)
    await replaceTarget(tmp, fpAbs, optDiag)

    return 'finish'
}


/**
 * 讀寫CSV檔
 *
 * @return {Object} 回傳物件，其內有readCsv與writeCsv函式
 * @example
 *
 * import wdc from './src/WDataCsv.mjs'
 *
 * let fpIn = './g-test-in.csv'
 * wdc.readCsv(fpIn)
 *     .then((ltdtIn) => {
 *         console.log(ltdtIn)
 *         // => [ { NAME: 'Daffy Duck', AGE: '24' }, { NAME: 'Bugs 邦妮', AGE: '22' } ]
 *     })
 *     .catch((err) => {
 *         console.log(err)
 *     })
 *
 * let ltdtOut = [{ name: '大福 Duck', value: 2.4 }, { name: 'Bugs 邦妮', value: '2.2' }]
 * let fpOut = './g-test-out.csv'
 * wdc.writeCsv(fpOut, ltdtOut)
 *     .then((res) => {
 *         console.log(res)
 *         // => finish
 *     })
 *     .catch((err) => {
 *         console.log(err)
 *     })
 *
 */
let WDataCsv = {
    parseCsv,
    readCsv,
    writeCsv,
}


export default WDataCsv
