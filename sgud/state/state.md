# 狀態

本檔記載當前已開發功能之最新狀態(現況,不寫過程;過程見`sgud/exp/experience.md`),與規則帳本`sgud/rule/rulebook.md`(藍圖)比對即知尚未做到者.

## 功能現況

| 功能 | 狀態 | 規則帳本 | 測試檔 |
|---|---|---|---|
| `parseCsv`(CSV字串解析) | 已做:選項依型別拒收、不寫console、reject固定訊息之`Error`、`opt.debug`警告 | R-OPT-01、R-ERR-01 | `test/optTypes.test.mjs`、`test/parse.test.mjs` |
| `readCsv`(CSV檔讀取) | 已做:同`parseCsv`;路徑無效與檔案不存在分訊息;來源串流錯誤與解析錯誤分報 | R-OPT-01、R-ERR-01 | `test/optTypes.test.mjs`、`test/read.test.mjs`、`test/readOpt.test.mjs` |
| `writeCsv`格編碼(字串格引號加倍、非字串格加引號、換行移除) | 已做:委派wsemi`getCsvStrFromData` | R-WRITE-01、R-WRITE-02 | `test/writeQuote.test.mjs` |
| `writeCsv`無效`data`處置 | 已做:開檔前reject固定訊息、不開檔、既有檔保留;`[]`為合法;各列各格僅讀一次 | R-WRITE-03 | `test/writeInvalid.test.mjs`(12案) |
| `writeCsv`分批編碼與串流 | 已做:估算字元數批界、不留單列尾批、BOM單獨寫、backpressure、等`drain`時串流出錯不懸置 | R-WRITE-04 | `test/writeBatch.test.mjs`(9案)、`test/writeLarge.test.mjs` |
| 主入口`dist`(UMD)可用 | 已做:ESM-only之`strip-bom-stream`打包進產物,不列為外部相依 | R-BUILD-01 | `test/distExternals.test.mjs` |
| `writeCsv`原子寫入與`fp`檢查 | 已做:同夾暫存檔改名取代、占用類重試、目標種類拒收 | R-WRITE-05 | `test/writeAtomic.test.mjs` |

## 已知缺口與待辦

- `fsChkFileTarget`對寫入檔名在各平台套Windows嚴格規則(POSIX上含`:`等之檔名不收).
- `headers`為`false`時`csv-parser`強制關閉`strict`;`skipComments`給多位元組字元時僅比對首個byte(`csv-parser`行為).
- 破壞性之行為變更(已於README〈Breaking changes〉說明):失敗一律reject `Error`、選項型別不合改reject、`opt`須為一般物件、`writeCsv`以改名取代目標等;`mat`模式之`[[]]`、非陣列之可迭代資料改reject;`ltdt`模式之無效`data`或`keys`改reject.

## 最近一次驗證

- 版本基準:wsemi 1.9.122(已安裝);版號1.0.104.
- 2026-12-22(dc1117):原子寫入、選項型別、不寫console、固定`Error`訊息.全套`npm test` 165 passing、`eslint` 0;改動行變異檢查445項殺444項(餘1項等價);改前改後對拍(寫345次、解析與讀取各4900次)0差異;百萬列寫讀耗時與峰值記憶體無變慢.
