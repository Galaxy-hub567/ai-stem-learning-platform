from pathlib import Path
from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    app_name: str = "高中数理化分省个性化学习 AI 平台"
    app_version: str = "7.0.2"
    app_mode: str = "local"
    allow_demo_auth: bool = False
    allow_guest_login: bool | None = None
    seed_demo_data: bool = False
    seed_public_catalog: bool = False
    auth_secret_key: str = Field(default="", repr=False)
    orrery_data_dir: str = ""
    serve_frontend: bool = False
    frontend_dist_dir: str = str(PROJECT_ROOT / "frontend" / "dist")
    downloads_dir: str = str(PROJECT_ROOT / "desktop" / "dist")
    public_canonical_url: str = ""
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
    def data_root_path(self) -> Path | None:
        return Path(self.orrery_data_dir).expanduser().resolve() if self.orrery_data_dir else None

    @model_validator(mode="after")
    def configure_storage(self):
        self.app_mode = self.app_mode.strip().lower()
        if self.app_mode not in {"local", "production"}:
            raise ValueError("APP_MODE must be local or production")
        root = self.data_root_path
        if root:
            if "database_url" not in self.model_fields_set:
                self.database_url = f"sqlite:///{(root / 'orrery.db').as_posix()}"
            for field, folder in (("upload_dir", "uploads"), ("export_dir", "exports"), ("vault_dir", "vaults")):
                if field not in self.model_fields_set:
                    setattr(self, field, str(root / folder))
        return self

    @property
    def guest_login_enabled(self) -> bool:
        return self.app_mode == "local" if self.allow_guest_login is None else self.allow_guest_login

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

    @property
    def downloads_path(self) -> Path:
        p = Path(self.downloads_dir)
        return p if p.is_absolute() else (PROJECT_ROOT / p).resolve()


settings = Settings()
