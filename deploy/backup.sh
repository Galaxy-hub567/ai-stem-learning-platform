#!/usr/bin/env bash
# ==============================================================================
# Orrery 云端正式版 · 全量自动化备份脚本（PostgreSQL + 个人资料库 vaults + 上传附件）
# 建议配置每日凌晨 3 点 crontab：
#   0 3 * * * /path/to/ai-stem-learning-platform/deploy/backup.sh >> /var/log/orrery-backup.log 2>&1
# ==============================================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_ROOT="${ORRERY_BACKUP_DIR:-$ROOT_DIR/backups}"
RETENTION_DAYS="${ORRERY_BACKUP_RETENTION_DAYS:-14}"
STAMP="$(date +%Y%m%d_%H%M%S)"
TARGET_DIR="$BACKUP_ROOT/orrery-backup-$STAMP"

mkdir -p "$TARGET_DIR"
cd "$ROOT_DIR"

# Load POSTGRES_USER / POSTGRES_DB from .env if present
if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

PG_USER="${POSTGRES_USER:-orrery}"
PG_DB="${POSTGRES_DB:-orrery}"

echo "[$(date -Is)] 开始备份 Orrery 生产数据 -> $TARGET_DIR"

# 1. PostgreSQL consistent logical dump
docker compose exec -T postgres pg_dump -U "$PG_USER" -d "$PG_DB" --clean --if-exists | gzip -9 > "$TARGET_DIR/postgres_${PG_DB}.sql.gz"

# 2. Personal Vaults (per-user originals + FTS5 indexes) & Uploads
docker compose exec -T backend tar -czf - -C /app data/vaults uploads exports > "$TARGET_DIR/files_vaults_uploads.tar.gz"

# 3. Clean only Orrery-owned backup directories older than retention policy
find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -name 'orrery-backup-[0-9]*' -mtime +"$RETENTION_DAYS" -exec rm -rf {} +

echo "[$(date -Is)] 备份完成："
ls -lh "$TARGET_DIR"
