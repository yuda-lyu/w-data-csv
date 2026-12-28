# 狀態

本檔記載當前已開發功能之最新狀態(現況,不寫過程;過程見`sgud/exp/experience.md`),與規則帳本`sgud/rule/rulebook.md`(藍圖)比對即知尚未做到者.

## 功能現況

| 功能 | 狀態 | 規則帳本 | 測試檔 |
|---|---|---|---|
| `parseCsv`(CSV字串解析) | 已做:選項依型別拒收、回呼須同步回傳、不寫console、reject固定訊息之`Error`、`opt.debug`警告 | R-OPT-01、R-ERR-01 | `test/optTypes.test.mjs`、`test/parse.test.mjs` |
| `readCsv`(CSV檔讀取) | 已做:同`parseCsv`;路徑無效與檔案不存在分訊息;來源串流錯誤與解析錯誤分報 | R-OPT-01、R-ERR-01 | `test/optTypes.test.mjs`、`test/read.test.mjs`、`test/readOpt.test.mjs` |
| `writeCsv`格編碼(字串格引號加倍、非字串格加引號、換行移除) | 已做:委派wsemi`getCsvStrFromData` | R-WRITE-01、R-WRITE-02 | `test/writeQuote.test.mjs` |
| `writeCsv`無效`data`處置 | 已做:開檔前讀完全部列與格(各僅一次)、reject固定訊息、不開檔、既有檔保留;`[]`為合法;`opt.keys`無效者不論有無資料皆拒收;原錯誤經診斷出口 | R-WRITE-03、R-ERR-01 | `test/writeInvalid.test.mjs` |
| `writeCsv`分批編碼與串流 | 已做:估算字元數批界、不留單列尾批、BOM單獨寫、backpressure、等`drain`時串流出錯不懸置 | R-WRITE-04 | `test/writeBatch.test.mjs`、`test/writeLarge.test.mjs` |
| 主入口`dist`(UMD)可用 | 已做:ESM-only之`strip-bom-stream`打包進產物,不列為外部相依 | R-BUILD-01 | `test/distExternals.test.mjs` |
| `writeCsv`原子寫入與`fp`檢查 | 已做:同夾暫存檔改名取代、占用類重試、目標種類拒收(判不出者亦拒)、相對路徑以呼叫時之工作目錄解析 | R-WRITE-05 | `test/writeAtomic.test.mjs` |
| JSDoc之`@example` | 已做:逐段可直接執行,輸出與所寫相符 | (README與JSDoc) | `test/docExamples.test.mjs` |

## 已知缺口與待辦

- `fsChkFileTarget`對寫入檔名在各平台套Windows嚴格規則(POSIX上含`:`等之檔名不收).
- `headers`為`false`時`csv-parser`強制關閉`strict`;`skipComments`給多位元組字元時僅比對首個byte(`csv-parser`行為).
- `writeCsv`之`mode: 'mat'`於寫入期間另占一份各列之淺複本(R-WRITE-03).
- 破壞性之行為變更(已於README〈Breaking changes〉說明):失敗一律reject `Error`、選項型別不合改reject、`opt`須為一般物件、`writeCsv`以改名取代目標等;`mat`模式之`[[]]`、非陣列之可迭代資料改reject;`ltdt`模式之無效`data`或`keys`改reject;晚於1.0.107者另列該節首段.

## 最近一次驗證

- 版本基準:wsemi 1.9.129(已安裝);版號1.0.107.
- 2026-12-28(dc1723):外審14條發現之修正.
  - 選項:`headers`之空位、回呼回傳Promise、診斷兩鍵之快照、回呼錯誤之判別.
  - 寫檔:開檔前讀完全部列與格、無資料時亦判定`keys`、取列與取格分報、讀取與編碼失敗之診斷輸出、判不出目標種類者不取代、相對路徑以呼叫時之工作目錄解析.
  - 測試:大檔兩案改驗全部內容,新增JSDoc範例之實跑.
  - 全套`npm test` 190 passing、`eslint` 0;改動行變異檢查227項殺226項(餘1項等價);改前改後對拍6501案0差異.
  - 主控驗收:寫出再讀回之隨機檢查(呼叫後立即改值、刪列、加列、換選項;含多批)400組0不合,改前8組不合.
