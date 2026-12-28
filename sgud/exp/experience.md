# 累積經驗

本檔為執行工作時特有之累積經驗,留給後續之嘗試、執行與判斷,由agent自行編列、擴充與維護.過長時抽出舊者為`experience_<年月日>.md`,並於本檔註明何時抽出.

## writeCsv之格編碼改走wsemi(2026-12-13)

- **自寫複本會把舊缺陷帶著走**:`writeCsv`曾逐字複製wsemi舊版`getCsv`之格編碼(`replace`去換行、`isbol`、`cstr`),wsemi其後修正之引號加倍(1.9.108)與非字串格加引號(1.9.109)未傳到本套件.處置為刪除複本、改呼叫`getCsvStrFromData`,並於規則帳本R-WRITE-01列「單一擁有者」與盤點指令,使複本回來時可被機械查出.
- **wsemi以`isearr`判整份data**:`getCsvStrFromData`對「僅含單一空列」之data(`[[]]`、`[null]`、`['']`、`[{}]`、`[NaN]`)回`{ error }`,但列數≥2時各列為null、非陣列皆被當空列而回字串.因此分批時不得留單列之尾批(併入前批),否則一份合法之多列資料會因最後一批只剩一個空列而被判無效.
- **`ltdtkeysheads2mat`須帶`{ returnWithStateAndMsg: true }`**:不帶時錯誤回`[]`,舊碼因此寫出只含BOM之檔並resolve `finish`(使用者以為成功).帶之後以`state`判定並沿用其`msg`.
- **開檔截斷是非同步的**:`fs.createWriteStream`於下一輪事件迴圈才截斷既有檔,reject後立即讀檔看不出被清空,「無效data保留既有檔」之測試若只讀檔會對修前版也綠.改以包住`fs.createWriteStream`計呼叫次數(ESM之預設匯入為可變物件,可替換,測完於`after`還原並以同一性驗證),再加20ms等待後驗位元組.修前探測腳本亦須等待,否則誤判「保留」.
- **`ltdt`模式之`null`轉為字串`'null'`、`Date`轉ISO字串**屬`ltdtkeysheads2mat`之既有行為,往返測試之ltdt夾具改用`undefined`(轉為空欄),不屬本套件之規則.
- **批界以估算字元數而非列數**:列寬差異極大時(一列數十萬字元)以列數切批會超出字串上限;估算式為列尾2+Σ(字串格長度+3、其餘格27).單批遠低於V8字串上限,輸出與切分無關,以隨機資料對拍整段編碼(`test/writeBatch.test.mjs`)證明.
- **隨機差異測試要確認真的跨批**:初版隨機資料全落在單批,差異測試形同未測;改為每3案強塞4個500k~800k字元之大字串,並以彙總斷言(`maxChunks >= 4`、`nBig >= 6`)守住前提.
- **README曾記載舊缺陷為行為**(第16行「無效資料寫出只含BOM之檔」);改行為時須同步核對README之此類敘述.
- **首批於開檔前編碼**:使wsemi對整份data之判定與首批之取值錯誤都在開檔前reject;其後批之錯誤只能`ws.destroy()`並reject,既有檔已被截斷(R-WRITE-05,已知限制,可行改法為同夾暫存檔再改名,待裁示).
- **L3對拍**:新舊版輸出須雜湊整個輸出樹,並先以多寫一檔、少寫一檔、改一個數字三種變異驗工具;預期相同之資料集與預期不同之資料集分開列,後者逐一確認差異即為預期之修正.
- **估算批界不得多讀一次輸入**(外部審查指出,已修):初版以`for...of`逐格估算字元數、再交`getCsvStrFromData`(其以索引讀取)編碼,同一格被讀兩次且估算依賴`iterator`:含副作用getter之列輸出與整段編碼不同(估算讀到`A`、編碼讀到`B`),自訂`iterator`會拋錯之`Array`子類被誤判為無法轉換.改為`snapRow`以索引讀取各列各格**一次**成複本,估算與編碼皆用複本;`getMat`亦以索引一次讀出各列(檢查與寫出用同一份).`isarr`為型別標籤判定,偽造`Symbol.toStringTag='Array'`之類陣列(無`slice`、不可迭代)會通過,故不得假設`slice`或`for...of`可用.
- **`catch`範圍要對得上固定訊息之語意**:`invalid data: must be a readable array`僅指讀取`data`失敗;`opt.keys`之getter拋錯不在其中(`keys`、`kphead`於`try`之外讀取,僅`ltdt`模式讀取,比照`opt.mode`、`opt.bom`之取值,直接reject原錯誤).
- **等`drain`須同時等`error`**(外部審查指出,已修):只`once('drain')`時,串流於等候中出錯(磁碟已滿)不會再發`drain`,內部Promise永不落定且監聽器遺留(對外之`pm`仍由`error`事件reject,故呼叫端不卡).改為`on('drain')`與`on('error')`並於其一觸發時兩者皆`off`,其後依`ws.destroyed`停止寫入;測試以高水位1之`Writable`替身於`write`回呼回錯誤,斷言`write`次數、`drain`與`error`監聽器數.不另等`close`:Node於出錯時先`destroy`再發`error`,`close`為其後事件,等它屬冗餘(初版曾三者皆等,變異檢查顯示拿掉`close`之等候無任何案能分辨,故刪除).
- **變異檢查之存活者可由結構消除**:`getBatch`初版於`catch`之後仍有後備判定(`c`未定義時回同一固定訊息),使清空`catch`之變異輸出不變(等價);改為把判定與回傳全放進`try`、`catch`獨立回固定訊息,清空者即被既有案擊殺.`mat.length > 0`之守衛則以「`[]`只寫BOM、不寫入空批」之案(檢查`write`之各段)鎖住.backpressure之替身高水位須小於BOM(3位元組),否則「BOM之`write`後未等`drain`」之變異不可觀察.
- **Windows下`finish`早於檔案`close`**:測試於`writeCsv`resolve後立刻`unlinkSync`有`EPERM`/`EBUSY`風險;改為包`fs.createWriteStream`取得串流並等其`close`(`stream.closed`為真或`once('close')`)再刪,不以固定延時.
- **修前綠之案是刻意保留之行為守門**:換行移除、空列與空格、多批輸出、backpressure、其餘型別維持原寫法、有效data覆寫、`[]`合法等案於修前版亦通過(證明本輪未改既有行為),不是無鑑別力;修前紅/綠分列於修正報告.
- **變異鏡像之測試會遺留被截斷之版控內測試產物**:對變異版跑`write`類測試時,若變異使行程崩潰(如V8堆積記憶體不足、離開碼134),已開檔截斷之`./g-test-out.csv`(版控內之測試產物)留為0位元組而於`git status`現為已修改.收尾前以`git status`查有無非預期之已修改檔,以正確碼重跑全套(`write.test.mjs`會重寫該檔)後應回復為與HEAD相同.測試之暫存夾`test/_tmp/<案名>/`亦因崩潰而殘留,須手動清除.
- **新測試檔須在開跑變異檢查前先過專案之eslint**:本套件新測試檔曾有35處錯誤(引號、`brace-style`、`promise/param-names`、`no-new-wrappers`),修正雖不改語意,仍使已跑之變異檢查失效而須整輪重跑(約15分鐘).

## 原子寫入、選項型別與固定錯誤訊息(2026-12-22,dc1117)

- **`pipeline`任一段失敗,來源stream也會發`error`**:`pipeline`以同一錯誤`destroy`其餘各段.只聽來源之`error`就把「解析失敗」報成「讀檔失敗」,且只在讀取尚未結束(檔案大於串流緩衝)時發作——小檔之案全綠.改為以解析段是否先發`error`判別;測試須含二十萬列以上之檔.
- **使用端回呼`throw`假值會使promise永不結束**:`csv-parser`之`mapValues`／`mapHeaders`於末列(走`_flush`)拋`null`、`undefined`、`0`、`''`、`false`時,Node串流視為無錯誤.改前即如此;現以包裝改拋`Error`.
- **污染`Object.prototype.headers`為非函式值,會在`csv-parser`內部(`emit('headers')`,事件表繼承原型)拋錯**,與本套件是否讀繼承鍵無關;原型污染之案對`headers`用函式值.
- **惡意錯誤物件(取`code`／`message`即拋錯)之`Error`實例,會在Node串流內部先行拋錯(Uncaught)**;要測本套件之防護,用一般物件,或由非串流路徑(改名替身)注入.
- **替身串流於`write`內`destroy()`(無錯誤)會使等`drain`者永不結束**(`write`回`false`而`drain`、`error`皆不來);要測「未寫完即關閉」,在`final`內`destroy()`.
- **暫換`fs`成員之案逾時,替身會留給後案**,整串紅看似多個缺陷;先看第一個逾時者,跑新測試時給短逾時(30秒).
- **Windows上另一Node行程以一般`openSync`持檔,即足以使改名取代回`EPERM`**(`unlink`則不會),真實占用案不需獨占旗標;「放開後重試成功」之案以第一次改名失敗為放開時點,不以持有時間賭重試預算.
- **`strip-bom-stream@5`為ESM-only**:UMD產物之`require`得到`{ default }`,呼叫即`TypeError`;改前之`dist`同樣失敗(README早有註明);已改為打包進產物(R-BUILD-01),`test/distExternals.test.mjs`守住`external`清單.打包驗證要實際`require`產物並呼叫,只看打包成功不足.
- **用`getOptReader`即同時有了`opt.debug`行為**:`tag`、種類描述、預設描述三種引數只在`debug`警告可觀察,改壞它們時一般測試全綠;要以`debug: true`之案釘住完整訊息並寫進JSDoc.警告每行程同函數同鍵只出一次,同一測試檔內只能有一案觸發.讀取拋錯之鍵若自行略過(不呼叫讀取器),`debug`就不會警告.

## 讀取時點、診斷快照與測試鑑別力(2026-12-28,dc1723)

- **「呼叫後改動輸入不影響結果」要靠一次讀完,不是靠讀得早**:`mat`模式原在寫到該批時才讀格,只有第一批在開檔前讀,多批資料於呼叫後改動即新舊混雜;小資料全落在首批,測試全綠.凡分批處理使用端之陣列者,測試須含「第2批以後之列於呼叫後改動」.
- **目標之判定與路徑解析須先於執行任何使用端程式**:`opt`與`data`之getter都是使用端程式,可改變工作目錄.原註解寫「開檔前解析一次」,實際已在讀完資料之後.
- **允許清單優於拒絕清單**:以`['folder','link','other'].includes(種類)`判拒時,`fsGetEntryKind`回`{ error }`者`success`為`undefined`而放行;改判`['file','none']`即無此洞.
- **`fsGetEntryKind`之`error`已是去路徑之錯誤**(`operation failed (code EIO)`,保留`code`),不是系統原錯誤;測試之期望值照其JSDoc,不照注入之文字.
- **以文字判別錯誤來源會撞名**:使用端回呼可拋出與`csv-parser`固定訊息相同之文字.改記下錯誤物件本身再比同一性.`csv-parser`於`strict`不符時`emit('error')`後仍續解析同一段,故回呼之錯誤可能晚於解析器之錯誤,不可只看「回呼曾拋錯」.
- **`pickDiagOpt`以`o[k]`讀取,含繼承鍵**:不可直接交使用端之`opt`;先以`getOptReader`讀出兩鍵成一般物件再交給它.失敗時才讀,另有「呼叫後改動`opt`影響輸出」之問題.
- **wsemi之`ltdtkeysheads2mat`對空陣列提早回成功,不看`keys`**:選項之型別檢測與資料有無無關,故另以單欄樣本列判定.
- **大檔測試只驗大小與首尾等於沒驗內容**:以植入「第2批起第2格改為等長字元」「中段列a欄清空」之`src`副本實跑,舊兩案皆綠.改為由測試自行組出預期內容(不經`writeCsv`,否則寫與讀共同之缺陷看不出),寫檔比雜湊、讀檔逐列比對且只報第1個不符之列;各列各欄內容相異,錯位才看得出.
- **造「後批編碼失敗」**:取格提前後,一般資料無法使後批失敗(須單批逾字串上限).測試以暫換`RegExp.prototype.test`使指定之格拋錯代替,用畢還原.
- **`debug`警告每行程只出一次,使`test/optTypes.test.mjs`不能於同一行程重跑**:單一行程模式之變異檢查會自動退回逐行程模式,估時以逐行程計.
