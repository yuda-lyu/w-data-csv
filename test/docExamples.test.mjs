import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'
import { spawnSync } from 'child_process'


//公開文件(JSDoc)之@example可照抄執行: 逐一取出, 只把匯入路徑換為實際位置, 於獨立行程執行
describe('docExamples', function() {

    let dir = './test/_tmp/docExamples'
    let fpSrc = './src/WDataCsv.mjs'
    let imp = `import wdc from './src/WDataCsv.mjs'`

    before(function() {
        fs.rmSync(dir, { recursive: true, force: true })
        fs.mkdirSync(dir, { recursive: true })
        fs.copyFileSync('./g-test-in.csv', `${dir}/g-test-in.csv`)
    })

    after(function() {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    })

    //各JSDoc區塊之@example內容(去掉行首之星號)
    let examples = fs.readFileSync(fpSrc, 'utf8').replaceAll('\r\n', '\n')
        .split('/**').slice(1)
        .map((s) => s.split('*/')[0])
        .filter((s) => s.includes('@example'))
        .map((s) => s.split('@example')[1].split('\n').map((l) => l.replace(/^ \* ?/, '')).join('\n'))

    it('取得四段範例(parseCsv、readCsv、writeCsv、匯出物件), 皆匯入本套件', function() {
        assert.strictEqual(examples.length, 4)
        assert.ok(examples.every((c) => c.split(imp).length === 2))
    })

    examples.forEach((c, i) => {

        it(`第${i + 1}段範例照抄可執行, 輸出同其註解所列`, function() {
            this.timeout(60000)
            let fp = `${dir}/e${i}.mjs`
            fs.writeFileSync(fp, c.replace(imp, `import wdc from ${JSON.stringify(pathToFileURL(path.resolve(fpSrc)).href)}`), 'utf8')
            //堆積上限: 範例之資料極小, 處理若不收斂(如寫檔之批次不前進)即因記憶體用盡而失敗, 不致占滿整機
            let r = spawnSync(process.execPath, ['--max-old-space-size=128', path.resolve(fp)], { cwd: dir, windowsHide: true, encoding: 'utf8', timeout: 30000 })
            assert.strictEqual(r.status, 0, r.stderr)

            //範例內同時起跑之讀寫, 完成先後不定, 故排序後比對; 去空白以不受console之折行影響
            let norm = (s) => s.replace(/\s+/g, '')
            let expected = c.split('\n').filter((l) => l.includes('// => ')).map((l) => norm(l.split('// => ')[1]))
            assert.ok(expected.length > 0, '前提: 範例有列出輸出')
            let out = norm(r.stdout)
            assert.strictEqual(out.length, expected.join('').length, `輸出: ${r.stdout}`)
            for (let e of expected) {
                assert.ok(out.includes(e), `輸出應含${e}`)
            }
        })

    })

})
