import assert from 'assert'
import fs from 'fs'
import util from 'util'
import { Readable } from 'stream'
import csvParse from 'csv-parser'
import wdc from '../src/WDataCsv.mjs'


//選項讀取與型別、失敗之回報形式(固定訊息之Error、不寫console、診斷出口)
describe('optTypes', function() {

    let dir = './test/_tmp/optTypes'
    let BOM = '﻿'

    before(function() {
        fs.rmSync(dir, { recursive: true, force: true })
        fs.mkdirSync(dir, { recursive: true })
    })

    after(function() {
        fs.rmSync(dir, { recursive: true, force: true })
    })

    let settle = (p) => p.then((v) => ({ ok: true, v }), (e) => ({ ok: false, e }))

    let chkFail = async (p, message, label = '') => {
        let r = await settle(p)
        assert.ok(r.ok === false, `${label}: 應reject, 實際resolve ${JSON.stringify(r.v)}`)
        assert.ok(r.e instanceof Error, `${label}: reject值應為Error`)
        assert.strictEqual(r.e.message, message, label)
        return r.e
    }

    //捕捉console之任何輸出
    let captureConsole = async (fn) => {
        let names = ['log', 'info', 'warn', 'error', 'debug', 'trace']
        let orig = {}
        let calls = []
        for (let k of names) {
            orig[k] = console[k]
            console[k] = (...args) => calls.push([k, args])
        }
        try {
            await fn()
        }
        finally {
            for (let k of names) {
                console[k] = orig[k]
            }
        }
        return calls
    }

    //各鍵之[鍵, 輸入, 有效值組([值, 期望結果]), 型別不合值組, 錯誤之種類描述]
    let up = ({ header }) => header.toUpperCase()
    let bang = ({ value }) => `${value}!`
    let table = [
        ['headers', 'a,b\n1,2\n', [[false, [{ 0: 'a', 1: 'b' }, { 0: '1', 1: '2' }]], [['x', 'y'], [{ x: 'a', y: 'b' }, { x: '1', y: '2' }]], [['x', null], [{ x: 'a' }, { x: '1' }]], [['x', undefined], [{ x: 'a', _1: 'b' }, { x: '1', _1: '2' }]], [[7, 'y'], [{ 7: 'a', y: 'b' }, { 7: '1', y: '2' }]], [true, [{ a: '1', b: '2' }]]], ['a,b', 1, {}, [true], [{}], [['x']], [Symbol('s')]], 'false or an array of column names'],
        ['skipLines', 'zz\na,b\n1,2\n', [[1, [{ a: '1', b: '2' }]], ['1', [{ a: '1', b: '2' }]], [0, [{ zz: 'a', _1: 'b' }, { zz: '1', _1: '2' }]]], [-1, 1.5, 'x', true, NaN, Infinity, {}, ''], 'a non-negative integer'],
        ['skipComments', '#c\na,b\n1,2\n', [[true, [{ a: '1', b: '2' }]], ['#', [{ a: '1', b: '2' }]]], [1, '', 'ab', {}, []], 'a boolean or a single character'],
        ['separator', 'a;b\n1;2\n', [[';', [{ a: '1', b: '2' }]]], ['', ';;', '；', 1, Buffer.from(';'), {}], 'a single-byte character'],
        ['quote', `a,b\n'1,x',2\n`, [[`'`, [{ a: '1,x', b: '2' }]], ['', [{ a: `'1`, b: `x'`, _2: '2' }]]], [`''`, 'é', 1, false, {}], `a single-byte character or ''`],
        ['escape', 'a,b\n"x\\"y",2\n', [['\\', [{ a: 'x"y', b: '2' }]]], [true, '\\\\', 1, 0, NaN, 'é', {}], `a single-byte character, '' or false`],
        ['newline', 'a,b;1,2;', [[';', [{ a: '1', b: '2' }]]], ['', '\r\n', 1, {}], 'a single-byte character'],
        ['strict', 'a,b\n1\n', [[false, [{ a: '1' }]]], [1, 'true', 0, {}], 'a boolean'],
        ['mapHeaders', 'a,b\n1,2\n', [[up, [{ A: '1', B: '2' }]]], ['x', 1, {}, []], 'a function'],
        ['mapValues', 'a,b\n1,2\n', [[bang, [{ a: '1!', b: '2!' }]]], ['x', 1, {}, []], 'a function'],
        ['maxRowBytes', 'a,b\n1,2\n', [[100, [{ a: '1', b: '2' }]], ['100', [{ a: '1', b: '2' }]]], [0, -1, 1.5, Infinity, 'x', '', {}], 'a positive integer'],
    ]

    for (let [k, inp, valids, bads, desc] of table) {

        describe(`opt.${k}`, function() {

            let base
            before(async function() {
                base = await settle(wdc.parseCsv(inp))
            })

            it('有效值生效', async function() {
                for (let [v, exp] of valids) {
                    let r = await wdc.parseCsv(inp, { [k]: v })
                    assert.deepStrictEqual(r, exp, `${k}=${String(v)}`)
                }
            })

            it('undefined與null視為未給, 維持csv-parser之預設', async function() {
                for (let v of [undefined, null]) {
                    let r = await settle(wdc.parseCsv(inp, { [k]: v }))
                    assert.deepStrictEqual(r.v, base.v, `${k}=${String(v)}`)
                    assert.strictEqual(r.ok, base.ok)
                }
            })

            it('型別不合即reject固定訊息(不含傳入之值)', async function() {
                for (let v of bads) {
                    await chkFail(wdc.parseCsv(inp, { [k]: v }), `invalid opt.${k}: must be ${desc}`, `${k}=${util.inspect(v)}`)
                }
            })

            it('Object.prototype之繼承鍵不被讀取', async function() {
                //污染值: 一者若被讀到即reject(型別不合), 一者若被讀到即改變結果
                //headers另以函式代之: csv-parser會emit('headers'), Node之事件表繼承Object.prototype, 非函式值會在套件外部拋錯
                let vs = k === 'headers' ? [() => {}] : [bads[0], valids[0][0]]
                for (let v of vs) {
                    Object.prototype[k] = v // eslint-disable-line no-extend-native
                    let r
                    try {
                        r = await settle(wdc.parseCsv(inp, {}))
                    }
                    finally {
                        delete Object.prototype[k]
                    }
                    assert.deepStrictEqual(r.v, base.v, `${k}=${util.inspect(v)}`)
                    assert.strictEqual(r.ok, base.ok, `${k}=${util.inspect(v)}`)
                }
            })

            it('自訂原型上之鍵: opt非一般物件即reject', async function() {
                let opt = Object.create({ [k]: valids[0][0] })
                await chkFail(wdc.parseCsv(inp, opt), 'invalid opt: must be a readable object', k)
            })

            it('讀取拋錯之存取器視為未給', async function() {
                let opt = {}
                Object.defineProperty(opt, k, {
                    enumerable: true,
                    get() {
                        throw new Error('getter-secret')
                    },
                })
                let r = await settle(wdc.parseCsv(inp, opt))
                assert.deepStrictEqual(r.v, base.v)
                assert.strictEqual(r.ok, base.ok)
            })

        })

    }

    it('單一位元組之界線: 0x7f之字元可用, 0x80起不收', async function() {
        //spec: separator、quote、escape、newline為單一位元組之單字元字串
        let c7f = String.fromCharCode(0x7f)
        let c80 = String.fromCharCode(0x80)
        assert.deepStrictEqual(await wdc.parseCsv(`a${c7f}b\n1${c7f}2\n`, { separator: c7f }), [{ a: '1', b: '2' }])
        let kps = [
            ['separator', 'a single-byte character'],
            ['quote', `a single-byte character or ''`],
            ['escape', `a single-byte character, '' or false`],
            ['newline', 'a single-byte character'],
        ]
        for (let [k, desc] of kps) {
            await chkFail(wdc.parseCsv('a\n1\n', { [k]: c80 }), `invalid opt.${k}: must be ${desc}`, k)
        }
    })

    it('headers陣列依原長度複製, strict下欄數相符者可解析', async function() {
        assert.deepStrictEqual(await wdc.parseCsv('1,2\n', { headers: ['x', 'y'], strict: true }), [{ x: '1', y: '2' }])
    })

    it('escape給空字串或false同未給(逃逸字元同quote)', async function() {
        let inp = 'a,b\n"x""y",2\n'
        let exp = [{ a: 'x"y', b: '2' }]
        for (let v of ['', false, undefined]) {
            assert.deepStrictEqual(await wdc.parseCsv(inp, { escape: v }), exp, `escape=${String(v)}`)
        }
    })

    it('quote給空字串關閉引號處理', async function() {
        let r = await wdc.parseCsv('a,b\n"1,2"\n', { quote: '' })
        assert.deepStrictEqual(r, [{ a: '"1', b: '2"' }])
    })

    it('strict給true時欄數不符即reject', async function() {
        await chkFail(wdc.parseCsv('a,b\n1\n', { strict: true }), 'Row length does not match headers')
    })

    it('maxRowBytes超出即reject', async function() {
        await chkFail(wdc.parseCsv('a,b\n1,2\n', { maxRowBytes: 2 }), 'Row exceeds the maximum size')
    })

    it('skipComments給false不忽略任何列', async function() {
        let r = await wdc.parseCsv('#c\n1\n', { skipComments: false })
        assert.deepStrictEqual(r, [{ '#c': '1' }])
    })

    it('headers之空位以_i為欄名, 不取原型上之同名索引', async function() {
        //spec: 元素undefined以_i為欄名; 只讀自有屬性
        let hs = ['x', 'b']
        delete hs[0]
        Object.prototype[0] = 'POLLUTED' // eslint-disable-line no-extend-native
        let r
        try {
            r = await wdc.parseCsv('1,2\n', { headers: hs })
        }
        finally {
            delete Object.prototype[0]
        }
        assert.deepStrictEqual(r, [{ _0: '1', b: '2' }])
    })

    it('mat模式仍檢測headers之型別', async function() {
        //spec: 給了而型別不合者reject, 與mode無關
        await chkFail(wdc.parseCsv('a\n1\n', { mode: 'mat', headers: 'a' }), 'invalid opt.headers: must be false or an array of column names')
    })

    it('headers陣列於檢查後被改變, 不影響已通過檢查之複本', async function() {
        let hs = ['x', 'y']
        let p = wdc.parseCsv('1,2\n', { headers: hs })
        hs[0] = {} //呼叫返回後才改
        assert.deepStrictEqual(await p, [{ x: '1', y: '2' }])
    })

    it('mode非預期值(含繼承鍵)一律取ltdt', async function() {
        for (let v of ['x', 1, null, undefined, 'MAT']) {
            assert.deepStrictEqual(await wdc.parseCsv('a\n1\n', { mode: v }), [{ a: '1' }], `mode=${String(v)}`)
        }
        Object.prototype.mode = 'mat' // eslint-disable-line no-extend-native
        let r
        try {
            r = await wdc.parseCsv('a\n1\n', {})
        }
        finally {
            delete Object.prototype.mode
        }
        assert.deepStrictEqual(r, [{ a: '1' }])
        assert.deepStrictEqual(await wdc.parseCsv('a\n1\n', { mode: 'mat' }), [['a'], ['1']])
    })

    it('opt為null視同未給, 非一般物件一律reject', async function() {
        assert.deepStrictEqual(await wdc.parseCsv('a\n1\n', null), [{ a: '1' }])
        let fp = `${dir}/optNull.csv`
        assert.strictEqual(await wdc.writeCsv(fp, [], null), 'finish')
        class C {}
        let revoked = Proxy.revocable({}, {})
        revoked.revoke()
        for (let [label, opt] of [['array', []], ['string', 'x'], ['number', 5], ['class', new C()], ['revoked', revoked.proxy]]) {
            await chkFail(wdc.parseCsv('a\n1\n', opt), 'invalid opt: must be a readable object', label)
            await chkFail(wdc.readCsv(fp, opt), 'invalid opt: must be a readable object', label)
            await chkFail(wdc.writeCsv(fp, [], opt), 'invalid opt: must be a readable object', label)
        }
    })

    it('writeCsv之bom只收布林, 其餘(含null、0、字串與繼承鍵)取預設true', async function() {
        let fp = `${dir}/bom.csv`
        let read = () => fs.readFileSync(fp, 'utf8')
        for (let v of [undefined, null, 0, 1, '', 'false', {}]) {
            await wdc.writeCsv(fp, [['a']], { mode: 'mat', bom: v })
            assert.strictEqual(read(), BOM + '"a"\r\n', `bom=${String(v)}`)
        }
        await wdc.writeCsv(fp, [['a']], { mode: 'mat', bom: false })
        assert.strictEqual(read(), '"a"\r\n')
        await wdc.writeCsv(fp, [['a']], { mode: 'mat', bom: true })
        assert.strictEqual(read(), BOM + '"a"\r\n')
        Object.prototype.bom = false // eslint-disable-line no-extend-native
        try {
            await wdc.writeCsv(fp, [['a']], { mode: 'mat' })
        }
        finally {
            delete Object.prototype.bom
        }
        assert.strictEqual(read(), BOM + '"a"\r\n', '繼承鍵不被讀取')
    })

    it('writeCsv之mode非預期值取ltdt', async function() {
        let fp = `${dir}/mode.csv`
        await wdc.writeCsv(fp, [{ a: 1 }], { mode: 'x' })
        assert.strictEqual(fs.readFileSync(fp, 'utf8'), BOM + '"a"\r\n1\r\n')
    })

    //三個函數之失敗路徑, 回傳[標籤, 執行函式, 預期訊息]
    let failures = () => {
        let fpOk = `${dir}/ok.csv`
        fs.writeFileSync(fpOk, 'a,b\n1,2\n')
        let fpAfile = `${dir}/afile`
        fs.writeFileSync(fpAfile, 'x')
        let getterRow = ['x']
        Object.defineProperty(getterRow, 0, {
            get() {
                throw new Error('getter-secret')
            },
        })
        let boom = () => {
            throw new Error('boom-secret')
        }
        let badRow = {
            get a() {
                throw new Error('getter-secret')
            },
        }
        let badKeys = {
            get keys() {
                throw new Error('keys-secret')
            },
        }
        return [
            ['parse 空inp', () => wdc.parseCsv(''), 'invalid inp: must be a non-empty string'],
            ['parse 非字串inp', () => wdc.parseCsv(123), 'invalid inp: must be a non-empty string'],
            ['parse opt鍵', () => wdc.parseCsv('a\n1', { separator: 'ab' }), 'invalid opt.separator: must be a single-byte character'],
            ['parse opt非物件', () => wdc.parseCsv('a\n1', 'x'), 'invalid opt: must be a readable object'],
            ['parse strict', () => wdc.parseCsv('a,b\n1', { strict: true }), 'Row length does not match headers'],
            ['parse maxRowBytes', () => wdc.parseCsv('a\n12345', { maxRowBytes: 2 }), 'Row exceeds the maximum size'],
            ['parse mapValues拋錯', () => wdc.parseCsv('a\n1', { mapValues: boom }), 'can not parse csv'],
            ['parse mapHeaders拋錯', () => wdc.parseCsv('a\n1', { mapHeaders: boom }), 'can not parse csv'],
            ['read 非字串fp', () => wdc.readCsv(5), 'invalid fp: must be a non-empty string'],
            ['read 含NUL', () => wdc.readCsv('a\0secret'), 'invalid fp: must not contain a NUL character'],
            ['read 不存在', () => wdc.readCsv(`${dir}/secret-none.csv`), 'invalid fp: must be an existing file'],
            ['read 資料夾', () => wdc.readCsv(dir), 'invalid fp: must be an existing file'],
            ['read opt鍵', () => wdc.readCsv(fpOk, { newline: '\r\n' }), 'invalid opt.newline: must be a single-byte character'],
            ['read 解析', () => wdc.readCsv(fpOk, { mapValues: boom }), 'can not parse csv'],
            ['write fp', () => wdc.writeCsv(5, []), 'invalid fp: must be a non-empty string'],
            ['write fp資料夾', () => wdc.writeCsv(dir, []), 'invalid fp: must be a file or not exist'],
            ['write data', () => wdc.writeCsv(fpOk, 'x'), 'invalid data: must be an array'],
            ['write mat列', () => wdc.writeCsv(fpOk, [1], { mode: 'mat' }), 'invalid data[0]: must be an array'],
            ['write 單一空列', () => wdc.writeCsv(fpOk, [[]], { mode: 'mat' }), 'invalid data: must be an array of non-empty rows'],
            ['write ltdt列', () => wdc.writeCsv(fpOk, [1]), 'invalid ltdt[0]: must be an object'],
            ['write data取值拋錯', () => wdc.writeCsv(fpOk, [badRow]), 'can not convert data to csv'],
            ['write 首批取值拋錯', () => wdc.writeCsv(fpOk, [getterRow], { mode: 'mat' }), 'can not convert data to csv'],
            ['write 後批取值拋錯', () => wdc.writeCsv(fpOk, [['y'.repeat(1200000)], getterRow, ['z']], { mode: 'mat' }), 'can not convert data to csv'],
            ['write keys拋錯', () => wdc.writeCsv(fpOk, [{ a: 1 }], badKeys), 'invalid opt.keys: must be an array'],
            ['write 上層不存在', () => wdc.writeCsv(`${dir}/secret-none/t.csv`, [['a']], { mode: 'mat' }), 'can not write file'],
            ['write 上層為檔', () => wdc.writeCsv(`${fpAfile}/t.csv`, [['a']], { mode: 'mat' }), 'invalid fp: must be under a folder'],
        ]
    }

    it('三個函數之失敗路徑皆reject固定訊息之Error, 主控台0行', async function() {
        let list = failures()
        let calls = await captureConsole(async () => {
            for (let [label, fn, msg] of list) {
                let e = await chkFail(fn(), msg, label)
                assert.ok(!e.message.includes('secret'), `${label}: 不含輸入值或原錯誤文字`)
                assert.ok(!e.message.includes(dir), `${label}: 不含路徑`)
            }
        })
        assert.deepStrictEqual(calls, [])
    })

    it('解析、讀取、寫入之失敗皆不寫console(只看主控台, 不看reject值)', async function() {
        let fp = `${dir}/quiet.csv`
        fs.writeFileSync(fp, 'a,b\n1\n')
        let boom = () => {
            throw new Error('boom')
        }
        let calls = await captureConsole(async () => {
            await settle(wdc.parseCsv('a,b\n1', { strict: true }))
            await settle(wdc.readCsv(fp, { mapValues: boom }))
            await settle(wdc.writeCsv(`${dir}/quiet-none/t.csv`, [['a']], { mode: 'mat' }))
            await settle(wdc.writeCsv(dir, [['a']], { mode: 'mat' }))
        })
        assert.deepStrictEqual(calls.map((c) => c[0]), [])
    })

    //stubReadStream, 暫換fs.createReadStream為以err失敗之串流
    let stubReadStream = async (err, fn) => {
        let orig = fs.createReadStream
        fs.createReadStream = () => new Readable({
            read() {
                this.destroy(err)
            },
        })
        try {
            await fn()
        }
        finally {
            fs.createReadStream = orig
        }
    }

    it('來源串流錯誤: can not read file並保留code, 主控台0行', async function() {
        let fp = `${dir}/rs.csv`
        fs.writeFileSync(fp, 'a\n1\n')
        let calls = await captureConsole(async () => {
            await stubReadStream(Object.assign(new Error('secret-io'), { code: 'EIO' }), async () => {
                let e = await chkFail(wdc.readCsv(fp), 'can not read file')
                assert.strictEqual(e.code, 'EIO')
            })
        })
        assert.deepStrictEqual(calls, [])
    })

    it('來源串流錯誤無合規code者不帶code', async function() {
        let fp = `${dir}/rs2.csv`
        fs.writeFileSync(fp, 'a\n1\n')
        for (let code of [undefined, 'not a code', 123, 'eio']) {
            await stubReadStream(Object.assign(new Error('x'), { code }), async () => {
                let e = await chkFail(wdc.readCsv(fp), 'can not read file', String(code))
                assert.strictEqual(e.code, undefined, String(code))
            })
        }
    })

    it('改名之錯誤其code讀取即拋錯: 不重試, reject且不帶code, 暫存檔清除', async function() {
        let fp = `${dir}/hostileCode.csv`
        let err = {}
        Object.defineProperty(err, 'code', {
            get() {
                throw new Error('code-secret')
            },
        })
        let orig = fs.promises.rename
        let n = 0
        fs.promises.rename = () => {
            n++
            return Promise.reject(err)
        }
        let e
        try {
            e = await chkFail(wdc.writeCsv(fp, [['a']], { mode: 'mat' }), 'can not replace target file')
        }
        finally {
            fs.promises.rename = orig
        }
        assert.ok(!('code' in e), '讀不到原錯誤碼者不帶code屬性')
        assert.strictEqual(n, 1)
        assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => f.startsWith('hostileCode')), [])
    })

    it('回呼所拋錯誤之message為非固定訊息或讀取拋錯: 一律can not parse csv', async function() {
        //message取值拋錯者須為一般物件: Error實例會在Node串流內部組stack時先行拋錯, 與本套件無關
        let bad = {}
        Object.defineProperty(bad, 'message', {
            get() {
                throw new Error('msg-secret')
            },
        })
        for (let err of [bad, 'str-secret', null]) {
            await chkFail(wdc.parseCsv('a\n1', {
                mapValues: () => {
                    throw err
                },
            }), 'can not parse csv')
        }
    })

    it('回呼拋出假值亦reject(含末列無換行、只有標頭列), 不懸置', async function() {
        for (let val of [null, undefined, 0, '', false]) {
            let boom = () => {
                throw val
            }
            for (let inp of ['a\n1', 'a\n1\n', 'a']) {
                let label = `${util.inspect(val)} ${JSON.stringify(inp)}`
                let seen = []
                let funLog = (text, safe, detail) => seen.push(detail.message)
                await chkFail(wdc.parseCsv(inp, inp === 'a' ? { mapHeaders: boom, funLog } : { mapValues: boom, funLog }), 'can not parse csv', label)
                assert.deepStrictEqual(seen, ['callback threw a falsy value'], label)
            }
        }
    })

    it('回呼所拋錯誤之文字與csv-parser固定訊息相同: 仍為can not parse csv, 原錯誤經診斷出口', async function() {
        //spec: mapHeaders、mapValues所拋之錯誤以can not parse csv reject; csv-parser自身之兩句固定訊息原樣沿用
        for (let msg of ['Row length does not match headers', 'Row exceeds the maximum size']) {
            for (let k of ['mapHeaders', 'mapValues']) {
                let err = Object.assign(new RangeError(msg), { code: 'EFOO' })
                let seen = []
                let opt = {
                    [k]: () => {
                        throw err
                    },
                    funLog: (label, safe, detail) => seen.push(detail.message),
                }
                let e = await chkFail(wdc.parseCsv('a\n1\n', opt), 'can not parse csv', `parse ${k} ${msg}`)
                assert.strictEqual(e.code, 'EFOO')
                let fp = `${dir}/sameMsg.csv`
                fs.writeFileSync(fp, 'a\n1\n')
                await chkFail(wdc.readCsv(fp, opt), 'can not parse csv', `read ${k} ${msg}`)
                assert.deepStrictEqual(seen, [msg, msg])
            }
        }
    })

    it('同一次解析中回呼拋錯多次: 首個錯誤之文字與固定訊息相同, 仍為can not parse csv', async function() {
        //spec: 回呼所拋之錯誤一律can not parse csv, 不論拋幾次
        //csv-parser 3.2.1於回呼拋錯後不再呼叫回呼, 故以替身使其解析完下一列才拋出首個錯誤
        let proto = Object.getPrototypeOf(csvParse())
        let orig = proto.parseLine
        for (let msg of ['Row length does not match headers', 'Row exceeds the maximum size']) {
            let first = null
            proto.parseLine = function(...args) {
                try {
                    return orig.apply(this, args)
                }
                catch (err) {
                    if (first !== null) {
                        throw first
                    }
                    first = err
                }
            }
            let n = 0
            try {
                await chkFail(wdc.parseCsv('a\n1\n2\n', {
                    mapValues: () => {
                        n++
                        throw new Error(n === 1 ? msg : 'other')
                    },
                }), 'can not parse csv', msg)
            }
            finally {
                proto.parseLine = orig
            }
            assert.strictEqual(n, 2, '前提: 回呼拋錯2次')
            assert.strictEqual(first.message, msg)
        }
    })

    it('欄數不符之後回呼才拋錯: 仍回報先發生之欄數不符', async function() {
        //spec: csv-parser自身之固定訊息原樣沿用; 其發出錯誤後仍會解析同一段之後續各列
        let opt = {
            strict: true,
            mapValues: ({ value }) => {
                if (value === 'boom') {
                    throw new Error('boom')
                }
                return value
            },
        }
        await chkFail(wdc.parseCsv('a,b\n1\nboom,2\n', opt), 'Row length does not match headers')
    })

    it('回呼回傳Promise: 以can not parse csv reject, 其拒絕不成為unhandledRejection', async function() {
        //spec: mapHeaders、mapValues須同步回傳, 回傳Promise者reject(csv-parser同步取用, Promise會成為格值或使整欄被丟棄)
        let unhandled = []
        let on = (err) => unhandled.push(err)
        process.on('unhandledRejection', on)
        try {
            let fp = `${dir}/pm.csv`
            fs.writeFileSync(fp, 'a\n1\n')
            let fns = {
                resolved: async ({ value, header }) => value || header,
                rejected: async () => {
                    throw new Error('async-boom')
                },
            }
            for (let k of ['mapHeaders', 'mapValues']) {
                for (let kind of Object.keys(fns)) {
                    let seen = []
                    let opt = { [k]: fns[kind], funLog: (label, safe, detail) => seen.push(detail.message) }
                    await chkFail(wdc.parseCsv('a\n1\n', opt), 'can not parse csv', `parse ${k} ${kind}`)
                    await chkFail(wdc.readCsv(fp, opt), 'can not parse csv', `read ${k} ${kind}`)
                    assert.deepStrictEqual(seen, Array(2).fill('callback returned a Promise, it must return the value synchronously'), `${k} ${kind}`)
                }
            }
            //未處理之拒絕於微任務佇列清空後才通報
            await new Promise((resolve) => setTimeout(resolve, 20))
        }
        finally {
            process.off('unhandledRejection', on)
        }
        assert.deepStrictEqual(unhandled.map((err) => err.message), [])
    })

    it('回呼回傳非字串之一般值(數值、物件、null)照舊成為格值', async function() {
        let d = new Date(0)
        for (let v of [5, null, undefined, d, ['x'], { then: 1 }]) {
            let r = await wdc.parseCsv('a\n1\n', { mapValues: () => v })
            assert.ok(r.length === 1 && Object.keys(r[0]).length === 1 && r[0].a === v, util.inspect(v))
        }
    })

    it('回呼之引數與回傳值照csv-parser之呼叫傳遞', async function() {
        let got = []
        let r = await wdc.parseCsv('a\n1\n', {
            mapValues: (arg) => {
                got.push(arg)
                return `v-${arg.value}`
            },
            mapHeaders: (arg) => {
                got.push(arg)
                return `h-${arg.header}`
            },
        })
        assert.deepStrictEqual(got, [{ header: 'a', index: 0 }, { header: 'h-a', index: 0, value: '1' }])
        assert.deepStrictEqual(r, [{ 'h-a': 'v-1' }])
    })

    it('大檔(讀取尚未結束)之解析失敗仍回解析訊息, 不誤報為讀取失敗', async function() {
        //spec: 讀取失敗與解析失敗分別回報; pipeline失敗時來源stream亦會發error
        let fp = `${dir}/big.csv`
        fs.writeFileSync(fp, 'a\n' + '1\n'.repeat(200000))
        let n = 0
        let boomAt10 = ({ value }) => {
            if (++n === 10) {
                throw new Error('boom')
            }
            return value
        }
        await chkFail(wdc.readCsv(fp, { mapValues: boomAt10 }), 'can not parse csv')
        await chkFail(wdc.readCsv(fp, { headers: ['x', 'y'], strict: true }), 'Row length does not match headers')
        await chkFail(wdc.readCsv(fp, { maxRowBytes: 1 }), 'Row exceeds the maximum size')
    })

    it('funLog收到原錯誤: 解析、讀取、寫入各一, 不寫console', async function() {
        let fp = `${dir}/diag.csv`
        fs.writeFileSync(fp, 'a\n1\n')
        let seen = []
        let funLog = (label, safe, detail) => seen.push([label, detail && detail.message])
        let boom = () => {
            throw new Error('boom in mapper')
        }
        let calls = await captureConsole(async () => {
            await chkFail(wdc.parseCsv('a\n1', { mapValues: boom, funLog }), 'can not parse csv')
            await chkFail(wdc.readCsv(fp, { mapValues: boom, funLog }), 'can not parse csv')
            await stubReadStream(Object.assign(new Error('disk gone'), { code: 'EIO' }), async () => {
                await chkFail(wdc.readCsv(fp, { funLog }), 'can not read file')
            })
            await chkFail(wdc.writeCsv(`${dir}/none/t.csv`, [['a']], { mode: 'mat', funLog }), 'can not write file')
        })
        assert.deepStrictEqual(calls, [])
        assert.deepStrictEqual(seen.map((s) => s[0]), [
            'w-data-csv parseCsv failed',
            'w-data-csv readCsv failed',
            'w-data-csv readCsv failed',
            'w-data-csv writeCsv failed',
        ])
        assert.strictEqual(seen[0][1], 'boom in mapper')
        assert.strictEqual(seen[2][1], 'disk gone')
        assert.ok(typeof seen[3][1] === 'string' && seen[3][1].includes('ENOENT'), `寫入之原錯誤: ${seen[3][1]}`)
    })

    it('logDetail為true時於console輸出原錯誤, 其他值不輸出', async function() {
        let boom = () => {
            throw new Error('boom in mapper')
        }
        let calls = await captureConsole(async () => {
            await chkFail(wdc.parseCsv('a\n1', { mapValues: boom, logDetail: true }), 'can not parse csv')
        })
        assert.ok(calls.length > 0, '要求時須輸出')
        for (let v of [1, 'true', false, null]) {
            let cs = await captureConsole(async () => {
                await chkFail(wdc.parseCsv('a\n1', { mapValues: boom, logDetail: v }), 'can not parse csv')
            })
            assert.deepStrictEqual(cs, [], `logDetail=${String(v)}`)
        }
    })

    it('診斷出口收到原錯誤之摘要與細節, 回呼所拋之系統錯誤碼保留於code', async function() {
        let seen = []
        let funLog = (label, safe, detail) => seen.push({ safe, detail })
        let e = await chkFail(wdc.parseCsv('a\n1', {
            mapValues: () => {
                throw Object.assign(new TypeError('boom-x'), { code: 'EFOO' })
            },
            funLog,
        }), 'can not parse csv')
        assert.strictEqual(e.code, 'EFOO')
        assert.strictEqual(seen[0].safe.errType, 'TypeError')
        assert.strictEqual(seen[0].detail.code, 'EFOO')
        let val = null
        await chkFail(wdc.parseCsv('a\n1', {
            mapValues: () => {
                throw val
            },
            funLog,
        }), 'can not parse csv')
        assert.strictEqual(seen[1].detail.message, 'callback threw a falsy value')
    })

    //diagCases, 三個函數各一失敗之呼叫
    let diagCases = () => {
        let fp = `${dir}/diagSnap.csv`
        fs.writeFileSync(fp, 'a,b\n1\n')
        return [
            ['parseCsv', (opt) => wdc.parseCsv('a,b\n1\n', Object.assign(opt, { strict: true }))],
            ['readCsv', (opt) => wdc.readCsv(fp, Object.assign(opt, { strict: true }))],
            ['writeCsv 開檔', (opt) => wdc.writeCsv(`${dir}/diagSnap-none/t.csv`, [{ a: 1 }], opt)],
        ]
    }

    it('funLog與logDetail只讀自有屬性: 繼承鍵不使診斷輸出', async function() {
        //spec: opt只讀其自有屬性, 未要求時不寫console
        for (let [label, run] of diagCases()) {
            let seen = []
            Object.prototype.funLog = () => seen.push('funLog') // eslint-disable-line no-extend-native
            Object.prototype.logDetail = true // eslint-disable-line no-extend-native
            let calls
            try {
                calls = await captureConsole(async () => {
                    await settle(run({}))
                })
            }
            finally {
                delete Object.prototype.funLog
                delete Object.prototype.logDetail
            }
            assert.deepStrictEqual(seen, [], `${label}: 繼承之funLog`)
            assert.deepStrictEqual(calls, [], `${label}: 繼承之logDetail`)
        }
    })

    it('funLog與logDetail於呼叫時取得且各只讀一次: 呼叫後改動opt不影響該次輸出', async function() {
        //spec: 每個鍵只讀一次(快照)
        for (let [label, run] of diagCases()) {
            let seen = []
            let opt = { funLog: () => seen.push('initial') }
            let p = settle(run(opt))
            opt.funLog = () => seen.push('mutated')
            await p
            assert.deepStrictEqual(seen, ['initial'], label)

            let o2 = { logDetail: true }
            let calls = await captureConsole(async () => {
                let p2 = settle(run(o2))
                o2.logDetail = false
                await p2
            })
            assert.strictEqual(calls.length, 1, `${label}: 呼叫時為true者輸出`)

            let n = { funLog: 0, logDetail: 0 }
            let o3 = {
                debug: true,
                get funLog() {
                    n.funLog++
                    return () => {}
                },
                get logDetail() {
                    n.logDetail++
                    return false
                },
            }
            await settle(run(o3))
            assert.deepStrictEqual(n, { funLog: 1, logDetail: 1 }, label)
        }
    })

    it('debug為true時, 非預期而改用預設之選項各警告一次(函數名、鍵名、所採預設, 不含傳入值); 非true不警告', async function() {
        //spec: opt.debug為true時說明哪個鍵因非預期已改用預設, 有funLog者交funLog
        let seen = []
        let funLog = (msg, info) => seen.push([msg, info.key, info.reason])
        let fp = `${dir}/debug.csv`
        for (let debug of [undefined, false, 'true', 1]) {
            await wdc.writeCsv(fp, [{ a: 1 }], { mode: 'bad', bom: 'bad', debug, funLog })
        }
        assert.deepStrictEqual(seen, [])
        let optSep = {
            mode: 'secret-mode',
            debug: true,
            funLog,
            get separator() {
                throw new Error('secret-sep')
            },
        }
        let calls = await captureConsole(async () => {
            assert.deepStrictEqual(await wdc.parseCsv('a,b\n1,2\n', optSep), [{ a: '1', b: '2' }])
            await wdc.writeCsv(fp, [{ a: 1 }], { mode: 'secret-mode', bom: 'secret-bom', debug: true, funLog })
            await wdc.readCsv(fp, { mode: 'secret-mode', debug: true, funLog })
        })
        assert.deepStrictEqual(calls, [])
        let list = `must be one of 'ltdt', 'mat', using default 'ltdt'`
        assert.deepStrictEqual(seen, [
            [`[w-data-csv parseCsv] invalid opt.mode: ${list}`, 'mode', 'invalid'],
            ['[w-data-csv parseCsv] invalid opt.separator: must be a readable value, using the default', 'separator', 'unreadable'],
            [`[w-data-csv writeCsv] invalid opt.mode: ${list}`, 'mode', 'invalid'],
            ['[w-data-csv writeCsv] invalid opt.bom: must be a boolean, using default true', 'bom', 'invalid'],
            [`[w-data-csv readCsv] invalid opt.mode: ${list}`, 'mode', 'invalid'],
        ])
    })

    it('主要引數無效者先行拒收, 不讀取opt(三函數相同): 不觸發存取器, 不輸出警告', async function() {
        //spec: fp、inp無效即reject, 不讀opt; fp與data皆無效者報fp之訊息
        //本案須在debug警告之案之後: 警告每行程同函數同鍵只出一次
        let file = `${dir}/afile`
        fs.writeFileSync(file, 'x')
        let nRead = 0
        let seen = []
        let vals = { mode: 'bad', bom: 'bad', headers: 1, keys: 1, kphead: 1, debug: true, logDetail: true, funLog: (...args) => seen.push(args) }
        let opt = {}
        for (let k of Object.keys(vals)) {
            Object.defineProperty(opt, k, {
                enumerable: true,
                get() {
                    nRead++
                    return vals[k]
                },
            })
        }
        let calls = await captureConsole(async () => {
            for (let o of [opt, [], 'x', null]) {
                for (let data of [[], [{ a: 1 }], 'bad', undefined]) {
                    await chkFail(wdc.writeCsv('', data, o), 'invalid fp: must be a non-empty string')
                    await chkFail(wdc.writeCsv(dir, data, o), 'invalid fp: must be a file or not exist')
                    await chkFail(wdc.writeCsv(`${file}/t.csv`, data, o), 'invalid fp: must be under a folder')
                }
                await chkFail(wdc.readCsv('', o), 'invalid fp: must be a non-empty string')
                await chkFail(wdc.readCsv(`${dir}/none.csv`, o), 'invalid fp: must be an existing file')
                await chkFail(wdc.parseCsv('', o), 'invalid inp: must be a non-empty string')
            }
        })
        assert.deepStrictEqual([nRead, seen, calls], [0, [], []])
    })

    it('funLog拋錯不影響reject之訊息', async function() {
        await chkFail(wdc.parseCsv('a\n1', {
            mapValues: () => {
                throw new Error('boom')
            },
            funLog: () => {
                throw new Error('log-secret')
            },
        }), 'can not parse csv')
    })

    it('writeCsv之opt讀取mode、bom、keys、kphead各僅一次', async function() {
        let n = { mode: 0, bom: 0, keys: 0, kphead: 0 }
        let opt = {
            get mode() {
                n.mode++
                return 'ltdt'
            },
            get bom() {
                n.bom++
                return false
            },
            get keys() {
                n.keys++
                return ['a']
            },
            get kphead() {
                n.kphead++
                return { a: 'A' }
            },
        }
        let fp = `${dir}/once.csv`
        await wdc.writeCsv(fp, [{ a: 1, b: 2 }], opt)
        assert.strictEqual(fs.readFileSync(fp, 'utf8'), '"A"\r\n1\r\n')
        assert.deepStrictEqual(n, { mode: 1, bom: 1, keys: 1, kphead: 1 })
    })

    it('mat模式不讀keys與kphead', async function() {
        let fp = `${dir}/matkeys.csv`
        let opt = {
            mode: 'mat',
            get keys() {
                throw new Error('keys-secret')
            },
            get kphead() {
                throw new Error('kphead-secret')
            },
        }
        assert.strictEqual(await wdc.writeCsv(fp, [['a']], opt), 'finish')
    })

    it('mapHeaders只在由第1列取得欄名時呼叫: headers給陣列、false或mode為mat時不呼叫', async function() {
        //spec: headers給陣列代表無標頭列且以此為欄名, 沒有要轉換之標頭列
        for (let [opt, expect, nCall] of [
            [{}, [{ A: '1', B: '2' }], 2],
            [{ headers: true }, [{ A: '1', B: '2' }], 2],
            [{ headers: ['x', 'y'] }, [{ x: 'a', y: 'b' }, { x: '1', y: '2' }], 0],
            [{ headers: false }, [{ 0: 'a', 1: 'b' }, { 0: '1', 1: '2' }], 0],
            [{ mode: 'mat' }, [['a', 'b'], ['1', '2']], 0],
        ]) {
            let n = 0
            let r = await wdc.parseCsv('a,b\n1,2\n', {
                ...opt,
                mapHeaders: (arg) => {
                    n++
                    return up(arg)
                },
            })
            assert.deepStrictEqual(r, expect, JSON.stringify(opt))
            assert.strictEqual(n, nCall, JSON.stringify(opt))
        }
    })

    it('mat模式固定關閉標頭, headers之給值不影響', async function() {
        let r = await wdc.parseCsv('a,b\n1,2\n', { mode: 'mat', headers: ['x', 'y'] })
        assert.deepStrictEqual(r, [['a', 'b'], ['1', '2']])
    })

})
