from app.config import settings
from app.db import db_query

_TENANT_SCHEMA_READY = False

async def ensure_tenant_schema():
    global _TENANT_SCHEMA_READY
    if _TENANT_SCHEMA_READY:
        return

    await db_query(
        """CREATE TABLE IF NOT EXISTS website_configs (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL DEFAULT '',
            website_name TEXT NOT NULL,
            website_url TEXT NOT NULL,
            main_niche TEXT DEFAULT '',
            target_country TEXT DEFAULT '',
            created_at TEXT NOT NULL
        )"""
    )

    for tbl in ("topic_projects", "topic_step_data", "website_configs"):
        try:
            await db_query(f"ALTER TABLE {tbl} ADD COLUMN user_id TEXT DEFAULT ''")
        except Exception:
            pass

    if settings.ADMIN_UID:
        for tbl in ("topic_projects", "topic_step_data", "website_configs"):
            try:
                await db_query(
                    f"UPDATE {tbl} SET user_id = ? WHERE user_id IS NULL OR user_id = ''",
                    [settings.ADMIN_UID],
                )
            except Exception:
                pass

    _TENANT_SCHEMA_READY = True
