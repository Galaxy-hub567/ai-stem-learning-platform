#!/usr/bin/env bash
# ==============================================================================
# Orrery 正式云端多人在线版 · 一键部署与平滑升级脚本（Ubuntu / Debian）
# 架构：PostgreSQL 17 + FastAPI (multi-worker) + Async Worker + Caddy 2 自动 HTTPS
# ==============================================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "==> [1/4] 检查 Docker 与 Compose 环境..."
if ! command -v docker >/dev/null 2>&1; then
  echo "[!] 未检测到 Docker，请先执行: curl -fsSL https://get.docker.com | sh"
  exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "[!] 未检测到 docker compose 插件，请升级 Docker 至最新版。"
  exit 1
fi

echo "==> [2/4] 检查并初始化生产环境变量 (.env)..."
if [ ! -f .env ]; then
  cp .env.production.example .env
  RAND_DB_PASS="$(openssl rand -hex 24 2>/dev/null || python3 -c 'import secrets; print(secrets.token_hex(24))')"
  RAND_SECRET="$(openssl rand -hex 32 2>/dev/null || python3 -c 'import secrets; print(secrets.token_hex(32))')"
  sed -i "s|change_this_strong_db_password|${RAND_DB_PASS}|g" .env
  sed -i "s|change_this_to_a_64_char_random_secret_key|${RAND_SECRET}|g" .env
  chmod 600 .env
  echo "[+] 已生成 .env 并自动写入强随机 POSTGRES_PASSWORD 与 AUTH_SECRET_KEY。"
  echo "    如需绑定正式域名（自动开启 HTTPS），请编辑 .env 中的 SITE_ADDRESS 与 CORS_ORIGINS 后再次运行本脚本。"
fi

# 安全防线：拒绝占位弱密码与未配置域名的明文 HTTP 公网暴露
if grep -Eq 'change_this_strong_db_password|change_this_to_a_64_char_random_secret_key|replace_with_a_long_random_secret' .env; then
  echo "[!] 检测到 .env 中仍存在默认占位密钥，请先替换为强随机字符串后再部署！"
  exit 1
fi

set -a
# shellcheck disable=SC1091
source .env
set +a

ALLOW_HTTP_FLAG="${ALLOW_INSECURE_HTTP:-false}"
if [ "${1:-}" = "--allow-http" ]; then
  ALLOW_HTTP_FLAG="true"
fi

SITE_VAL="${SITE_ADDRESS:-}"
if [ -z "$SITE_VAL" ] || [ "$SITE_VAL" = "study.yourdomain.com" ]; then
  echo "[!] 请先在 .env 中将 SITE_ADDRESS 修改为你的真实域名（如 study.example.com，自动开启 HTTPS）。"
  echo "    若仅做内网/纯 IP 明文 HTTP 测试，请设置 SITE_ADDRESS=:80 并以 ./deploy/deploy.sh --allow-http 启动。"
  exit 1
fi

if [ "$ALLOW_HTTP_FLAG" != "true" ]; then
  SITE_LOWER="$(printf '%s' "$SITE_VAL" | tr '[:upper:]' '[:lower:]')"
  for token in ${SITE_LOWER//,/ }; do
    if [[ "$token" =~ ^: ]] || [[ "$token" =~ ^http:// ]] || [[ "$token" =~ :80$ ]] || [[ "$token" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}(:[0-9]+)?$ ]]; then
      echo "[!] 安全拦截：SITE_ADDRESS=${SITE_VAL} 包含明文 HTTP 或无证书纯 IP（${token}），公网传输登录密码与令牌存在风险。"
      echo "    请绑定可自动签发 HTTPS 证书的真实域名，或仅在受信任内网环境下显式使用 --allow-http（或设置 ALLOW_INSECURE_HTTP=true）。"
      exit 1
    fi
  done
fi

echo "==> [3/4] 构建并启动全栈服务 (PostgreSQL 17 + Backend + Worker + Caddy Web)..."
docker compose up -d --build --remove-orphans

echo "==> [4/4] 等待服务健康检查通过..."
for i in $(seq 1 30); do
  if docker compose exec -T backend python -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=3).read().decode())" >/dev/null 2>&1; then
    echo ""
    echo "[✓] Orrery 云端正式版已就绪！"
    docker compose ps
    echo ""
    echo "健康检查："
    docker compose exec -T backend python -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=3).read().decode())"
    exit 0
  fi
  sleep 2
done

echo "[!] 后端健康检查超时，请执行 docker compose logs -f backend 排查。"
exit 1
