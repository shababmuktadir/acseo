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

    await db_query(
        """CREATE TABLE IF NOT EXISTS kw_projects (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            title TEXT NOT NULL,
            config_json TEXT DEFAULT '{}',
            niche_form_json TEXT DEFAULT '{}',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )"""
    )

    await db_query(
        """CREATE TABLE IF NOT EXISTS kw_items (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            keyword TEXT NOT NULL,
            kw_category TEXT DEFAULT 'GUK',
            auto_class TEXT DEFAULT 'Supporting Keyword',
            cluster_name TEXT DEFAULT '',
            main_niche TEXT DEFAULT '',
            sub_niche TEXT DEFAULT '',
            parent_topic TEXT DEFAULT '',
            assigned_topic TEXT DEFAULT '',
            usage_count INTEGER DEFAULT 1,
            source_link TEXT DEFAULT '',
            target_country TEXT DEFAULT '',
            secondary_country TEXT DEFAULT '',
            target_language TEXT DEFAULT '',
            secondary_language TEXT DEFAULT '',
            target_audience TEXT DEFAULT '',
            search_intent TEXT DEFAULT 'Informational',
            keyword_type TEXT DEFAULT 'Long-tail',
            search_volume INTEGER,
            kd REAL,
            allintitle INTEGER,
            kgr REAL,
            kgr_status TEXT DEFAULT 'Data Unavailable',
            cpc REAL,
            trends_interest INTEGER,
            trend_growth REAL,
            trend_period TEXT DEFAULT 'Past 12 Months',
            trend_category TEXT DEFAULT 'Stable',
            trend_direction TEXT DEFAULT 'Stable',
            forecast_3m TEXT DEFAULT 'Low Confidence',
            forecast_6m TEXT DEFAULT 'Low Confidence',
            forecast_12m TEXT DEFAULT 'Low Confidence',
            serp_features TEXT DEFAULT '',
            opportunity_score REAL DEFAULT 0,
            score_rating TEXT DEFAULT 'Poor Opportunity',
            confidence_score REAL DEFAULT 0,
            score_breakdown_json TEXT DEFAULT '{}',
            recommendation TEXT DEFAULT 'Monitor for Future',
            source_file TEXT DEFAULT 'Manual',
            source_column TEXT DEFAULT '',
            original_value TEXT DEFAULT '',
            data_source TEXT DEFAULT 'Uploaded / Manual',
            status TEXT DEFAULT 'Pending',
            updated_at TEXT NOT NULL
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
