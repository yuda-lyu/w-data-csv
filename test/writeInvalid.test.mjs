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

    it('列取值拋錯: 首批內者於開檔前reject(固定訊息, 不含原錯誤文字)且既有檔保留', async function() {

        let arm = { on: true }
        await chkRejectKeep('mat 首批列拋錯', [['ok'], boomRow(arm)], { mode: 'mat' }, 'can not convert data to csv')

    })

    it('列取值拋錯: 後批內者reject(固定訊息)、既有檔原樣保留、無暫存檔殘留且不懸置', async function() {

        //spec: 寫入中途失敗時reject固定訊息, 目標檔維持原內容, 本次之暫存檔須刪除
        let big = 'x'.repeat(1200000)
        let arm = { on: true }
        let fp = `${dir}/f${n++}.csv`
        fs.writeFileSync(fp, ORIG)
        let data = [[big], [big], boomRow(arm), ['z']]
        let wsx = null
        let orig = fs.createWriteStream
        fs.createWriteStream = (...args) => {
            wsx = orig.apply(fs, args)
            return wsx
        }
        let r
        try {
            r = await wdc.writeCsv(fp, data, { mode: 'mat' }).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e }))
        }
        finally {
            fs.createWriteStream = orig
        }
        assert.ok(r.ok === false, '應reject')
        assert.ok(r.e instanceof Error && r.e.message === 'can not convert data to csv', `訊息不符: ${r.e}`)
        assert.ok(!String(r.e).includes('boom-secret-value'), '訊息不得含原錯誤文字')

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
