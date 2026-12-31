import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { inspect } from 'util'
import { spawn } from 'child_process'
import { Writable } from 'stream'
import wdc from '../src/WDataCsv.mjs'


//writeCsv之原子寫入與fp檢查: 全部寫完並關閉後才改名取代目標; 任何失敗皆保留原檔、不遺留暫存檔; 目標種類不合者寫入前即拒
describe('writeAtomic', function() {

    let dir = './test/_tmp/writeAtomic'
    let ORIG = 'ORIGINAL\r\n'
    let BOM = '﻿'
    let n = 0

    before(function() {
        fs.rmSync(dir, { recursive: true, force: true })
        fs.mkdirSync(dir, { recursive: true })
    })

    after(function() {
        fs.rmSync(dir, { recursive: true, force: true })
    })

    //每案一個子資料夾, 暫存檔殘留可逐案判定
    let newDir = () => {
        let d = `${dir}/d${n++}`
        fs.mkdirSync(d, { recursive: true })
        return d
    }

    let tmps = (d) => fs.readdirSync(d).filter((f) => f.endsWith('.tmp'))

    let settle = (p) => p.then((v) => ({ ok: true, v }), (e) => ({ ok: false, e }))

    //chkFail, reject固定訊息之Error(可另驗code)
    let chkFail = (r, message, code) => {
        assert.ok(r.ok === false, `應reject, 實際resolve ${r.v}`)
        assert.ok(r.e instanceof Error, `reject值應為Error, 實際${typeof r.e}`)
        assert.strictEqual(r.e.message, message)
        if (code !== undefined) {
            assert.strictEqual(r.e.code, code)
        }
    }

    //withFs, 暫換fs之成員, 結束後還原
    let withFs = async (obj, key, make, fn) => {
        let orig = obj[key]
        obj[key] = make(orig)
        try {
            return await fn()
        }
        finally {
            obj[key] = orig
        }
    }

    //hold, 另一行程以openSync持住fp(Node之開檔帶FILE_SHARE_DELETE, 改名取代仍回EPERM); release()放開並等該行程結束
    let hold = async (fp) => {
        let code = `import fs from 'fs'; let h = fs.openSync(process.argv[1], 'r'); process.stdout.write('READY'); process.stdin.once('data', () => { fs.closeSync(h); process.exit(0) }); setTimeout(() => process.exit(1), 60000)`
        let c = spawn(process.execPath, ['--input-type=module', '-e', code, path.resolve(fp)], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true })
        await new Promise((resolve, reject) => {
            c.stdout.once('data', resolve)
            c.once('exit', () => reject(new Error('holder exited early')))
        })
        let exited = new Promise((resolve) => c.once('exit', resolve))
        let released = false
        return {
            release: async () => {
                if (!released) {
                    released = true
                    c.stdin.write('go')
                }
                await exited
            },
        }
    }

    //atFirstWrite, 於暫存檔已開而寫出第1段時執行act一次(模擬寫入期間之外部變動)
    let atFirstWrite = (act, fn) => withFs(fs, 'createWriteStream', (orig) => (...args) => {
        let ws = orig(...args)
        let w = ws.write.bind(ws)
        let done = false
        ws.write = (...a) => {
            if (!done) {
                done = true
                act()
            }
            return w(...a)
        }
        return ws
    }, fn)

    //denyLstat, 使對fp取狀態(lstat)失敗nFail次, 其後恢復
    let denyLstat = (fp, code, nFail, fn) => withFs(fs, 'lstatSync', (orig) => (p, o) => {
        if (nFail > 0 && path.resolve(p) === path.resolve(fp)) {
            nFail--
            throw Object.assign(new Error('denied'), { code })
        }
        return orig(p, o)
    }, fn)

    it('目標被另一行程開著: 改名失敗後於放開時重試成功(真實持檔行程)', async function() {
        if (process.platform !== 'win32') {
            this.skip()
        }

        //spec: 改名遇占用類錯誤有限次重試; 放開後寫入成功
        let d = newDir()
        let fp = `${d}/t.csv`
        fs.writeFileSync(fp, ORIG)
        let h = await hold(fp)
        let nFail = 0
        let r
        try {
            await withFs(fs.promises, 'rename', (orig) => async (...args) => {
                try {
                    return await orig(...args)
                }
                catch (err) {
                    nFail++
                    if (nFail === 1) {
                        await h.release() //第1次失敗後即放開, 不以持有時間與重試預算對賭
                    }
                    throw err
                }
            }, async () => {
                r = await settle(wdc.writeCsv(fp, [['a']], { mode: 'mat' }))
            })
        }
        finally {
            await h.release()
        }
        assert.ok(r.ok === true && r.v === 'finish', `應resolve, 實際${r.e}`)
        assert.ok(nFail >= 1, '前提: 改名確實因占用而失敗過')
        assert.strictEqual(fs.readFileSync(fp, 'utf8'), BOM + '"a"\r\n')
        assert.deepStrictEqual(tmps(d), [])

    })

    it('目標被另一行程一直開著: 重試用盡即reject、原檔不變、無暫存檔殘留(真實持檔行程)', async function() {
        if (process.platform !== 'win32') {
            this.skip()
        }

        //spec: 用盡即reject, 不退回就地覆寫
        let d = newDir()
        let fp = `${d}/t.csv`
        fs.writeFileSync(fp, ORIG)
        let h = await hold(fp)
        let r
        let nRename = 0
        try {
            await withFs(fs.promises, 'rename', (orig) => (...args) => {
                nRename++
                return orig(...args)
            }, async () => {
                r = await settle(wdc.writeCsv(fp, [['a']], { mode: 'mat' }))
            })
            assert.strictEqual(fs.readFileSync(fp, 'utf8'), ORIG, '持檔中原檔須不變')
        }
        finally {
            await h.release()
        }
        chkFail(r, 'can not replace target file', 'EPERM')
        assert.strictEqual(nRename, 4, '初次加3次重試')
        assert.strictEqual(fs.readFileSync(fp, 'utf8'), ORIG)
        assert.deepStrictEqual(tmps(d), [])

    })

    //recordDelays, 暫換setTimeout記錄writeCsv重試之等待值(改以0毫秒執行), 僅記fn執行期間
    let recordDelays = async (fn) => {
        let delays = []
        let orig = global.setTimeout
        global.setTimeout = (f, ms, ...a) => {
            delays.push(ms)
            return orig(f, 0, ...a)
        }
        try {
            await fn()
        }
        finally {
            global.setTimeout = orig
        }
        return delays
    }

    it('占用類錯誤(EPERM、EBUSY、EACCES)重試3次, 等待50、100、150毫秒; 第4次成功則resolve', async function() {

        for (let code of ['EPERM', 'EBUSY', 'EACCES']) {
            for (let nBad of [3, 4]) {
                let d = newDir()
                let fp = `${d}/t.csv`
                fs.writeFileSync(fp, ORIG)
                let nRename = 0
                let r
                let delays = await recordDelays(() => withFs(fs.promises, 'rename', (orig) => (...args) => {
                    nRename++
                    if (nRename <= nBad) {
                        return Promise.reject(Object.assign(new Error('busy'), { code }))
                    }
                    return orig(...args)
                }, async () => {
                    r = await settle(wdc.writeCsv(fp, [['a']], { mode: 'mat' }))
                }))
                assert.deepStrictEqual(delays, [50, 100, 150], `${code} ${nBad}: 等待值`)
                assert.strictEqual(nRename, 4, `${code} ${nBad}: 嘗試次數`)
                if (nBad === 3) {
                    assert.ok(r.ok === true && r.v === 'finish', `${code}: 第4次應成功, 實際${r.e}`)
                    assert.strictEqual(fs.readFileSync(fp, 'utf8'), BOM + '"a"\r\n')
                }
                else {
                    chkFail(r, 'can not replace target file', code)
                    assert.strictEqual(fs.readFileSync(fp, 'utf8'), ORIG)
                }
                assert.deepStrictEqual(tmps(d), [])
            }
        }

    })

    it('非占用類之改名錯誤不重試, reject並保留原檔', async function() {

        let d = newDir()
        let fp = `${d}/t.csv`
        fs.writeFileSync(fp, ORIG)
        let nRename = 0
        let r
        await withFs(fs.promises, 'rename', () => () => {
            nRename++
            return Promise.reject(Object.assign(new Error('x'), { code: 'EXDEV' }))
        }, async () => {
            r = await settle(wdc.writeCsv(fp, [['a']], { mode: 'mat' }))
        })
        chkFail(r, 'can not replace target file', 'EXDEV')
        assert.strictEqual(nRename, 1)
        assert.strictEqual(fs.readFileSync(fp, 'utf8'), ORIG)
        assert.deepStrictEqual(tmps(d), [])

    })

    it('第2批之格取值拋錯: 既有檔逐位元組不變、資料夾內無殘留', async function() {

        let d = newDir()
        let fp = `${d}/t.csv`
        let orig = Buffer.from([0xef, 0xbb, 0xbf, 0x22, 0xe4, 0xb8, 0xad, 0x22, 0x0d, 0x0a])
        fs.writeFileSync(fp, orig)
        let row = ['x']
        Object.defineProperty(row, 0, {
            get() {
                throw new Error('batch2')
            },
        })
        let r = await settle(wdc.writeCsv(fp, [['y'.repeat(1200000)], row, ['z']], { mode: 'mat' }))
        assert.ok(fs.readFileSync(fp).equals(orig), '既有檔須逐位元組不變')
        assert.deepStrictEqual(fs.readdirSync(d), ['t.csv'])
        assert.ok(r.ok === false, '應reject')

    })

    it('目標為資料夾: 寫入前即拒, 不建立暫存檔', async function() {

        let d = newDir()
        let fp = `${d}/adir`
        fs.mkdirSync(fp)
        let nOpen = 0
        let r
        await withFs(fs, 'createWriteStream', (orig) => (...args) => {
            nOpen++
            return orig(...args)
        }, async () => {
            r = await settle(wdc.writeCsv(fp, [['a']], { mode: 'mat' }))
        })
        chkFail(r, 'invalid fp: must be a file or not exist')
        assert.strictEqual(nOpen, 0)
        assert.ok(fs.statSync(fp).isDirectory())
        assert.deepStrictEqual(tmps(d), [])

    })

    it('目標為目錄連結(junction): 寫入前即拒, 連結與指向之內容不變', async function() {

        let d = newDir()
        let real = path.resolve(`${d}/real`)
        fs.mkdirSync(real)
        let fp = `${d}/jn`
        fs.symlinkSync(real, fp, 'junction')
        let r = await settle(wdc.writeCsv(fp, [['a']], { mode: 'mat' }))
        chkFail(r, 'invalid fp: must be a file or not exist')
        assert.ok(fs.lstatSync(fp).isSymbolicLink(), '連結本身須保留')
        assert.deepStrictEqual(fs.readdirSync(real), [])
        assert.deepStrictEqual(tmps(d), [])

    })

    it('目標為指向一般檔之連結: 寫入前即拒(fsChkFileTarget放行此類, 另以不跟進連結之種類拒收)', async function() {

        //spec: 目標為連結者於寫入前即拒; 檔案連結之建立需權限, 故以lstat替身模擬(與wsemi以lstat判定一致)
        let d = newDir()
        let tar = `${d}/tar.csv`
        fs.writeFileSync(tar, ORIG)
        let r
        await withFs(fs, 'lstatSync', (orig) => (p, o) => {
            if (path.resolve(p) === path.resolve(tar)) {
                return { isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false }
            }
            return orig(p, o)
        }, async () => {
            r = await settle(wdc.writeCsv(tar, [['a']], { mode: 'mat' }))
        })
        chkFail(r, 'invalid fp: must be a file or not exist')
        assert.strictEqual(fs.readFileSync(tar, 'utf8'), ORIG)
        assert.deepStrictEqual(tmps(d), [])

    })

    it('寫入期間目標被換成目錄連結: 改名前重判而不取代, 暫存檔清除、連結保留', async function() {

        let d = newDir()
        let real = path.resolve(`${d}/real`)
        fs.mkdirSync(real)
        let fp = `${d}/t.csv`
        fs.writeFileSync(fp, ORIG)
        let r
        await atFirstWrite(() => {
            fs.unlinkSync(fp)
            fs.symlinkSync(real, fp, 'junction')
        }, async () => {
            r = await settle(wdc.writeCsv(fp, [['a']], { mode: 'mat' }))
        })
        chkFail(r, 'invalid fp: must be a file or not exist')
        assert.ok(fs.lstatSync(fp).isSymbolicLink(), '連結須保留')
        assert.deepStrictEqual(fs.readdirSync(real), [])
        assert.deepStrictEqual(tmps(d), [])

    })

    it('改名前讀不到目標之種類: 不取代, 保留原檔並帶錯誤碼; 占用類者重試後可成功', async function() {

        //spec: 改名前重新確認目標仍為一般檔案或不存在, 無法確認者不取代; 占用類錯誤重試3次
        for (let [code, nFail, nRename] of [['EIO', 1, 0], ['EACCES', 4, 0], ['EACCES', 3, 1]]) {
            let d = newDir()
            let fp = `${d}/t.csv`
            fs.writeFileSync(fp, ORIG)
            let n = 0
            let seen = []
            let r
            await withFs(fs.promises, 'rename', (orig) => (...args) => {
                n++
                return orig(...args)
            }, async () => {
                //開檔前之判定須通過, 故於寫出第1段後才使狀態讀不到
                let on = false
                await withFs(fs, 'lstatSync', (orig) => (p, o) => {
                    if (on && nFail > 0 && path.resolve(p) === path.resolve(fp)) {
                        nFail--
                        throw Object.assign(new Error('denied'), { code })
                    }
                    return orig(p, o)
                }, () => atFirstWrite(() => {
                    on = true
                }, async () => {
                    r = await settle(wdc.writeCsv(fp, [['a']], { mode: 'mat', funLog: (label, safe, detail) => seen.push(detail.message) }))
                }))
            })
            assert.strictEqual(n, nRename, `${code}: 改名次數`)
            assert.deepStrictEqual(tmps(d), [])
            if (nRename === 0) {
                chkFail(r, 'can not replace target file', code)
                assert.strictEqual(fs.readFileSync(fp, 'utf8'), ORIG)
                assert.deepStrictEqual(seen, [`operation failed (code ${code})`]) //wsemi之fsGetEntryKind所回之錯誤(不帶路徑, 保留錯誤碼)
            }
            else {
                assert.ok(r.ok === true, `應resolve, 實際${r.e}`)
                assert.strictEqual(fs.readFileSync(fp, 'utf8'), BOM + '"a"\r\n')
            }
        }

    })

    //denyStat, 同denyLstat而為跟進連結之statSync(fsChkFileTarget先以此判定)
    let denyStat = (fp, code, fn) => withFs(fs, 'statSync', (orig) => (p, o) => {
        if (path.resolve(p) === path.resolve(fp)) {
            throw Object.assign(new Error('denied'), { code })
        }
        return orig(p, o)
    }, fn)

    it('開檔前讀不到目標之種類: 即拒且不建立暫存檔, 保留系統錯誤碼', async function() {

        //spec: 開檔前讀不到目標之種類者以同一訊息拒收, 並於err.code保留系統錯誤碼(同改名前之檢查)
        for (let code of ['EIO', 'EACCES', 'EPERM', 'EBUSY']) {
            for (let both of [false, true]) { //both: 跟進連結與不跟進連結之狀態皆讀不到(如上層無權限)
                let d = newDir()
                let fp = `${d}/t.csv`
                fs.writeFileSync(fp, ORIG)
                let nOpen = 0
                let r
                let run = () => denyLstat(fp, code, both ? 9 : 1, async () => {
                    r = await settle(wdc.writeCsv(fp, [['a']], { mode: 'mat' }))
                })
                await withFs(fs, 'createWriteStream', (orig) => (...args) => {
                    nOpen++
                    return orig(...args)
                }, () => (both ? denyStat(fp, code, run) : run()))
                chkFail(r, 'invalid fp: must be a file or not exist', code)
                assert.ok(!inspect(r.e, { depth: 8, showHidden: true }).includes('denied'), '不含原錯誤之文字')
                assert.strictEqual(nOpen, 0)
                assert.strictEqual(fs.readFileSync(fp, 'utf8'), ORIG)
                assert.deepStrictEqual(tmps(d), [])
            }
        }

    })

    it('開檔前只有跟進連結之狀態讀不到: 照舊即拒, 原檔不變', async function() {

        let d = newDir()
        let fp = `${d}/t.csv`
        fs.writeFileSync(fp, ORIG)
        let r
        await denyStat(fp, 'EACCES', async () => {
            r = await settle(wdc.writeCsv(fp, [['a']], { mode: 'mat' }))
        })
        chkFail(r, 'invalid fp: must be a file or not exist')
        assert.strictEqual(fs.readFileSync(fp, 'utf8'), ORIG)
        assert.deepStrictEqual(tmps(d), [])

    })

    it('目標之種類不符或fp無效: 沒有err.code, 訊息照舊', async function() {

        //spec: 種類不符者本就沒有錯誤碼; 其餘fp無效者亦同
        let d = newDir()
        let real = `${d}/real`
        fs.mkdirSync(real)
        fs.symlinkSync(path.resolve(real), `${d}/jn`, 'junction')
        fs.writeFileSync(`${d}/f.txt`, 'x')
        for (let [fp, message] of [
            [real, 'invalid fp: must be a file or not exist'],
            [`${d}/jn`, 'invalid fp: must be a file or not exist'],
            [`${d}/f.txt/t.csv`, 'invalid fp: must be under a folder'],
            [`${d}/${'a'.repeat(300)}.csv`, 'invalid fp: file name too long'],
            ['', 'invalid fp: must be a non-empty string'],
        ]) {
            let r = await settle(wdc.writeCsv(fp, [['a']], { mode: 'mat' }))
            chkFail(r, message)
            assert.ok(!('code' in r.e), message)
        }

    })

    it('相對路徑以呼叫時之工作目錄解析: opt、data之取值或寫入期間改變工作目錄, 仍寫到原資料夾之目標', async function() {

        let cwd = process.cwd()
        let getter = (o, k, act, v) => Object.defineProperty(o, k, {
            enumerable: true,
            get() {
                act()
                return v
            },
        })
        let cases = {
            opt: (go) => [[['x']], getter({}, 'mode', go, 'mat')],
            mat格: (go) => [[getter([], 0, go, 'x')], { mode: 'mat' }],
            ltdt欄值: (go) => [[getter({}, 'x', go, 1)], {}],
            寫入期間: () => [[['x']], { mode: 'mat' }],
        }
        for (let label of Object.keys(cases)) {
            let d = newDir()
            let other = path.resolve(`${d}/other`)
            fs.mkdirSync(other)
            let n = 0
            let go = () => {
                n++
                process.chdir(other)
            }
            let [data, opt] = cases[label](go)
            let r
            try {
                await atFirstWrite(label === '寫入期間' ? go : () => {}, async () => {
                    r = await settle(wdc.writeCsv(`${d}/t.csv`, data, opt))
                })
            }
            finally {
                process.chdir(cwd)
            }
            assert.ok(n > 0, `${label}: 前提: 工作目錄曾改變`)
            assert.ok(r.ok === true, `${label}: 應resolve, 實際${r.e}`)
            assert.ok(fs.readFileSync(`${d}/t.csv`, 'utf8').startsWith(BOM + '"x"'), label)
            assert.deepStrictEqual(fs.readdirSync(other), [], label)
            assert.deepStrictEqual(tmps(d), [], label)
        }

    })

    it('絕對路徑於寫入期間工作目錄改變, 仍寫到該路徑', async function() {

        let d = newDir()
        let other = path.resolve(`${d}/other`)
        fs.mkdirSync(other)
        let fp = path.resolve(`${d}/t.csv`)
        let cwd = process.cwd()
        let r
        try {
            await atFirstWrite(() => process.chdir(other), async () => {
                r = await settle(wdc.writeCsv(fp, [['x']], { mode: 'mat' }))
            })
        }
        finally {
            process.chdir(cwd)
        }
        assert.ok(r.ok === true, `應resolve, 實際${r.e}`)
        assert.ok(fs.existsSync(`${d}/t.csv`))
        assert.deepStrictEqual(fs.readdirSync(other), [])
        assert.deepStrictEqual(tmps(d), [])

    })

    it('檢查、暫存檔與改名皆用同一絕對路徑: 相對與絕對寫法之..皆先依字面收合', async function() {

        //spec: fp於呼叫時即轉為絕對路徑, 路徑中之..依字面收合, 其後之檢查、暫存檔與改名都只用這個路徑
        for (let exist of [true, false]) {
            for (let abs of [false, true]) {
                let label = `exist=${exist} abs=${abs}`
                let d = newDir()
                let target = path.resolve(d, 't.csv')
                if (exist) {
                    fs.writeFileSync(target, ORIG)
                }
                let fp = `${abs ? path.resolve(d) : d}/sub/../t.csv`
                let seen = []
                let rec = (key) => (orig) => (p, ...args) => {
                    seen.push([key, p, args[0]])
                    return orig.call(fs, p, ...args)
                }
                let r
                await withFs(fs, 'statSync', rec('stat'), () => withFs(fs, 'lstatSync', rec('lstat'), () => withFs(fs, 'createWriteStream', rec('open'), () => withFs(fs.promises, 'rename', rec('rename'), async () => {
                    r = await settle(wdc.writeCsv(fp, [['a']], { mode: 'mat' }))
                }))))
                assert.ok(r.ok === true, `${label}: 應resolve, 實際${r.e}`)
                assert.strictEqual(fs.readFileSync(target, 'utf8'), `${BOM}"a"\r\n`, label)
                for (let key of ['stat', 'lstat', 'open', 'rename']) {
                    assert.ok(seen.some((v) => v[0] === key), `${label}: 前提: 用到${key}`)
                }
                for (let [key, p] of seen) {
                    assert.strictEqual(p, path.resolve(p), `${label}: ${key}之路徑須為已收合之絕對路徑`)
                }
                assert.ok(seen.some((v) => v[0] === 'stat' && v[1] === target), `${label}: 檢查之對象須為目標`)
                let [, tmp, to] = seen.find((v) => v[0] === 'rename')
                assert.strictEqual(to, target, label)
                assert.strictEqual(path.dirname(tmp), path.dirname(target), `${label}: 暫存檔須與目標同資料夾`)
            }
        }

    })

    it('路徑含「連結/..」: 檢查、寫入與讀回為同一檔, 不受連結所指處之同名項目影響', async function() {

        //spec: 路徑中之..依字面收合, 不經連結解開(POSIX之系統呼叫會先解開連結; Windows由Node先行收合)
        for (let abs of [false, true]) {
            let d = newDir()
            fs.mkdirSync(`${d}/work`)
            fs.mkdirSync(`${d}/real/sub`, { recursive: true })
            fs.mkdirSync(`${d}/real/t.csv`)
            fs.symlinkSync(path.resolve(`${d}/real/sub`), `${d}/work/jn`, 'junction')
            fs.writeFileSync(`${d}/work/t.csv`, ORIG)
            let fp = `${abs ? path.resolve(d) : d}/work/jn/../t.csv`
            let r = await settle(wdc.writeCsv(fp, [{ k: 'NEW' }]))
            assert.ok(r.ok === true, `abs=${abs}: 應resolve, 實際${r.e}`)
            assert.strictEqual(fs.readFileSync(`${d}/work/t.csv`, 'utf8'), `${BOM}"k"\r\n"NEW"\r\n`)
            assert.deepStrictEqual(await wdc.readCsv(fp), [{ k: 'NEW' }])
            assert.deepStrictEqual(fs.readdirSync(`${d}/real`).sort(), ['sub', 't.csv'])
            assert.deepStrictEqual(tmps(`${d}/work`), [])
        }

    })

    it('字面判定以原寫法為之: 收合..後即消失之純空白段亦拒收, 其他名稱之段照常', async function() {

        //spec: 路徑含純空白之段者拒收(多為組路徑時帶入空白值所致); 先收合則看不到該段
        for (let [seg, msg] of [[' ', 'invalid fp: must not contain a blank path segment'], ['ok', ''], ['nul', ''], ['x.', '']]) {
            let d = newDir()
            let r = await settle(wdc.writeCsv(`${d}/${seg}/../t.csv`, [['a']], { mode: 'mat' }))
            if (msg !== '') {
                chkFail(r, msg)
                assert.deepStrictEqual(fs.readdirSync(d), [])
            }
            else {
                assert.deepStrictEqual(r, { ok: true, v: 'finish' }, seg)
                assert.deepStrictEqual(fs.readdirSync(d), ['t.csv'], seg)
            }
        }

    })

    it('取不到工作目錄: 相對路徑以固定訊息reject, 絕對路徑照常', async function() {

        //spec: 失敗一律reject固定詞彙之Error; 工作目錄已被刪除時process.cwd拋出系統原文
        let d = newDir()
        let abs = path.resolve(d, 't.csv')
        let boom = () => () => {
            throw Object.assign(new Error('cwd-secret'), { code: 'ENOENT' })
        }
        let rs = []
        let opt = { mode: 'mat' }
        await withFs(process, 'cwd', boom, async () => {
            rs.push(await settle(wdc.writeCsv('t.csv', [['a']], opt)))
            rs.push(await settle(wdc.readCsv('t.csv', opt)))
            rs.push(await settle(wdc.writeCsv(abs, [['a']], opt)))
            rs.push(await settle(wdc.readCsv(abs, opt)))
        })
        chkFail(rs[0], 'invalid fp: must be under a folder')
        chkFail(rs[1], 'invalid fp: must be an existing file')
        assert.deepStrictEqual(rs.slice(2), [{ ok: true, v: 'finish' }, { ok: true, v: [['a']] }])

    })

    it('寫入期間目標被換成資料夾: 改名前即拒, 訊息同開檔前且無錯誤碼, 該資料夾保留', async function() {

        //spec: 改名前重判目標種類, 為資料夾、連結或特殊項目者以invalid fp之訊息reject(無err.code)
        let d = newDir()
        let fp = `${d}/t.csv`
        fs.writeFileSync(fp, ORIG)
        let r
        await atFirstWrite(() => {
            fs.unlinkSync(fp)
            fs.mkdirSync(fp)
        }, async () => {
            r = await settle(wdc.writeCsv(fp, [['a']], { mode: 'mat' }))
        })
        chkFail(r, 'invalid fp: must be a file or not exist')
        assert.ok(!('code' in r.e), '無錯誤碼')
        assert.ok(fs.statSync(fp).isDirectory())
        assert.deepStrictEqual(tmps(d), [])

    })

    it('暫存檔建於目標同資料夾、以排他方式開啟, 名稱為目標檔名加pid與亂數之.tmp', async function() {

        let d = newDir()
        let calls = []
        await withFs(fs, 'createWriteStream', (orig) => (p, o) => {
            calls.push([p, o])
            return orig(p, o)
        }, () => wdc.writeCsv(`${d}/name.csv`, [['a']], { mode: 'mat' }))
        assert.strictEqual(calls.length, 1)
        let [p, o] = calls[0]
        assert.strictEqual(path.dirname(p), path.resolve(d))
        assert.ok(new RegExp(`^name\\.csv\\.${process.pid}\\.[0-9A-Za-z]{8}\\.tmp$`).test(path.basename(p)), `暫存名不符: ${path.basename(p)}`)
        assert.strictEqual(o.flags, 'wx')
        assert.strictEqual(o.encoding, 'utf8')

    })

    it('上層資料夾不存在: reject且不建立資料夾', async function() {

        //spec: 上層不存在之行為照改前(開檔失敗ENOENT, 不建立)
        let d = newDir()
        let r = await settle(wdc.writeCsv(`${d}/nope/t.csv`, [['a']], { mode: 'mat' }))
        chkFail(r, 'can not write file', 'ENOENT')
        assert.ok(!fs.existsSync(`${d}/nope`))

    })

    it('上層為檔案: reject且不動該檔', async function() {

        let d = newDir()
        let f = `${d}/afile`
        fs.writeFileSync(f, ORIG)
        let r = await settle(wdc.writeCsv(`${f}/t.csv`, [['a']], { mode: 'mat' }))
        chkFail(r, 'invalid fp: must be under a folder')
        assert.strictEqual(fs.readFileSync(f, 'utf8'), ORIG)

    })

    it('fp非非空字串或非檔案路徑: 一律非同步reject固定訊息, 不回顯輸入值', async function() {

        let msgStr = 'invalid fp: must be a non-empty string'
        let cases = [
            ['undefined', undefined, msgStr],
            ['null', null, msgStr],
            ['5', 5, msgStr],
            ['true', true, msgStr],
            ['{}', {}, msgStr],
            ['["a"]', ['a'], msgStr],
            ['Buffer', Buffer.from('secretname.csv'), msgStr],
            ['URL', new URL('file:///secretname.csv'), msgStr],
            ['空字串', '', msgStr],
            ['純空白', '   ', 'invalid fp: must be a non-blank string'],
            ['含NUL', 'secret\0name', 'invalid fp: must not contain a NUL character'],
            ['尾端分隔字元', `${dir}/secretname/`, 'invalid fp: must be a file path'],
            ['檔名過長', `${dir}/${'s'.repeat(300)}.csv`, 'invalid fp: file name too long'],
        ]
        for (let [label, fp, msg] of cases) {
            let p
            assert.doesNotThrow(() => {
                p = wdc.writeCsv(fp, [['a']], { mode: 'mat' })
            }, `${label}: 不得同步拋錯`)
            let r = await settle(p)
            chkFail(r, msg)
            assert.ok(!r.e.message.includes('secret'), `${label}: 訊息不得回顯輸入值`)
        }

    })

    it('同一目標同時兩次寫入: 結果為其中一份之完整內容, 無暫存檔殘留', async function() {

        let d = newDir()
        let fp = `${d}/t.csv`
        fs.writeFileSync(fp, ORIG)
        let mk = (tag) => {
            let rows = []
            for (let i = 0; i < 30000; i++) {
                rows.push([tag.repeat(60), i])
            }
            return rows
        }
        let exp = (tag) => BOM + mk(tag).map((r) => `"${r[0]}",${r[1]}\r\n`).join('')
        for (let round = 0; round < 5; round++) {
            let rs = await Promise.allSettled([wdc.writeCsv(fp, mk('A'), { mode: 'mat' }), wdc.writeCsv(fp, mk('B'), { mode: 'mat' })])
            assert.deepStrictEqual(rs.map((r) => r.status), ['fulfilled', 'fulfilled'], rs.map((r) => String(r.reason)).join(','))
            let t = fs.readFileSync(fp, 'utf8')
            assert.ok(t === exp('A') || t === exp('B'), `第${round}輪: 內容須為其中一份之完整內容`)
            assert.deepStrictEqual(tmps(d), [])
        }

    })

    it('目標為唯讀檔: reject且原檔不變', async function() {
        if (process.platform !== 'win32') {
            this.skip()
        }

        let d = newDir()
        let fp = `${d}/t.csv`
        fs.writeFileSync(fp, ORIG)
        fs.chmodSync(fp, 0o444)
        try {
            let r = await settle(wdc.writeCsv(fp, [['a']], { mode: 'mat' }))
            chkFail(r, 'can not replace target file', 'EPERM')
            assert.strictEqual(fs.readFileSync(fp, 'utf8'), ORIG)
            assert.deepStrictEqual(tmps(d), [])
        }
        finally {
            fs.chmodSync(fp, 0o666)
        }

    })

    it('取代建立新檔: 原檔之硬連結仍指向舊內容', async function() {

        let d = newDir()
        fs.writeFileSync(`${d}/h1.csv`, ORIG)
        fs.linkSync(`${d}/h1.csv`, `${d}/h2.csv`)
        await wdc.writeCsv(`${d}/h1.csv`, [['a']], { mode: 'mat' })
        assert.strictEqual(fs.readFileSync(`${d}/h1.csv`, 'utf8'), BOM + '"a"\r\n')
        assert.strictEqual(fs.readFileSync(`${d}/h2.csv`, 'utf8'), ORIG)

    })

    it('單列與長檔名可寫入(暫存名超過上限時截短)', async function() {

        let d = newDir()
        let fp = `${d}/${'長'.repeat(60)}${'n'.repeat(120)}.csv`
        let r = await wdc.writeCsv(fp, [['a']], { mode: 'mat' })
        assert.strictEqual(r, 'finish')
        assert.strictEqual(fs.readFileSync(fp, 'utf8'), BOM + '"a"\r\n')
        assert.deepStrictEqual(tmps(d), [])

    })

    //failingStream, 替身串流: 於建構時即以err失敗; 若given mk為true另於暫存路徑建檔
    let failingStream = (err, mk) => (p) => {
        if (mk) {
            fs.writeFileSync(p, 'other')
        }
        return new Writable({
            construct(cb) {
                cb(err)
            },
            write(c, e, cb) {
                cb()
            },
        })
    }

    it('暫存檔排他建立遇同名(EEXIST): 非本次建立之檔不刪除', async function() {

        let d = newDir()
        let p = ''
        let r
        await withFs(fs, 'createWriteStream', () => (q) => {
            p = q
            return failingStream(Object.assign(new Error('x'), { code: 'EEXIST' }), true)(q)
        }, async () => {
            r = await settle(wdc.writeCsv(`${d}/t.csv`, [['a']], { mode: 'mat' }))
        })
        chkFail(r, 'can not write file', 'EEXIST')
        assert.strictEqual(fs.readFileSync(p, 'utf8'), 'other', '他方之檔案須保留')
        fs.unlinkSync(p)

    })

    it('未寫完即關閉而無錯誤事件者視為失敗, 不取代目標', async function() {

        let d = newDir()
        let fp = `${d}/t.csv`
        fs.writeFileSync(fp, ORIG)
        let r
        await withFs(fs, 'createWriteStream', () => (p) => {
            fs.writeFileSync(p, 'partial')
            let ws = new Writable({
                write(c, e, cb) {
                    cb()
                },
                final() {
                    ws.destroy() //收尾時無錯誤即關閉, 不會有finish
                },
            })
            return ws
        }, async () => {
            r = await settle(wdc.writeCsv(fp, [['a']], { mode: 'mat' }))
        })
        chkFail(r, 'can not write file')
        assert.strictEqual(r.e.code, undefined, '無系統錯誤碼者不帶code')
        assert.strictEqual(fs.readFileSync(fp, 'utf8'), ORIG)
        assert.deepStrictEqual(tmps(d), [])

    })

    it('暫存檔刪不掉: 保留原失敗之訊息, 並經診斷出口回報(占用類另重試)', async function() {

        let d = newDir()
        let fp = `${d}/t.csv`
        fs.writeFileSync(fp, ORIG)
        let seen = []
        let funLog = (label, safe, detail) => seen.push([label, detail && detail.message])
        let nUnlink = 0
        let r
        await withFs(fs.promises, 'rename', () => () => Promise.reject(Object.assign(new Error('x'), { code: 'EXDEV' })), async () => {
            await withFs(fs.promises, 'unlink', () => () => {
                nUnlink++
                return Promise.reject(Object.assign(new Error('y'), { code: 'EBUSY' }))
            }, async () => {
                r = await settle(wdc.writeCsv(fp, [['a']], { mode: 'mat', funLog }))
            })
        })
        chkFail(r, 'can not replace target file', 'EXDEV')
        assert.strictEqual(nUnlink, 4, '刪除遇占用類亦重試3次')
        assert.deepStrictEqual(seen, [['w-data-csv writeCsv can not remove temporary file', 'y'], ['w-data-csv writeCsv failed', 'x']])
        assert.strictEqual(fs.readFileSync(fp, 'utf8'), ORIG)

    })

    it('重試前確實等待: 上一次改名失敗後, 計時器觸發了才再改名', async function() {

        //spec: 改名遇占用類錯誤以非阻塞之等待有限次重試
        let d = newDir()
        let ev = []
        let orig = global.setTimeout
        global.setTimeout = (f, ms, ...a) => orig(() => {
            ev.push(`timer ${ms}`)
            f(...a)
        }, 0)
        try {
            await withFs(fs.promises, 'rename', () => () => {
                ev.push('rename')
                return Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' }))
            }, async () => {
                await settle(wdc.writeCsv(`${d}/t.csv`, [['a']], { mode: 'mat' }))
            })
        }
        finally {
            global.setTimeout = orig
        }
        assert.deepStrictEqual(ev, ['rename', 'timer 50', 'rename', 'timer 100', 'rename', 'timer 150', 'rename'])

    })

    //syncThrowWrite, 使暫存檔串流之write同步拋錯, 並以unlink替身執行fn
    let syncThrowWrite = (unlink, fn) => withFs(fs, 'createWriteStream', (orig) => (...args) => {
        let ws = orig(...args)
        ws.write = () => {
            throw Object.assign(new Error('sync'), { code: 'EIO' })
        }
        return ws
    }, () => withFs(fs.promises, 'unlink', unlink, fn))

    it('寫入呼叫同步拋錯: reject並保留code, 目標不變, 暫存檔刪除完成後才回報失敗', async function() {

        //spec: 任何失敗皆刪除本次之暫存檔、目標檔維持原內容、reject
        let d = newDir()
        let fp = `${d}/t.csv`
        fs.writeFileSync(fp, ORIG)
        let removed = false
        let removedAtReject = false
        let r
        await syncThrowWrite((orig) => async (p) => {
            await new Promise((resolve) => setTimeout(resolve, 30))
            await orig(p)
            removed = true
        }, async () => {
            r = await settle(wdc.writeCsv(fp, [['a']], { mode: 'mat' }))
            removedAtReject = removed
        })
        chkFail(r, 'can not write file', 'EIO')
        assert.strictEqual(removedAtReject, true)
        assert.strictEqual(fs.readFileSync(fp, 'utf8'), ORIG)
        assert.deepStrictEqual(tmps(d), [])

    })

    it('寫入失敗且暫存檔刪不掉: 兩者皆經診斷出口回報', async function() {

        let d = newDir()
        let seen = []
        let funLog = (label, safe, detail) => seen.push([label, detail && detail.message])
        let r
        await syncThrowWrite(() => () => Promise.reject(Object.assign(new Error('y'), { code: 'EXDEV' })), async () => {
            r = await settle(wdc.writeCsv(`${d}/t.csv`, [['a']], { mode: 'mat', funLog }))
        })
        chkFail(r, 'can not write file', 'EIO')
        assert.deepStrictEqual(seen, [['w-data-csv writeCsv failed', 'sync'], ['w-data-csv writeCsv can not remove temporary file', 'y']])

    })

    it('暫存檔已不存在(ENOENT)者視為已刪, 不回報', async function() {

        let d = newDir()
        let fp = `${d}/t.csv`
        let labels = []
        let r
        await withFs(fs.promises, 'rename', () => (tmp) => {
            fs.unlinkSync(tmp)
            return Promise.reject(Object.assign(new Error('x'), { code: 'EXDEV' }))
        }, async () => {
            r = await settle(wdc.writeCsv(fp, [['a']], { mode: 'mat', funLog: (label) => labels.push(label) }))
        })
        chkFail(r, 'can not replace target file', 'EXDEV')
        assert.deepStrictEqual(labels, ['w-data-csv writeCsv failed'])

    })

})
