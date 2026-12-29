# 下載分類助手

Microsoft Edge 擴充功能：攔截下載、依規則分類到子資料夾、追蹤來源，並在需要時詢問分類與歸因。

產品優先順序見 [ROADMAP.md](./ROADMAP.md)。

## 快速開始

```bash
npm install
npm run build
```

於 `edge://extensions` 啟用開發人員模式，載入 `dist/` 目錄。

## 核心概念

本擴充功能將 **分類**（存到哪個資料夾）與 **歸因**（來源記錄為哪個網站）分開處理：

| 概念 | 說明 |
|---|---|
| **分類** | 決定下載檔案的子資料夾路徑（`onDeterminingFilename` 時套用） |
| **歸因** | 決定紀錄中的 `attributed_site` 與可選的檔名網域前綴 |
| **分類詢問** | 下載完成後彈窗，可建立規則（適用所有網站） |
| **歸因詢問** | 僅在「歸因詢問網站」下載完成後，彈窗選擇 A→B 來源 |

**重要**：確認歸因或儲存規則**不會搬移**已下載的檔案，只影響紀錄與之後的下載。

## 分類優先順序

下載當下依序匹配，命中即停止：

1. **網站分類**（設定頁或 Popup 快速設定）
2. **自定義分類規則**（進階；同一規則內多條件為 **OR**）
3. **副檔名對照表**
4. **啟發式 fallback**（來源網域 → 頁面路徑 → 檔名）
5. `Others/`

### 目標資料夾的名稱

- 資料夾一律建立在瀏覽器的下載資料夾內。瀏覽器不接受的名稱會自動調整，紀錄也顯示調整後的名稱：`< > : " | ? *` 與控制字元改為 `_`；去掉每層開頭與結尾的空白、`.`、`~`；Windows 保留名稱（如 `CON`）與 `.local`、`.lnk`、`.scf`、`.url` 結尾補上 `_`（例如 `Sites/nas.local` → `Sites/nas.local_`）
- 檔名分隔符中不能使用的字元同樣改為 `_`。分隔符可用 `/` 或 `\`，會依網站各建一層資料夾（例如 `Archives/forum.test/a.zip`）
- 檔案本身的副檔名是 `.url`、`.lnk`、`.scf`、`.local` 時不改名；瀏覽器會拒絕分類路徑，把檔案以原檔名存到下載資料夾最上層

### 其他下載工具

其他擴充功能（例如批次或圖庫下載工具）啟動的下載也會套用這裡的分類，**它們指定的資料夾與檔名會被取代**。這是瀏覽器的限制：只要本擴充功能啟用，就讀不到也無法保留對方指定的路徑。這類下載不會自動開啟詢問視窗，但仍會留下紀錄，可從 Popup 的「待分類下載」手動設定規則。

### 何謂「未分類」（會觸發分類詢問）

- 未命中 **網站分類**
- 未命中含 **網域條件**（來源站、下載站、來源頁）的 **自定義規則**
- 僅命中副檔名對照或啟發式分類 → **仍算未分類**，會詢問

詢問頁建立規則時，已知來源站或下載站就只預先勾選網站，不勾副檔名。條件為 OR，兩個都勾會讓其他網站的同類檔案也套用這條規則。

## 歸因邏輯

### 平常下載（所有網站）

下載當下解析來源，優先順序：

1. 直接點到該檔案的跨站連結所在頁面（`referrer` 為空或與該頁同站時才採用；連結若是開啟網頁而非直接下載則不採用）
2. HTTP `referrer`
3. 目前分頁，僅限與下載 URL 同站時
4. 下載 URL 的網域（fallback）

**不會**自動將 A 站（論壇）套用到 B 站（網盤）下載。

### 歸因詢問（僅指定網站）

預設詢問站：`mega.nz`、`mediafire.com`、`drive.google.com`、`dropbox.com`、`pan.baidu.com`

只要下載頁面（referrer）、最初的下載網址或最終網址任一屬於這些網站，就視為從該站下載；檔案由其他主機（CDN）或 `blob:` 網址提供時也適用。因此在這些網站的頁面上點擊外部檔案連結，也會詢問。候選來源全部都是網盤本身時，不會自動跳出歸因詢問；仍可從 Popup 的「待分類下載」手動開啟。

完成下載後，詢問頁顯示候選來源：

- 外連點擊紀錄（A 站點擊到 B 站）
- 分頁導覽鏈（A 站導覽到 B 站）
- referrer、下載站 fallback

若曾為同一個詢問網站確認過某個來源，且這次也有從該來源點擊或導覽過來的紀錄，詢問頁會預選該來源並標示「先前確認過」。這只是預選，不會自動寫入。

使用者確認後才寫入 A→B 歸因。確認後即固定，之後再開啟詢問頁只能建立規則，不會再改動來源。

### 外連點擊追蹤

Content Script 記錄：

- 跨站外連點擊
- 同站連到「已知網盤網域」的連結

有效期限由 **待歸因有效時間** 控制（與 session 暫存一致）。

## 使用者介面

| 介面 | 功能 |
|---|---|
| **Popup** | 當前網站分類狀態、快速儲存網站分類、待分類下載、統計 |
| **設定頁** | 完整規則、歸因、檔名、歷史匯入、JSON 匯出 |
| **詢問頁** | 歸因選擇 + 建立分類規則 |

- 當前網站已有較廣的網站分類（例如 `*.fanbox.cc`）時，Popup 編輯的就是那條規則：表單會顯示適用網域，儲存後網域不變。
- 設定頁開著時，從詢問頁或 Popup 新增、修改的規則會即時併入，未儲存的編輯會保留；同一條規則兩邊都改時，以剛存入的為準。
- 儲存時只寫入這個分頁改過的區塊（一般設定、網站分類、自定義規則、副檔名對照），不會蓋掉其他設定分頁存入的內容。副檔名對照與一般設定不會逐項合併：兩個分頁都改了同一區塊時，以後存的為準。
- 設定載入失敗時會顯示訊息並停用儲存，避免清空規則。
- 儲存失敗（例如磁碟已滿）時會顯示「儲存失敗」。

## 設定項目

| 設定 | 效果 |
|---|---|
| 未分類提示 | 控制自動彈出的分類詢問；關閉後仍可從 Popup 的「設定規則」手動開啟 |
| 檔名加網域 | 在檔名加 `attributed_site` 前綴或後綴 |
| 待歸因有效時間 | 外連點擊暫存與歸因候選有效期 |
| 已知網盤網域 | Content Script 追蹤哪些網盤連結 |
| 歸因詢問開關 / 網站清單 | 控制 A→B 歸因詢問 |
| 網站分類 | 依網域指定資料夾（優先於自定義規則） |
| 自定義規則 | 多條件進階匹配 |
| 副檔名對照 | 依副檔名分資料夾 |

輸入格式：

- 網站分類、自定義規則的來源網域、已知網盤網域、歸因詢問網站可直接貼上網址，儲存時會整理成網域（去掉 `https://`、路徑與埠號，中文等網域轉成 punycode）。
- 已知網盤網域與歸因詢問網站本來就包含子網域，填 `*.example.com` 會存成 `example.com`。
- 副檔名可寫成 `zip`、`.zip` 或 `*.zip`；比對只看最後一段，`.tar.gz` 會存成 `gz`。
- 每格或每行只能填一個網域；新輸入的網域或副檔名若無法使用（包括空白），會顯示訊息，不會儲存。
- 副檔名對照中已存或匯入的空白副檔名仍有效，代表「沒有副檔名的檔案」。
- 只整理這次輸入的內容，已存與匯入的項目原樣保留。舊版存下、從未生效的寫法（例如 `https://…`）會保留原樣，以免突然生效而蓋掉目前的規則；要啟用時請重新輸入網域。
- 目標資料夾必須在下載資料夾內；設定頁、Popup 與詢問頁會拒絕含磁碟代號或 `..` 的路徑。

規則 JSON 匯出包含 `rules`、`site_rules`、`extension_rules`，不含 rename / attribution 設定。

## 權限

與 `manifest.json` 一致：

| 權限 | 用途 |
|---|---|
| `downloads` | 攔截下載、建議存檔路徑與檔名 |
| `storage` | 規則與設定（`local` + `session`；不使用 `sync`，不上傳下載檔案） |
| `tabs` | 取得目前分頁、opener 追蹤 |
| `webNavigation` | 同分頁 A→B 導覽鏈 |
| `windows` | 開啟詢問彈窗 |
| `<all_urls>`（`content_scripts.matches`） | Content Script 追蹤外連點擊；沒有另外要求 `host_permissions` |

**不支援無痕視窗**：`manifest.json` 設為 `"incognito": "not_allowed"`，無痕（InPrivate）視窗中的下載不會分類，也不會留下紀錄。

## 資料儲存

| 資料 | 位置 |
|---|---|
| 設定、規則 | `chrome.storage.local` |
| 外連點擊、分頁脈絡、歸因候選 | `chrome.storage.session` |
| 下載紀錄 | IndexedDB `download_classify_db` |

清除瀏覽器的下載紀錄後，瀏覽器會重新使用下載編號；新下載會取代本機中編號相同的舊紀錄，不會沿用舊紀錄的狀態。

**資料僅本機、不上傳**：上述皆留在使用者裝置／瀏覽器內，本專案不提供雲端同步或遙測上傳。本擴充功能不使用 `chrome.storage.sync`。隱私細節見下方與 `store/PRIVACY.md`。

## 開發

測試計畫見 [`docs/TESTING.md`](docs/TESTING.md)（承接並取代已關閉的 docs-only PR #16）。

```bash
npm run dev          # 監聽建置
npm run typecheck    # TypeScript 檢查
npm run test:unit    # Vitest 單元測試
npm run test:e2e     # Playwright e2e（scripts/run-e2e.sh；Linux 無顯示時可選 xvfb）
npm run test:serve   # 本機模擬站（tests/fixtures）
npm run pack         # build 後產出 store/download-classify.zip
npm run pack:store   # 同 pack（商店上架 zip）
npm run install:edge # build 後提示於 Edge 載入 dist
```

- **正式**模擬站／e2e fixtures：`tests/fixtures/`（Fantia／FANBOX／MEGA／Forum）
- **`.temp/`**：僅本機測試 scratch（已 gitignore），**不是**雲端、也**不是** CI／乾淨環境依賴；請勿把正式腳本只指到 `.temp/`

詳細步驟、xvfb／CI、不搬檔硬斷言與已知限制見 `docs/TESTING.md`。

## 隱私

所有資料僅存本機，不上傳外部伺服器；下載檔案亦不會被上傳。詳見 `store/PRIVACY.md`。

## 上架

素材位於 `store/`，見 `store/README.md`、`store/PRIVACY.md`。

```bash
npm run pack:store
# 等同：npm run pack
```

產出 `store/download-classify.zip`。

- 打包產物：`store/download-classify.zip`（`npm run pack:store`／`npm run pack`）
- 擴充功能圖示：`public/icons/icon{16,32,48,128}.png`（向量原稿 `public/icons/icon.svg`）
- 商店 logo：`store/icons/icon300.png`
- 商店截圖（1280×800）：`store/screenshots/01`–`05`（`05` 檔名含 `-mock`，為 illustrative／非 live 擷取）
- 權限說明與隱私文：`store/README.md`、`store/PRIVACY.md`
