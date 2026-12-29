# Orrery 正式软件部署与双模式使用指南

**Orrery** 同时支持两种正式运行形态，且可在软件内部 **「服务器与数据模式」** 随时无缝切换：

1. **云端正式多人在线版（推荐全班 / 多设备共享）**：`Docker Compose + PostgreSQL 17 + FastAPI 多工作进程 + 异步 Worker + Caddy 2 自动 HTTPS`，强制账号密码认证、完整隔离个人知识库与上传原件、支持全平台 PWA 安装成桌面/手机应用。
2. **本机便携单文件模式（默认 `OrreryData/` 目录）**：双击根目录 `Orrery.bat` 即可独立窗口启动，全部数据保存在同级 `OrreryData/` 文件夹（可整包拷走或备份，不占 C 盘），且随时可在设置中一键切入云端正式服务器。

---

## 一、云端正式多人在线版（3 分钟上线）

### 1. 服务器建议配置
- **2 核 4G 内存、40G+ SSD**（Ubuntu 22.04 / 24.04 或 Debian 12；国内节点绑定域名需 ICP 备案，香港/新加坡节点免备案直接签发 HTTPS）。
- 放行服务器安全组 / 防火墙端口：**`80`** 与 **`443`**。
- 安装 Docker：
  ```bash
  curl -fsSL https://get.docker.com | sh
  ```

### 2. 首次生成配置和密钥
```bash
git clone https://github.com/Galaxy-hub567/ai-stem-learning-platform.git
cd ai-stem-learning-platform
chmod +x deploy/deploy.sh deploy/backup.sh
./deploy/deploy.sh
```
首次运行会生成 `.env`，写入 48 个十六进制字符的数据库密码和 64 个十六进制字符的签名密钥。脚本检测到示例域名后会退出。请完成第 3 步，再运行脚本。已有的 `.env` 会保留。

第二次运行将启动以下服务。请使用支持 `docker compose up --wait --wait-timeout` 的 Compose 插件。
- `postgres`（PostgreSQL 17，挂载 `pg_data` 持久化卷）
- `backend`（FastAPI 多进程生产模式，`ALLOW_DEMO_AUTH=false`，`MAX_UPLOAD_MB=0` 不限大文件上传，挂载 `uploads_data` / `exports_data` / `vaults_data` 持久化卷）
- `worker`（后台异步任务服务，共享全部数据卷）
- `web`（Caddy 2 + 生产静态前端 + 安全响应头 + SSE 零缓冲反代 + 自动 HTTPS）

### 3. 绑定域名与自动 HTTPS
编辑 `.env`，将下面两处示例域名替换成真实域名。
```env
SITE_ADDRESS=study.yourdomain.com
CORS_ORIGINS=https://study.yourdomain.com,http://127.0.0.1:18420
```
完成域名 DNS A 记录解析指向服务器公网 IP 后，重新执行 `./deploy/deploy.sh`，Caddy 会自动申请并续期 Let's Encrypt 免费 HTTPS 证书。

如需在欢迎页提供客户端下载，把准备公开的安装包放到服务器上的 `deploy/downloads/`。Compose 将此目录只读挂载到后端。通过 `/api/downloads/manifest` 核对文件名和字节数，再访问清单中的下载链接。目录为空时，欢迎页自动隐藏下载入口。可在 `.env` 设置 `PUBLIC_CANONICAL_URL=https://study.yourdomain.com`，供客户端通过 `/api/health` 发现正式地址。

部署脚本等待数据库、API、Worker 和 Web 全部健康。Worker 在成功轮询队列或续租时刷新心跳，90 秒未刷新会触发探测失败。Web 通过容器回环地址检查首页和反向代理后的数据库状态。上线前仍需从客户端检查域名、HTTPS、静态资源、课堂流式回复和出题任务完成情况。

**账号策略**　生产环境默认禁用免密演示头（`ALLOW_DEMO_AUTH=false`）和新建访客账号（`ALLOW_GUEST_LOGIN=false`），本地模式默认开放访客。若正式站点需要公开体验，在 `.env` 单独设置 `ALLOW_GUEST_LOGIN=true` 后重新部署。每次体验会创建持久化的独立学生账号，可能使用服务器的模型额度。关闭入口不会删除旧账号或撤销已签发的令牌。

### 4. 每日自动全量备份（数据库 + 个人库原件）
执行 `crontab -e`，加入每日凌晨 3 点全量备份任务（默认保留最近 14 天）：
```cron
0 3 * * * /root/ai-stem-learning-platform/deploy/backup.sh >> /var/log/orrery-backup.log 2>&1
```
备份产物包含：
- `postgres_orrery.sql.gz`（PostgreSQL 逻辑快照）
- `files_vaults_uploads.tar.gz`（全体用户的 `data/vaults` 个人知识库原件与 `uploads` 教材附件）

---

## 二、把云端版安装成电脑 / 手机独立软件（PWA）

Orrery 生产构建内置完整的 `manifest.webmanifest`（含 `192×192` / `512×512` 图标与棉纸主题色）与 Service Worker（`sw.js`，绝不缓存 `/api/*` 接口）：
- **Windows / macOS（Edge / Chrome）**：访问已部署的 HTTPS 网站，点击软件内「服务器与数据模式 → **安装 Orrery 到桌面**」或地址栏右侧安装图标，即生成桌面独立应用窗口。
- **iPhone / iPad（Safari）**：点击底部「分享」→「添加到主屏幕」。
- **Android（Chrome / Edge）**：点击右上角菜单 →「安装应用」。

---

## 三、本机便携模式（`Orrery.bat` + `OrreryData/`）与远程切换

1. 直接双击项目根目录的 **[Orrery.bat](./Orrery.bat)**：
   - 自动在同级创建 `OrreryData/`（包含 `orrery.db`、`vaults/`、`uploads/`、`exports/`、随机签名密钥），所有数据集中便携存储，不占用 `C:` 盘。
   - 单进程同时托管后端 API、静态生产前端与后台异步 worker，并以独立无地址栏应用窗口打开。
2. **随时切换远程正式服务器**：
   - 点按左下角头像（或按 `⌘K` / `Ctrl+K`）打开 **「服务器与数据模式」**。
   - 输入云端正式服务器地址（如 `https://study.yourdomain.com`），点击 **「测试连通性」** 查看延迟与 PostgreSQL 状态，点 **「保存并切换」** 即可连入班级云端版；点 **「切回本机默认」** 可随时切回本机 `OrreryData`。
   - 切换服务器会自动清除旧服务器的登录令牌，确保跨环境账号隔离；两套环境之间还可通过「个人资料库 → 备份与迁移」导出 `.orrery.db` 单文件无损迁移全部个人学习资产。
