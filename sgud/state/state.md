# 狀態

本檔記載當前已開發功能之最新狀態(現況,不寫過程;過程見`sgud/exp/experience.md`),與規則帳本`sgud/rule/rulebook.md`(藍圖)比對即知尚未做到者.

## 功能現況

| 功能 | 狀態 | 規則帳本 | 測試檔 |
|---|---|---|---|
| `parseCsv`(CSV字串解析) | 已做:選項依型別拒收、回呼須同步回傳、不寫console、reject固定訊息之`Error`、`opt.debug`警告 | R-OPT-01、R-ERR-01 | `test/optTypes.test.mjs`、`test/parse.test.mjs` |
| `readCsv`(CSV檔讀取) | 已做:同`parseCsv`;`fp`於進入時定為絕對路徑(先於讀`opt`);路徑無效與檔案不存在分訊息;來源串流錯誤與解析錯誤分報 | R-PATH-01、R-OPT-01、R-ERR-01 | `test/optTypes.test.mjs`、`test/read.test.mjs`、`test/readOpt.test.mjs` |
| `writeCsv`格編碼(字串格引號加倍、非字串格加引號、換行移除) | 已做:委派wsemi`getCsvStrFromData` | R-WRITE-01、R-WRITE-02 | `test/writeQuote.test.mjs` |
| `writeCsv`無效`data`處置 | 已做:開檔前讀完全部列與格(各僅一次)、reject固定訊息、不開檔、既有檔保留;`[]`為合法且不讀`opt.kphead`內之鍵;`opt.keys`無效者不論有無資料皆拒收;原錯誤(含所拋之非`Error`值)經診斷出口 | R-WRITE-03、R-ERR-01 | `test/writeInvalid.test.mjs` |
| `writeCsv`分批編碼與串流 | 已做:估算字元數批界、不留單列尾批、BOM單獨寫、backpressure、等`drain`時串流出錯不懸置 | R-WRITE-04 | `test/writeBatch.test.mjs`、`test/writeLarge.test.mjs` |
| 主入口`dist`(UMD)可用 | 已做:ESM-only之`strip-bom-stream`打包進產物,不列為外部相依 | R-BUILD-01 | `test/distExternals.test.mjs` |
| `writeCsv`原子寫入與`fp`檢查 | 已做:同夾暫存檔改名取代、占用類重試、目標種類拒收(判不出者亦拒,開檔前與改名前皆保留`err.code`)、檢查與暫存檔及改名用同一絕對路徑、`fp`無效時不讀`opt`與`data` | R-WRITE-05、R-PATH-01 | `test/writeAtomic.test.mjs` |
| JSDoc之`@example` | 已做:逐段可直接執行,輸出與所寫相符 | (README與JSDoc) | `test/docExamples.test.mjs` |

## 已知缺口與待辦

- `fsChkFileTarget`對寫入檔名在各平台套Windows嚴格規則(POSIX上含`:`等之檔名不收).
- POSIX檔名上限以位元組計:`test/writeAtomic.test.mjs`「單列與長檔名可寫入」之中文長檔名於Linux超長而被拒(`invalid fp: file name too long`),該案只在Windows通過;程式行為正確,待改測試之檔名.
- 工作目錄本身之路徑含不合名稱之段者,`writeCsv`之相對路徑亦拒收(R-PATH-01已知①).
- `headers`為`false`時`csv-parser`強制關閉`strict`;`skipComments`給多位元組字元時僅比對首個byte(`csv-parser`行為).
- `writeCsv`之`mode: 'mat'`於寫入期間另占一份各列之淺複本(R-WRITE-03).
- 破壞性之行為變更(已於README〈Breaking changes〉說明):失敗一律reject `Error`、選項型別不合改reject、`opt`須為一般物件、`writeCsv`以改名取代目標等;`mat`模式之`[[]]`、非陣列之可迭代資料改reject;`ltdt`模式之無效`data`或`keys`改reject;晚於1.0.109、晚於1.0.108、晚於1.0.107者各列一段.

## 最近一次驗證

- 版本基準:wsemi 1.9.133(已安裝);版號1.0.109.
- 2026-12-31(sh2053):開檔前讀不到目標之種類者保留系統錯誤碼`err.code`,訊息不變;種類不符者照舊沒有.
  - `fsChkFileTarget`自身讀不到狀態時只回種類不合之訊息,故該訊息亦經`assertKind`取得錯誤碼(上層無權限時兩者皆讀不到).
  - 測試: `writeAtomic`改寫1案、另加2案;全套204案綠.改前之`src`下改寫之案轉紅,另2案為釘住之現行行為;改動行之機械變異18/18與逐條改回舊寫法2/2皆轉紅.
- 2026-12-29(cs1850):外審發現之修正.
  - 路徑:`readCsv`、`writeCsv`於進入時定為一個絕對路徑,其後只用它;`fp`無效即拒,不讀`opt`.
  - 資料與錯誤:空資料不讀`kphead`內之鍵、編碼所拋之字串不當成固定訊息、記錄回呼所拋之每一個錯誤.
  - 文件:`headers`給陣列時`mapHeaders`不被呼叫、寫入期間目標被換之訊息、`..`之收合.
  - 全套`npm test` 202 passing、`eslint` 0;改動行變異檢查101項全殺;改前改後對拍於Windows與Linux各3604案0差異.
