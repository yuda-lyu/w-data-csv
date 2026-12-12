import { Readable, Writable } from 'stream'
import { pipeline } from 'stream/promises'
import fs from 'fs'
import csvParse from 'csv-parser'
import stripBom from 'strip-bom-stream'
import get from 'lodash-es/get.js'
import fsIsFile from 'wsemi/src/fsIsFile.mjs'
import haskey from 'wsemi/src/haskey.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isstr from 'wsemi/src/isstr.mjs'
import isarr from 'wsemi/src/isarr.mjs'
import genPm from 'wsemi/src/genPm.mjs'
import ltdtkeysheads2mat from 'wsemi/src/ltdtkeysheads2mat.mjs'
import getCsvStrFromData from 'wsemi/src/getCsvStrFromData.mjs'


//csv-parser可透傳之選項
//排除raw(其值回傳Buffer, 破壞ltdt與mat之字串契約)與outputByteOffset(其改變回傳形狀為{row,byteOffset})
let ksOptCsvParse = [
    'headers', 'skipLines', 'skipComments', 'separator', 'quote',
    'escape', 'newline', 'strict', 'mapHeaders', 'mapValues', 'maxRowBytes',
]


//genOptCsvParse, 自opt取出csv-parser可用選項, 未給者不傳入以維持csv-parser之預設
let genOptCsvParse = (opt) => {

    //mode
    let mode = get(opt, 'mode')
    if (mode !== 'ltdt' && mode !== 'mat') {
        mode = 'ltdt'
    }

    //透傳
    let o = {}
    for (let k of ksOptCsvParse) {
        if (haskey(opt, k)) {
            o[k] = opt[k]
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

    return { mode, optCsvParse: o }
}


//getRows, 以pipeline串接各段stream, 使來源與中段stream之錯誤皆能被捕獲
let getRows = async (rs, opt) => {

    let { mode, optCsvParse } = genOptCsvParse(opt)

    let res = []

    let ws = new Writable({
        objectMode: true,
        write(row, enc, cb) {

            //mat模式時headers必為false, csv-parser依各列實際欄數自生0,1,2...之整數字串鍵,
            //物件之整數字串鍵本就依數值升序排列, 故直接取值即為正確順序
            res.push(mode === 'mat' ? Object.values(row) : row)

            cb()
        },
    })

    await pipeline(rs, stripBom(), csvParse(optCsvParse), ws)

    return res
}


/**
 * 解析CSV字串
 *
 * @param {String} inp 輸入CSV字串
 * @param {Object} [opt={}] 輸入設定物件，預設{}
 * @param {String} [opt.mode='ltdt'] 輸入回傳數據格式字串，可選ltdt(各數據列為物件)或mat(各數據列為陣列)，預設ltdt
 * @param {Boolean|Array} [opt.headers] 輸入標頭設定，給false代表無標頭列，給陣列代表無標頭列且以此陣列為欄名，不給則取第1列為標頭。因csv-parser於給true時會使各列成為_0,_1等溢出鍵之壞數據，故給true時視為不給。另mode為mat時本設定固定為false
 * @param {Number} [opt.skipLines] 輸入解析前跳過列數整數。因csv-parser之註解列不計入行號，故與skipComments併用時計數基準會位移，兩者不建議同時使用
 * @param {Boolean|String} [opt.skipComments] 輸入忽略註解列設定，給true代表跳過#開頭之列，給字串代表以該字元為註解符
 * @param {String} [opt.separator] 輸入欄位分隔字元，因csv-parser僅取首個byte，故須為單字元
 * @param {String} [opt.quote] 輸入引號字元，因csv-parser僅取首個byte，故須為單字元
 * @param {String} [opt.escape] 輸入逃逸字元，因csv-parser僅取首個byte，故須為單字元
 * @param {String} [opt.newline] 輸入行尾字元，因csv-parser僅取首個byte，故須為單字元
 * @param {Boolean} [opt.strict] 輸入各列欄數是否須與標頭數相符布林值。因csv-parser於headers為false時會強制關閉本設定，故mode為mat時本設定無效
 * @param {Function} [opt.mapHeaders] 輸入標頭轉換函式。因csv-parser僅於解析標頭列時呼叫，故mode為mat時不會被呼叫。另回傳null時該欄將被整欄丟棄
 * @param {Function} [opt.mapValues] 輸入欄值轉換函式。mode為mat時其header參數恆為undefined
 * @param {Number} [opt.maxRowBytes] 輸入單列位元組數上限整數
 * @return {Promise} 回傳Promise，resolve回傳ltdt(各數據列為物件陣列)或mat(二維陣列)，reject回傳錯誤訊息
 * @example
 *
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
        return Promise.reject(`inp is not an effective string`)
    }

    return getRows(Readable.from([inp]), opt)
        .catch((err) => {
            console.log(err)
            return Promise.reject(err)
        })
}


/**
 * 讀取CSV檔，自動清除BOM
 *
 * @param {String} fp 輸入檔案位置字串
 * @param {Object} [opt={}] 輸入設定物件，預設{}
 * @param {String} [opt.mode='ltdt'] 輸入回傳數據格式字串，可選ltdt(各數據列為物件)或mat(各數據列為陣列)，預設ltdt
 * @param {Boolean|Array} [opt.headers] 輸入標頭設定，給false代表無標頭列，給陣列代表無標頭列且以此陣列為欄名，不給則取第1列為標頭。因csv-parser於給true時會使各列成為_0,_1等溢出鍵之壞數據，故給true時視為不給。另mode為mat時本設定固定為false
 * @param {Number} [opt.skipLines] 輸入解析前跳過列數整數。因csv-parser之註解列不計入行號，故與skipComments併用時計數基準會位移，兩者不建議同時使用
 * @param {Boolean|String} [opt.skipComments] 輸入忽略註解列設定，給true代表跳過#開頭之列，給字串代表以該字元為註解符
 * @param {String} [opt.separator] 輸入欄位分隔字元，因csv-parser僅取首個byte，故須為單字元
 * @param {String} [opt.quote] 輸入引號字元，因csv-parser僅取首個byte，故須為單字元
 * @param {String} [opt.escape] 輸入逃逸字元，因csv-parser僅取首個byte，故須為單字元
 * @param {String} [opt.newline] 輸入行尾字元，因csv-parser僅取首個byte，故須為單字元
 * @param {Boolean} [opt.strict] 輸入各列欄數是否須與標頭數相符布林值。因csv-parser於headers為false時會強制關閉本設定，故mode為mat時本設定無效
 * @param {Function} [opt.mapHeaders] 輸入標頭轉換函式。因csv-parser僅於解析標頭列時呼叫，故mode為mat時不會被呼叫。另回傳null時該欄將被整欄丟棄
 * @param {Function} [opt.mapValues] 輸入欄值轉換函式。mode為mat時其header參數恆為undefined
 * @param {Number} [opt.maxRowBytes] 輸入單列位元組數上限整數
 * @return {Promise} 回傳Promise，resolve回傳ltdt(各數據列為物件陣列)或mat(二維陣列)，reject回傳錯誤訊息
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

    //check
    if (!fsIsFile(fp)) {
        return Promise.reject(`fp[${fp}] is not exist`)
    }

    return getRows(fs.createReadStream(fp), opt)
        .catch((err) => {
            console.log(err)
            return Promise.reject(err)
        })
}


//每批編碼之估算字元數上限, 達此值即成一批; 單批字串遠低於V8 MAX_STRING_LENGTH(約5.4億字元)
let nBatchChars = 1000000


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


//getBatch, 自第i列起取一批列並以wsemi之getCsvStrFromData編碼(不含BOM), 回傳{ c, j }(編碼字串, 下批起始列索引)或{ error }
//以估算字元數達nBatchChars為批界, 且不留單列之尾批(併入前批): getCsvStrFromData視僅含單一空列之data(如[[]])為無效
//取列、取格與編碼之任何拋錯皆回固定訊息(不帶原錯誤文字)
let getBatch = (mat, i) => {
    try {
        let n = mat.length
        let j = i
        let rows = []
        let sz = 0
        while (j < n && sz < nBatchChars) {
            let r = snapRow(mat[j])
            sz += getRowChars(r)
            rows.push(r)
            j++
        }
        if (n - j === 1) {
            rows.push(snapRow(mat[j]))
            j = n
        }
        let c = getCsvStrFromData(rows, false)
        if (!isstr(c)) {
            let msg = get(c, 'error')
            return { error: isstr(msg) ? msg : 'can not convert data to csv' }
        }
        return { c, j }
    }
    catch (err) {
        return { error: 'can not convert data to csv' }
    }
}


//getMat, 檢查data並取得mat(各列之陣列), 回傳{ mat }或{ error }(固定訊息), 檢查先於任何開檔
//mat模式: data與各列須為陣列, 各列僅讀取一次(檢查與其後之寫出用同一份列); ltdt模式: data須為陣列, 其餘(各列為物件、keys)由wsemi之ltdtkeysheads2mat判定並沿用其訊息
let getMat = (data, mode, keys, kphead) => {
    if (!isarr(data)) {
        return { error: 'invalid data: must be an array' }
    }
    if (mode === 'mat') {
        let n = data.length
        let mat = []
        for (let i = 0; i < n; i++) {
            let row = data[i]
            if (!isarr(row)) {
                return { error: `invalid data[${i}]: must be an array` }
            }
            mat.push(row)
        }
        return { mat }
    }
    let r = ltdtkeysheads2mat(data, keys, kphead, { returnWithStateAndMsg: true })
    if (r.state !== 'success') {
        return { error: r.msg }
    }
    return { mat: r.msg }
}


/**
 * 輸出數據至CSV檔案
 *
 * 格之編碼由wsemi之getCsvStrFromData負責，分批編碼後以串流逐段寫入(單批字串遠低於V8字串上限，撞backpressure時等drain)，本函數不另訂引號規則。分欄符號為逗號、分列符號為\r\n。字串格以雙引號包住，格內之雙引號寫為兩個雙引號(RFC 4180)，格內之換行(\r\n、\r、\n)移除；布林值為true、false，數值依原值轉字串，皆不加引號；其他型別之格依cstr轉字串(mat模式下，null、undefined、一般物件、陣列、Date、函式、NaN為空欄，String包裝物件、Symbol轉出其文字)，轉出之文字含逗號、雙引號或換行者(如new String('a,b')、Symbol('a,b'))比照字串格處理。mode為ltdt時，各格先由wsemi之ltdtkeysheads2mat轉為mat之格(null為字串null、undefined為空字串、Date為ISO字串、物件與陣列為JSON字串、布林為字串true或false、數值維持數值)，再依上述規則編碼，故ltdt模式下之null、Date、物件不是空欄。各列之格僅讀取一次(估算批界與編碼用同一份讀出之值)。
 *
 * data於開檔前檢查，無效時以固定訊息reject(字串)、不開檔，既有檔原樣保留(不被截斷)。data須為陣列；mode為mat時各列須為陣列，mode為ltdt時各列須為物件(欄位由opt.keys指定，未指定則取各列之鍵)；僅含單一空列之data(如[[]])亦無效。空陣列[]為合法資料，寫出只含BOM之檔(bom為false時為空檔)。
 *
 * 已知限制：開檔後才發生之失敗(如磁碟空間不足、其後批之列取值拋錯)會reject，但檔案已被開啟截斷，留下寫到一半之檔。
 *
 * @param {String} fp 輸入檔案位置字串
 * @param {Array} data 輸入數據陣列，為mat(二維陣列)或ltdt(物件陣列)格式，無效時reject且不動既有檔
 * @param {Object} [opt={}] 輸入設定物件，預設{}
 * @param {String} [opt.mode='ltdt'] 輸入數據格式字串，可選ltdt或mat，預設ltdt
 * @param {Array} [opt.keys=[]] 輸入指定欲輸出鍵值陣列，預設[]
 * @param {Object} [opt.kphead={}] 輸入指定鍵值轉換物件，預設{}
 * @param {Boolean} [opt.bom=true] 輸入是否添加開頭BOM符號，預設true
 * @return {Promise} 回傳Promise，resolve回傳成功訊息'finish'，reject回傳錯誤訊息字串(data無效時為固定訊息，如'invalid data: must be an array'、'invalid data[2]: must be an array'、'invalid ltdt[1]: must be an object'、'invalid keys: must be an array'、'invalid data: must be an array of non-empty rows'、'invalid data: must be a readable array'(讀取data時拋錯)、'can not convert data to csv')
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

    //mode
    let mode = get(opt, 'mode')
    if (mode !== 'ltdt' && mode !== 'mat') {
        mode = 'ltdt'
    }

    //bom
    let bom = get(opt, 'bom', true)

    //keys, kphead(僅ltdt模式使用), 於try之外讀取, 使其try只涵蓋data之讀取
    let keys
    let kphead
    if (mode === 'ltdt') {
        keys = get(opt, 'keys')
        kphead = get(opt, 'kphead')
    }

    //getMat, 開檔前檢查data並取得mat, 無效者不開檔(既有檔原樣保留); 讀取data時拋錯者(如取列值之getter)回固定訊息
    let rm
    try {
        rm = getMat(data, mode, keys, kphead)
    }
    catch (err) {
        rm = { error: 'invalid data: must be a readable array' }
    }
    if (rm.error) {
        return Promise.reject(rm.error)
    }
    let mat = rm.mat

    //首批於開檔前編碼: 取得wsemi對data之整體判定與取列值之錯誤, 有誤者不開檔
    let b = null
    if (mat.length > 0) {
        b = getBatch(mat, 0)
        if (b.error) {
            return Promise.reject(b.error)
        }
    }

    //stream寫入: 分批編碼後逐段write, 撞backpressure時等drain,
    //避免在記憶體組出整段CSV字串撞V8 MAX_STRING_LENGTH (~512 MB)
    let pm = genPm()
    let ws = fs.createWriteStream(fp, { encoding: 'utf8' })
    ws.on('error', (err) => {
        console.log(err)
        pm.reject(err.toString())
    })
    ws.on('finish', () => {
        pm.resolve('finish')
    })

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

    let core = async () => {

        //BOM
        if (bom) {
            await put('\u{FEFF}')
            if (ws.destroyed) {
                return
            }
        }

        //各批
        while (b) {
            await put(b.c)
            if (ws.destroyed) {
                return
            }
            b = b.j < mat.length ? getBatch(mat, b.j) : null
            if (b && b.error) {
                ws.destroy()
                pm.reject(b.error)
                return
            }
        }

        ws.end()
    }

    core()
        .catch((err) => {
            console.log(err)
            ws.destroy()
            pm.reject(err.toString())
        })

    return pm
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
