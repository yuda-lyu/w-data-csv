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
- 適用:將物件陣列或二維陣列寫成 CSV 檔(預設加 BOM、分批編碼後以串流逐段寫入暫存檔,全部寫完才改名取代目標;物件陣列可用 `keys`、`kphead` 指定欄位與表頭;二維陣列須給 `opt.mode: 'mat'`)
- 適用:欄值含雙引號、逗號者(字串格內之雙引號寫為兩個雙引號,RFC 4180,寫出再以 `readCsv`、`parseCsv` 讀回,欄位與列數不變)
- 不適用:超大檔之逐列串流處理(`readCsv`、`parseCsv` 將全部列讀入記憶體)
- 不適用:欄值含換行而須原樣保存者(`writeCsv` 移除字串格內之 CR、LF)
- 不適用:監看 CSV 資料夾之新增、變更與刪除,請用 w-data-syncer 之 `WDataSourceFromCsv`(其輸入須為無表頭列、無 BOM 之 CSV)

## API 一覽
<!-- wpt:api:start -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WDataCsv.parseCsv | inp, [opt], [opt.mode], [opt.headers], [opt.skipLines], [opt.skipComments], [opt.separator], [opt.quote], [opt.escape], [opt.newline], [opt.strict], [opt.mapHeaders], [opt.mapValues], [opt.maxRowBytes], [opt.funLog], [opt.logDetail], [opt.debug] | 解析CSV字串 |
| WDataCsv.readCsv | fp, [opt], [opt.mode], [opt.headers], [opt.skipLines], [opt.skipComments], [opt.separator], [opt.quote], [opt.escape], [opt.newline], [opt.strict], [opt.mapHeaders], [opt.mapValues], [opt.maxRowBytes], [opt.funLog], [opt.logDetail], [opt.debug] | 讀取CSV檔，自動清除BOM |
| WDataCsv.writeCsv | fp, data, [opt], [opt.mode], [opt.keys], [opt.kphead], [opt.bom], [opt.funLog], [opt.logDetail], [opt.debug] | 輸出數據至CSV檔案 |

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
以下自 `src/` 匯入(自主入口 `w-data-csv` 匯入者用法相同):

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

`fp` 與 `data` 於開檔前檢查,無效者以固定訊息 reject `Error`、不開檔,**既有檔原樣保留**(`fp` 無效時不讀取 `opt` 與 `data`):

| 情形 | reject 訊息 |
| --- | --- |
| `fp` 不是非空字串、為純空白、含 NUL、不是檔案路徑或檔名過長 | `invalid fp: …`(如 `invalid fp: must be a non-empty string`) |
| 目標為資料夾、連結或特殊項目 | `invalid fp: must be a file or not exist` |
| 讀不到目標之種類(如無權限) | `invalid fp: must be a file or not exist`,檔案系統之錯誤碼在 `err.code` |
| 上層路徑為檔案 | `invalid fp: must be under a folder` |
| `data` 不是陣列 | `invalid data: must be an array` |
| `mode: 'mat'` 時第 `i` 列不是陣列 | `invalid data[i]: must be an array` |
| `mode: 'ltdt'` 時第 `i` 列不是物件(如二維陣列未給 `opt.mode: 'mat'`)、`opt.keys` 無效(不論有無資料) | 沿用 wsemi `ltdtkeysheads2mat` 之訊息,如 `invalid ltdt[i]: must be an object`、`invalid keys: must be an array` |
| 僅含單一空列(如 `[[]]`) | `invalid data: must be an array of non-empty rows` |
| 讀取 `data` 之列時拋錯(如取列之 getter 拋錯) | `invalid data: must be a readable array` |
| 取格值(`mode: 'ltdt'` 為欄值)或編碼時拋錯 | `can not convert data to csv` |

空陣列 `[]` 為合法資料,寫出只含 BOM 之檔(`bom: false` 時為空檔)並回 `finish`,不讀取 `opt.kphead` 內之鍵。

全部列與格於開檔前讀取,各僅一次,呼叫後改動 `data` 不影響輸出。`mode: 'mat'` 為此於寫入期間另占一份各列之淺複本(大小同原列陣列,不複製字串內容)。

### writeCsv 之寫入方式

內容先寫到與目標同資料夾之暫存檔(`<檔名>.<pid>.<亂數>.tmp`),全部寫完並關閉後才改名取代目標。任何失敗皆刪除暫存檔、**不動目標**並 reject,檔案系統之錯誤碼在 `err.code`:

| 開檔後之失敗 | reject 訊息 |
| --- | --- |
| 後批無法編碼 | `can not convert data to csv` |
| 暫存檔無法寫出(如上層資料夾不存在、磁碟空間不足) | `can not write file` |
| 改名失敗,或改名前讀不到目標之種類(如無權限) | `can not replace target file` |
| 寫入期間目標被換成資料夾、連結或特殊項目 | `invalid fp: must be a file or not exist`(同開檔前之訊息,無 `err.code`) |

- 改名遇占用類錯誤(`EPERM`、`EBUSY`、`EACCES`,例如 Windows 上目標被他行程開著)重試 3 次(間隔 50、100、150 毫秒),用盡即 reject,不退回就地覆寫
- 改名前重新確認目標仍為一般檔案或不存在,無法確認者不取代
- `fp` 於呼叫時即轉為絕對路徑,檢查、暫存檔與改名都只用此路徑:相對路徑以當時之工作目錄解析;路徑中之 `..` 先依字面收合,不經連結解開(`連結/../a.csv` 為連結旁之 `a.csv`,各平台相同)。`readCsv` 之 `fp` 亦同
- 上層資料夾不存在時 reject,不建立資料夾
- 同一目標同時多次呼叫時,結果為其中一次之完整內容
- 取代會建立新檔:原檔之權限與屬性不沿用,原檔之其他硬連結仍指向舊內容;行程於寫入中途被終止時可能留下暫存檔

### 解析選項(`parseCsv`、`readCsv`)

下列選項決定資料如何切欄。未給(`undefined`、`null`)與讀取時拋錯者維持 `csv-parser` 之預設;**給了而型別不合者 reject**(`invalid opt.<鍵名>: must be <種類>`)。`opt` 須為一般物件,且只讀其自有屬性。

| 選項 | 可用值 |
| --- | --- |
| `mode` | `'ltdt'`(預設)、`'mat'`;其他值取預設 |
| `headers` | `false`,或欄名陣列(元素為字串、有限數字、`null`、`undefined`);`true` 視為未給;`mode: 'mat'` 時不作用,仍檢測型別 |
| `separator`、`newline` | 單一位元組之單字元字串 |
| `quote` | 單一位元組之單字元字串,或 `''`(關閉引號處理) |
| `escape` | 單一位元組之單字元字串,或 `''`、`false`(同 `quote`) |
| `skipLines` | 非負整數 |
| `maxRowBytes` | 正整數 |
| `strict` | 布林 |
| `skipComments` | 布林,或單一字元 |
| `mapHeaders`、`mapValues` | 函數,須同步回傳;拋錯或回傳 Promise(含 `async` 函數)者以 `can not parse csv` reject,其他帶 `then` 之物件照一般值處理。`mapHeaders` 只在以第 1 列為標頭時呼叫,`headers` 給陣列或 `false`、`mode: 'mat'` 時不呼叫(給陣列者直接給轉換後之欄名) |

`writeCsv` 之 `bom` 只收布林,其他值取預設 `true`。

### 失敗之回報

三個函數失敗時一律 reject `Error`,訊息為固定詞彙、不含輸入值與路徑,且不寫 console。要看原錯誤時給 `opt.funLog(label, safe, detail)`,或 `opt.logDetail: true`(輸出遮罩後之原錯誤至 console);兩鍵於呼叫時讀取一次,呼叫後改動不影響該次輸出。

要知道哪個選項因非預期而改用預設(`mode`、`bom` 之值不合,或解析選項讀取時拋錯),給 `opt.debug: true`:警告以 `(訊息, 資訊物件)` 交給 `opt.funLog`,未給 `funLog` 時寫 `console.warn`;訊息不含傳入之值,同一函數之同一鍵每行程只警告一次。

## Breaking changes

Versions after 1.0.109:

- **`writeCsv` keeps the file system error code in `err.code` when it cannot read the kind of the target before opening it** (for example `EACCES`). The message stays `invalid fp: must be a file or not exist`; a target that is a folder, a link or a special entry has no `err.code`. Nothing to change unless you relied on `err.code` being absent.

Versions after 1.0.108:

- **`readCsv` and `writeCsv` turn `fp` into an absolute path when they are called, and use only that path afterwards.** A getter in `opt` that changes the working directory no longer makes `readCsv` read a file of the same name elsewhere. `..` is collapsed by its text, without following links. On Linux and macOS, `link/../a.csv` (`link` being a symbolic link to a folder) now always means the `a.csv` beside `link`. Before, `readCsv` opened the `a.csv` beside the folder that `link` points to, and so did `writeCsv` for an absolute path; for a relative path `writeCsv` checked that file but wrote the one beside `link`. Pass `path.join(fs.realpathSync('link'), '../a.csv')` to reach the other file. For the same reason `readCsv` on those systems now accepts `a.csv/` and `missing/../a.csv`, as it already did on Windows.
- **`writeCsv` with `data: []` no longer reads the keys inside `opt.kphead`.** Before, a throwing getter there rejected `can not convert data to csv`; now the empty file is written and the call resolves `finish`. Nothing to change unless you relied on that rejection.
- **`writeCsv` rejects an invalid `fp` before it reads `opt`,** like `parseCsv` and `readCsv`. Getters in `opt` are not called and `opt.debug` prints no warning for that call; fix `fp` first to see the warnings.
- **`writeCsv` with a relative `fp` rejects `invalid fp: must be under a folder` when the working directory no longer exists.** Before, the message was the system's own text.

Versions after 1.0.107:

- **`mapHeaders` and `mapValues` must return synchronously.** A callback that returns a Promise now rejects `can not parse csv`. Before, the Promise itself became the cell value (`mapValues`) or the column was dropped (`mapHeaders`), and a rejected one raised `unhandledRejection`. Parse first, then convert the returned rows with your own async code.
- **`writeCsv` rejects an invalid `opt.keys` even when `data` is `[]`** (for example `invalid keys: must be an array`). Before, it wrote a file holding only the BOM and resolved. Pass an array, or omit `keys`.
- **A throwing field getter in `mode: 'ltdt'` rejects `can not convert data to csv`,** the same as `mode: 'mat'`. Before, it was `invalid data: must be a readable array`, which now only means that a row could not be read. Update code that compares the message.
- **`writeCsv` reads all of `data` before it opens the file.** Before, with `mode: 'mat'`, rows after the first batch (about one million characters) were read while writing, so changing them after the call could mix old and new content. `mode: 'mat'` now holds a shallow copy of the rows while writing. Code that filled later rows after calling `writeCsv` must fill them before the call.
- **`opt.funLog` now also receives the original error when reading or encoding `data` fails,** and `opt.logDetail: true` prints it. Before, such errors were not reported. `funLog` and `logDetail` are read once at the call and only as own properties of `opt`.
- **An error thrown by `mapHeaders` or `mapValues` always rejects `can not parse csv`,** also when its text equals one of the two parser messages (`Row length does not match headers`, `Row exceeds the maximum size`).
- **`writeCsv` does not replace a target whose kind cannot be read** (for example, for lack of permission). It rejects and keeps the existing file; before, it went on to rename. A relative `fp` is now resolved when `writeCsv` is called, so a getter in `opt` or `data` that changes the working directory no longer redirects the file. Nothing to change unless you relied on either.

Versions after 1.0.104:

- **`parseCsv` and `readCsv` work from the main entry again.** Up to 1.0.104 the published `dist` build always failed there, because an ESM-only dependency was loaded with `require`; it is now bundled.
- **Every failure rejects an `Error`.** Before, some rejections were plain strings and others native errors. Messages are fixed wording and no longer contain paths or input values; the file system error code is kept in `err.code`. `parseCsv` now rejects `invalid inp: must be a non-empty string`; `readCsv` reports an invalid path and a missing file (`invalid fp: must be an existing file`) separately.
- **Nothing is written to the console by default.** Use `opt.funLog` or `opt.logDetail: true` to get the original error. `opt.debug: true` additionally warns (through `funLog`, or `console.warn` without it) when an unexpected option value was replaced by its default.
- **A parsing option with the wrong type rejects** (`invalid opt.<name>: must be …`) instead of being passed through to `csv-parser`. Values that were accepted before and are rejected now include `maxRowBytes: Infinity` (omit it), `skipLines: -1` or `1.5`, a non-boolean `strict`, multi-character or multi-byte `separator` / `quote` / `newline`, `skipComments: ''` and `escape: 0`.
- **`undefined` and `null` options mean "not given".** Before, for example, `separator: undefined` merged every column into one and `newline: undefined` returned no rows.
- **`opt` must be a plain object.** Class instances, objects with a custom prototype, arrays and strings are rejected; inherited properties are not read.
- **`writeCsv` writes through a temporary file and renames it over the target.** A failed write leaves the existing file untouched. The target becomes a new file (permissions and ACL are not carried over, other hard links keep the old content). Targets that are folders, links or special entries are rejected, and so are `Buffer` and `URL` values of `fp`. The file name must be valid under Windows naming rules on every platform.
- **`bom` only accepts booleans.** Any other value, including `null` and `0`, now adds the BOM.

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-data-csv/global.html).
