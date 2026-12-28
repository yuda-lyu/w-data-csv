import assert from 'assert'
import crypto from 'crypto'
import fs from 'fs'
import wdc from '../src/WDataCsv.mjs'


describe('writeLarge', function() {

    let fp = './g-test-out-large.csv'

    after(function() {
        //測試後自動刪除產生的大檔
        if (fs.existsSync(fp)) {
            fs.unlinkSync(fp)
        }
    })

    it('test write large (> 512 MB, exceeds V8 MAX_STRING_LENGTH), 內容逐位元組相符', async function() {
        this.timeout(600000)

        //各列之a、b欄自少數字串輪流取用(共用reference, 源端mat記憶體只~30 MB), 兩欄與相鄰列之內容皆不同, 使欄或列錯位可被看出; 含雙引號與逗號
        let as = [0, 1, 2, 3, 4, 5, 6].map((k) => `a${k}"${'x'.repeat(796)}`)
        let bs = [0, 1, 2, 3, 4].map((k) => `b${k},${'y'.repeat(797)}`)

        //預期內容由本測試依格式自行組出(字串格以雙引號包住, 內之雙引號寫為兩個, 數值不加引號, 分列\r\n), 不經被測函數
        let eas = as.map((v) => `"${v.replaceAll('"', '""')}"`)
        let ebs = bs.map((v) => `"${v}"`)
        let hash = crypto.createHash('sha256')
        let size = 0
        let add = (c) => {
            let u = Buffer.from(c, 'utf8')
            size += u.length
            hash.update(u)
        }
        add('\ufeff"id","a","b"\r\n')

        //mat mode: 跳過ltdt→mat轉換, 直接以二維陣列輸入
        let mat = [['id', 'a', 'b']]
        let n = 400000 //40萬row × ~1610 bytes/row ≈ 644 MB > 512 MB (V8 MAX_STRING_LENGTH)
        let c = ''
        for (let i = 0; i < n; i++) {
            mat.push([i, as[i % 7], bs[i % 5]])
            c += `${i},${eas[i % 7]},${ebs[i % 5]}\r\n`
            if (i % 1000 === 999) {
                add(c)
                c = ''
            }
        }
        add(c)

        let res = await wdc.writeCsv(fp, mat, { mode: 'mat' })
        assert.strict.equal(res, 'finish')

        //驗證檔案大小 > 512 MB, 證明串流寫入成功繞過V8單字串上限
        let stat = fs.statSync(fp)
        assert.strict.equal(stat.size > 512 * 1024 * 1024, true)
        assert.strict.equal(stat.size, size)

        //逐段讀檔計雜湊
        let hashFile = crypto.createHash('sha256')
        for await (let u of fs.createReadStream(fp, { highWaterMark: 1024 * 1024 })) {
            hashFile.update(u)
        }
        assert.strict.equal(hashFile.digest('hex'), hash.digest('hex'))

    })

})
