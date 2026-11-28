import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.auth import verify_admin
from app.db import db_query

router = APIRouter(prefix="/api/settings", tags=["Settings"])

class WebsiteConfigCreate(BaseModel):
    website_name: str
    website_url: str
    main_niche: str = ""
    target_country: str = ""

class CleanDatabasePayload(BaseModel):
    confirm: str
    include_websites: bool = False

def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()

async def _ensure_website_table():
    await db_query(
        """CREATE TABLE IF NOT EXISTS website_configs (
            id TEXT PRIMARY KEY,
            website_name TEXT NOT NULL,
            website_url TEXT NOT NULL,
            main_niche TEXT DEFAULT '',
            target_country TEXT DEFAULT '',
            created_at TEXT NOT NULL
        )"""
    )

@router.get("/stats")
async def get_db_stats(_: dict = Depends(verify_admin)):
    await _ensure_website_table()
    p_rows = await db_query("SELECT COUNT(*) AS cnt FROM topic_projects")
    s_rows = await db_query("SELECT COUNT(*) AS cnt FROM topic_step_data")
    w_rows = await db_query("SELECT COUNT(*) AS cnt FROM website_configs")
    return {
        "projects": int(p_rows[0]["cnt"]) if p_rows else 0,
        "steps": int(s_rows[0]["cnt"]) if s_rows else 0,
        "websites": int(w_rows[0]["cnt"]) if w_rows else 0,
    }

@router.get("/websites")
async def list_websites(_: dict = Depends(verify_admin)):
    await _ensure_website_table()
    rows = await db_query("SELECT * FROM website_configs ORDER BY created_at DESC")
    return {"websites": rows}

@router.post("/websites")
async def create_website(payload: WebsiteConfigCreate, _: dict = Depends(verify_admin)):
    await _ensure_website_table()
    name = payload.website_name.strip()
    url = payload.website_url.strip()
    if not name or not url:
        raise HTTPException(status_code=400, detail="ওয়েবসাইটের নাম ও URL আবশ্যিক।")

    wid = f"WEB-{uuid.uuid4().hex[:8].upper()}"
    now = _now_iso()
    await db_query(
        """INSERT INTO website_configs (id, website_name, website_url, main_niche, target_country, created_at)
           VALUES (?, ?, ?, ?, ?, ?)""",
        [wid, name, url, payload.main_niche.strip(), payload.target_country.strip(), now],
    )
    return {"id": wid, "website_name": name, "website_url": url}

@router.delete("/websites/{config_id}")
async def delete_website(config_id: str, _: dict = Depends(verify_admin)):
    await _ensure_website_table()
    await db_query("DELETE FROM website_configs WHERE id = ?", [config_id])
    return {"deleted": True}

@router.post("/clean-database")
async def clean_database(payload: CleanDatabasePayload, _: dict = Depends(verify_admin)):
    if payload.confirm.strip().upper() != "CLEAN":
        raise HTTPException(status_code=400, detail="নিশ্চিত করতে CLEAN লিখুন।")

    await _ensure_website_table()
    await db_query("DELETE FROM topic_step_data")
    await db_query("DELETE FROM topic_projects")
    if payload.include_websites:
        await db_query("DELETE FROM website_configs")

    return {"cleaned": True, "included_websites": payload.include_websites}
