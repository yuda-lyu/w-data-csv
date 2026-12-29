import assert from 'assert'
import fs from 'fs'
import ltdtkeysheads2mat from 'wsemi/src/ltdtkeysheads2mat.mjs'
import wdc from '../src/WDataCsv.mjs'


//writeCsv對無效data之處置: 開檔前檢查, 無效者以固定訊息reject, 不開檔、既有檔原樣保留(不被截斷)
//空陣列為合法資料(與wsemi getCsvStrFromData一致): 寫出只含BOM(bom:false時為空)之檔
describe('writeInvalid', function() {

    let dir = './test/_tmp/writeInvalid'
    let ORIG = 'ORIGINAL\r\n'
    let n = 0
    let BOM = '﻿'

    before(function() {
        fs.rmSync(dir, { recursive: true, force: true })
        fs.mkdirSync(dir, { recursive: true })
    })

    after(function() {
        fs.rmSync(dir, { recursive: true, force: true })
    })

    //已撤銷之Proxy
    let revoked = () => {
        let p = Proxy.revocable([], {})
        p.revoke()
        return p.proxy
    }

    //取列值即拋錯之陣列(型別判定為陣列, 讀索引才拋錯)
    let boomRow = (arm) => {
        return new Proxy([1, 2], {
            get(t, k, r) {
                if (arm.on && typeof k === 'string' && /^\d+$/.test(k)) {
                    throw new Error('boom-secret-value')
                }
                return Reflect.get(t, k, r)
            },
        })
    }

    //呼叫writeCsv, 回傳{ ok, v | e, fp, nOpen }; 既有檔先寫入ORIG; nOpen為期間fs.createWriteStream之呼叫次數
    //(開檔即截斷且為非同步, reject後立即讀檔可能尚未被截斷, 故以呼叫次數判定「不開檔」)
    let call = async (data, opt) => {
        let fp = `${dir}/f${n++}.csv`
        fs.writeFileSync(fp, ORIG)
        let nOpen = 0
        let orig = fs.createWriteStream
        fs.createWriteStream = (...args) => {
            nOpen++
            return orig.apply(fs, args)
        }
        let r
        try {
            r = await wdc.writeCsv(fp, data, opt).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e }))
        }
        finally {
            fs.createWriteStream = orig
        }
        r.fp = fp
        r.nOpen = nOpen
        return r
    }

    //斷言: reject、值為指定固定訊息之Error、未開檔、既有檔位元組不變
    let chkRejectKeep = async (label, data, opt, msg) => {
        let r = await call(data, opt)
        assert.ok(r.ok === false, `${label}: 應reject, 實際resolve`)
        assert.ok(r.e instanceof Error, `${label}: reject值應為Error`)
        assert.ok(r.e.message === msg, `${label}: reject訊息不符, 期望[${msg}], 實際[${r.e.message}]`)
        assert.ok(r.nOpen === 0, `${label}: 不得開檔, 實際開檔${r.nOpen}次`)
        await new Promise((resolve) => setTimeout(resolve, 20)) //稍候再讀: 若誤開檔, 其截斷為非同步
        let after = fs.readFileSync(r.fp)
        assert.ok(after.equals(Buffer.from(ORIG)), `${label}: 既有檔應原樣保留, 實際位元組數${after.length}`)
    }

    let genRows = function* () {
        yield ['g1']
        yield ['g2']
    }

    //非陣列之data(兩種mode皆無效)
    let notArrays = () => [
        ['undefined', undefined],
        ['null', null],
        ['"abc"', 'abc'],
        ['""', ''],
        ['123', 123],
        ['true', true],
        ['{}', {}],
        ['{a:1}', { a: 1 }],
        ['Set', new Set([['a']])],
        ['Map', new Map()],
        ['function', () => 1],
        ['Buffer', Buffer.from('ab')],
        ['array-like', { length: 1, 0: ['a'] }],
        ['generator', genRows()],
        ['revoked Proxy', revoked()],
    ]

    it('mat: data非陣列者reject且既有檔保留', async function() {

        //spec: 無效data於開檔前以固定訊息reject, 既有檔原樣保留
        for (let [label, data] of notArrays()) {
            await chkRejectKeep(`mat ${label}`, data, { mode: 'mat' }, 'invalid data: must be an array')
        }

    })

    it('ltdt: data非陣列者reject且既有檔保留', async function() {

        for (let [label, data] of notArrays()) {
            await chkRejectKeep(`ltdt ${label}`, data, undefined, 'invalid data: must be an array')
        }

    })

    it('mat: 列不是陣列者reject(訊息帶列索引)且既有檔保留', async function() {

        let cases = [
            ['[null]', [null], 0],
            ['[undefined]', [undefined], 0],
            ['[1,2]', [1, 2], 0],
            ['[\'a\',\'b\']', ['a', 'b'], 0],
            ['[{}]', [{}], 0],
            ['[[\'a\'],5]', [['a'], 5], 1],
            ['[[\'a\'],\'xy\']', [['a'], 'xy'], 1],
            ['[[\'a\'],{a:1}]', [['a'], { a: 1 }], 1],
            ['[Buffer]', [Buffer.from('ab')], 0],
            ['[Set]', [new Set([1])], 0],
            ['[generator]', [genRows()], 0],
            ['第3列為null', [['a'], ['b'], null], 2],
        ]
        for (let [label, data, i] of cases) {
            await chkRejectKeep(`mat ${label}`, data, { mode: 'mat' }, `invalid data[${i}]: must be an array`)
        }

    })

    it('mat: 僅含單一空列[[]]者reject(wsemi視為無效資料)且既有檔保留', async function() {

        //spec: getCsvStrFromData之data為[[]]屬無效(必須為非空列之陣列); 首批於開檔前編碼, 故不動既有檔
        await chkRejectKeep('mat [[]]', [[]], { mode: 'mat' }, 'invalid data: must be an array of non-empty rows')

    })

    it('ltdt: 列不是物件、keys無效者reject(沿用wsemi之固定訊息)且既有檔保留', async function() {

        //期望訊息取wsemi ltdtkeysheads2mat之判定(單一擁有者, 不在本套件另訂規則)
        let cases = [
            ['[null]', [null], undefined],
            ['[1,2]', [1, 2], undefined],
            ['mat資料未給mode:mat', [[1, 2]], undefined],
            ['[[\'a\'],[\'b\']]', [['a'], ['b']], undefined],
            ['第2列為數字', [{ a: 1 }, 5], undefined],
            ['第2列為陣列', [{ a: 1 }, [1]], undefined],
            ['keys非陣列', [{ a: 1 }], 'a'],
            ['keys全無效[null]', [{ a: 1 }], [null]],
            ['列無任何鍵且未給keys', [{}], undefined],
            ['列皆為空物件且未給keys', [{}, {}], undefined],
        ]
        for (let [label, data, keys] of cases) {
            let ref = ltdtkeysheads2mat(data, keys, undefined, { returnWithStateAndMsg: true })
            assert.ok(ref.state === 'error' && typeof ref.msg === 'string', `${label}: 前提: wsemi應判為無效`)
            let opt = keys === undefined ? undefined : { keys }
            await chkRejectKeep(`ltdt ${label}`, data, opt, ref.msg)
        }

    })

    it('ltdt: keys無效者不因data為空陣列而放行, 訊息同有資料時; 有效或未給者照常寫出只含BOM之檔', async function() {

        //spec: opt.keys無效者reject(沿用wsemi之訊息), 與有無資料無關; 空陣列本身為合法資料
        for (let keys of ['a', {}, 5, [null], ['', undefined]]) {
            let ref = ltdtkeysheads2mat([{ a: 1 }], keys, undefined, { returnWithStateAndMsg: true })
            assert.ok(ref.state === 'error' && typeof ref.msg === 'string', '前提: wsemi應判為無效')
            await chkRejectKeep(`空資料 keys=${JSON.stringify(keys)}`, [], { keys }, ref.msg)
        }
        for (let opt of [{}, { keys: null }, { keys: [] }, { keys: ['a'] }, { keys: ['a'], kphead: { a: 'A' } }]) {
            let r = await call([], opt)
            assert.ok(r.ok === true && r.v === 'finish', JSON.stringify(opt))
            assert.strict.equal(fs.readFileSync(r.fp, 'utf8'), BOM, JSON.stringify(opt))
        }

    })

    it('ltdt: data為空陣列時不讀kphead之內容, 照常寫出只含BOM之檔; keys無效者仍拒收', async function() {

        //spec: 空陣列為合法資料, 不輸出表頭, 故kphead內各鍵不讀取
        let nRead = 0
        let gen = (k) => Object.defineProperty({}, k, {
            enumerable: true,
            get() {
                nRead++
                throw new Error('kphead-secret')
            },
        })
        for (let [k, opt] of [['k', {}], ['k', { keys: [] }], ['a', { keys: ['a'] }]]) {
            for (let bom of [true, false]) {
                let r = await call([], { ...opt, kphead: gen(k), bom })
                assert.ok(r.ok === true && r.v === 'finish', `${k} ${JSON.stringify(opt)}: ${r.e}`)
                assert.strict.equal(fs.readFileSync(r.fp, 'utf8'), bom ? BOM : '')
            }
        }
        assert.strict.equal(nRead, 0)
        await chkRejectKeep('空資料而keys無效', [], { keys: 'a', kphead: gen('k') }, 'invalid keys: must be an array')

        //對照: 有資料時表頭取自kphead, 讀取拋錯即拒
        await chkRejectKeep('有資料', [{ a: 1 }], { kphead: gen('a') }, 'can not convert data to csv')
        assert.strict.equal(nRead, 1)

    })

    //失敗之原錯誤: 取列、取格(兩種mode), [標籤, data, mode, 預期訊息, 原錯誤文字]
    let readFails = () => {
        let boom = (o, k, msg) => Object.defineProperty(o, k, {
            enumerable: true,
            get() {
                throw new Error(msg)
            },
        })
        return [
            ['mat 取列', boom([['a']], 1, 'row-secret'), 'mat', 'invalid data: must be a readable array', 'row-secret'],
            ['ltdt 取列', boom([{ a: 1 }], 1, 'row-secret'), 'ltdt', 'invalid data: must be a readable array', 'row-secret'],
            ['mat 取格', [['a'], boom([], 0, 'cell-secret')], 'mat', 'can not convert data to csv', 'cell-secret'],
            ['ltdt 取欄值', [{ a: 1 }, boom({}, 'a', 'cell-secret')], 'ltdt', 'can not convert data to csv', 'cell-secret'],
        ]
    }

    it('取列拋錯與取格拋錯分報, 兩種mode之訊息相同', async function() {

        //spec: 讀取data之列時拋錯為must be a readable array, 取格值(欄值)拋錯為can not convert data to csv
        for (let [label, data, mode, msg] of readFails()) {
            await chkRejectKeep(label, data, { mode }, msg)
        }

    })

    it('取列、取格拋錯之原錯誤經funLog或logDetail輸出恰一次, 未要求時不輸出', async function() {

        //spec: 失敗之原錯誤僅於opt.funLog為函數或opt.logDetail為true時輸出
        let names = ['log', 'info', 'warn', 'error']
        for (let [label, , mode, msg, secret] of readFails()) {
            let orig = names.map((k) => console[k])
            let lines = []
            names.forEach((k) => {
                console[k] = (...args) => lines.push(args)
            })
            let seen = []
            let rs
            let nQuiet = 0
            try {
                let get = () => readFails().find((x) => x[0] === label)[1]
                rs = [await call(get(), { mode, funLog: (...args) => seen.push(args) })]
                rs.push(await call(get(), { mode }))
                nQuiet = lines.length
                rs.push(await call(get(), { mode, logDetail: true }))
            }
            finally {
                names.forEach((k, i) => {
                    console[k] = orig[i]
                })
            }
            for (let r of rs) {
                assert.ok(r.ok === false && r.e.message === msg, `${label}: ${r.e}`)
            }
            assert.strict.equal(nQuiet, 0, `${label}: 未要求時不寫console`)
            assert.strict.equal(seen.length, 1, `${label}: funLog恰一次`)
            assert.strict.equal(seen[0][0], 'w-data-csv writeCsv failed', label)
            assert.strict.equal(seen[0][2].message, secret, `${label}: 原錯誤`)
            assert.strict.equal(lines.length, 1, `${label}: logDetail恰一次`)
            assert.ok(lines[0][1].message === secret, `${label}: console之原錯誤`)
        }

    })

    it('資料無效而無原錯誤者不經診斷出口', async function() {

        let seen = []
        let funLog = (label) => seen.push(label)
        for (let [data, opt] of [['x', {}], [[1], { mode: 'mat' }], [[[]], { mode: 'mat' }], [[1], {}], [[{ a: 1 }], { keys: 'a' }]]) {
            let r = await call(data, { ...opt, funLog })
            assert.ok(r.ok === false)
        }
        assert.deepStrictEqual(seen, [])

    })

    it('列取值拋錯: 首批內者於開檔前reject(固定訊息, 不含原錯誤文字)且既有檔保留', async function() {

        let arm = { on: true }
        await chkRejectKeep('mat 首批列拋錯', [['ok'], boomRow(arm)], { mode: 'mat' }, 'can not convert data to csv')

    })

    it('列取值拋錯: 位於後批者亦於開檔前reject且既有檔保留', async function() {

        //spec: 全部列與格於開檔前讀取
        let arm = { on: true }
        await chkRejectKeep('mat 後批列拋錯', [['x'.repeat(1200000)], boomRow(arm), ['z']], { mode: 'mat' }, 'can not convert data to csv')

    })

    //failEncode, 使格值為mark(數值)者於編碼時拋錯(替身, 代替單批超過字串上限而拋RangeError之情形: 以真實資料重現須數百MB)
    let mark = 777.25
    let failEncode = async (fn, ...vals) => {
        let val = vals.length > 0 ? vals[0] : new RangeError('encode-secret')
        let orig = RegExp.prototype.test
        let nHit = 0
        RegExp.prototype.test = function(s) { // eslint-disable-line no-extend-native
            if (s === String(mark)) {
                nHit++
                throw val
            }
            return orig.call(this, s)
        }
        try {
            await fn()
        }
        finally {
            RegExp.prototype.test = orig // eslint-disable-line no-extend-native
        }
        assert.ok(nHit > 0, '前提: 編碼走到替身')
    }

    it('首批編碼拋錯: 開檔前reject, 原錯誤經診斷出口輸出一次', async function() {

        let seen = []
        await failEncode(async () => {
            await chkRejectKeep('首批編碼', [[mark], ['z']], { mode: 'mat', funLog: (label, safe, detail) => seen.push([label, safe.errType, detail.message]) }, 'can not convert data to csv')
        })
        assert.deepStrictEqual(seen, [['w-data-csv writeCsv failed', 'RangeError', 'encode-secret']])

    })

    it('編碼拋出非Error之值(字串、空字串、undefined等): 同樣以固定訊息reject, 原值經診斷出口輸出一次', async function() {

        //spec: 訊息為固定詞彙、不含原錯誤文字; 編碼失敗之原錯誤交opt.funLog
        for (let val of ['encode-secret', '', undefined, null, 0]) {
            let label = `拋出${typeof val} ${val}`
            let seen = []
            let opt = { mode: 'mat', funLog: (...args) => seen.push(args) }
            await failEncode(() => chkRejectKeep(`首批 ${label}`, [[mark], ['z']], opt, 'can not convert data to csv'), val)
            assert.deepStrictEqual(seen.map((v) => [v[0], v[2]]), [['w-data-csv writeCsv failed', val]], label)
        }

        //後批: 已開檔, 既有檔保留且暫存檔清除
        let big = 'x'.repeat(1200000)
        let seen = []
        let r
        await failEncode(async () => {
            r = await call([[big], [big], [mark], ['z']], { mode: 'mat', funLog: (...args) => seen.push(args) })
        }, 'encode-secret')
        assert.ok(r.ok === false && r.nOpen === 1, '前提: 後批才失敗')
        assert.strictEqual(r.e.message, 'can not convert data to csv')
        assert.deepStrictEqual(seen.map((v) => [v[0], v[2]]), [['w-data-csv writeCsv failed', 'encode-secret']])
        assert.strictEqual(fs.readFileSync(r.fp, 'utf8'), ORIG)
        assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), [])

    })

    it('後批編碼拋錯: reject(固定訊息)、既有檔原樣保留、無暫存檔殘留且不懸置, 原錯誤經診斷出口輸出一次', async function() {

        //spec: 寫入中途失敗時reject固定訊息, 目標檔維持原內容, 本次之暫存檔須刪除
        let big = 'x'.repeat(1200000)
        let fp = `${dir}/f${n++}.csv`
        fs.writeFileSync(fp, ORIG)
        let data = [[big], [big], [mark], ['z']]
        let seen = []
        let wsx = null
        let orig = fs.createWriteStream
        fs.createWriteStream = (...args) => {
            wsx = orig.apply(fs, args)
            return wsx
        }
        let r
        try {
            await failEncode(async () => {
                r = await wdc.writeCsv(fp, data, { mode: 'mat', funLog: (label, safe, detail) => seen.push([label, detail.message]) }).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e }))
            })
        }
        finally {
            fs.createWriteStream = orig
        }
        assert.ok(r.ok === false, '應reject')
        assert.ok(r.e instanceof Error && r.e.message === 'can not convert data to csv', `訊息不符: ${r.e}`)
        assert.deepStrictEqual(seen, [['w-data-csv writeCsv failed', 'encode-secret']])

        //回傳時串流已關閉(控制代碼已釋放), 且第1批已寫出過(確實走到寫入中途)
        assert.ok(wsx !== null && wsx.destroyed && wsx.closed, '前提: 已開檔且回傳前已關閉')
        assert.ok(wsx.writableEnded === false, '失敗時中止串流, 不照常收尾')
        assert.ok(wsx.bytesWritten > 1000000, `前提: 第1批已寫出, 實際${wsx.bytesWritten}`)
        assert.ok(fs.readFileSync(fp).equals(Buffer.from(ORIG)), '既有檔應原樣保留')
        assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), [], '不得遺留暫存檔')

    })

    it('讀取data時拋錯(列索引之getter): 開檔前以固定訊息reject且既有檔保留', async function() {

        //spec: 讀取data拋錯者不洩漏原錯誤文字, 以固定訊息reject, 不開檔
        let data = [['a']]
        Object.defineProperty(data, 1, {
            enumerable: true,
            get() {
                throw new Error('idx-boom-secret')
            },
        })
        await chkRejectKeep('mat 列索引getter拋錯', data, { mode: 'mat' }, 'invalid data: must be a readable array')

    })

    it('opt之keys取值拋錯: 不被誤報為data不可讀(固定訊息, 不含原錯誤文字)、不開檔且既有檔保留', async function() {

        //spec: keys決定輸出欄位, 讀不到即拒(不得靜默改取全部欄位); 訊息為固定詞彙, 'invalid data: must be a readable array'僅指data之讀取失敗
        let opt = {}
        Object.defineProperty(opt, 'keys', {
            enumerable: true,
            get() {
                throw new Error('opt-boom')
            },
        })
        let r = await call([{ a: 1 }], opt)
        assert.ok(r.ok === false, '應reject')
        assert.ok(r.e instanceof Error && r.e.message === 'invalid opt.keys: must be an array', `訊息不符: ${r.e}`)
        assert.ok(!r.e.message.includes('opt-boom'), '不得含原錯誤文字')
        assert.ok(r.nOpen === 0, '不得開檔')
        assert.ok(fs.readFileSync(r.fp).equals(Buffer.from(ORIG)), '既有檔應原樣保留')

    })

    it('opt之kphead取值拋錯: 固定訊息指出kphead、不開檔且既有檔保留', async function() {

        let opt = {
            get kphead() {
                throw new Error('opt-boom')
            },
        }
        await chkRejectKeep('kphead getter拋錯', [{ a: 1 }], opt, 'invalid opt.kphead: must be an object')

    })

    it('無效data不建立檔案(目標不存在時)', async function() {

        let fp = `${dir}/f${n++}.csv`
        let r1 = await wdc.writeCsv(fp, undefined, { mode: 'mat' }).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e }))
        assert.ok(r1.ok === false)
        assert.ok(!fs.existsSync(fp), 'mat無效data不應建立檔案')
        let r2 = await wdc.writeCsv(fp, 'abc').then((v) => ({ ok: true, v }), (e) => ({ ok: false, e }))
        assert.ok(r2.ok === false)
        assert.ok(!fs.existsSync(fp), 'ltdt無效data不應建立檔案')

    })

    it('空陣列為合法資料: 兩種mode皆resolve finish, 檔內只含BOM(bom:false為空)', async function() {

        for (let opt of [undefined, { mode: 'mat' }]) {
            let r = await call([], opt)
            assert.ok(r.ok === true && r.v === 'finish', `空陣列應resolve finish, opt=${JSON.stringify(opt)}`)
            assert.strict.equal(fs.readFileSync(r.fp, 'utf8'), BOM)

            let r2 = await call([], { ...opt, bom: false })
            assert.ok(r2.ok === true && r2.v === 'finish')
            assert.strict.equal(fs.readFileSync(r2.fp).length, 0)
        }

    })

    it('有效data正常覆寫既有檔', async function() {

        let r = await call([['a'], ['b']], { mode: 'mat' })
        assert.ok(r.ok === true && r.v === 'finish')
        assert.strict.equal(fs.readFileSync(r.fp, 'utf8'), BOM + '"a"\r\n"b"\r\n')

        let r2 = await call([{ k: 1 }])
        assert.ok(r2.ok === true && r2.v === 'finish')
        assert.strict.equal(fs.readFileSync(r2.fp, 'utf8'), BOM + '"k"\r\n1\r\n')

    })

})
