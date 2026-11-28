import re
import uuid
from datetime import datetime, timezone
from typing import List
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.auth import verify_user
from app.db import db_query
from app.tenant import ensure_tenant_schema

router = APIRouter(prefix="/api/settings", tags=["Settings"])

def _format_domain_url(raw: str) -> str:
    s = (raw or "").strip()
    if not s:
        return ""
    s = re.sub(r"\s+", "", s)
    if not re.match(r"^https?://", s, re.IGNORECASE):
        s = "https://" + s.lstrip("/")
    if s.count("/") == 2:
        s += "/"
    return s

class WebsiteConfigCreate(BaseModel):
    website_name: str
    website_url: str
    main_niche: str = ""
    target_country: str = ""
    target_language: str = ""

class BulkDeleteProjectsPayload(BaseModel):
    project_ids: List[str]

class CleanDatabasePayload(BaseModel):
    confirm: str
    include_websites: bool = False

def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()

@router.get("/stats")
async def get_db_stats(user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    p_rows = await db_query("SELECT COUNT(*) AS cnt FROM kw_projects WHERE user_id = ?", [uid])
    k_rows = await db_query("SELECT COUNT(*) AS cnt FROM kw_items WHERE user_id = ?", [uid])
    w_rows = await db_query("SELECT COUNT(*) AS cnt FROM website_configs WHERE user_id = ?", [uid])
    return {
        "uid": uid,
        "email": user.get("email", ""),
        "projects": int(p_rows[0]["cnt"]) if p_rows else 0,
        "keywords": int(k_rows[0]["cnt"]) if k_rows else 0,
        "websites": int(w_rows[0]["cnt"]) if w_rows else 0,
    }

@router.get("/projects")
async def list_user_projects(user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    rows = await db_query(
        "SELECT id, title, updated_at FROM kw_projects WHERE user_id = ? ORDER BY updated_at DESC",
        [user["uid"]],
    )
    return {"projects": rows}

@router.post("/projects/bulk-delete")
async def bulk_delete_projects(payload: BulkDeleteProjectsPayload, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    ids = [pid.strip() for pid in payload.project_ids if pid and pid.strip()]
    if not ids:
        raise HTTPException(status_code=400, detail="ডিলিট করার জন্য অন্তত একটি প্রজেক্ট সিলেক্ট করুন।")

    for pid in ids:
        await db_query("DELETE FROM kw_items WHERE project_id = ? AND user_id = ?", [pid, uid])
        await db_query("DELETE FROM kw_projects WHERE id = ? AND user_id = ?", [pid, uid])

    return {"deleted_count": len(ids)}

@router.get("/websites")
async def list_websites(user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    rows = await db_query(
        "SELECT * FROM website_configs WHERE user_id = ? ORDER BY created_at DESC",
        [user["uid"]],
    )
    return {"websites": rows}

@router.post("/websites")
async def create_website(payload: WebsiteConfigCreate, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    name = payload.website_name.strip()
    url = _format_domain_url(payload.website_url)
    if not name or not url:
        raise HTTPException(status_code=400, detail="ওয়েবসাইটের নাম ও ডোমেইন আবশ্যিক।")

    wid = f"WEB-{uuid.uuid4().hex[:8].upper()}"
    now = _now_iso()
    await db_query(
        """INSERT INTO website_configs (id, user_id, website_name, website_url, main_niche, target_country, target_language, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        [wid, user["uid"], name, url, payload.main_niche.strip(), payload.target_country.strip(), payload.target_language.strip(), now],
    )
    return {"id": wid, "website_name": name, "website_url": url}

@router.delete("/websites/{config_id}")
async def delete_website(config_id: str, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    await db_query("DELETE FROM website_configs WHERE id = ? AND user_id = ?", [config_id, user["uid"]])
    return {"deleted": True}

@router.post("/clean-database")
async def clean_database(payload: CleanDatabasePayload, user: dict = Depends(verify_user)):
    if payload.confirm.strip().upper() != "CLEAN":
        raise HTTPException(status_code=400, detail="নিশ্চিত করতে CLEAN লিখুন।")

    await ensure_tenant_schema()
    uid = user["uid"]
    await db_query("DELETE FROM kw_items WHERE user_id = ?", [uid])
    await db_query("DELETE FROM kw_projects WHERE user_id = ?", [uid])
    if payload.include_websites:
        await db_query("DELETE FROM website_configs WHERE user_id = ?", [uid])

    return {"cleaned": True, "included_websites": payload.include_websites}

