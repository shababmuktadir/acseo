import os
from dotenv import load_dotenv
load_dotenv()

class Settings:
    FIREBASE_API_KEY: str = os.getenv("FIREBASE_API_KEY", "").strip()
    FIREBASE_AUTH_DOMAIN: str = os.getenv("FIREBASE_AUTH_DOMAIN", "").strip()
    FIREBASE_PROJECT_ID: str = os.getenv("FIREBASE_PROJECT_ID", "").strip()
    FIREBASE_CLIENT_EMAIL: str = os.getenv("FIREBASE_CLIENT_EMAIL", "").strip()
    FIREBASE_PRIVATE_KEY: str = os.getenv("FIREBASE_PRIVATE_KEY", "").replace("\\n", "\n").strip()
    ADMIN_EMAIL: str = os.getenv("ADMIN_EMAIL", "").strip().lower()
    ADMIN_UID: str = os.getenv("ADMIN_UID", "").strip()
    CLOUDFLARE_WORKER_URL: str = os.getenv("CLOUDFLARE_WORKER_URL", "").strip().rstrip("/")
    CLOUDFLARE_WORKER_SECRET: str = os.getenv("CLOUDFLARE_WORKER_SECRET", "").strip()
    SERPAPI_API_KEY: str = os.getenv("SERPAPI_API_KEY", "").strip()
    GOOGLE_CLOUD_API_KEY: str = (os.getenv("GOOGLE_CLOUD_API_KEY") or os.getenv("GOOGLE_CSE_API_KEY") or "").strip()
    GOOGLE_CSE_API_KEY: str = (os.getenv("GOOGLE_CSE_API_KEY") or os.getenv("GOOGLE_CLOUD_API_KEY") or "").strip()
    GOOGLE_CSE_CX: str = os.getenv("GOOGLE_CSE_CX", "").strip()
    SQLITE_PATH: str = os.getenv("SQLITE_PATH", "abseo_local.db").strip()

    @property
    def use_worker(self) -> bool:
        return bool(self.CLOUDFLARE_WORKER_URL and self.CLOUDFLARE_WORKER_SECRET)

settings = Settings()
