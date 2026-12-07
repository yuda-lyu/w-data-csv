# w-data-csv
A tool for csv data.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-data-csv.svg?style=flat)](https://npmjs.org/package/w-data-csv) 
[![license](https://img.shields.io/npm/l/w-data-csv.svg?style=flat)](https://npmjs.org/package/w-data-csv) 
[![npm download](https://img.shields.io/npm/dt/w-data-csv.svg)](https://npmjs.org/package/w-data-csv) 
[![npm download](https://img.shields.io/npm/dm/w-data-csv.svg)](https://npmjs.org/package/w-data-csv) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-data-csv.svg)](https://www.jsdelivr.com/package/npm/w-data-csv)

## 定位
CSV字串解析與CSV檔讀寫之工具

## 何時用 / 不適用
- 適用:讀 CSV 檔或解析 CSV 字串為物件陣列(`ltdt`)或二維陣列(`mat`),自動清除 BOM
- 適用:將物件陣列或二維陣列寫成 CSV 檔(預設加 BOM、逐列寫入;物件陣列可用 `keys`、`kphead` 指定欄位與表頭;二維陣列須給 `opt.mode: 'mat'`,未給時寫出只含 BOM 之檔而仍回 `finish`)
- 不適用:超大檔之逐列串流處理(`readCsv`、`parseCsv` 將全部列讀入記憶體)
- 不適用:欄值含雙引號或換行而須原樣保存者(`writeCsv` 不跳脫欄值內之雙引號,並移除換行)
- 不適用:監看 CSV 資料夾之新增、變更與刪除,請用 w-data-syncer 之 `WDataSourceFromCsv`(其輸入須為無表頭列、無 BOM 之 CSV)

## API 一覽
<!-- wpt:api:start -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WDataCsv.parseCsv | inp, [opt], [opt.mode], [opt.headers], [opt.skipLines], [opt.skipComments], [opt.separator], [opt.quote], [opt.escape], [opt.newline], [opt.strict], [opt.mapHeaders], [opt.mapValues], [opt.maxRowBytes] | 解析CSV字串 |
| WDataCsv.readCsv | fp, [opt], [opt.mode], [opt.headers], [opt.skipLines], [opt.skipComments], [opt.separator], [opt.quote], [opt.escape], [opt.newline], [opt.strict], [opt.mapHeaders], [opt.mapValues], [opt.maxRowBytes] | 讀取CSV檔，自動清除BOM |
| WDataCsv.writeCsv | fp, data, [opt], [opt.mode], [opt.keys], [opt.kphead], [opt.bom] | 輸出數據至CSV檔案 |

<!-- wpt:api:end -->

## Installation

### Using npm(ES6 module):
```alias
npm i w-data-csv
```

#### Example for read:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-data-csv/blob/master/g-read.mjs)]
```alias
import wdc from './src/WDataCsv.mjs'

let fp = './g-test-in.csv'
wdc.readCsv(fp)
    .then((ltdt) => {
        console.log(ltdt)
        // => [ { NAME: 'Daffy Duck', AGE: '24' }, { NAME: 'Bugs 邦妮', AGE: '22' } ]
    })
    .catch((err) => {
        console.log(err)
    })

```

#### Example for write:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-data-csv/blob/master/g-write.mjs)]
```alias
import wdc from './src/WDataCsv.mjs'

let ltdt = [{ name: '大福 Duck', value: 2.4 }, { name: 'Bugs 邦妮', value: '2.2' }]
let fp = './g-test-out.csv'
wdc.writeCsv(fp, ltdt)
    .then((res) => {
        console.log(res)
        // => finish
    })
    .catch((err) => {
        console.log(err)
    })

```

## 用法
以下自 `src/` 匯入(主入口之 `dist` 目前於 Node 下呼叫 `parseCsv`、`readCsv` 會以 `TypeError` 失敗):

```alias
import WDataCsv from 'w-data-csv/src/WDataCsv.mjs'

let ltdt = [{ name: '大福 Duck', value: 2.4 }, { name: 'Bugs 邦妮', value: '2.2' }]
console.log(await WDataCsv.writeCsv('./out.csv', ltdt))
// => finish

//readCsv, 自動清除BOM, 欄值一律為字串
console.log(await WDataCsv.readCsv('./out.csv'))
// => [ { name: '大福 Duck', value: '2.4' }, { name: 'Bugs 邦妮', value: '2.2' } ]

//parseCsv, mode='mat' 時回傳二維陣列(含表頭列)
console.log(await WDataCsv.parseCsv('a,b\n1,2\n', { mode: 'mat' }))
// => [ [ 'a', 'b' ], [ '1', '2' ] ]
```

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-data-csv/global.html).
