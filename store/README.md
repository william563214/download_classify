# Edge Add-ons 上架素材

本目錄存放商店描述、隱私政策與上架用 zip。`manifest` 實際權限見專案根目錄 `manifest.json`：

```json
"content_scripts": [{ "matches": ["<all_urls>"], ... }],
"permissions": ["downloads", "storage", "tabs", "webNavigation", "windows"],
"incognito": "not_allowed"
```

## 打包上架 zip（建議）

從乾淨建置產出 `store/download-classify.zip`（內容為 `dist/` 根目錄，可直接上傳 Partner Center）：

```bash
npm install
npm run pack:store
# 等同：npm run pack
```

`pack:store`／`pack` 會依序：

1. 執行 `npm run build`（含 typecheck + Vite 建置；會先清空 `dist/`，舊檔不會混入 zip）
2. 刪除舊的 `store/download-classify.zip`（若存在）
3. 將 `dist/` 內容壓成 `store/download-classify.zip`

實作腳本：`scripts/pack-store.sh`。

上傳前可抽查：

```bash
unzip -l store/download-classify.zip | head
```

zip 內應可見 `manifest.json`、`src/`、`icons/`、`_locales/` 等，且路徑不以 `dist/` 為前綴。

### 手動等價步驟

```bash
npm run build
rm -f store/download-classify.zip
cd dist && zip -r ../store/download-classify.zip .
```

## 圖示

擴充功能圖示（`manifest` / toolbar）：

| 檔案 | 尺寸 | 用途 |
|---|---|---|
| `public/icons/icon16.png` | 16×16 | toolbar / favicon |
| `public/icons/icon32.png` | 32×32 | Windows / Retina toolbar |
| `public/icons/icon48.png` | 48×48 | 擴充功能管理頁 |
| `public/icons/icon128.png` | 128×128 | Chrome / Edge 套件圖示 |
| `public/icons/icon.svg` | 向量原稿 | 重新匯出 PNG 用 |

商店 logo（Edge Add-ons 常見要求）：

| 檔案 | 尺寸 |
|---|---|
| `store/icons/icon300.png` | 300×300 |

圖示為自製「下載箭頭 + 資料夾／分類」標記，無第三方商標。

重新產生 PNG（可選；腳本在追蹤目錄 `scripts/`，**不**依賴 gitignored 的 `.temp/`）：

```bash
npx playwright install chromium
python scripts/render_icons.py
# 或：uv run --with playwright python scripts/render_icons.py
```

## 螢幕截圖

路徑：`store/screenshots/`，尺寸 1280×800（Edge 建議常見規格）。

HTML mock 原稿：`store/screenshot-mocks/`。

| 檔案 | 內容 | 來源 |
|---|---|---|
| `store/screenshots/01-popup-site-classify.png` | Popup 當前網站分類與快速設定 | UI-style mock |
| `store/screenshots/02-popup-recent-stats.png` | Popup 最近下載與今日統計 | UI-style mock |
| `store/screenshots/03-options-rules.png` | Options 網站分類與自定義規則 | UI-style mock |
| `store/screenshots/04-prompt-classify-attribution.png` | 詢問頁（分類 + 歸因） | UI-style mock |
| `store/screenshots/05-explorer-classified-mock.png` | 下載後檔案分類至子資料夾（檔案總管示意） | **illustrative mock（非 live 擷取）** |

### 重要：截圖 05 為 illustrative mock

`05-explorer-classified-mock.png` **不是**作業系統檔案總管的真實截圖。畫面內已加上「ILLUSTRATIVE MOCK」橫幅與說明文字，僅供商店上架示意分類結果路徑（例如 `Downloads/Creators/Fantia/`）。上架提交前請以此理解素材性質；若審核要求 live 擷取，請另補真實檔案總管畫面。

其餘 01–04 亦為依實際擴充功能 UI 樣式製作的靜態 mock（非瀏覽器 live 擴充功能擷取）。隱私承諾不變：資料僅存本機，不含上傳／遙測。

重新產生截圖（可選）：

```bash
npx playwright install chromium
python scripts/capture_store_screenshots.py
# 或：uv run --with playwright python scripts/capture_store_screenshots.py
```

## 商店描述（繁體中文）

**名稱**：下載分類助手

**簡短說明**：依網站與規則自動分類下載，並可選擇性追蹤 A→B 來源。

**完整說明**：

下載分類助手在您下載檔案時，依規則將檔案存入對應子資料夾，並記錄來源網站。

主要功能：

- **網站分類**：為特定網域指定目標資料夾（Popup 可快速設定）
- **自定義規則**：依來源站、下載站、檔名、副檔名等條件分類
- **副檔名對照**：常見副檔名自動分類
- **分類詢問**：未命中網站/網域規則時，下載完成後提示建立規則（僅命中副檔名或啟發式仍算未分類）
- **歸因詢問**：在指定網盤站下載時（包含檔案由其他主機提供的情況），可選擇實際來源（A→B），確認後才套用；確認歸因或儲存規則不會搬移已下載檔案
- **檔名標記**：可選在檔名加上來源網域
- **歷史匯入**：匯入瀏覽器既有下載紀錄供查閱

其他擴充功能啟動的下載也會套用您的分類，它們指定的資料夾與檔名會被取代（瀏覽器限制）；這類下載不會自動彈出詢問視窗，可從 Popup 手動設定規則。

平常下載以當前頁面為來源，不會自動將論壇來源套用到網盤下載。分類與歸因分開處理；A→B 歸因僅在您於詢問頁確認後寫入紀錄。

隱私承諾：所有資料僅儲存於本機，不會上傳至任何伺服器。

## 權限說明（提交審核用）

以下與 `manifest.json` 一一對應，無多餘、無缺漏：

| Manifest 權限 | 審核說明 |
|---|---|
| `downloads` | 攔截下載，於 `onDeterminingFilename` 依規則建議存檔路徑與檔名；可搜尋既有下載供歷史匯入 |
| `storage` | 於本機使用 `chrome.storage.local` 與 `chrome.storage.session` 儲存規則、設定與暫存脈絡；**不使用** `chrome.storage.sync`，亦不會上傳使用者下載的檔案 |
| `tabs` | 取得目前分頁與 opener，解析來源網域 |
| `webNavigation` | 記錄同分頁導覽，輔助來源解析與歸因候選 |
| `windows` | 開啟分類／歸因詢問彈窗 |
| `<all_urls>`（`content_scripts.matches`） | 輕量 Content Script 記錄外連點擊，不修改網頁內容、不讀取頁面敏感表單 |

## 隱私政策摘要

不收集、不傳輸、不出售個人資料。規則與設定存於 `chrome.storage.local`；外連／導覽／歸因暫存存於 `chrome.storage.session`；下載紀錄索引存於本機 IndexedDB。完整政策見 `PRIVACY.md`。

## 審核注意事項

- `<all_urls>` 僅用於 Content Script 的外連點擊追蹤，非資料收集；未要求 `host_permissions`，背景程式沒有跨站存取權
- 不支援無痕（InPrivate）視窗：`"incognito": "not_allowed"`，不會記錄無痕視窗中的下載
- `storage` 僅本機 local／session，不等於也不會把下載檔案上傳到雲端或跨裝置同步
- 強調資料僅存本機
- 分類 ≠ 歸因；A→B 歸因需使用者於詢問頁確認，非自動套用
- 確認歸因或儲存規則不會搬移已下載檔案
- 其他擴充功能指定的下載資料夾會被本擴充功能的分類取代
- 截圖 05 為 illustrative mock，非 live 檔案總管擷取（見上方說明）
