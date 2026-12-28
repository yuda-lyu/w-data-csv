import assert from 'assert'
import fs from 'fs'
import { Writable } from 'stream'
import getCsvStrFromData from 'wsemi/src/getCsvStrFromData.mjs'
import wdc from '../src/WDataCsv.mjs'


//writeCsv之分批編碼與串流寫出: 輸出與批次切分無關(等同整段編碼), 空列與批界之邊界, 單批字串遠低於V8字串上限, 撞backpressure時等drain
describe('writeBatch', function() {

    let dir = './test/_tmp/writeBatch'
    let n = 0
    let BOM = '﻿'
    let origCreate = fs.createWriteStream

    before(function() {
        fs.rmSync(dir, { recursive: true, force: true })
        fs.mkdirSync(dir, { recursive: true })
    })

    after(function() {
        fs.rmSync(dir, { recursive: true, force: true })
        assert.ok(fs.createWriteStream === origCreate, '測試後須已還原fs.createWriteStream')
    })

    //寫出並回傳{ text, chunks }, chunks為寫入串流之各段(含BOM), 以包裝fs.createWriteStream取得
    let write = async (data, opt) => {
        let fp = `${dir}/f${n++}.csv`
        let orig = fs.createWriteStream
        let chunks = []
        let wsx = null
        fs.createWriteStream = (...args) => {
            let ws = orig.apply(fs, args)
            wsx = ws
            let w = ws.write.bind(ws)
            ws.write = (c, ...a) => {
                chunks.push(c)
                return w(c, ...a)
            }
            return ws
        }
        let res
        try {
            res = await wdc.writeCsv(fp, data, opt)
        }
        finally {
            fs.createWriteStream = orig
        }
        assert.strict.equal(res, 'finish')
        let text = fs.readFileSync(fp, 'utf8')

        //finish早於底層檔案關閉(close), Windows下檔案未關閉即刪會EPERM/EBUSY; 等該串流close後再刪
        if (!wsx.closed) {
            await new Promise((resolve) => {
                wsx.once('close', resolve)
            })
        }
        fs.unlinkSync(fp)
        return { text, chunks }
    }

    let big = 'x'.repeat(1100000) //估算字元數已逾單批上限, 使其自成一批

    it('空列與空格之邊界: 輸出同改前(逐列寫出)', async function() {

        //spec: 空列[]寫為空行(僅CRLF), null與undefined格為空欄, 空字串格為""
        let cases = [
            ['[[],["a"]]', [[], ['a']], '\r\n"a"\r\n'],
            ['[["a"],[]]', [['a'], []], '"a"\r\n\r\n'],
            ['[["a"],[],["b"]]', [['a'], [], ['b']], '"a"\r\n\r\n"b"\r\n'],
            ['[[],[]]', [[], []], '\r\n\r\n'],
            ['[[],[],[]]', [[], [], []], '\r\n\r\n\r\n'],
            ['[[null]]', [[null]], '\r\n'],
            ['[[undefined]]', [[undefined]], '\r\n'],
            ['[[null,null]]', [[null, null]], ',\r\n'],
            ['[[undefined,null,undefined]]', [[undefined, null, undefined]], ',,\r\n'],
            ['[[\'\']]', [['']], '""\r\n'],
            ['[[\'a\']]', [['a']], '"a"\r\n'],
            ['[[1]]', [[1]], '1\r\n'],
            ['[[null],[null]]', [[null], [null]], '\r\n\r\n'],
        ]
        for (let [label, data, ex] of cases) {
            let { text } = await write(data, { mode: 'mat' })
            assert.strict.equal(text, BOM + ex, label)
            let { text: t2 } = await write(data, { mode: 'mat', bom: false })
            assert.strict.equal(t2, ex, `${label} bom:false`)
        }

    })

    it('批界之邊界: 大列後接空列, 空列不單獨成批', async function() {

        //spec: 輸出與批次切分無關; 單列且為空列之批會被getCsvStrFromData視為無效, 故不得留下單列之尾批
        let line = `"${big}"\r\n`

        let a = await write([[big], []], { mode: 'mat' })
        assert.strict.equal(a.text, BOM + line + '\r\n')
        assert.strict.equal(a.chunks.length, 2, '大列與其後之尾列併為同一批(BOM另為1段)')

        let b = await write([[big], [], []], { mode: 'mat' })
        assert.strict.equal(b.text, BOM + line + '\r\n\r\n')

        let c = await write([[big], [], [big]], { mode: 'mat' })
        assert.strict.equal(c.text, BOM + line + '\r\n' + line)

        let d = await write([[], [big], []], { mode: 'mat' })
        assert.strict.equal(d.text, BOM + '\r\n' + line + '\r\n')

        let e = await write([[big], [big], [big]], { mode: 'mat' })
        assert.strict.equal(e.text, BOM + line + line + line)

    })

    it('單批字串遠低於V8字串上限且多批寫出', async function() {

        //2000列 × 1000字元 = 約2M字元, 須切成多批, 各段皆遠小於V8 MAX_STRING_LENGTH(約5.4億字元)
        let mat = []
        for (let i = 0; i < 2000; i++) {
            mat.push([i, 'x'.repeat(1000)])
        }
        let { text, chunks } = await write(mat, { mode: 'mat' })
        assert.ok(chunks.length >= 3, `應為BOM加至少2批, 實際${chunks.length}段`)
        let mx = Math.max(...chunks.map((c) => c.length))
        assert.ok(mx < 8 * 1024 * 1024, `單段字元數過大: ${mx}`)
        assert.strict.equal(chunks[0], BOM)
        assert.strict.equal(chunks.join(''), text)
        assert.strict.equal(text, BOM + getCsvStrFromData(mat, false))

    })

    it('批界之契約: 估算字元數(字串格長度+3、其餘格27、列尾2)達1000000即成批, 不留單列尾批', async function() {

        //spec: 單批字串須遠低於V8上限; 批界以估算字元數累計, 達100萬即收批; 單列之尾批併入前批
        //各案以寫入串流之各段(去BOM)之字元數釘住批界: 估算差1即使批列數改變
        let lens = (r) => r.chunks.slice(1).map((c) => c.length)
        let rows = (n, L) => {
            let m = []
            for (let i = 0; i < n; i++) {
                m.push(['x'.repeat(L)])
            }
            return m
        }

        //每列估算恰100000(L+5), 輸出L+4=99999字元: 10列即達100萬(釘住 < 與估算不得少算)
        let a = await write(rows(25, 99995), { mode: 'mat' })
        assert.deepStrictEqual(lens(a), [10 * 99999, 10 * 99999, 5 * 99999])

        //同上, 尾端剩1列併入前批
        let b = await write(rows(21, 99995), { mode: 'mat' })
        assert.deepStrictEqual(lens(b), [10 * 99999, 11 * 99999])

        //每列估算99999(L+5), 輸出99998字元: 10列不足100萬, 須11列(釘住估算不得多算)
        let c = await write(rows(25, 99994), { mode: 'mat' })
        assert.deepStrictEqual(lens(c), [11 * 99998, 11 * 99998, 3 * 99998])

        //非字串格每格估算27: 每列1000格(估算27002), 38列才達100萬; 輸出每列2001字元
        let m = []
        for (let i = 0; i < 100; i++) {
            m.push(new Array(1000).fill(1))
        }
        let d = await write(m, { mode: 'mat' })
        assert.deepStrictEqual(lens(d), [38 * 2001, 38 * 2001, 24 * 2001])

        //首列估算999999(未達100萬): 須續收其後之列, 其後僅餘1列而併入(釘住上限為1000000)
        let e = await write([['x'.repeat(999994)], ['a'], ['b']], { mode: 'mat' })
        assert.deepStrictEqual(lens(e), [999998 + 5 + 5])

    })

    it('隨機資料: 輸出等同整段編碼(與批次切分無關)', async function() {

        //以固定種子產生各型別之格(含雙引號、逗號、換行、中文、空字串、null、布林、空列、跨批之大字串)
        let seed = 20261213
        let rnd = () => {
            seed = (seed + 0x6D2B79F5) | 0
            let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296
        }
        let alpha = ['a', 'B', '1', ' ', ',', '"', '\r', '\n', '中', '文', '"', ',']
        let genStr = (len) => {
            let s = ''
            for (let i = 0; i < len; i++) {
                s += alpha[Math.floor(rnd() * alpha.length)]
            }
            return s
        }
        let genCell = () => {
            let p = rnd()
            if (p < 0.45) {
                return genStr(Math.floor(rnd() * 12))
            }
            if (p < 0.55) {
                return Math.round(rnd() * 1e6) / 1000
            }
            if (p < 0.62) {
                return rnd() < 0.5
            }
            if (p < 0.70) {
                return null
            }
            if (p < 0.75) {
                return undefined
            }
            if (p < 0.80) {
                return ''
            }
            if (p < 0.85) {
                return Object(genStr(5)) //String包裝物件(同new String, 其文字含分隔字元者須加引號)
            }
            if (p < 0.88) {
                return Symbol(genStr(4))
            }
            return genStr(3)
        }
        let nBig = 0
        let maxChunks = 0
        for (let k = 0; k < 30; k++) {
            let rows = 2 + Math.floor(rnd() * 25)
            let mat = []
            for (let i = 0; i < rows; i++) {
                let r = []
                let nc = Math.floor(rnd() * 6)
                for (let j = 0; j < nc; j++) {
                    r.push(genCell())
                }
                mat.push(r)
            }

            //每3組有1組塞入4個大字串於隨機之列, 使批界落在各種位置(含其後接空列者)
            if (k % 3 === 0) {
                for (let t = 0; t < 4; t++) {
                    mat[Math.floor(rnd() * rows)].push(genStr(500000 + Math.floor(rnd() * 300000)))
                    nBig++
                }
            }
            let ref = getCsvStrFromData(mat, false)
            assert.ok(typeof ref === 'string', '前提: 整段編碼成功')
            let { text, chunks } = await write(mat, { mode: 'mat' })
            assert.ok(text === BOM + ref, `第${k}組: 輸出與整段編碼不同`)
            maxChunks = Math.max(maxChunks, chunks.length)
        }

        //前提: 隨機資料須含跨批之大字串, 使批界落在各種位置(否則本案無鑑別力)
        assert.ok(nBig >= 6, `前提: 隨機資料應含大字串, 實際${nBig}個`)
        assert.ok(maxChunks >= 4, `前提: 應有資料被切為多批, 實際最多${maxChunks}段(含BOM)`)

    })

    it('可讀取之特殊輸入: 輸出等同整段編碼(各格僅讀一次、不依賴iterator、偽造toStringTag之類陣列)', async function() {

        //spec: 輸出與分批方式無關, 等同整段交給getCsvStrFromData(wsemi以索引讀取、各格讀一次); 估算批界不得多讀一次格, 亦不得依賴iterator或slice
        let ref = (mk) => getCsvStrFromData(mk(), false)

        //各格僅讀一次: 同一格第1次讀得A、其後讀得B
        let reads = 0
        let mkGetter = () => {
            let k = 0
            let row = []
            Object.defineProperty(row, 0, {
                enumerable: true,
                get() {
                    reads++
                    return k++ === 0 ? 'A' : 'B'
                },
            })
            row.length = 1
            return [row, ['z']]
        }
        let r1 = ref(mkGetter)
        assert.strict.equal(r1, '"A"\r\n"z"\r\n', '前提: 整段編碼讀得A')
        reads = 0
        let a = await write(mkGetter(), { mode: 'mat' })
        assert.strict.equal(a.text, BOM + r1)
        assert.strict.equal(reads, 1, '該格僅讀取一次')

        //列為自訂iterator會拋錯之Array子類: 整段編碼以索引讀取而成功
        class Boom extends Array {
            [Symbol.iterator]() {
                throw new Error('iter-boom')
            }
        }
        let mkIter = () => {
            let r = new Boom()
            r[0] = 'a'
            r[1] = 'b,c'
            return [r, ['z']]
        }
        let r2 = ref(mkIter)
        assert.strict.equal(r2, '"a","b,c"\r\n"z"\r\n', '前提: 整段編碼成功')
        let b = await write(mkIter(), { mode: 'mat' })
        assert.strict.equal(b.text, BOM + r2)

        //data為偽造Symbol.toStringTag='Array'之類陣列(isarr為真, 無slice、不可迭代)
        let mkForgedData = () => ({ [Symbol.toStringTag]: 'Array', length: 2, 0: ['a'], 1: ['b'] })
        let r3 = ref(mkForgedData)
        assert.strict.equal(r3, '"a"\r\n"b"\r\n', '前提: 整段編碼成功')
        let c = await write(mkForgedData(), { mode: 'mat' })
        assert.strict.equal(c.text, BOM + r3)

        //列為偽造toStringTag之類陣列
        let mkForgedRow = () => [{ [Symbol.toStringTag]: 'Array', length: 2, 0: 'a', 1: 'b' }, ['c']]
        let r4 = ref(mkForgedRow)
        assert.strict.equal(r4, '"a","b"\r\n"c"\r\n', '前提: 整段編碼成功')
        let d = await write(mkForgedRow(), { mode: 'mat' })
        assert.strict.equal(d.text, BOM + r4)

        //跨批: 大字串使批界落在特殊列之前後
        let mkMix = () => {
            let rows = mkIter()
            return [[big], ...rows, [big], ...mkForgedRow()]
        }
        let r5 = ref(mkMix)
        let e = await write(mkMix(), { mode: 'mat' })
        assert.strict.equal(e.text, BOM + r5)
        assert.ok(e.chunks.length >= 3, `前提: 應分為多批, 實際${e.chunks.length}段(含BOM)`)

    })

    it('呼叫後改動data不影響輸出: 任一批之格、列與資料陣列, 兩種mode相同', async function() {

        //spec: 全部列與格於開檔前讀取, 呼叫後改動data不影響輸出
        let mk = {
            mat: () => [[big, 'r0'], ['old1', 'r1'], ['old2', 'r2']],
            ltdt: () => [{ a: big, b: 'r0' }, { a: 'old1', b: 'r1' }, { a: 'old2', b: 'r2' }],
        }
        let head = { mat: '', ltdt: '"a","b"\r\n' }
        for (let mode of ['mat', 'ltdt']) {
            let data = mk[mode]()
            let k = mode === 'mat' ? 0 : 'a'
            let p = write(data, { mode })
            data[0][k] = 'CHANGED'
            data[1][k] = 'CHANGED'
            data[2] = null
            data.push('CHANGED')
            let r = await p
            assert.ok(r.chunks.length >= 3, `${mode}: 前提: 應分為多批`)
            let c = `${BOM}${head[mode]}"${big}","r0"\r\n"old1","r1"\r\n"old2","r2"\r\n`
            assert.ok(r.text === c, `${mode}: 長度${r.text.length}, 期望${c.length}, 結尾${JSON.stringify(r.text.slice(-60))}`)
        }

    })

    it('空陣列: 只寫BOM一段(bom:false不寫入任何段), 不寫入空字串之批', async function() {

        //spec: []為合法資料, 寫出只含BOM之檔(bom:false為空檔); 無列可寫即不編碼、不寫入批
        for (let opt of [{ mode: 'mat' }, undefined]) {
            let a = await write([], opt)
            assert.strict.equal(a.text, BOM)
            assert.deepStrictEqual(a.chunks, [BOM], '只寫BOM一段')

            let b = await write([], { ...opt, bom: false })
            assert.strict.equal(b.text, '')
            assert.deepStrictEqual(b.chunks, [], 'bom:false不寫入任何段')
        }

    })

    it('等drain時串流出錯: reject寫入錯誤、停止寫入、不遺留drain與error監聽器', async function() {

        //spec: 寫入中串流出錯(如磁碟已滿)須reject, 且內部不得懸置等候已不會來之drain
        let stub = null
        let nWrite = 0
        let fpTmp = ''
        let orig = fs.createWriteStream
        let origLog = console.log
        let nLog = 0
        fs.writeFileSync(`${dir}/err.csv`, 'ORIGINAL\r\n')
        fs.createWriteStream = (p) => {
            fpTmp = p
            fs.writeFileSync(p, 'partial') //替身串流另建暫存檔, 模擬寫到一半
            stub = new Writable({
                highWaterMark: 1,
                write(chunk, enc, cb) {
                    nWrite++
                    setImmediate(() => {
                        cb(Object.assign(new Error('disk-full secret'), { code: 'ENOSPC' }))
                    })
                },
            })
            return stub
        }
        console.log = () => {
            nLog++
        }
        let r
        try {
            r = await wdc.writeCsv(`${dir}/err.csv`, [['a'], ['b'], ['c']], { mode: 'mat' })
                .then((v) => ({ ok: true, v }), (e) => ({ ok: false, e }))
            if (!stub.closed) {
                await new Promise((resolve) => {
                    stub.once('close', resolve)
                })
            }
            await new Promise((resolve) => {
                setImmediate(resolve)
            })
        }
        finally {
            fs.createWriteStream = orig
            console.log = origLog
        }
        assert.ok(r.ok === false, '應reject')
        assert.ok(r.e instanceof Error, 'reject值應為Error')
        assert.strict.equal(r.e.message, 'can not write file', '訊息須為固定詞彙')
        assert.strict.equal(r.e.code, 'ENOSPC', '原系統錯誤碼須保留')
        assert.strict.equal(nLog, 0, '未要求診斷時不得寫console')
        assert.strict.equal(fs.existsSync(fpTmp), false, '暫存檔須刪除')
        assert.strict.equal(fs.readFileSync(`${dir}/err.csv`, 'utf8'), 'ORIGINAL\r\n', '目標須維持原內容')
        assert.strict.equal(nWrite, 1, '出錯後不得再write')
        assert.strict.equal(stub.listenerCount('drain'), 0, '不得遺留drain監聽器')
        assert.strict.equal(stub.listenerCount('error'), 1, '等候用之error監聽器須移除, 僅餘writeCsv自身之error處理')

    })

    it('撞backpressure時等drain後才續寫(寫入串流之緩衝滿時不再write)', async function() {

        //以高水位極小且慢速之Writable取代檔案串流, 記錄write呼叫當下是否仍需drain
        let sink = []
        let violated = 0
        let falses = 0
        let wsx = null
        let orig = fs.createWriteStream
        fs.createWriteStream = (p) => {
            fs.writeFileSync(p, '') //替身串流不寫檔, 另建暫存檔供其後改名取代
            //高水位2小於BOM(3位元組): 連BOM之write亦回傳false, 須等drain後才寫第一批
            let ws = new Writable({
                highWaterMark: 2,
                write(chunk, enc, cb) {
                    sink.push(chunk)
                    setImmediate(cb)
                },
            })
            wsx = ws
            let w = ws.write.bind(ws)
            ws.write = (c, ...a) => {
                if (ws.writableNeedDrain) {
                    violated++
                }
                let r = w(c, ...a)
                if (!r) {
                    falses++
                }
                return r
            }
            return ws
        }
        let mat = []
        for (let i = 0; i < 5; i++) {
            mat.push([big, i])
        }
        let res
        try {
            res = await wdc.writeCsv(`${dir}/bp.csv`, mat, { mode: 'mat' })
        }
        finally {
            fs.createWriteStream = orig
        }
        assert.strict.equal(res, 'finish')
        assert.ok(falses >= 3, `前提: write應多次回傳false, 實際${falses}次`)
        assert.strict.equal(violated, 0, '緩衝滿(需drain)時不得再write')

        //等候用之監聽器於drain後皆移除, 僅餘writeCsv自身之error處理(每次等候各加drain與error監聽器, 漏移除者會累積)
        assert.strict.equal(wsx.listenerCount('drain'), 0, '不得遺留drain監聽器')
        assert.strict.equal(wsx.listenerCount('error'), 1, '不得遺留等候用之error監聽器')
        assert.strict.equal(Buffer.concat(sink).toString('utf8'), BOM + getCsvStrFromData(mat, false))

    })

})
