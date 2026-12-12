import assert from 'assert'
import fs from 'fs'
import wdc from '../src/WDataCsv.mjs'


//writeCsv之格編碼: 字串格內雙引號寫為兩個雙引號(RFC 4180 §2第7點), 非字串格轉出之文字含分隔字元者比照字串格
//各案之期望值為手寫位元組(不取自被測物或wsemi), 另以readCsv讀回驗證欄位與列未錯位
describe('writeQuote', function() {

    let dir = './test/_tmp/writeQuote'
    let n = 0
    let BOM = '﻿'

    before(function() {
        fs.rmSync(dir, { recursive: true, force: true })
        fs.mkdirSync(dir, { recursive: true })
    })

    after(function() {
        fs.rmSync(dir, { recursive: true, force: true })
    })

    //寫出並回傳檔案內容(含BOM原樣)與檔案路徑
    let write = async (data, opt) => {
        let fp = `${dir}/f${n++}.csv`
        let res = await wdc.writeCsv(fp, data, opt)
        assert.strict.equal(res, 'finish')
        return { fp, text: fs.readFileSync(fp, 'utf8') }
    }

    it('字串格內雙引號寫為兩個雙引號(位元組)', async function() {

        //spec: RFC 4180 §2第7點, 欄位以雙引號包住時, 其內之雙引號須以另一個雙引號跳脫
        let { text } = await write([{ t: '5" pipe', u: 'a"b"c', v: '"', w: '""', x: '"a"' }])
        //各格: 5" pipe → "5"" pipe"; a"b"c → "a""b""c"; " → """"(4個); "" → """"""(6個); "a" → """a"""
        let cells = ['"5"" pipe"', '"a""b""c"', '""""', '""""""', '"""a"""']
        let ex = BOM + '"t","u","v","w","x"\r\n' + cells.join(',') + '\r\n'
        assert.strict.equal(text, ex)

    })

    it('表頭(kphead)內之雙引號亦寫為兩個雙引號', async function() {

        //spec: 表頭列之格為字串格, 與資料列同一規則
        let { text } = await write([{ a: 1, b: 2 }], { keys: ['b', 'a'], kphead: { a: 'A"欄', b: 'B,欄' } })
        assert.strict.equal(text, BOM + '"B,欄","A""欄"\r\n' + '2,1\r\n')

    })

    it('含雙引號、逗號、中文、空字串、數值、布林之格寫出再以readCsv讀回(ltdt)', async function() {

        //spec: 寫出再讀回, 各欄之值與列數須相符(數值與布林讀回為字串, undefined與空字串讀回為空字串)
        let rows = [
            { id: 1, s: '5" pipe', note: 'a,b', zh: '中文"引號",逗號', e: '', num: 2.4, ok: true, nul: undefined },
            { id: 2, s: '"', note: '""', zh: '大福 Duck', e: '', num: -0.5, ok: false, nul: undefined },
            { id: 3, s: '"a"', note: 'x"y,z"', zh: '', e: '', num: 0, ok: true, nul: undefined },
        ]
        let { fp } = await write(rows)
        let back = await wdc.readCsv(fp)
        let ex = [
            { id: '1', s: '5" pipe', note: 'a,b', zh: '中文"引號",逗號', e: '', num: '2.4', ok: 'true', nul: '' },
            { id: '2', s: '"', note: '""', zh: '大福 Duck', e: '', num: '-0.5', ok: 'false', nul: '' },
            { id: '3', s: '"a"', note: 'x"y,z"', zh: '', e: '', num: '0', ok: 'true', nul: '' },
        ]
        assert.strict.equal(back.length, 3)
        assert.strict.deepEqual(back, ex)

    })

    it('含雙引號與逗號之格寫出再以parseCsv讀回(mat, 欄數與列數不變)', async function() {

        let mat = [['h"1', 'h,2', 'h3'], ['a"', ',b', '"'], ['', '""', '",']]
        let { fp } = await write(mat, { mode: 'mat' })
        let back = await wdc.parseCsv(fs.readFileSync(fp, 'utf8'), { mode: 'mat' })
        assert.strict.deepEqual(back, mat)

    })

    it('字串格內換行移除(既有行為不變), 其餘字元原樣', async function() {

        //spec: 字串格之CR、LF、CRLF皆移除而不寫入檔案, 使一列恆為一行
        let { text, fp } = await write([['a\r\nb', 'c\nd', 'e\rf', 'g"\nh']], { mode: 'mat' })
        assert.strict.equal(text, BOM + '"ab","cd","ef","g""h"\r\n')
        let back = await wdc.readCsv(fp, { mode: 'mat', headers: false })
        assert.strict.deepEqual(back, [['ab', 'cd', 'ef', 'g"h']])

    })

    it('非字串格轉出之文字含分隔字元者加引號(String包裝物件、Symbol)', async function() {

        //spec: 非字串格轉出之文字含逗號、雙引號、CR、LF者比照字串格, 否則欄位錯位
        let mat = [[
            Object('a,b'),
            Object('a"b'),
            Object('a\r\nb'),
            Symbol('c,d'),
            Object(Symbol('e"f')),
            Object(Symbol('g\nh')),
        ]]
        let { text, fp } = await write(mat, { mode: 'mat' })
        assert.strict.equal(text, BOM + '"a,b","a""b","ab","Symbol(c,d)","Symbol(e""f)","Symbol(gh)"\r\n')

        //欄數不變
        let back = await wdc.readCsv(fp, { mode: 'mat', headers: false })
        assert.strict.deepEqual(back, [['a,b', 'a"b', 'ab', 'Symbol(c,d)', 'Symbol(e"f)', 'Symbol(gh)']])

    })

    it('非字串格之其餘型別維持原寫法(不加引號)', async function() {

        //spec: 數值依原值轉字串不加引號; 布林為true/false; null、undefined、物件、陣列、Date、函式、NaN、Boolean包裝物件為空欄
        let mat = [[
            1.5, -0, 1e21, 123n, Object(123n), Object(2.5), Infinity, Symbol(''), true, false,
            null, undefined, {}, [1, 2], new Date(0), () => 1, NaN, Object(true),
        ]]
        let { text } = await write(mat, { mode: 'mat' })
        assert.strict.equal(text, BOM + '1.5,0,1e+21,123,123,2.5,Infinity,Symbol(),true,false,,,,,,,,\r\n')

    })

    it('bom預設開啟、bom:false不寫BOM', async function() {

        let a = await write([['x']], { mode: 'mat' })
        assert.strict.equal(a.text, BOM + '"x"\r\n')
        let b = await write([['x']], { mode: 'mat', bom: false })
        assert.strict.equal(b.text, '"x"\r\n')
        let c = await write([{ x: 'y"z' }], { bom: false })
        assert.strict.equal(c.text, '"x"\r\n"y""z"\r\n')

    })

})
