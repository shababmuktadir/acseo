import asyncio
from app.db import db_query

_TENANT_SCHEMA_READY = False
_SCHEMA_LOCK = asyncio.Lock()

async def _existing_columns(table: str) -> set[str]:
    try:
        rows = await db_query(f"PRAGMA table_info({table})")
        return {str(r.get("name", "")).lower() for r in (rows or []) if r.get("name")}
    except Exception:
        return set()

async def ensure_tenant_schema():
    global _TENANT_SCHEMA_READY
    if _TENANT_SCHEMA_READY:
        return

    async with _SCHEMA_LOCK:
        if _TENANT_SCHEMA_READY:
            return

        await db_query("""CREATE TABLE IF NOT EXISTS website_configs (
            id TEXT PRIMARY KEY, user_id TEXT NOT NULL DEFAULT '', website_name TEXT NOT NULL,
            website_url TEXT NOT NULL, main_niche TEXT DEFAULT '', target_country TEXT DEFAULT '',
            target_language TEXT DEFAULT '', created_at TEXT NOT NULL)""")

        await db_query("""CREATE TABLE IF NOT EXISTS kw_projects (
            id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL,
            config_json TEXT DEFAULT '{}', niche_form_json TEXT DEFAULT '{}',
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL)""")

        await db_query("""CREATE TABLE IF NOT EXISTS kw_items (
            id TEXT PRIMARY KEY, project_id TEXT NOT NULL, user_id TEXT NOT NULL, keyword TEXT NOT NULL,
            kw_category TEXT DEFAULT 'GUK', auto_class TEXT DEFAULT 'Supporting Keyword', cluster_name TEXT DEFAULT '',
            main_niche TEXT DEFAULT '', sub_niche TEXT DEFAULT '', parent_topic TEXT DEFAULT '',
            assigned_topic TEXT DEFAULT '', usage_count INTEGER DEFAULT 1, source_link TEXT DEFAULT '',
            target_country TEXT DEFAULT '', secondary_country TEXT DEFAULT '', target_language TEXT DEFAULT '',
            secondary_language TEXT DEFAULT '', target_audience TEXT DEFAULT '',
            search_intent TEXT DEFAULT 'Informational', content_type TEXT DEFAULT 'Blog / Guide',
            intent_rating REAL, keyword_type TEXT DEFAULT 'Long-tail',
            word_count INTEGER DEFAULT 1, char_count INTEGER DEFAULT 0,
            search_volume INTEGER, kd REAL, allintitle INTEGER, serp_results INTEGER,
            competitor_count INTEGER, weak_ranking_pages INTEGER, analyzed_serp_pages INTEGER, cpc REAL,
            trends_interest INTEGER, trends_current REAL, trends_previous REAL, trend_growth REAL,
            regional_interest REAL, rising_queries TEXT DEFAULT '', trends_std_dev REAL,
            trend_period TEXT DEFAULT 'Past 12 Months', trend_category TEXT DEFAULT 'Stable',
            trend_direction TEXT DEFAULT 'Stable', forecast_3m TEXT DEFAULT 'Low Confidence',
            forecast_6m TEXT DEFAULT 'Low Confidence', forecast_12m TEXT DEFAULT 'Low Confidence',
            kgr REAL, kgr_status TEXT DEFAULT 'Data Unavailable', kw_efficiency REAL, math_opp_score REAL,
            relative_demand REAL, allintitle_ratio REAL, serp_comp_ratio REAL, long_tail_score REAL,
            cpc_value_score REAL, content_opp_score REAL, regional_demand_score REAL,
            trend_stability_score REAL, serp_weakness_score REAL, serp_features TEXT DEFAULT '',
            opportunity_score REAL DEFAULT 0, score_rating TEXT DEFAULT 'Poor',
            confidence_score REAL DEFAULT 0, score_breakdown_json TEXT DEFAULT '{}',
            recommendation TEXT DEFAULT 'Reject / Low Priority', source_file TEXT DEFAULT 'Manual',
            source_column TEXT DEFAULT '', original_value TEXT DEFAULT '', data_source TEXT DEFAULT 'Manual',
            status TEXT DEFAULT 'Pending', updated_at TEXT NOT NULL)""")

        web_cols = await _existing_columns("website_configs")
        if web_cols and "target_language" not in web_cols:
            try:
                await db_query("ALTER TABLE website_configs ADD COLUMN target_language TEXT DEFAULT ''")
            except Exception:
                pass

        kw_cols = await _existing_columns("kw_items")
        needed_kw_cols = [
            ("content_type", "TEXT DEFAULT 'Blog / Guide'"),
            ("intent_rating", "REAL"),
            ("word_count", "INTEGER DEFAULT 1"),
            ("char_count", "INTEGER DEFAULT 0"),
            ("serp_results", "INTEGER"),
            ("competitor_count", "INTEGER"),
            ("weak_ranking_pages", "INTEGER"),
            ("analyzed_serp_pages", "INTEGER"),
            ("trends_current", "REAL"),
            ("trends_previous", "REAL"),
            ("regional_interest", "REAL"),
            ("rising_queries", "TEXT DEFAULT ''"),
            ("trends_std_dev", "REAL"),
            ("kw_efficiency", "REAL"),
            ("math_opp_score", "REAL"),
            ("relative_demand", "REAL"),
            ("allintitle_ratio", "REAL"),
            ("serp_comp_ratio", "REAL"),
            ("long_tail_score", "REAL"),
            ("cpc_value_score", "REAL"),
            ("content_opp_score", "REAL"),
            ("regional_demand_score", "REAL"),
            ("trend_stability_score", "REAL"),
            ("serp_weakness_score", "REAL"),
        ]
        if kw_cols:
            for col_name, col_type in needed_kw_cols:
                if col_name not in kw_cols:
                    try:
                        await db_query(f"ALTER TABLE kw_items ADD COLUMN {col_name} {col_type}")
                    except Exception:
                        pass

        _TENANT_SCHEMA_READY = True
