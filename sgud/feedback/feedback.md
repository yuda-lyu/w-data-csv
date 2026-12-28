# 回饋

本檔記任務結束時對自有套件、全域技能、全域設定之調整與抽提提案,一條一列,只增不改(處置結果另記一列,寫明承接哪一列).回饋為紀錄與提案,實際修改仍走各自之通報管道.

| 日期 | 類別 | 對象 | 內容 | 依據 |
|---|---|---|---|---|
| 2026-12-13 | 自有套件 | wsemi `getCsvStrFromData` | 整份資料之無效判定(`isearr`)使「僅含單一空列」之 data(`[[]]`、`[null]`、`['']`、`[{}]`、`[NaN]`)回 `{ error }`,但列數 ≥ 2 之同類列(`[[],[]]`、`[null,null]`)回字串.分批編碼(串流寫檔)之呼叫端因此須自行避免「只剩單一空列之批」(本套件 `getBatch` 把單列尾批併入前批).建議評估:提供不含整體判定之批次編碼(選項或另名函數),或於 JSDoc 載明此批界行為 | `node_modules/wsemi/src/getCsvStrFromData.mjs:94`、`node_modules/wsemi/src/isearr.mjs:23-54`;實測(wsemi 1.9.112)`[[]]` → `{ error: 'invalid data: must be an array of non-empty rows' }`、`[[],[]]` → `'\r\n\r\n'`(`sgud/rule/rulebook.md` R-WRITE-04) |
| 2026-12-13 | 自有套件 | wsemi `ltdtkeysheads2mat`(`_cellText.cellRep`) | `mode: 'ltdt'` 時 `null` 被轉為字串 `'null'`、`Date` 轉 ISO 字串、函式與 `Symbol` 轉 `'null'`;同一 `null` 在 `mode: 'mat'` 為空欄.致同一資料以兩種 mode 寫出之 CSV 不同.請評估是否為預期(CSV 輸出通常期望缺值為空欄);本套件不處理(改前即如此),往返測試之 ltdt 夾具改用 `undefined`(轉為空欄)避開 | `node_modules/wsemi/src/_cellText.mjs:12-13,38-50`、`node_modules/wsemi/src/_ltdtkeys2matCore.mjs:83`;`test/writeQuote.test.mjs`(ltdt 往返案) |
| 2026-12-22 | 自有套件 | wsemi 原子寫入族 | 公開之 `fsWriteTextAtomic` 只收整段字串;分批串流寫檔者須自寫「暫存檔命名、占用類重試、改名前判目標種類、失敗清除」.本次依派工不提擴充,僅記錄供盤點:若日後公開「以暫存檔原子取代目標」之函數(或收串流／分段之原子寫入),內部已有之重試與種類判定即可沿用 | `src/WDataCsv.mjs` 之 `retryBusy`、`removeTmp`、`replaceTarget`;wsemi 1.9.122 `fsWriteTextAtomic` |
| 2026-12-22 | 自有套件 | w-package-tools `rollupFiles` | 外部相依為 ESM-only 時,UMD 產物以 `require()` 直接取用而得到 `{ default }`,執行即 `TypeError`,打包過程無任何警示.建議產物對外部預設匯入做 interop(或打包時偵測 ESM-only 之 external 並報錯) | 本套件 `dist/w-data-csv.umd.js` 之 `strip-bom-stream`;改版前後之產物呼叫 `parseCsv` 皆失敗 |
| 2026-12-28 | 自有套件 | wsemi `pickDiagOpt` | #5 以`opt[key]`讀取`logDetail`、`funLog`,繼承鍵(原型鏈上之同名鍵)亦生效;跨套件規格〈輸入參數之檢測機制〉V4為opt只讀自有屬性.直接以使用端之`opt`呼叫者皆受影響.建議改為只讀一般物件之自有屬性,或於JSDoc載明須先以`getOptReader`讀出再交入 | `node_modules/wsemi/src/pickDiagOpt.mjs:29-33`(wsemi 1.9.129);本套件改以`readDiagOpt`先行讀出(`src/WDataCsv.mjs`) |
| 2026-12-28 | 自有套件 | wsemi `ltdtkeysheads2mat` | #6 `ltdt`為空陣列時提早回成功而不檢測`keys`,故無效之`keys`是否被指出取決於有無資料;同一規格之裁示為型別檢測與資料有無無關.建議空陣列時亦先判定`keys` | `node_modules/wsemi/src/ltdtkeysheads2mat.mjs:70-80`(wsemi 1.9.129);本套件於無列時另以單欄樣本列判定(`src/WDataCsv.mjs`之`getMat`) |
