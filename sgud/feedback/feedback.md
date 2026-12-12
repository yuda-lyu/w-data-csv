# 回饋

本檔記任務結束時對自有套件、全域技能、全域設定之調整與抽提提案,一條一列,只增不改(處置結果另記一列,寫明承接哪一列).回饋為紀錄與提案,實際修改仍走各自之通報管道.

| 日期 | 類別 | 對象 | 內容 | 依據 |
|---|---|---|---|---|
| 2026-12-13 | 自有套件 | wsemi `getCsvStrFromData` | 整份資料之無效判定(`isearr`)使「僅含單一空列」之 data(`[[]]`、`[null]`、`['']`、`[{}]`、`[NaN]`)回 `{ error }`,但列數 ≥ 2 之同類列(`[[],[]]`、`[null,null]`)回字串.分批編碼(串流寫檔)之呼叫端因此須自行避免「只剩單一空列之批」(本套件 `getBatch` 把單列尾批併入前批).建議評估:提供不含整體判定之批次編碼(選項或另名函數),或於 JSDoc 載明此批界行為 | `node_modules/wsemi/src/getCsvStrFromData.mjs:94`、`node_modules/wsemi/src/isearr.mjs:23-54`;實測(wsemi 1.9.112)`[[]]` → `{ error: 'invalid data: must be an array of non-empty rows' }`、`[[],[]]` → `'\r\n\r\n'`(`sgud/rule/rulebook.md` R-WRITE-04) |
| 2026-12-13 | 自有套件 | wsemi `ltdtkeysheads2mat`(`_cellText.cellRep`) | `mode: 'ltdt'` 時 `null` 被轉為字串 `'null'`、`Date` 轉 ISO 字串、函式與 `Symbol` 轉 `'null'`;同一 `null` 在 `mode: 'mat'` 為空欄.致同一資料以兩種 mode 寫出之 CSV 不同.請評估是否為預期(CSV 輸出通常期望缺值為空欄);本套件不處理(改前即如此),往返測試之 ltdt 夾具改用 `undefined`(轉為空欄)避開 | `node_modules/wsemi/src/_cellText.mjs:12-13,38-50`、`node_modules/wsemi/src/_ltdtkeys2matCore.mjs:83`;`test/writeQuote.test.mjs`(ltdt 往返案) |
