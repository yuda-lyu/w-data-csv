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
- 適用:將物件陣列或二維陣列寫成 CSV 檔(預設加 BOM、分批編碼後以串流逐段寫入;物件陣列可用 `keys`、`kphead` 指定欄位與表頭;二維陣列須給 `opt.mode: 'mat'`)
- 適用:欄值含雙引號、逗號者(字串格內之雙引號寫為兩個雙引號,RFC 4180,寫出再以 `readCsv`、`parseCsv` 讀回,欄位與列數不變)
- 不適用:超大檔之逐列串流處理(`readCsv`、`parseCsv` 將全部列讀入記憶體)
- 不適用:欄值含換行而須原樣保存者(`writeCsv` 移除字串格內之 CR、LF)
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

### writeCsv 之格編碼與無效 data

格之編碼由 wsemi 之 `getCsvStrFromData` 負責(本套件不另訂引號規則),分欄符號為逗號、分列符號為 `\r\n`:

- 字串格以雙引號包住,格內之雙引號寫為兩個雙引號(RFC 4180),格內之換行(CR、LF)移除
- 布林為 `true`、`false`,數值依原值轉字串,皆不加引號
- 其他型別之格依 wsemi 之 `cstr` 轉字串:`mode: 'mat'` 時 `null`、`undefined`、物件、陣列、`Date`、函式、`NaN` 為空欄,`String` 包裝物件與 `Symbol` 轉出其文字;轉出之文字含逗號、雙引號或換行者(如 `new String('a,b')`、`Symbol('a,b')`)比照字串格加引號
- `mode: 'ltdt'`(預設)時各格先由 wsemi 之 `ltdtkeysheads2mat` 轉為二維陣列之格,再依上列規則編碼:`null` 為字串 `null`、`undefined` 為空字串、`Date` 為 ISO 字串、物件與陣列為 JSON 字串、布林為字串 `true`/`false`、數值維持數值(故 ltdt 模式下 `null`、`Date`、物件不是空欄)

```alias
await WDataCsv.writeCsv('./out.csv', [['5" pipe', 'a,b', new String('c,d')]], { mode: 'mat' })
// out.csv 內容(略去 BOM): "5"" pipe","a,b","c,d"

//readCsv 讀回, 欄位與列數不變
console.log(await WDataCsv.readCsv('./out.csv', { mode: 'mat' }))
// => [ [ '5" pipe', 'a,b', 'c,d' ] ]
```

`data` 於開檔前檢查,無效者以固定訊息 reject(字串)、不開檔,**既有檔原樣保留(不被截斷)**:

| 情形 | reject 訊息 |
| --- | --- |
| `data` 不是陣列 | `invalid data: must be an array` |
| `mode: 'mat'` 時第 `i` 列不是陣列 | `invalid data[i]: must be an array` |
| `mode: 'ltdt'` 時第 `i` 列不是物件(如二維陣列未給 `opt.mode: 'mat'`)、`opt.keys` 無效 | 沿用 wsemi `ltdtkeysheads2mat` 之訊息,如 `invalid ltdt[i]: must be an object`、`invalid keys: must be an array` |
| 僅含單一空列(如 `[[]]`) | `invalid data: must be an array of non-empty rows` |
| 讀取 `data` 時拋錯(如取列之 getter 拋錯) | `invalid data: must be a readable array` |
| 取列值或編碼時拋錯 | `can not convert data to csv` |

空陣列 `[]` 為合法資料,寫出只含 BOM 之檔(`bom: false` 時為空檔)並回 `finish`。

已知限制:開檔後才發生之失敗(如磁碟空間不足、其後批之列取值拋錯)會 reject,但檔案已被開啟截斷而留下寫到一半之檔。

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-data-csv/global.html).
