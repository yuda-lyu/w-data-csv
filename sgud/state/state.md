# 狀態

本檔記載當前已開發功能之最新狀態(現況,不寫過程;過程見`sgud/exp/experience.md`),與規則帳本`sgud/rule/rulebook.md`(藍圖)比對即知尚未做到者.

## 功能現況

| 功能 | 狀態 | 規則帳本 | 測試檔 |
|---|---|---|---|
| `parseCsv`(CSV字串解析) | 未動 | — | 既有`test/`各檔 |
| `readCsv`(CSV檔讀取) | 未動 | — | 既有`test/`各檔 |
| `writeCsv`格編碼(字串格引號加倍、非字串格加引號、換行移除) | 已做:委派wsemi`getCsvStrFromData` | R-WRITE-01、R-WRITE-02 | `test/writeQuote.test.mjs` |
| `writeCsv`無效`data`處置 | 已做:開檔前reject固定訊息、不開檔、既有檔保留;`[]`為合法;各列各格僅讀一次 | R-WRITE-03 | `test/writeInvalid.test.mjs`(12案) |
| `writeCsv`分批編碼與串流 | 已做:估算字元數批界、不留單列尾批、BOM單獨寫、backpressure、等`drain`時串流出錯不懸置 | R-WRITE-04 | `test/writeBatch.test.mjs`(9案)、`test/writeLarge.test.mjs` |
| `writeCsv`中途失敗不留半檔 | **未做**(已知限制) | R-WRITE-05 | — |

## 已知缺口與待辦

- R-WRITE-05:開檔後之中途失敗(磁碟空間不足、其後批之取值拋錯)會留半檔且既有檔已被截斷;可行改法為同夾暫存檔再改名(見規則帳本),須使用者裁示後才做.
- `fp`無效(非字串)時仍reject原生`TypeError`物件,不在R-WRITE-03範圍.
- 破壞性之行為變更(已於README說明):`mat`模式之`[[]]`、非陣列之可迭代資料(字串、`Set`、產生器、字串列)改為reject;`ltdt`模式之無效`data`或`keys`改為reject(原為寫出只含BOM之檔並resolve).

## 最近一次驗證

- 版本基準:wsemi 1.9.112(已安裝);本套件`package.json`未於本輪變動.
- 2026-12-13:新增三測試檔(`writeQuote`8案、`writeInvalid`12案、`writeBatch`9案,共29案)與既有`writeLarge`.
  - 修前紅/修後綠:修前版對新增29案為7綠22紅,修後29/29綠.
  - 全套`npm test`連跑兩次:各44 passing、0 failing、0 pending(既有15案+新增29案;輸出中之`Row exceeds the maximum size`為既有`readOpt`案之預期錯誤列印).
  - L3新舊輸出對拍:23/23同、6/6預期差異;對拍工具以多寫一檔、少寫一檔、改一個數字三種變異自驗皆判為不同.
  - 往返(寫後再讀):修後2000組0筆不符,修前1750筆不符.
  - 變異檢查(`src`之改動行,150項):killed 140、survived 0、timeout 10(6案以`--bail --test-timeout`重跑後轉為被殺,4案為同步懸置或V8堆積記憶體不足崩潰而由既有案偵測);處置見該輪修正報告.
