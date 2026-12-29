# 測試計畫

本文件為約定測試設計與執行說明（**以此為準**；[PR #16](https://github.com/william563214/download_classify/pull/16) 僅文件草案已關閉／由本文件承接）。對齊 [#1](https://github.com/william563214/download_classify/issues/1)。

## 0. 資料僅本機／不上傳

- 擴充功能執行期資料（規則、設定、下載紀錄、歸因暫存）**只寫本機**瀏覽器儲存（`chrome.storage`／IndexedDB），**不上傳**外部伺服器。詳見 README「隱私」與 [`store/PRIVACY.md`](../store/PRIVACY.md)。
- 測試同樣不需雲端：模擬站與 fixtures 在本機 `tests/`；e2e 使用臨時 `user-data-dir`。
- **`.temp/`**：僅本機開發／除錯用暫存目錄（已 gitignore）。**不是**雲端路徑、**不是**正式 fixtures 來源。版控以 `tests/fixtures`／`tests/helpers` 為準；可選把本機 scratch 放進 `.temp/`，CI 與乾淨 clone **不依賴**它。

## 1. 現況

| 項目 | 狀態 |
|---|---|
| `npm run typecheck` / `npm run build` | 通過（`tsc --noEmit` + Vite） |
| `npm run test:unit` | Vitest；覆蓋 matcher／classifier／unclassified／filename、規則建立與儲存、輸入整理 |
| `npm run test:e2e` | Playwright；先 build，載入 `dist/`，fixtures 在 `tests/` |
| `npm run test:serve` | 本機模擬站（`tests/helpers/serve_mock_sites.mjs`） |
| 純邏輯 | `matcher`、`classifier`、`unclassified`、`filename` 等已單元測試 |
| 需瀏覽器 | 下載攔截、歸因／外連追蹤、content script、詢問彈窗 |

## 2. 設計原則

- **分類 ≠ 歸因**。確認歸因或儲存規則**不搬移**已下載檔（對照 [#6](https://github.com/william563214/download_classify/issues/6) 可選搬檔）。
- 測試順序：純函式 → service worker 訊息／storage → e2e。
- 模擬站用**固定本機網域**（`fantia.test` / `fanbox.test` / `mega.test` / `forum.test` → `127.0.0.1`），不依賴真實站、不上傳。
- e2e 使用乾淨 profile／臨時 `user-data-dir`，避免污染本機擴充設定。

## 3. 測試金字塔

| 層級 | 內容 | 工具 |
|---|---|---|
| L0 靜態 | `tsc --noEmit`、`vite build` | npm scripts |
| L1 單元 | matcher、classifier、unclassified、filename、規則優先序 | Vitest |
| L2 整合 | storage、messages、歸因候選組裝 | Vitest + chrome mock（建議後續） |
| L3 e2e | 載入 `dist` 擴充 + 本機模擬站 | Playwright（Chromium） |
| L4 手動／上架 | 權限、隱私文、截圖、zip 流程 | checklist（見 store／[#3](https://github.com/william563214/download_classify/issues/3)／[#4](https://github.com/william563214/download_classify/issues/4)） |

## 4. L1 必測案例

### matcher

- hostname／副檔名／basename 擷取
- `*` pattern、`host_matches_site`（含子網域）
- `is_known_file_host`、`urls_related`

### 分類優先序（對齊 README 1–5）

1. 網站分類命中即停
2. 自定義規則（同規則多條件 **OR**）
3. 副檔名對照
4. 啟發式 fallback
5. `Others/`

### 未分類定義

- 未命中網站分類
- 未命中含網域條件的自定義規則
- 僅命中副檔名或啟發式 → **仍算未分類**（會觸發分類詢問）

### 檔名

- `apply_rename` 前綴／後綴與分隔符
- `build_classified_path` 資料夾 + 更名組合

## 5. L2 建議案例

- `chrome.storage.local`／`session` 讀寫與預設合併
- service worker 訊息：存網站分類、建立規則、歸因確認
- 歸因候選：外連點擊、導覽鏈、referrer、下載站 fallback；過期剔除
- 匯出 JSON：僅 `rules`／`site_rules`／`extension_rules`，不含 rename／attribution
- **確認歸因／存規則不觸發搬檔**（對照 [#6](https://github.com/william563214/download_classify/issues/6)）

## 6. L3 e2e 關鍵路徑

| ID | 路徑 | 預期 | 自動化 |
|---|---|---|---|
| E1 | 已設網站分類後下載 | 檔案進對應子資料夾（檢查實際存檔路徑）；不彈分類詢問 | `tests/e2e/e1-e4.spec.ts`（`native_downloads`） |
| E2 | 未分類下載（提示開啟） | 完成後出現分類詢問 | 同上 |
| E3 | 詢問中建規則後再下同站 | 後續命中規則；**存規則不搬已下載檔** | `tests/e2e/e1-e4.spec.ts`（硬斷言） |
| E4 | 歸因詢問站 A→B | 顯示候選；確認後寫歸因；**不搬已下載檔** | 同上（硬斷言，不可軟過） |
| E5 | 僅副檔名／啟發式命中 | **仍算未分類**（`is_unclassified`）；開分類詢問；對照網站規則則已分類。E5a 在 Playwright 下通常走啟發式分支（見下）；`ext:zip` 語意以 L1 為準 | `tests/e2e/e5-heuristic-unclassified.spec.ts`（[#19](https://github.com/william563214/download_classify/issues/19) 硬規則 #3） |
| E6 | 非歸因詢問站下載 | 不彈歸因詢問 | 暫緩：非 #1 P0 硬規則；追蹤後續 issue／PR |
| E7 | Popup 存當前網站分類 | 編輯萬用網域規則後網域不變；拒絕 `..` 路徑。存後再下載尚未自動化 | `tests/e2e/e7-popup-site-rule.spec.ts`；新增／取代邏輯見 `tests/unit/site-rule-actions.test.ts` |
| E8 | 設定頁 JSON 匯出 | 範圍僅規則三類；無 rename／attribution | 暫緩：同上 |
| E9 | 背景程式被停止後的第一筆下載 | 下載事件喚醒背景程式後仍套用網站分類並留下紀錄 | `tests/e2e/e9-worker-wakeup.spec.ts`；chrome mock 測試見 `tests/unit/worker-startup.test.ts` |
| E10 | 確認過 A→B 後再次從 A 到 B 下載 | 詢問頁預選 A 並標示；**未確認前不寫入 A** | `tests/e2e/e10-preselect-attribution.spec.ts` |
| E12 | 用詢問頁的預設勾選建規則，再從別站下載同副檔名 | 規則只含網站；別站的檔案不進該資料夾且仍算未分類 | `tests/e2e/e12-prompt-defaults.spec.ts`（`native_downloads`） |
| E13 | 設定頁編輯與儲存 | 保留別處新增的規則與未儲存的編輯；兩個設定分頁只寫入各自改過的區塊；只整理新輸入的網域與副檔名，舊資料與匯入的備份保留原樣且不影響現有規則；拒絕無效輸入；寫入或載入失敗會顯示，且不清空規則 | `tests/e2e/e13-options-rules.spec.ts` |
| E14 | 確認歸因 → 關閉再從 Popup 開啟 → 建規則 | 來源與規則都維持已確認的 A；`..` 資料夾顯示錯誤 | `tests/e2e/e14-e19-attribution-filing.spec.ts` |
| E15 | 詢問站經轉址或 `blob:` 提供檔案 | 仍詢問歸因；下次預選已確認的來源。候選只有網盤本身時不自動彈窗 | 同上 |
| E16 | 目標資料夾或分隔符含瀏覽器拒絕的名稱 | 檔案實際存入紀錄所示的資料夾；分隔符 `/`、`\` 維持依網站分資料夾 | 同上（檔案實際落地） |
| E17 | 頁面不送 referrer | 直接檔案連結依所在頁面分類，詢問頁顯示與儲存的來源一致；網盤頁的下載不會自動歸因到論壇 | 同上 |
| E18 | 清除下載紀錄並重啟後編號重複 | 新下載不沿用舊紀錄，照常詢問 | 同上 |
| E19 | 其他擴充功能啟動的下載 | 留下紀錄但不彈窗；可從 Popup 手動設定 | 同上 |
| E20 | 從兩個網站直接連到同一詢問站的檔案，都用預設選項儲存；另測明確選過來源 | 紀錄與規則各自維持所在網站；明確選過的來源只在網盤頁下載時預選 | 同上 |
| E21 | 論壇的檔案連結先轉址到等待頁，再從原網址給檔案 | 不自動歸因到論壇 | 同上 |
| E22 | 用滑鼠中鍵點檔案連結 | 採用點擊當下的頁面；右鍵不記錄 | 同上 |

### E5 硬規則 #3 斷言訊號

- **E5a**（storage 有 `.zip` → `Archives` 副檔名規則、無網站規則）：下載 fanbox fixture（`Content-Disposition` + `download="creator-pack.zip"`）。完成後 **`is_unclassified === true`**，並依實際分支硬斷言 `target_folder`：
  - 若 `matched_rule_id === "ext:zip"` → `target_folder === "Archives"`
  - 否則（Playwright／CDP 常見）→ `matched_rule_id === null` 且 `target_folder` 符合 `/^Sites\//`（歸因站啟發式）
- **為何 e2e 常走啟發式而非 `ext:`**：Playwright 會覆寫下載路徑，Chromium 因此**完全不觸發** `onDeterminingFilename`，只剩 `onCreated`，而此時 `filename` 為空字串；真正的 `…/creator-pack.zip` 要到後續 `onChanged` 才出現。一般瀏覽器會觸發 `onDeterminingFilename`，並帶有檔名。產品不會在檔名晚到後重跑分類，故預設模式的自動化路徑鎖在啟發式。fixture 已盡力保留 `.zip`（標頭／`download` 屬性）；**`ext:zip` → 仍未分類** 的語意以 L1（`tests/unit/unclassified.test.ts`／`classifier.test.ts`）為 source of truth。
- **E5b**（無副檔名規則）：`matched_rule_id === null`、`target_folder` 符合 `/^Sites\//`、**`is_unclassified === true`**。
- 分類詢問頁（E5a／E5b）：URL 含對應 `download_id`；`#rule-form` 可見、`#not-found` 隱藏、`#info-category` 含 `target_folder`（避免只斷言靜態 `#page-title`／`#save-rule`）。
- **E5c** 對照：`matched_rule_id === "site:site-fantia"`、**`is_unclassified === false`**；延遲後 `find_classify_pages().length === 0`。

## 7. 目錄與 scripts

```
tests/
  unit/          # L1（可擴充含 L2）
  integration/   # 建議後續：L2 chrome mock（尚未必備）
  e2e/
  fixtures/      # fantia / fanbox / mega / forum（版控；勿唯獨依賴 .temp/）
  helpers/       # extension 啟動、mock server
```

| 路徑 | 用途 |
|---|---|
| `tests/` | **正式**測試與 fixtures（進版控） |
| `.temp/` | **本機 scratch only**（gitignore；除錯／實驗輸出；非雲端、非 CI 依賴） |

| script | 用途 |
|---|---|
| `test:unit` | Vitest L1（日後可含 L2） |
| `test:e2e` | `scripts/run-e2e.sh`：先 build，再 Playwright 載入 `dist` |
| `test:serve` | 本機固定網域模擬站（預設埠 `18765`） |
| `install:edge` | build 後提示於 Edge 手動載入 `dist/` |

### 顯示／xvfb（不要硬綁）

| 環境 | 行為 |
|---|---|
| 已有 `DISPLAY`（本機 GUI、macOS／Windows 桌面） | 直接 `playwright test` |
| `E2E_HEADED=1` | 強制 headed |
| Linux 無 `DISPLAY` 且有 `xvfb-run` | 自動 `xvfb-run -a playwright test` |
| 其他（無 xvfb） | 以完整 Chromium 執行 `headless=new`；若擴充載入失敗再安裝 xvfb |

CI（`.github/workflows/ci.yml`）在 Ubuntu 安裝 xvfb 後跑 e2e；`typecheck`／`build`／`test:unit` 為必跑。

### 模擬站網域

Chrome 啟動參數會把下列主機指到 `127.0.0.1`：

- `fantia.test` / `fanbox.test` / `mega.test` / `forum.test` / `cdn.test`（檔案主機）

### 不搬檔硬斷言（E3／E4）

確認歸因或儲存規則之後，測試必須：

1. 取得動作前 `chrome.downloads` 的 `id` + 非空 `filename`
2. 動作後同一 `id` 的 `filename` **完全相同**（不可 `if` 軟過）
3. probe 未呼叫 `chrome.downloads.move`／`erase`
4. Playwright `saveAs` 副本仍存在且大小不變

### Edge／其他限制

- 自動化路徑以 **Chromium 擴充功能載入** 為準
- Microsoft Edge：`npm run install:edge` 手動載入 `dist/`（無 Edge 的 CI／VM 未驗證）
- Playwright 預設會攔截下載，分類結果以 IndexedDB 紀錄為準；**不搬檔**仍以 `chrome.downloads.filename` 前後相等為硬條件
- 要驗證檔案實際存到哪裡，用 `launch_extension_context({ native_downloads: true })`：恢復瀏覽器原本的下載流程並觸發 `onDeterminingFilename`，檔案存到臨時 profile 的下載資料夾。此模式下 `download.saveAs()` 不能用，所以 E3／E4 仍用預設模式
- 無痕視窗：`manifest.json` 設為 `"incognito": "not_allowed"`，由瀏覽器阻擋，沒有另外的 e2e

## 8. 與 ROADMAP／Issues 對齊

| Issue | 對齊點 |
|---|---|
| [#1](https://github.com/william563214/download_classify/issues/1) | 綠燈：build／typecheck／單元／e2e 腳本與路徑 |
| [#2](https://github.com/william563214/download_classify/issues/2) | i18n：en／zh_TW key 對稱；可做靜態或缺 key 檢查 |
| [#6](https://github.com/william563214/download_classify/issues/6) | 搬檔：現況測試須斷言「確認不搬」；日後可選搬檔另加案例 |

## 9. #1 成功標準

- [x] `npm run typecheck` 與 `npm run build` 通過
- [x] `npm run test:unit` 覆蓋 matcher／classifier／unclassified／filename／優先序等核心
- [x] `npm run test:e2e` 至少覆蓋 **E1–E4**（含 E3／E4 **不搬檔硬斷言**；腳本與 fixtures 已進版控）；**E5** 硬規則 #3（副檔名／啟發式仍未分類）見 [#19](https://github.com/william563214/download_classify/issues/19)
- [x] fixtures／腳本不**唯獨**依賴被 gitignore 的 `.temp/`（正式路徑為 `tests/`）
- [x] 文件明示：**資料僅本機／不上傳**；`.temp/` 僅本機 scratch
