# 知序学堂（ZhiXu AI 3.0）长期部署与桌面软件化指南

本指南用于在 7×24 小时云服务器上长期运行「知序学堂」（PostgreSQL + FastAPI + Worker + Caddy 自动 HTTPS），并安装为桌面/手机独立应用。

---

## 一、推荐服务器配置

- **个人/班级长期稳定运行（推荐）**：阿里云 / 腾讯云 / 华为云 **2核 4G 内存、40G SSD** 轻量应用服务器（Ubuntu 22.04/24.04）。
  - 国内节点：延迟低，绑定域名需完成免费 ICP 备案。
  - 中国香港 / 新加坡节点：免备案，买完域名即可直接开启 HTTPS。
- **安装 Docker**：
  ```bash
  curl -fsSL https://get.docker.com | sh
  ```

---

## 二、3 分钟一键上云（Docker Compose）

1. 拉取代码并准备环境变量：
   ```bash
   git clone https://github.com/Galaxy-hub567/ai-stem-learning-platform.git
   cd ai-stem-learning-platform
   cp .env.production.example .env
   nano .env   # 修改 POSTGRES_PASSWORD、AUTH_SECRET_KEY、SITE_ADDRESS（域名或 :80）
   ```
2. 启动全栈服务（PostgreSQL + 后端 API + 异步 Worker + 前端 + Caddy 反向代理）：
   ```bash
   docker compose up -d --build
   ```
3. 查看运行状态：
   ```bash
   docker compose ps
   docker compose logs -f backend
   ```
4. 放行云服务器防火墙（安全组）端口：`80`、`443`。
   - 填写了域名（如 `SITE_ADDRESS=study.yourdomain.com`）并做好 DNS A 记录解析后，Caddy 会**自动签发并续期免费 HTTPS 证书**。

---

## 三、每日自动数据库备份（建议开启）

在服务器上执行 `crontab -e`，加入每天凌晨 3 点备份 PostgreSQL 的定时任务：
```cron
0 3 * * * cd /root/ai-stem-learning-platform && docker compose exec -T postgres pg_dump -U zhixu zhixu | gzip > /root/zhixu_backup_$(date +\%F).sql.gz
```

---

## 四、把网页安装成电脑 / 手机独立软件（PWA）

本项目已内置 `manifest.webmanifest` 与 `sw.js`（仅在生产构建启用）：
- **Windows / macOS（Edge / Chrome）**：打开已部署的 HTTPS 网站，点击地址栏右侧的 **「安装知序学堂」** 图标，即可生成桌面快捷方式，以无地址栏独立软件窗口运行。
- **iPhone / iPad（Safari）**：点击底部「分享」→「添加到主屏幕」。
- **Android（Chrome / Edge）**：点击右上角菜单 →「安装应用」。

> 若后续希望打包为 `.exe` / `.dmg` 本地客户端，可直接使用 Tauri（约 8MB 安装包）加载前端 `dist/` 并指向云服务器 API 地址。

---

## 五、关于 GPT 订阅与云端模型的区别

- **本机 / 桌面版**：可在「模型设置」直接选择 **`ChatGPT Plus/Pro 订阅（本机官方 Codex CLI 直连）`**，无需单独 API Key，走本机已登录的官方 Codex CLI。
- **公网云服务器**：每位用户在「模型设置」中配置自己的 API Key（DeepSeek / 通义千问 / OpenAI / Gemini / 兼容聚合站），或在「AI 课本精讲馆」使用右上角的 **「ChatGPT 网页精讲」+「回流存档」** 联动。
