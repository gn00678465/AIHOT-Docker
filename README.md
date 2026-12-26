# AIHOT-Docker

本專案每週從 [AIHOT](https://github.com/KKKKhazix/AIHOT) 的 main 分支建置 Linux amd64 映像，加入 Anthropic Messages API、繁體中文介面和外部信源同步。

## 在 Unraid 或 Portainer 部署

1. 在 NAS 建立資料夾。映像內的 node 使用者（UID 1000）需要能寫入 industry 目錄。若已設定 NAS 權限，請沿用現有設定。

```sh
mkdir -p /mnt/user/appdata/aihot/{data,db,industry}
chown 1000:1000 /mnt/user/appdata/aihot/industry
```

2. 依 [.env.example](.env.example) 設定網站網址、模型、資料庫密碼和兩組獨立的隨機密鑰。使用既有資料庫時請沿用原密碼。
3. 在 Portainer 的 **Stacks → Add stack → Web editor** 貼上 [docker-compose.yml](docker-compose.yml)，在 **Environment variables** 匯入設定檔，再按 **Deploy the stack**。使用 Compose CLI 時，把 .env 放在模板旁並執行 `docker compose up -d`。
4. 開啟 `http://<NAS_IP>:3000`。目前上游已移除內建的 /admin 密碼登入頁。

## 管理信源

升級時請同時更新 Stack 模板並拉取最新映像。只有 setup 會掛載 `INDUSTRY_DIR` 到容器的 `/config`。預設檔案為 `/mnt/user/appdata/aihot/industry/sources.json`。

**第一次升級建議先不要放入自訂檔案。** 找不到檔案時，setup 會匯出資料庫現有的信源設定。若沒有可匯出的信源，則採用映像內的預設清單。若已有檔案，setup 會直接套用整份清單。請先備份，並限制含有私密請求標頭的檔案權限。

編輯檔案內的 `sources` 陣列。以下是單筆範例，請加在既有陣列中。只保留這一筆會停用其他受管理的信源。

```json
{
  "id": "example-rss",
  "name": "範例信源",
  "kind": "rss",
  "config": { "feedUrl": "https://example.org/feed.xml" },
  "interval_minutes": 60,
  "enabled": true
}
```

- 相同 id 會更新設定。省略選填欄位會套用預設值。修改 id 會建立新信源。
- 移除項目或設定 `"enabled": false` 會停用信源，保留文章。用原 id 加回並啟用即可恢復。帶有 `ingest:auto-created` 標籤的自動匯入信源不會因缺席而停用。
- 清單不能為空。若要全部停用，請逐筆設定 `"enabled": false`。格式錯誤、重複 id 或資料庫寫入失敗時，整批信源變更會回滾。

儲存後，在 Portainer 的 **Containers** 選擇已停止的 **aihot-setup**，按 **Start**，或在 Compose 目錄執行以下指令。

```sh
docker compose run --rm setup
```

查看 setup 日誌。`changed` 是新增或更新筆數，`paused` 是因清單移除而停用的筆數。同步成功後 setup 會正常結束。只有修改環境變數或更新映像時才需要重新部署 Stack。
