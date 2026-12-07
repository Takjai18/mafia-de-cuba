# 💎 古巴黑手黨・午夜雪茄盒（Mafia de Cuba）

> ⚠️ **部署前必讀（DEV-ONLY 清除檢查）**  
> 在推送至 GitHub `main` 或部署至 Cloudflare Workers 之前，請務必確認 `public/index.html` 內的 `id="dev-download-bundle-btn"` 及所有 `<!-- DEV-ONLY START -->` ... `<!-- DEV-ONLY END -->` 區塊已**完全移除**，切勿將開發用下載按鈕帶上正式環境。

專為團契與大型聚會設計的 **《Mafia de Cuba》（古巴黑手黨）+《Revolución》（革命擴充）** 完整電子化多人連線遊戲（Mode C）。每人只需用手機掃描 QR Code 入房，系統會按順時針將「電子雪茄盒」逐一傳遞到各人手機螢幕上秘密揀選鑽石或角色籌碼，並可同步投放於大螢幕展示哈瓦那圓桌與盤問進度。

## 專案結構

```text
mafia-de-cuba/
├── public/
│   └── index.html        # 前端單檔應用程式（noir-mystery 午夜推理館主題）
├── worker.js             # Cloudflare Worker + MafiaCubaRoom Durable Object
├── wrangler.toml         # 單一 Worker + Static Assets + SQLite DO 設定
├── package.json          # Wrangler 開發與部署腳本
└── README.md             # 本部署手冊
```

## Phase 1：建立獨立 GitHub Repo

1. 在 GitHub 建立新 Repository（建議名稱：`mafia-de-cuba`）。
2. 確認 `public/index.html` 已完全移除 `DEV-ONLY` 標記，然後初始化並推送至 `main` 分支。

## Phase 2：部署至 Cloudflare（單一 Worker + Static Assets + Durable Objects）

Mode C 多人連線遊戲必須以**單一 Cloudflare Worker（含 `[assets]` 靜態前端 + Durable Objects WebSocket 後端）**部署，**切勿**另外建立獨立 Cloudflare Pages 網站。

1. 安裝依賴並登入 Cloudflare：`npm install`、`npx wrangler login`
2. 本地測試：`npm run dev`
3. 正式部署：`npm run deploy`
4. 正式服務網址格式：`https://mafia-de-cuba.<your-subdomain>.workers.dev/`

## Phase 3：掛載至雙入口網站

部署完成後，請同時更新兩個團契破冰入口網站的 `#icebreaking` 遊戲卡片清單：

- **遊戲標題**：`💎 古巴黑手黨・午夜雪茄盒`
- **分類標籤**：`陣營推理` / `手機連線` / `5–16人`
- **簡介**：`1955 哈瓦那雪茄盒暗藏 15 顆鑽石！每人輪流喺手機秘密偷鑽或揀角色，教父即場盤問「清空口袋」！內含基礎版及革命擴充全角色。`
- **CTA 按鈕**：主色 `#E63E7A`，文字 `開遊戲`

## Phase 4：上線前實機驗收清單

- [ ] 開啟正式網址，確認頂部導覽列**沒有**「📦 下載部署包」按鈕，且介面無硬編碼團契名稱。
- [ ] 點擊 `開新房間`，確認 `📱 QR Code` 可正常顯示入房二維碼及房號。
- [ ] 以 5–16 個分頁／手機測試順時針排位、教父暗藏 0–5 顆鑽石、首家黑絨布袋、逐人傳盒與收盒記憶。
- [ ] 測試盤問「清空口袋！」、美酒、臥底獨贏、司機右鄰跟勝，以及革命擴充全部角色互動。
- [ ] 測試中途重新整理手機頁面，確認可自動重連並保留私人身份與記憶。
- [ ] 確認雙入口網站 `#icebreaking` 卡片均可正常開啟遊戲。
