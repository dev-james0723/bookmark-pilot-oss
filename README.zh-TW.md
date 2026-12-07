# Bookmark Pilot — 開源版本 (v1.0 RC)

[English README](README.md)

**Bookmark Pilot** 是一個模組化、可自架、本機優先（Local-First）的個人書籤與收藏情報平台。支援完整保存 X、Instagram、網頁連結與個人筆記，與你的 Obsidian 知識庫雙向同步，並原生相容 [Open Cognitive Stack](docs/MEMORY-AND-AGENT-CONTRACTS.md)（Shared Brain 共享大腦、MCP Agent、Screenpipe 與統一儀表板）。

## 核心特色

- **本機優先、獨立運作**：毋須綁定任何社交帳戶或付費 AI 金鑰即可使用核心書籤管理、搜尋、收藏與離線 PWA（預設 `BOOKMARK_PILOT_AUTH_MODE=local`、`BOOKMARK_AI_PROVIDER=none`）。
- **解耦身分與多租戶隔離**：支援無社交帳戶獨立模式、僅連接 X、僅連接 Instagram（毋須 X 身分）、雙平台同時運作，以及顯式啟用的多用戶工作區隔離（伺服器端授權 + 資料庫 RLS）。
- **X (Twitter) 官方整合**：使用自備開發者應用程式（BYO App）與 OAuth 2.0 PKCE，支援多帳戶隔離、歷史回溯、增量輪詢、每日請求配額與明確費用控制；嚴格區分瀏覽器/分享觀察與官方 API 驗證紀錄。
- **Instagram Saved Collections**：基於能力矩陣的抽象層，支援 (A) 官方 Meta 帳號中心 JSON/ZIP 匯出、(B) 使用者主動分享／連結擷取、(C) Meta 官方 Graph API 支援範圍，以及 (D) 選配的本機唯讀 Instagrapi 連接器（明確標示為非官方，遇驗證挑戰自動暫停，絕不繞過）。
- **完整功能對齊**：完整保留八大分類體系、Smart Views、雙語語意檢索、Watch It 影片時間戳與分析、Agent X / Ask Library、Collection Intelligence、離線 PWA 與資料匯入／匯出。詳見 [FEATURE-PARITY-INVENTORY.json](docs/FEATURE-PARITY-INVENTORY.json)。
- **Open Cognitive Stack 相容**：實作 OCS `C01` 身分、`C03/C05` 候選記憶來源適配器（預設 `source_only`，不主動寫入 Shared Brain）、`C06/C07` Obsidian 雙向註解與衝突保護（絕不覆蓋使用者手動編輯）、選配 Screenpipe 關聯、通用 MCP Agent 綁定（Claude Code、Codex、Antigravity）以及 `C14` 儀表板健康端點（`/api/ocs/health`）。

## 快速安裝（本機優先）

```bash
# 1. 預覽環境偵測（唯讀，不修改任何設定）
./scripts/install.sh --preview

# 2. 初始化本機設定 (.env.local) 並安裝相依套件
./scripts/install.sh --install

# 3. 啟動本機伺服器
npm run dev
```

開啟 `http://localhost:3000`，並可於 `http://localhost:3000/api/ocs/health` 檢視實際運作健康狀態。

### 容器化部署（Docker）

```bash
cp .env.example .env.local
# 請先於 .env.local 設定 TOKEN_ENCRYPTION_KEY
docker compose up -d --build
```

## 相關文件

- [系統架構與相依圖](docs/ARCHITECTURE.md)
- [平台能力矩陣](docs/PROVIDER-CAPABILITY-MATRIX.md)
- [Shared Brain 與 Agent 整合契約 (OCS)](docs/MEMORY-AND-AGENT-CONTRACTS.md)
- [功能對齊清單 (JSON)](docs/FEATURE-PARITY-INVENTORY.json)
- [安全性與 SPDX 授權稽核報告](docs/SECURITY-AND-LICENSING.md)
- [既有私有環境遷移與回滾方案](docs/MIGRATION-AND-ROLLBACK.md)
- [安全性政策](SECURITY.md) · [貢獻指南](CONTRIBUTING.md) · [授權條款 (Apache-2.0)](LICENSE)
