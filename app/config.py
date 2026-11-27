import os
from dotenv import load_dotenv

load_dotenv()

class Settings:
    FIREBASE_API_KEY: str = os.getenv("FIREBASE_API_KEY", "").strip()
    FIREBASE_AUTH_DOMAIN: str = os.getenv("FIREBASE_AUTH_DOMAIN", "").strip()
    FIREBASE_PROJECT_ID: str = os.getenv("FIREBASE_PROJECT_ID", "").strip()

    ADMIN_UID: str = os.getenv("ADMIN_UID", "").strip()
    ADMIN_EMAIL: str = os.getenv("ADMIN_EMAIL", "").strip().lower()

    CF_ACCOUNT_ID: str = os.getenv("CF_ACCOUNT_ID", "").strip()
    CF_D1_DATABASE_ID: str = os.getenv("CF_D1_DATABASE_ID", "").strip()
    CF_API_TOKEN: str = os.getenv("CF_API_TOKEN", "").strip()

    APP_ENV: str = os.getenv("APP_ENV", "development").strip()

    @property
    def use_d1(self) -> bool:
        return bool(self.CF_ACCOUNT_ID and self.CF_D1_DATABASE_ID and self.CF_API_TOKEN)

settings = Settings()
