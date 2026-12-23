import assert from 'assert'
import fs from 'fs'
import { builtinModules, createRequire } from 'module'


//主入口為UMD產物, 外部相依以require取得; ESM-only套件經require得到命名空間物件而非函數, 呼叫即失敗, 故不得列為外部相依(須打包進產物)
describe('distExternals', function() {

    let s = fs.readFileSync('./toolg/gDistRollup.mjs', 'utf8')
    let names = [...s.match(/external:\s*\[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
    let ns = names.filter((n) => !builtinModules.includes(n))

    it('gDistRollup之external清單可讀出且含csv-parser', function() {
        assert.ok(ns.includes('csv-parser'), names.join(','))
    })

    for (let n of ns) {
        it(`外部相依${n}經require取得者為函數`, function() {
            let require = createRequire(import.meta.url)
            assert.strictEqual(typeof require(n), 'function')
        })
    }

})
