# 童話家族 · Fairyland Family

[fairyland](https://github.com/lalagrass/fairyland)（《童話 Online》百分百還原，私有）的智慧外掛：文字介面、自動化（尋路、採集、戰鬥、任務）、多角色家族玩法與所有新畫面。本 repo 公開，只改顯示、不改遊戲規則，不放任何原版素材、提取資料或考據數值；原版素材執行時從同源的 fairyland 讀取。授權：程式碼 MIT，美術保留權利（見 `LICENSE`）。

- 開發接手：[`AGENTS.md`](AGENTS.md)、協作流程 [`docs/AGENT_WORKFLOW.md`](docs/AGENT_WORKFLOW.md)
- 產品藍圖：[`docs/product/BLUEPRINT.md`](docs/product/BLUEPRINT.md)（現行方向在 1.1 節）；多人與商業長期規劃：[`docs/product/FUTURE.md`](docs/product/FUTURE.md)
- 進度與待辦：[Roadmap lalagrass/fairyland#16](https://github.com/lalagrass/fairyland/issues/16)

## 建置與檢查

Family 可獨立建置與測試。從本 repo 根目錄執行。

```bash
npm ci
npm run check-assets
npm run check-effects
npm run build            # 輸出 dist，base 為 /family/
npm test
```

`npm run check-assets` 會檢查禁用素材，並比對合成回放與協定測試範例是否可重產。需要重產時執行 `npm run generate-fixtures`，不需宿主或原版素材。

## 連線與回放

### Web 雙分頁

在已備妥依賴與本機素材的 `../fairyland` 執行 `npm run client`。宿主會把上一步建置的 `dist` 掛在同源 `/family/`，也可用 `FL_FAMILY_DIST` 指定目錄。

用同一個瀏覽器開啟 `http://localhost:3000/?dev=1` 與 `http://localhost:3000/family/`。`?dev=1` 可顯示收發紀錄。兩頁的通訊協定、主機名稱與連接埠都須一致，才能透過 `BroadcastChannel` 通訊。

### 獨立回放

在本 repo 執行 `npm run dev`，開啟 `http://localhost:3100/family/?replay=1`。可加 `&speed=2&loop=1` 加速並循環播放。回放使用 `fixtures/replay_village.json`，可回覆已有資料的 `REQUEST_SNAPSHOT` 和 `REQUEST_STATIC_DATA`，不執行遊戲操作。

沒有宿主也能回放事件。若要一併檢視本機素材，請確認宿主已啟動。[Vite](vite.config.ts) 的 `/assets` 代理預設連到 `http://localhost:5173`。宿主使用 3000 埠時，改用 `FAIRYLAND_ORIGIN=http://localhost:3000 npm run dev` 啟動 Family。這只轉送素材請求，雙分頁驗證仍要使用同源網址。

### Wine

本機橋接已啟用時，開啟 `/family/?host=wine` 即可透過本機 WebSocket `/plugin` 連線。可用的指令和資料依宿主回報的 `capabilities` 而定。

## 配對協定

協定由 fairyland 維護，版本見[同步副本的 `PROTOCOL_VERSION`](src/protocol/types.ts)。[同步腳本](scripts/sync-protocol.mjs)預設尋找 `../fairyland`，也可用 `FL_FAIRYLAND_DIR` 指定宿主目錄。

- 檢查既有副本時執行 `npm run check-protocol`。顯示「略過」代表未執行比對。
- 只有協定變更時才執行 `npm run sync-protocol`，腳本只從宿主同步 TypeScript 協定檔，再由 Family 的[產生器](scripts/make-replay-fixture.ts)重建合成範例。請勿手改副本或從宿主複製範例資料。

## 現在做得到的

- **導航**（`src/navigator.ts`）：跨圖路線規劃，逐圖 `WALK_TO` 走到出口，抵達後對話；遇敵暫停、戰後續走，出口不通換另一個。
- **戰鬥託管**（`src/battler.ts`）：每角色策略（手動／普通攻擊／逃跑），低血先用恢復道具；開場捕捉。
- **工作佇列**（`src/queue.ts`）：採集、製作、缺工具先去買、背包滿存家族倉庫、停工原因。
- **任務**：任務面板、單筆自動推進，以及無人任務鏈（讀宿主快照的任務目錄、採集點與商店，依前置順序執行）。
- **多角色家族**可在 Web 宿主同時派多位角色採集或跑任務鏈。每位角色各有派工與停止條件，任務鏈由[獨立通道](src/lanes.ts)處理。切換觀看角色不會轉移派工。詳見[藍圖 §2.6](docs/product/BLUEPRINT.md)。
- **面板**：目前角色工作台（總覽、技能、物品欄、家族倉庫、策略）、派工面板、事件欄；寬螢幕是電腦版，窄螢幕是手機版。
- **畫面**（`src/render/`）：觀察視窗與戰鬥畫面；每位角色可切「原版」（從 fairyland 同源讀素材）或「現代」（程式產生的圖形）檢視（藍圖 2.7）。

## 文字指令

選單與按鈕送出的指令和文字輸入相同。

`前往 村長`、`對話 阿爾`、`走到 x y`、`選項 <id 或文字>`、`買／賣 <物品> [數量]`、`攻擊 [目標]`、`防禦`、`逃跑`、`策略 手動|普通攻擊|逃跑`、`停止導航`、`採集 <材料> <次數|到滿>`、`製作 <配方> <次數>`、`停止工作`、`切換視角 <角色>`、`存倉／取倉 <物品> [數量]`、`存倉／取倉 <金額> 金`、`<角色名> <指令>`（例如 `小石 採集 青銅礦 2`）、`快照`。

## 已知限制

- Wine 斷線或心跳逾時會停工。重連後須取得新心跳、宿主能力與同角色快照，才能再操作。系統不自動重送舊操作，請先核對日誌中「結果待確認」的項目。
- Web 遊戲時鐘由宿主分頁推進。關掉宿主後遊戲停止，保存派工狀態不會產生離線進度。
- 數值都來自 fairyland 宿主；宿主標為佔位的（例如逃跑公式）在這裡一樣是佔位。
