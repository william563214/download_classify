# 路線圖

本文件是產品優先順序的單一來源，對應 [GitHub Issues](https://github.com/william563214/download_classify/issues)。

## 硬性產品規則

1. 分類與歸因分開處理。
2. 確認歸因或儲存規則不會搬移已下載檔，只影響紀錄與之後的下載。
3. 僅副檔名對照或啟發式命中仍算**未分類**（會觸發分類詢問）。
4. 資料僅存本機；`chrome.storage.sync`（若實作）僅同步瀏覽器設定／規則，不是上傳或雲端同步使用者下載檔。

## P0 品質／可上架

- [#1 P0: 跑通 build／typecheck／e2e，修壞掉的測試或腳本](https://github.com/william563214/download_classify/issues/1)（已完成：#17）
- [#2 P0: 檢查並補齊 i18n（en／zh_TW）](https://github.com/william563214/download_classify/issues/2)（已完成：#18）
- [#3 P0: 補齊圖示與 store 上架截圖素材](https://github.com/william563214/download_classify/issues/3)（已完成：#20）
- [#4 P0: 上架 zip 流程文件＋權限／隱私文一致性](https://github.com/william563214/download_classify/issues/4)（已完成：#21）

## 上架

- [ ] 實際送審 Edge Add-ons（素材與 zip 流程已備妥，見 [store/README.md](./store/README.md)；尚無 issue）

## P1 已知產品缺口

- [#5 P1: 規則衝突／優先序 UI 更清楚](https://github.com/william563214/download_classify/issues/5)
- [#7 P1: 完整設定匯出／匯入（含 rename、attribution）](https://github.com/william563214/download_classify/issues/7)（規則 JSON 格式與 [unified-downloader](https://github.com/william563214/unified-downloader) 共用，需保持相容）
- [#8 P1: Chrome Web Store 適配（manifest／打包差異）](https://github.com/william563214/download_classify/issues/8)

## P2 體驗

- [#9 P2: 降低詢問疲勞（同站略過／批次規則／預填）](https://github.com/william563214/download_classify/issues/9)
- [#10 P2: Popup／歷史篩選、搜尋、待處理佇列](https://github.com/william563214/download_classify/issues/10)
- [#11 P2: 歸因候選品質（邊界案例與過期清理）](https://github.com/william563214/download_classify/issues/11)（部分完成：過期候選已過濾；剩邊界案例與測試）
- [#12 P2: 已知網盤清單可維護／預設擴充](https://github.com/william563214/download_classify/issues/12)（部分完成：設定頁已可編輯清單；剩預設擴充與文件）

## P3 之後

- [#13 P3: 評估並精簡 ＜all_urls＞ content script 負擔](https://github.com/william563214/download_classify/issues/13)
- [#14 P3: chrome.storage.sync 同步規則（注意配額）](https://github.com/william563214/download_classify/issues/14)
- [#6 可選「確認後搬移已下載檔」](https://github.com/william563214/download_classify/issues/6)（由 P1 降級：瀏覽器下載 API 無法搬移已完成的檔案，需另裝本機程式；且與硬性規則 2 牴觸）

## 後續追蹤／測試

- [#19 Follow-up: 硬規則 #3（副檔名／啟發式仍算未分類）補專屬 e2e](https://github.com/william563214/download_classify/issues/19)（已完成：#22）
- [#23 test(L2): 用 chrome mock 驗證副檔名分支仍為未分類（ext:zip）](https://github.com/william563214/download_classify/issues/23)（未開始）
- [#24 評估：onChanged 拿到檔名後是否補做分類](https://github.com/william563214/download_classify/issues/24)（未開始；僅更新紀錄，不搬檔）

## 跨專案

- [unified-downloader](https://github.com/william563214/unified-downloader) 規劃中的瀏覽器擴充（右鍵選單、下載接管）與 [intelligent-dam #86](https://github.com/william563214/intelligent-dam/issues/86) 一鍵加入，建議都以本專案為基礎，避免各做一套。

## 協作備註

- 優先以 cloud-agent PR 推進各 issue
- 未經 owner 核准勿合併
- 隱私原則：資料僅存本機，不上傳外部；`storage.sync` ≠ 下載檔雲端同步

## 建議下一步

P0 已完成。建議順序：Edge 送審 → [#7](https://github.com/william563214/download_classify/issues/7) 完整匯出／匯入 → [#5](https://github.com/william563214/download_classify/issues/5) 優先序說明 → [#9](https://github.com/william563214/download_classify/issues/9) 降低詢問疲勞。測試後續追蹤見 [#23](https://github.com/william563214/download_classify/issues/23)、[#24](https://github.com/william563214/download_classify/issues/24)。
