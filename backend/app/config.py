from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    app_name: str = "高中数理化分省个性化学习 AI 平台"
    app_version: str = "0.1.0"
    app_host: str = "127.0.0.1"
    app_port: int = 8000
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    # Paths default to project root so running from root or backend/ shares the same DB & uploads
    database_url: str = f"sqlite:///{(PROJECT_ROOT / 'app.db').as_posix()}"
    upload_dir: str = str(PROJECT_ROOT / "uploads")
    export_dir: str = str(PROJECT_ROOT / "exports")
    vault_dir: str = str(PROJECT_ROOT / "data" / "vaults")
    # 0 表示不限制上传文件大小（支持数十至数百 MB）；如需限额可通过环境变量 MAX_UPLOAD_MB 设置正整数（MB）
    max_upload_mb: int = 0

    # Default fallback LLM settings (overridable per-user via BYOK /api/llm/config)
    llm_provider: str = "deepseek"
    llm_base_url: str = "https://api.deepseek.com/v1"
    llm_api_key: str = ""
    llm_model: str = "deepseek-chat"
    llm_timeout: int = 60

    model_config = SettingsConfigDict(
        env_file=(str(PROJECT_ROOT / ".env"), str(BACKEND_ROOT / ".env")),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def upload_path(self) -> Path:
        p = Path(self.upload_dir)
        return p if p.is_absolute() else (PROJECT_ROOT / p).resolve()

    @property
    def export_path(self) -> Path:
        p = Path(self.export_dir)
        return p if p.is_absolute() else (PROJECT_ROOT / p).resolve()


settings = Settings()
