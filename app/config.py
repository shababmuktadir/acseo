import os
from dotenv import load_dotenv

load_dotenv(override=True)

class Settings:
    FIREBASE_API_KEY: str = os.getenv("FIREBASE_API_KEY", "").strip()
    FIREBASE_AUTH_DOMAIN: str = os.getenv("FIREBASE_AUTH_DOMAIN", "").strip()
    FIREBASE_PROJECT_ID: str = os.getenv("FIREBASE_PROJECT_ID", "").strip()

    ADMIN_UID: str = os.getenv("ADMIN_UID", "").strip()
    ADMIN_EMAIL: str = os.getenv("ADMIN_EMAIL", "").strip().lower()

    CF_WORKER_URL: str = os.getenv("CF_WORKER_URL", "").strip().rstrip("/")
    CF_WORKER_SECRET: str = os.getenv("CF_WORKER_SECRET", "").strip()

    SERPER_API_KEY: str = os.getenv("SERPER_API_KEY", "").strip()
    APP_ENV: str = os.getenv("APP_ENV", "development").strip()

    @property
    def use_worker(self) -> bool:
        return bool(self.CF_WORKER_URL and self.CF_WORKER_SECRET)

settings = Settings()
