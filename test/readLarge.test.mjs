import assert from 'assert'
import fs from 'fs'
import wdc from '../src/WDataCsv.mjs'


describe('readLarge', function() {

    let fp = './g-test-in-large.csv'
    let n = 100000 //10萬row × ~1610 bytes/row ≈ 161 MB

    //各列之a、b欄自少數字串輪流取用, 兩欄與相鄰列之內容皆不同, 使欄或列錯位可被看出; 含雙引號與逗號
    let as = [0, 1, 2, 3, 4, 5, 6].map((k) => `a${k}"${'x'.repeat(796)}`)
    let bs = [0, 1, 2, 3, 4].map((k) => `b${k},${'y'.repeat(797)}`)

    before(function() {
        this.timeout(600000)
        //測試大檔由本測試依格式自行組出, 不經writeCsv(寫與讀共同之缺陷才看得出來)
        let eas = as.map((v) => `"${v.replaceAll('"', '""')}"`)
        let ebs = bs.map((v) => `"${v}"`)
        let fd = fs.openSync(fp, 'w')
        try {
            let c = '\ufeff"id","a","b"\r\n'
            for (let i = 0; i < n; i++) {
                c += `${i},${eas[i % 7]},${ebs[i % 5]}\r\n`
                if (i % 1000 === 999) {
                    fs.writeSync(fd, c)
                    c = ''
                }
            }
            fs.writeSync(fd, c)
        }
        finally {
            fs.closeSync(fd)
        }
    })

    after(function() {
        //測試後自動刪除產生的大檔
        if (fs.existsSync(fp)) {
            fs.unlinkSync(fp)
        }
    })

    it('test read large, 逐列逐格相符', async function() {
        this.timeout(600000)

        let res = await wdc.readCsv(fp)

        //row數正確
        assert.strict.equal(res.length, n)

        //逐列逐格比對, 只報第1個不符之列(不以deepEqual比對整份大陣列)
        let iBad = res.findIndex((r, i) => Object.keys(r).join() !== 'id,a,b' || r.id !== String(i) || r.a !== as[i % 7] || r.b !== bs[i % 5])
        assert.strict.equal(iBad, -1, `第${iBad}列內容不符`)

    })

})
