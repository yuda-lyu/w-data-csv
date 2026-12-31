# 規則帳本

本檔為套件設計與開發階段之規則帳本(藍圖),為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.當前已做到哪些記於`sgud/state/state.md`.過長時依類型拆為`rulebook_<類型>.md`,本檔只留索引.

## 規則索引

| 規則 | 類型 | 摘要 | 狀態 |
|---|---|---|---|
| R-WRITE-01 | writeCsv | 格編碼之單一擁有者為wsemi `getCsvStrFromData`,本套件不自寫引號規則 | 已套 |
| R-WRITE-02 | writeCsv | 字串格內雙引號寫為兩個雙引號;非字串格轉出之文字含分隔字元者加引號 | 已套 |
| R-WRITE-03 | writeCsv | `data`於開檔前讀完並檢查,無效者以固定訊息reject,不開檔、既有檔原樣保留;空陣列為合法資料 | 已套 |
| R-WRITE-04 | writeCsv | 分批編碼與串流寫出:批界以估算字元數、不留單列尾批、BOM單獨寫、撞backpressure等drain | 已套 |
| R-WRITE-05 | writeCsv | 原子寫入:同夾暫存檔寫完關閉後改名取代目標;任何失敗保留原檔、不遺留暫存檔 | 已套 |
| R-PATH-01 | `readCsv`、`writeCsv`之`fp` | 進入函數時即定為一個絕對路徑,其後之檢查、開檔、暫存檔與改名都只用它;`..`依字面收合 | 已套 |
| R-OPT-01 | 三函數之選項 | 只讀一般物件之自有屬性;未給與讀取拋錯維持預設;切欄相關鍵型別不合即reject | 已套 |
| R-BUILD-01 | `toolg/gDistRollup.mjs`之`external` | 只列`require`後即為可呼叫者之套件;ESM-only者打包進產物 | 已套 |
| R-ERR-01 | 三函數之失敗 | 一律reject固定詞彙之`Error`,不寫console,原錯誤只經診斷出口 | 已套 |

## R-WRITE-01 格編碼之單一擁有者為wsemi

- **規則**:`writeCsv`內不得有自寫之格編碼(字串格加引號、換行移除、布林與數值轉文字、非字串格轉字串),一律經wsemi之`getCsvStrFromData(rows, false)`;BOM由`writeCsv`自行單獨寫入(`bom`行為不變).`ltdt`轉`mat`之單一擁有者為wsemi之`ltdtkeysheads2mat`.
- **why**:曾自寫逐字複本(自wsemi舊版`getCsv`複製),舊版缺陷(R-WRITE-02)隨複本留存,wsemi修正後本套件仍未修.
- **盤點指令**(於套件根):
  - `git grep -nE "wsemi/src/(isbol|cstr|replace)\.mjs" -- src` → 0筆(格編碼用之三函數不得再被引入).
  - `git grep -n "^import getCsvStrFromData" -- src` → 1筆(匯入).
  - `git grep -nE "getCsvStrFromData\(" -- src` → 1筆(呼叫站點為`getBatch`;註解中之函數名不帶括號,不計).
  - `git grep -nE "isbol|cstr\(|replace\(" -- src/WDataCsv.mjs` → 0筆.
- **站點全集**:格編碼站點1個(`getBatch`);已套1、未套0、刻意不套0.
- **對應測試**:`test/writeQuote.test.mjs`(位元組與往返)、`test/writeBatch.test.mjs`(隨機資料之輸出等同整段編碼).
- **依賴**:`package.json`之`wsemi`須在1.9.109以上(引號加倍1.9.108、非字串格加引號1.9.109);現為`^1.9.112`.

## R-WRITE-02 引號與分隔字元

- **規則**:①字串格(`typeof v === 'string'`)內之`"`寫為`""`,以雙引號包住,格內CR、LF移除(RFC 4180 §2第7點);②非字串格經`cstr`轉出之文字含`,`、`"`、CR、LF者比照字串格;③布林為`true`/`false`、數值依原值轉字串,皆不加引號;④表頭列之格(`kphead`或鍵名)同字串格.
- **實測**(`cstr`,wsemi 1.9.112):轉出含分隔字元者只有`String`包裝物件與`Symbol`(含其包裝物件,文字為`Symbol(...)`);`BigInt`、`Number`包裝物件、`Infinity`、`-0`、`1e21`不含;`null`、`undefined`、`NaN`、物件、陣列、`Date`、函式、`Boolean`包裝物件轉出空字串.
- **盤點指令**:本規則之實作在wsemi,以測試為準:`npx mocha --no-parallel test/writeQuote.test.mjs`(本套件內無引號規則之站點,見R-WRITE-01之盤點).
- **對應測試**:`test/writeQuote.test.mjs`之8案(位元組、表頭、ltdt往返、mat往返、換行移除、String與Symbol、其餘型別不變、bom).
- **已知**:`mode: 'ltdt'`時各格先經wsemi之`ltdtkeysheads2mat`轉為mat之格,不屬本套件之規則;2026-12-13以`wsemi` 1.9.112實測:`null`為字串`null`、`undefined`為空字串、`Date`為ISO字串、物件與陣列為JSON字串、布林為字串`true`/`false`、數值維持數值.故規則③(`mat`模式下`null`、`Date`、物件等為空欄)只適用`mode: 'mat'`,README與JSDoc已分述(`test/`未另鎖此行為,屬wsemi之行為).

## R-WRITE-03 無效data之處置

- **規則**:`writeCsv`於`fs.createWriteStream`之前:①檢查`data`為陣列(`isarr`,以型別標籤判定);②`mode: 'mat'`時各列須為陣列(`isarr`),以索引讀取各列**一次**並複製各格(`snapRow`);③`mode: 'ltdt'`時經`ltdtkeysheads2mat(..., { returnWithStateAndMsg: true })`判定(各列為物件、`opt.keys`),沿用其訊息;無列時wsemi不看`keys`即回成功,故改以單欄之樣本列判定,`opt.keys`無效者不論有無資料皆拒收,此時不交出`kphead`(無表頭可輸出,而wsemi會讀取其內之鍵);④首批於開檔前編碼,取得`getCsvStrFromData`對整份data之判定(僅含單一空列如`[[]]`為無效)與首批編碼之錯誤;wsemi以同一個`{ error }`回報判定訊息與編碼時所拋之值(可為任何型別,含字串),故只認與該固定訊息完全相同者(`msgEmptyRows`)為判定結果,其餘皆為編碼失敗並經診斷出口.任一不成立即`reject`固定訊息之`Error`、不開檔、既有檔原樣保留.空陣列`[]`為合法資料(與wsemi一致):寫出只含BOM之檔(`bom: false`為空檔).
- **訊息(固定字串,不回顯輸入值或原錯誤文字)**:`invalid data: must be an array`、`invalid data[i]: must be an array`、wsemi之`invalid ltdt[i]: must be an object`與`invalid keys: ...`、`invalid data: must be an array of non-empty rows`、`invalid data: must be a readable array`(讀取`data`之列時拋錯,如取列之getter)、`can not convert data to csv`(取格值〔`ltdt`為欄值〕或編碼拋錯;兩種`mode`同).此兩者之原錯誤經診斷出口輸出(R-ERR-01).`opt.keys`、`opt.kphead`讀取拋錯即`invalid opt.keys|kphead: …`(決定輸出欄位,不取預設);`mode: 'mat'`不讀這兩鍵.
- **讀取原則**:全部列與格於開檔前由`getMat`讀完,其後不再讀使用端之`data`,故呼叫後改動`data`不影響輸出;`getBatch`只讀`getMat`所建之複本.以索引讀取(同wsemi),各列、各格只讀一次,不依賴`iterator`或`slice`;空位照`data[i]`讀取(同wsemi,不另查自有鍵).`mode: 'mat'`之代價為各列之淺複本,大小同原列陣列、不複製字串內容(2026-12-28實測:10萬列×3欄約19 MB,40萬列×20欄約162 MB;`ltdt`本即另建一份).偽造`Symbol.toStringTag='Array'`之類陣列(`isarr`為真)之輸出等同整段交給`getCsvStrFromData`.
- **改前行為**(2026-12-13實測,修前紅):`mat`模式非陣列或列不是可迭代者reject原生`TypeError`且既有檔被清為0 byte;`ltdt`模式幾乎一切無效`data`(含`undefined`、`'abc'`、`[[1,2]]`)皆resolve `finish`而既有檔只剩BOM;`mat`模式字串、`Set`、產生器等可迭代者被當資料寫出.
- **盤點指令**:`git grep -nE "getMat\(|getBatch\(mat, 0, optDiag\)|writeTmp\(" -- src` → 3筆,`writeCsv`內依序為`getMat(`、`getBatch(mat, 0, optDiag)`、`writeTmp(`(開檔在`writeTmp`內);`git grep -nE "data\[i\]" -- src` → 1筆(`getMat`內取列),其後之函數不得再收`data`.
- **站點全集**:`writeCsv`之`data`入口1個;`fp`之檢查見R-WRITE-05.
- **對應測試**:`test/writeInvalid.test.mjs`(以`fs.createWriteStream`呼叫次數判定「不開檔」,因開檔截斷為非同步,reject後立即讀檔看不出);呼叫後改動`data`見`test/writeBatch.test.mjs`.

## R-WRITE-04 分批編碼與串流寫出

- **規則**:`getBatch`以估算字元數累計達`nBatchChars`(1000000)即成一批(字串格取其長度+3、其餘格27、列尾2);批至少含1列,**不留單列之尾批**(剩1列時併入該批),因`getCsvStrFromData`視僅含單一空列之data為無效;BOM單獨`write`;每次`write`回傳`false`即等`drain`才續寫,等候中串流出錯(`error`;Node於出錯時先`destroy`再發`error`,不另等`close`)亦結束等候,兩個等候用之監聽器皆於結束時移除,其後`ws.destroyed`即停止寫入(串流錯誤由`ws.on('error')`記下,待`close`後判定並拋固定訊息);`[]`無列可寫,不編碼、不寫入批(只寫BOM);後批編碼出錯(wsemi回`{ error }`)時`ws.destroy()`並拋固定訊息(`can not convert data to csv`或wsemi之訊息),由R-WRITE-05清除暫存檔.
- **why**:整段字串會撞V8 MAX_STRING_LENGTH(約5.4億字元,`test/writeLarge.test.mjs`);單批約100萬估算字元遠低於上限.輸出須與批次切分無關.
- **估算之限制**:非字串格一律以固定值估算,不計其轉出文字之長度(如轉出文字極長之`String`包裝物件、超大`BigInt`);此類格之總長達數億字元時,單批仍可能逼近字串上限.一般資料(數值、布林、`null`、字串)不受影響,視為已知限制,不為此另增估算成本.
- **盤點指令**:`git grep -nE "nBatchChars|ws\.write|ws\.on\('drain'" -- src`(2026-12-13)→ `nBatchChars`3筆(定義1、註解1、`getBatch`使用1)、`ws.write`1筆(`put`)、`ws.on('drain'`1筆(`put`).
- **對應測試**:`test/writeBatch.test.mjs`(空列邊界、批界後接空列、單批遠低於上限、批界之契約〔估算差1即改批〕、隨機資料等同整段編碼、可讀取之特殊輸入、空陣列、等drain時串流出錯、backpressure〔高水位小於BOM,含監聽器不累積〕、呼叫後改動`data`);`test/writeLarge.test.mjs`(644 MB,與測試自行組出之內容比長度與雜湊,不只看大小).後批編碼失敗無法以一般資料造出(須單批逾字串上限),測試以暫換之`RegExp.prototype.test`使指定之格拋錯(`test/writeInvalid.test.mjs`).「批界之契約」為白箱案,釘住估算常數(規則本身之一部分),日後調整估算須同改規則與該案.
- **wsemi批邊界實測**(1.9.112,`getCsvStrFromData(batch, false)`):`[[]]`、`[null]`、`['']`、`[{}]`、`[NaN]`回`{ error: 'invalid data: must be an array of non-empty rows' }`;`[[],[]]`、`[[null]]`、`[[undefined]]`、`[['']]`、`[null,null]`、`[1,2]`(各格為非列者視為空列)皆回字串;`[]`回空字串.故批長度須≥2,或其唯一一列非空.

## R-WRITE-05 原子寫入

- **規則**:①`fp`依R-PATH-01於讀`opt`與`data`之前判定,無效即reject而不讀兩者(同`parseCsv`、`readCsv`);目標之狀態以絕對路徑判定:`fsChkFileTarget`(非空字串、非純空白、無NUL、合法檔名〔各平台皆套Windows規則〕、非資料夾與特殊項目、上層非檔案),另以`fsGetEntryKind`(不跟進連結)只收`file`與`none`(`fsChkFileTarget`放行指向一般檔之連結),讀不到種類者亦以同一訊息拒收並附系統錯誤碼`err.code`(`fsChkFileTarget`自身讀不到狀態時不回錯誤碼,故其回種類不合之訊息者仍經`assertKind`取得;種類不符者無`err.code`);失敗一律非同步reject.②暫存檔`genTmpFilePath('tmp', { fd: <目標資料夾>, prefix: '<檔名>.' })`,以`wx`排他建立.③全部寫完且串流`close`後(`writableFinished`為真)才改名;④改名與刪除暫存檔遇`EPERM`、`EBUSY`、`EACCES`重試3次(非阻塞,50、100、150毫秒;同wsemi `fsWriteTextAtomic`),用盡即reject,**不退回就地覆寫**;每次改名前以同一函數(`assertKind`)重判目標種類,判不出者以其錯誤碼走同一重試,用盡即`can not replace target file`;種類為資料夾、連結或特殊項目者以開檔前之同一訊息(`invalid fp: must be a file or not exist`,無`err.code`)reject;皆不取代.⑤任何失敗刪除本次暫存檔、目標不動;`EEXIST`(非本次建立)不刪;刪不掉只經診斷出口回報,不蓋掉原失敗.
- **已知(刻意不處理)**:取代建立新檔,原檔之權限／屬性不沿用、其他硬連結仍指向舊內容;行程於寫入中途被終止可能留下`.tmp`;上層資料夾不存在時reject(不建立,同改前);POSIX上唯讀目標會被取代(`rename`語意),Windows上reject.
- **盤點指令**(於套件根):
  - `git grep -nE "^[^/]*createWriteStream\(" -- src` → 1筆(`writeTmp`,對象為暫存檔).
  - `git grep -nE "fs\.promises\.(rename|unlink)\(" -- src` → 2筆(`replaceTarget`之改名、`removeTmp`之刪除),兩者皆包於`retryBusy`.
  - `git grep -nE "fsGetEntryKind\(|assertKind\(" -- src` → 3筆(`assertKind`內之判定1筆,開檔前與改名前各呼叫1筆).
  - `git grep -nE "writeFileSync|writeFile\(|copyFile|appendFile" -- src` → 0筆(不得出現就地寫入之備援).
- **對應測試**:`test/writeAtomic.test.mjs`(含另一行程持檔之真實占用案、目錄連結、寫入期間換目標、判不出目標種類、`opt`與`data`取值或寫入期間改變工作目錄、並行寫入同一目標).

## R-PATH-01 fp之定錨

- **規則**:`readCsv`、`writeCsv`於執行任何使用端程式(`opt`與`data`之getter)之前,以`getFpAbs`(`path.resolve`)把`fp`轉為絕對路徑,其後之檢查、開檔、暫存檔與改名都只用此路徑.`..`依字面收合,不經連結解開.字面判定(`chkPath`)以原寫法為之且先於轉換:轉換後看不出空字串、結尾之分隔字元與`.`、收合`..`後消失之純空白段;名稱(Windows保留名等)、檔名長度與目標狀態由`fsChkFileTarget`以絕對路徑判定.取不到工作目錄(已被刪除)時`path.resolve`拋出系統原文,`getFpAbs`回`''`:`readCsv`報`invalid fp: must be an existing file`,`writeCsv`報`invalid fp: must be under a folder`.
- **why**:POSIX之系統呼叫先解開連結才處理`..`,`path.resolve`則依字面;檢查用原寫法而寫入用轉換後者,`連結/../a.csv`之檢查與寫入即為不同檔(Linux實測),絕對寫法者則暫存檔與目標不在同一資料夾.Windows上Node於呼叫系統前即依字面收合,看不出此差異.
- **盤點指令**:`git grep -nE "path\.resolve\(" -- src` → 1筆(`getFpAbs`);`git grep -nE "getFpAbs\(" -- src` → 2筆(`readCsv`、`getFpTarget`);`git grep -nE "fsIsFile\(|createReadStream\(|fsChkFileTarget\(" -- src` → 3筆,引數皆為`fpAbs`;`git grep -nE "chkPath\(" -- src` → 2筆,引數為`fp`.
- **站點全集**:2個(`readCsv`、`writeCsv`);已套2、未套0、刻意不套0.
- **已知**:①工作目錄本身之路徑含純空白之段,或(Windows)以點、空白結尾之段者,`writeCsv`之相對路徑亦拒收,與該檔之絕對寫法相同;②`readCsv`於POSIX亦收`a.csv/`、`不存在/../a.csv`(同Windows).
- **對應測試**:`test/writeAtomic.test.mjs`(各步驟所用之路徑、`連結/..`〔須於POSIX執行才有鑑別力〕、原寫法之字面判定、取不到工作目錄)、`test/readOpt.test.mjs`(`opt`取值改變工作目錄、檢查與開啟之路徑)、`test/optTypes.test.mjs`(`fp`無效時不讀`opt`).

## R-OPT-01 選項之讀取與型別

- **規則**:以wsemi `getOptReader`讀取,只讀一般物件之自有屬性;`undefined`、`null`、讀取拋錯之透傳鍵視為未給(不傳給`csv-parser`);傳給`csv-parser`之物件無原型(其以`(opts||{}).escape`直讀).切欄相關鍵「給了而型別不合」即reject `invalid opt.<鍵>: must be <種類>`(不含傳入之值);`opt`非一般物件即reject `invalid opt: must be a readable object`(`null`視同未給).`opt.debug === true`時,改用預設之鍵(`mode`、`bom`之值不合,讀取拋錯之透傳鍵)各警告一次(同步交`opt.funLog(訊息, 資訊物件)`,未給者`console.warn`;由`getOptReader`輸出,訊息含函數名、鍵名、種類與預設,不含傳入之值).

| 鍵 | 可用值 | 無效時 |
|---|---|---|
| `mode` | `'ltdt'`、`'mat'` | 取`'ltdt'` |
| `headers` | 布林(`true`視為未給)、元素為字串／有限數字／`null`／`undefined`之陣列(以`strictArr`讀取:檢測時複製、只用複本,空位為`undefined`而不取原型上之同名索引);`mode: 'mat'`時不作用而仍檢測型別(給了就檢測,同其他鍵) | reject |
| `separator`、`newline` | 單一位元組之單字元字串 | reject |
| `quote` | 同上或`''`(關閉引號) | reject |
| `escape` | 同上或`''`、`false`(同`quote`) | reject |
| `skipLines` | 非負整數(數字字串亦可) | reject |
| `maxRowBytes` | 正整數(數字字串亦可) | reject |
| `strict` | 布林 | reject |
| `skipComments` | 布林或單一字元 | reject |
| `mapHeaders`、`mapValues` | 函數(`mapHeaders`只在以第1列為標頭時被`csv-parser`呼叫,`headers`給陣列或`false`、`mode: 'mat'`時不呼叫),須同步回傳(`csv-parser`同步取用回傳值:回傳Promise者拋錯並先標記該Promise為已處理;拋假值時改拋`Error`,否則末列走`_flush`者promise永不結束) | reject |
| `bom`(`writeCsv`) | 布林 | 取`true` |
| `keys`、`kphead`(`writeCsv`之`ltdt`) | 型別由wsemi `ltdtkeysheads2mat`判定(不論有無資料) | 讀取拋錯即reject |
| `funLog`、`logDetail` | 函數、`true` | 不輸出 |

- **回傳Promise之判定範圍**:依wsemi `ispm`(標籤判型,見其JSDoc):一般Promise、`async`函數之回傳與未改標籤之子類皆判得出;自訂`Symbol.toStringTag`之子類與其他帶`then`之物件照一般值成為格值,標籤偽造為`Promise`之物件則被拒.此為該函數之既定語意,本套件不另寫判定.
- **診斷輸出之兩鍵**:於業務鍵之後以同一讀取器各讀一次成快照(`readDiagOpt`),只讀自有屬性,呼叫後改動`opt`不影響該次輸出.wsemi之`pickDiagOpt`以`o[k]`讀取(含繼承鍵),故不得直接以使用端之`opt`呼叫.

- **盤點指令**:`git grep -nE "haskey|lodash-es/get\.js'.*opt|get\(opt" -- src` → 0筆;`git grep -nE "getOptReader\(" -- src` → 2筆(`genOptCsvParse`、`writeCsv`);`git grep -nE "pickDiagOpt\(" -- src` → 1筆(`readDiagOpt`);`git grep -nE "wrapCallback\(" -- src` → 2筆(`mapHeaders`、`mapValues`;三函數之使用端回呼除`funLog`外僅此二者,`funLog`回傳之Promise由wsemi處理).
- **對應測試**:`test/optTypes.test.mjs`(11個透傳鍵×{有效、`undefined`／`null`、型別不合、繼承鍵、自訂原型、讀取拋錯}、單位元組界線0x7f／0x80、`headers`之空位、回呼回傳Promise、診斷兩鍵之快照與繼承鍵、`debug`警告之函數名與訊息).

## R-ERR-01 失敗之回報

- **規則**:三函數失敗一律reject `Error`,訊息為固定詞彙、不含輸入值與路徑;檔案系統錯誤碼(大寫字母數字底線者)保留於`err.code`.不寫console;原錯誤僅於`opt.funLog`為函數或`opt.logDetail === true`時經wsemi `getDiag`輸出.解析段之固定訊息`Row length does not match headers`、`Row exceeds the maximum size`原樣沿用,其餘為`can not parse csv`;使用端回呼所拋者以錯誤物件本身判別(`errsCallback`,記錄該次解析所拋之每一個),文字與固定訊息相同、拋錯多次時亦為`can not parse csv`;`readCsv`只有來源串流自身之錯誤報`can not read file`——`pipeline`任一段失敗會以同一錯誤`destroy`來源,故以解析段是否先發`error`判別.`writeCsv`讀取`data`或編碼失敗之原錯誤同樣經診斷出口.
- **不另處理**(2026-12-28實測無可達之輸入):`csv-parser`與`strip-bom-stream`之建構於選項通過R-OPT-01後不拋錯(1167組選項0次);同組成之管線以8種內容、6種切段長度、4組選項執行192次,48次失敗皆由解析段先出錯,`strip-bom-stream`與收集段0次.故不為「建構拋錯時關閉來源」「中段出錯另立訊息」增加程式.
- **`csv-parser`於回呼拋錯後不再呼叫回呼**(2026-12-29以3.2.1實測:兩種回呼、4種內容經本套件,另直接逐段寫入,各僅1次),故記錄多個錯誤屬不依賴此行為之防護,測試以替身造出第2次拋錯.
- **不經診斷出口者**:取原錯誤之`code`、`message`時拋錯(改視為無碼、無固定訊息,原錯誤本身仍已輸出);`fp`之判定(訊息即為原因);`opt`各鍵讀取拋錯(由`getOptReader`處理,訊息含鍵名).
- **盤點指令**:`git grep -nE "^[^*/]*console\." -- src` → 0筆;`git grep -nE "Promise\.reject\(" -- src` → 2筆(`parseCsv`、`readCsv`,皆經`toError`／`toErrorParse`);`git grep -nE "diagFail\(" -- src` → 7筆(解析、讀檔、編碼、讀取`data`、刪暫存檔、寫檔、改名各1).
- **對應測試**:`test/optTypes.test.mjs`(主控台0行、`funLog`／`logDetail`、大檔解析失敗不誤報讀取失敗、回呼所拋文字與固定訊息相同〔含拋錯2次〕)、`test/writeInvalid.test.mjs`(讀取與編碼失敗之診斷輸出,含所拋非`Error`者)、`test/readOpt.test.mjs`.

## R-BUILD-01 產物之外部相依

- **規則**:`toolg/gDistRollup.mjs`之`external`(內建模組除外)各套件,於CommonJS以`require`取得者須即為本套件所用之預設匯出(函數).ESM-only套件經`require`得到之命名空間物件不可呼叫,須自`external`與`globals`移除,打包進產物(現為`strip-bom-stream`).
- **盤點指令**:`node -e "for(const n of ['csv-parser','strip-bom-stream'])console.log(n,typeof require(n))"` → `csv-parser function`(可列外部)、`strip-bom-stream object`(不可列).
- **對應測試**:`test/distExternals.test.mjs`.發布時產生之`dist`另須實際`require`並呼叫`parseCsv`、`readCsv`確認.
