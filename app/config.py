import os
from pathlib import Path
from dotenv import load_dotenv

ENV_PATH = Path(__file__).resolve().parent.parent / ".env"
load_dotenv(dotenv_path=ENV_PATH, override=True)

class Settings:
    FIREBASE_API_KEY: str = os.getenv("FIREBASE_API_KEY", "").strip()
    FIREBASE_AUTH_DOMAIN: str = os.getenv("FIREBASE_AUTH_DOMAIN", "").strip()
    FIREBASE_PROJECT_ID: str = os.getenv("FIREBASE_PROJECT_ID", "").strip()

    ADMIN_UID: str = os.getenv("ADMIN_UID", "").strip()
    ADMIN_EMAIL: str = os.getenv("ADMIN_EMAIL", "").strip().lower()

    CF_WORKER_URL: str = os.getenv("CF_WORKER_URL", "").strip().rstrip("/")
    CF_WORKER_SECRET: str = os.getenv("CF_WORKER_SECRET", "").strip()

    GOOGLE_CSE_CX: str = os.getenv("GOOGLE_CSE_CX", "").strip()
    GOOGLE_CLOUD_API_KEY: str = (os.getenv("GOOGLE_CLOUD_API_KEY") or os.getenv("GOOGLE_CSE_API_KEY") or "").strip()
    SERPAPI_API_KEY: str = os.getenv("SERPAPI_API_KEY", "").strip()
    SERPER_API_KEY: str = os.getenv("SERPER_API_KEY", "").strip()

    APP_ENV: str = os.getenv("APP_ENV", "development").strip()

    @property
    def use_worker(self) -> bool:
        return bool(self.CF_WORKER_URL and self.CF_WORKER_SECRET)

settings = Settings()

