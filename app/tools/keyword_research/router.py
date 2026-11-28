import csv
import io
import json
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from pydantic import BaseModel

from app.auth import verify_user
from app.config import settings
from app.db import db_query
from app.tenant import ensure_tenant_schema
from app.tools.keyword_research.parser import parse_uploaded_file, parse_manual_text
from app.tools.keyword_research.engine import detect_intent_and_type, score_keyword

router = APIRouter(prefix="/api/keyword-research", tags=["Keyword Research"])

def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()

class ProjectCreate(BaseModel):
    title: str
    website_name: str = ""
    website_url: str = ""
    main_niche: str = ""
    target_country: str = ""
    target_language: str = ""

class NicheFormSave(BaseModel):
    niche_form: Dict[str, Any]

class ManualPastePayload(BaseModel):
    raw_text: str
    category: str = "GUK"
    separator: str = "auto"
    assigned_topic: str = ""
    usage_count: int = 1
    source_link: str = ""

class DiscoverPayload(BaseModel):
    seed_keyword: str
    country_code: str = "BD"
    language: str = "bn"
    category: str = "GUK"

class KeywordUpdatePayload(BaseModel):
    kw_category: str | None = None
    usage_count: int | None = None
    assigned_topic: str | None = None
    source_link: str | None = None
    search_volume: int | None = None
    kd: float | None = None
    allintitle: int | None = None
    cpc: float | None = None
    trends_interest: int | None = None
    trend_growth: float | None = None
    trend_period: str | None = None
    target_country: str | None = None
    target_language: str | None = None
    target_audience: str | None = None
    status: str | None = None

async def _insert_or_merge_keyword(project_id: str, uid: str, raw: Dict[str, Any], defaults: Dict[str, Any]) -> bool:
    kw = raw["keyword"].strip()
    existing = await db_query(
        "SELECT * FROM kw_items WHERE project_id = ? AND user_id = ? AND LOWER(keyword) = LOWER(?)",
        [project_id, uid, kw],
    )
    intent, ktype, auto_cat = detect_intent_and_type(kw)
    now = _now_iso()

    if existing:
        cur = existing[0]
        merged = dict(cur)
        for field in ("search_volume", "kd", "cpc", "allintitle", "trends_interest", "trend_growth"):
            if merged.get(field) is None and raw.get(field) is not None:
                merged[field] = raw[field]
        for field in ("sub_niche", "parent_topic", "target_country", "target_language", "target_audience", "source_link", "assigned_topic"):
            if not merged.get(field) and raw.get(field):
                merged[field] = raw[field]
        sc = score_keyword(merged)
        await db_query(
            """UPDATE kw_items SET
               search_volume=?, kd=?, cpc=?, allintitle=?, trends_interest=?, trend_growth=?,
               sub_niche=?, parent_topic=?, target_country=?, target_language=?, target_audience=?,
               source_link=?, assigned_topic=?, kgr=?, kgr_status=?, opportunity_score=?, score_rating=?,
               confidence_score=?, score_breakdown_json=?, auto_class=?, recommendation=?, cluster_name=?,
               trend_direction=?, forecast_3m=?, forecast_6m=?, forecast_12m=?, updated_at=?
               WHERE id=? AND user_id=?""",
            [
                merged.get("search_volume"), merged.get("kd"), merged.get("cpc"), merged.get("allintitle"),
                merged.get("trends_interest"), merged.get("trend_growth"), merged.get("sub_niche", ""),
                merged.get("parent_topic", ""), merged.get("target_country", ""), merged.get("target_language", ""),
                merged.get("target_audience", ""), merged.get("source_link", ""), merged.get("assigned_topic", ""),
                sc["kgr"], sc["kgr_status"], sc["opportunity_score"], sc["score_rating"], sc["confidence_score"],
                json.dumps(sc["score_breakdown"], ensure_ascii=False), sc["auto_class"], sc["recommendation"],
                sc["cluster_name"], sc["trend_direction"], sc["forecast_3m"], sc["forecast_6m"], sc["forecast_12m"],
                now, cur["id"], uid,
            ],
        )
        return False

    item = {
        "id": f"KW-{uuid.uuid4().hex[:8].upper()}",
        "project_id": project_id,
        "user_id": uid,
        "keyword": kw,
        "kw_category": raw.get("kw_category") or auto_cat,
        "main_niche": raw.get("main_niche") or defaults.get("main_niche", ""),
        "sub_niche": raw.get("sub_niche") or defaults.get("sub_niche", ""),
        "parent_topic": raw.get("parent_topic") or defaults.get("parent_topic", ""),
        "assigned_topic": raw.get("assigned_topic") or raw.get("parent_topic") or defaults.get("parent_topic", ""),
        "usage_count": int(raw.get("usage_count") or 1),
        "source_link": raw.get("source_link", ""),
        "target_country": raw.get("target_country") or defaults.get("target_country", ""),
        "secondary_country": defaults.get("secondary_country", ""),
        "target_language": raw.get("target_language") or defaults.get("target_language", "Bengali"),
        "secondary_language": defaults.get("secondary_language", ""),
        "target_audience": raw.get("target_audience") or defaults.get("target_audience", ""),
        "search_intent": intent,
        "keyword_type": ktype,
        "search_volume": raw.get("search_volume"),
        "kd": raw.get("kd"),
        "allintitle": raw.get("allintitle"),
        "cpc": raw.get("cpc"),
        "trends_interest": raw.get("trends_interest"),
        "trend_growth": raw.get("trend_growth"),
        "trend_period": raw.get("trend_period") or defaults.get("trend_period", "Past 12 Months"),
        "trend_category": raw.get("trend_category") or "Stable",
        "source_file": raw.get("source_file", "Manual"),
        "source_column": raw.get("source_column", ""),
        "original_value": raw.get("original_value", kw),
        "data_source": raw.get("data_source", "Uploaded / Manual"),
    }
    sc = score_keyword(item)
    if sc["kgr"] is not None and sc["kgr"] <= 0.25 and not raw.get("kw_category"):
        item["kw_category"] = "Golden Ratio"

    await db_query(
        """INSERT INTO kw_items (
            id, project_id, user_id, keyword, kw_category, auto_class, cluster_name,
            main_niche, sub_niche, parent_topic, assigned_topic, usage_count, source_link,
            target_country, secondary_country, target_language, secondary_language, target_audience,
            search_intent, keyword_type, search_volume, kd, allintitle, kgr, kgr_status, cpc,
            trends_interest, trend_growth, trend_period, trend_category, trend_direction,
            forecast_3m, forecast_6m, forecast_12m, serp_features, opportunity_score, score_rating,
            confidence_score, score_breakdown_json, recommendation, source_file, source_column,
            original_value, data_source, status, updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        [
            item["id"], project_id, uid, item["keyword"], item["kw_category"], sc["auto_class"], sc["cluster_name"],
            item["main_niche"], item["sub_niche"], item["parent_topic"], item["assigned_topic"], item["usage_count"], item["source_link"],
            item["target_country"], item["secondary_country"], item["target_language"], item["secondary_language"], item["target_audience"],
            item["search_intent"], item["keyword_type"], item["search_volume"], item["kd"], item["allintitle"], sc["kgr"], sc["kgr_status"], item["cpc"],
            item["trends_interest"], item["trend_growth"], item["trend_period"], item["trend_category"], sc["trend_direction"],
            sc["forecast_3m"], sc["forecast_6m"], sc["forecast_12m"], "", sc["opportunity_score"], sc["score_rating"],
            sc["confidence_score"], json.dumps(sc["score_breakdown"], ensure_ascii=False), sc["recommendation"],
            item["source_file"], item["source_column"], item["original_value"], item["data_source"], "Pending", now,
        ],
    )
    return True

@router.get("/projects")
async def list_kw_projects(user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    rows = await db_query("SELECT * FROM kw_projects WHERE user_id = ? ORDER BY updated_at DESC", [user["uid"]])
    return {"projects": rows}

@router.post("/projects")
async def create_kw_project(payload: ProjectCreate, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    pid = f"KR-{uuid.uuid4().hex[:8].upper()}"
    now = _now_iso()
    niche_form = {
        "website_name": payload.website_name.strip(),
        "website_url": payload.website_url.strip(),
        "main_niche": payload.main_niche.strip(),
        "sub_niche": "",
        "parent_topic": payload.title.strip(),
        "target_country": payload.target_country.strip(),
        "target_region": "",
        "target_language": payload.target_language.strip() or "Bengali",
        "secondary_language": "English",
        "target_audience": "",
        "audience_location": payload.target_country.strip(),
        "search_engine": "Google",
        "device_type": "Both",
        "keyword_type": "Long-tail",
        "trend_period": "Past 12 Months",
        "research_date": now[:10],
        "min_volume": "",
        "max_kd": "",
        "min_growth": "",
        "max_allintitle": "",
    }
    await db_query(
        "INSERT INTO kw_projects (id, user_id, title, config_json, niche_form_json, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
        [pid, user["uid"], payload.title.strip(), "{}", json.dumps(niche_form, ensure_ascii=False), now, now],
    )
    return {"id": pid, "title": payload.title.strip()}

@router.delete("/projects/{project_id}")
async def delete_kw_project(project_id: str, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    await db_query("DELETE FROM kw_items WHERE project_id = ? AND user_id = ?", [project_id, uid])
    await db_query("DELETE FROM kw_projects WHERE id = ? AND user_id = ?", [project_id, uid])
    return {"deleted": True}

@router.get("/projects/{project_id}")
async def get_kw_project(project_id: str, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    prows = await db_query("SELECT * FROM kw_projects WHERE id = ? AND user_id = ?", [project_id, uid])
    if not prows:
        raise HTTPException(status_code=404, detail="প্রজেক্ট পাওয়া যায়নি।")
    proj = prows[0]
    items = await db_query(
        "SELECT * FROM kw_items WHERE project_id = ? AND user_id = ? ORDER BY opportunity_score DESC, updated_at DESC",
        [project_id, uid],
    )
    return {
        "project": proj,
        "niche_form": json.loads(proj.get("niche_form_json") or "{}"),
        "keywords": items,
        "has_serpapi": bool(settings.SERPAPI_API_KEY),
    }

@router.post("/projects/{project_id}/niche-form")
async def save_niche_form(project_id: str, payload: NicheFormSave, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    await db_query(
        "UPDATE kw_projects SET niche_form_json = ?, updated_at = ? WHERE id = ? AND user_id = ?",
        [json.dumps(payload.niche_form, ensure_ascii=False), _now_iso(), project_id, user["uid"]],
    )
    return {"saved": True}

@router.post("/projects/{project_id}/upload")
async def upload_keyword_files(
    project_id: str,
    trend_period: str = Form(default="Past 12 Months"),
    interest_over_time_files: List[UploadFile] = File(default=[]),
    interest_by_region_files: List[UploadFile] = File(default=[]),
    related_topics_files: List[UploadFile] = File(default=[]),
    related_queries_files: List[UploadFile] = File(default=[]),
    files: List[UploadFile] = File(default=[]),
    user: dict = Depends(verify_user),
):
    await ensure_tenant_schema()
    uid = user["uid"]
    prows = await db_query("SELECT * FROM kw_projects WHERE id = ? AND user_id = ?", [project_id, uid])
    if not prows:
        raise HTTPException(status_code=404, detail="প্রজেক্ট পাওয়া যায়নি।")

    niche_form = json.loads(prows[0].get("niche_form_json") or "{}")
    niche_form["trend_period"] = trend_period

    segment_batches = [
        ("interest_over_time", interest_over_time_files),
        ("interest_by_region", interest_by_region_files),
        ("related_topics", related_topics_files),
        ("related_queries", related_queries_files),
        ("related_queries", files),
    ]

    total_rows = 0
    added = 0
    merged = 0
    agg_meta = {"sub_niches": set(), "topics": set(), "countries": set(), "regions": set(), "languages": set(), "audiences": set()}

    for seg_key, file_list in segment_batches:
        for f in file_list:
            if not f or not f.filename:
                continue
            content = await f.read()
            if not content:
                continue
            rows, meta = parse_uploaded_file(f.filename, content, segment=seg_key)
            total_rows += len(rows)
            agg_meta["sub_niches"].update(meta["detected_sub_niches"])
            agg_meta["topics"].update(meta["detected_topics"])
            agg_meta["countries"].update(meta["detected_countries"])
            agg_meta["regions"].update(meta["detected_regions"])
            agg_meta["languages"].update(meta["detected_languages"])
            agg_meta["audiences"].update(meta["detected_audiences"])
            if meta["min_growth"] is not None and not niche_form.get("min_growth"):
                niche_form["min_growth"] = str(meta["min_growth"])

            for r in rows:
                r["trend_period"] = trend_period
                is_new = await _insert_or_merge_keyword(project_id, uid, r, niche_form)
                if is_new: added += 1
                else: merged += 1

    if agg_meta["sub_niches"] and not niche_form.get("sub_niche"):
        niche_form["sub_niche"] = ", ".join(sorted(agg_meta["sub_niches"])[:5])
    if agg_meta["topics"] and not niche_form.get("parent_topic"):
        niche_form["parent_topic"] = sorted(agg_meta["topics"])[0]
    if agg_meta["countries"] and not niche_form.get("target_country"):
        niche_form["target_country"] = ", ".join(sorted(agg_meta["countries"])[:5])
    if agg_meta["regions"] and not niche_form.get("target_region"):
        niche_form["target_region"] = ", ".join(sorted(agg_meta["regions"])[:5])
    if agg_meta["languages"]:
        niche_form["target_language"] = sorted(agg_meta["languages"])[0]
    if agg_meta["audiences"] and not niche_form.get("target_audience"):
        niche_form["target_audience"] = ", ".join(sorted(agg_meta["audiences"])[:5])

    await db_query(
        "UPDATE kw_projects SET niche_form_json = ?, updated_at = ? WHERE id = ? AND user_id = ?",
        [json.dumps(niche_form, ensure_ascii=False), _now_iso(), project_id, uid],
    )
    return {"total_extracted": total_rows, "added": added, "merged_duplicates": merged, "niche_form": niche_form}

@router.post("/projects/{project_id}/manual-add")
async def manual_add_keywords(project_id: str, payload: ManualPastePayload, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    prows = await db_query("SELECT * FROM kw_projects WHERE id = ? AND user_id = ?", [project_id, uid])
    if not prows:
        raise HTTPException(status_code=404, detail="প্রজেক্ট পাওয়া যায়নি।")

    niche_form = json.loads(prows[0].get("niche_form_json") or "{}")
    kws = parse_manual_text(payload.raw_text, payload.separator)
    added = 0
    for kw in kws:
        ok = await _insert_or_merge_keyword(
            project_id,
            uid,
            {
                "keyword": kw,
                "kw_category": payload.category,
                "assigned_topic": payload.assigned_topic.strip(),
                "usage_count": max(1, payload.usage_count),
                "source_link": payload.source_link.strip(),
                "source_file": f"Manual Paste ({payload.category})",
                "data_source": "Manually Verified",
            },
            niche_form,
        )
        if ok:
            added += 1
    return {"parsed": len(kws), "added": added}

@router.post("/projects/{project_id}/discover")
async def discover_keywords(project_id: str, payload: DiscoverPayload, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    seed = payload.seed_keyword.strip()
    if not seed:
        raise HTTPException(status_code=400, detail="একটি সিড কিওয়ার্ড লিখুন।")

    prows = await db_query("SELECT * FROM kw_projects WHERE id = ? AND user_id = ?", [project_id, uid])
    if not prows:
        raise HTTPException(status_code=404, detail="প্রজেক্ট পাওয়া যায়নি।")
    niche_form = json.loads(prows[0].get("niche_form_json") or "{}")

    discovered: List[str] = []
    # Free Google Autocomplete (base + WH prefixes)
    prefixes = ["", "how ", "what ", "best ", "কীভাবে ", "সেরা "]
    async with httpx.AsyncClient(timeout=10.0) as client:
        for pref in prefixes:
            q = f"{pref}{seed}".strip()
            try:
                r = await client.get(
                    "https://suggestqueries.google.com/complete/search",
                    params={"client": "firefox", "hl": payload.language, "gl": payload.country_code.lower(), "q": q},
                )
                if r.status_code == 200:
                    arr = r.json()
                    if isinstance(arr, list) and len(arr) > 1 and isinstance(arr[1], list):
                        discovered.extend([str(x).strip() for x in arr[1] if str(x).strip()])
            except Exception:
                pass

    added = 0
    seen = set()
    for kw in discovered:
        if kw.lower() in seen:
            continue
        seen.add(kw.lower())
        ok = await _insert_or_merge_keyword(
            project_id,
            uid,
            {
                "keyword": kw,
                "kw_category": payload.category if payload.category != "AUTO" else "",
                "source_file": "Google Autocomplete",
                "data_source": "Google Autocomplete",
            },
            niche_form,
        )
        if ok:
            added += 1
    return {"found": len(seen), "added": added}

@router.post("/projects/{project_id}/keywords/{kw_id}/serp-allintitle")
async def fetch_allintitle_serp(project_id: str, kw_id: str, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    rows = await db_query("SELECT * FROM kw_items WHERE id = ? AND project_id = ? AND user_id = ?", [kw_id, project_id, uid])
    if not rows:
        raise HTTPException(status_code=404, detail="কিওয়ার্ড পাওয়া যায়নি।")
    item = dict(rows[0])

    if not settings.SERPAPI_API_KEY:
        raise HTTPException(status_code=400, detail="SERPAPI_API_KEY সেট করা নেই। ম্যানুয়ালি Allintitle বসিয়ে সেভ করুন (অনুমান করে সংখ্যা দেখানো হয় না)।")

    q = f'allintitle:"{item["keyword"]}"'
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.get(
            "https://serpapi.com/search.json",
            params={"engine": "google", "q": q, "api_key": settings.SERPAPI_API_KEY},
        )
    if resp.status_code != 200:
        raise HTTPException(status_code=502, detail=f"SerpApi এরর: {resp.status_code}")

    data = resp.json()
    info = data.get("search_information") or {}
    ait_count = info.get("total_results")
    if ait_count is None:
        ait_count = len(data.get("organic_results") or [])

    features = []
    if data.get("answer_box"): features.append("Featured Snippet")
    if data.get("related_questions"): features.append("PAA")
    if data.get("ai_overview"): features.append("AI Overview")
    if data.get("inline_videos"): features.append("Video")

    item["allintitle"] = int(ait_count)
    item["serp_features"] = ", ".join(features)
    item["data_source"] = "SerpApi Allintitle"
    sc = score_keyword(item)

    await db_query(
        """UPDATE kw_items SET
           allintitle=?, serp_features=?, kgr=?, kgr_status=?, opportunity_score=?, score_rating=?,
           confidence_score=?, score_breakdown_json=?, auto_class=?, recommendation=?, data_source=?, updated_at=?
           WHERE id=? AND user_id=?""",
        [
            item["allintitle"], item["serp_features"], sc["kgr"], sc["kgr_status"], sc["opportunity_score"],
            sc["score_rating"], sc["confidence_score"], json.dumps(sc["score_breakdown"], ensure_ascii=False),
            sc["auto_class"], sc["recommendation"], item["data_source"], _now_iso(), kw_id, uid,
        ],
    )
    return {"allintitle": item["allintitle"], "kgr": sc["kgr"], "kgr_status": sc["kgr_status"], "score": sc["opportunity_score"]}

@router.patch("/projects/{project_id}/keywords/{kw_id}")
async def update_keyword_row(project_id: str, kw_id: str, payload: KeywordUpdatePayload, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    rows = await db_query("SELECT * FROM kw_items WHERE id = ? AND project_id = ? AND user_id = ?", [kw_id, project_id, uid])
    if not rows:
        raise HTTPException(status_code=404, detail="কিওয়ার্ড পাওয়া যায়নি।")

    item = dict(rows[0])
    updates = payload.model_dump(exclude_unset=True)
    for k, v in updates.items():
        item[k] = v

    sc = score_keyword(item)
    await db_query(
        """UPDATE kw_items SET
           kw_category=?, usage_count=?, assigned_topic=?, source_link=?, search_volume=?, kd=?, allintitle=?,
           cpc=?, trends_interest=?, trend_growth=?, trend_period=?, target_country=?, target_language=?,
           target_audience=?, status=?, kgr=?, kgr_status=?, opportunity_score=?, score_rating=?,
           confidence_score=?, score_breakdown_json=?, auto_class=?, recommendation=?, cluster_name=?,
           trend_direction=?, forecast_3m=?, forecast_6m=?, forecast_12m=?, updated_at=?
           WHERE id=? AND user_id=?""",
        [
            item.get("kw_category", "GUK"), int(item.get("usage_count") or 1), item.get("assigned_topic", ""),
            item.get("source_link", ""), item.get("search_volume"), item.get("kd"), item.get("allintitle"),
            item.get("cpc"), item.get("trends_interest"), item.get("trend_growth"), item.get("trend_period", "Past 12 Months"),
            item.get("target_country", ""), item.get("target_language", ""), item.get("target_audience", ""),
            item.get("status", "Pending"), sc["kgr"], sc["kgr_status"], sc["opportunity_score"], sc["score_rating"],
            sc["confidence_score"], json.dumps(sc["score_breakdown"], ensure_ascii=False), sc["auto_class"],
            sc["recommendation"], sc["cluster_name"], sc["trend_direction"], sc["forecast_3m"], sc["forecast_6m"],
            sc["forecast_12m"], _now_iso(), kw_id, uid,
        ],
    )
    return {"updated": True, "kgr": sc["kgr"], "kgr_status": sc["kgr_status"], "opportunity_score": sc["opportunity_score"], "confidence_score": sc["confidence_score"]}

@router.delete("/projects/{project_id}/keywords/{kw_id}")
async def delete_keyword_row(project_id: str, kw_id: str, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    await db_query("DELETE FROM kw_items WHERE id = ? AND project_id = ? AND user_id = ?", [kw_id, project_id, user["uid"]])
    return {"deleted": True}

@router.get("/projects/{project_id}/export/{fmt}")
async def export_keywords(project_id: str, fmt: str, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    items = await db_query(
        "SELECT * FROM kw_items WHERE project_id = ? AND user_id = ? ORDER BY opportunity_score DESC",
        [project_id, uid],
    )

    headers = [
        "SL", "Keyword", "Category (PK/SPK/GUK/WK/Commercial/KGR)", "Auto Classification", "Keyword Cluster",
        "Use Count in Content", "Assigned Topic", "Open Source Info Link", "Main Niche", "Sub-Niche", "Parent Topic",
        "Target Country", "Target Language", "Target Audience", "Search Intent", "Keyword Type",
        "Search Volume", "KD", "Allintitle Count", "KGR (Golden Ratio)", "KGR Status", "CPC",
        "Google Trends Interest (0-100)", "Trend Growth %", "Trend Period", "Trend Category",
        "3M Forecast", "6M Forecast", "12M Forecast", "Opportunity Score (0-100)", "Rating",
        "Data Confidence %", "Final Recommendation", "Source File", "Data Source", "Status"
    ]

    def _row_vals(idx: int, r: Dict[str, Any]) -> List[Any]:
        return [
            idx, r["keyword"], r["kw_category"], r["auto_class"], r["cluster_name"],
            r["usage_count"], r["assigned_topic"], r["source_link"], r["main_niche"], r["sub_niche"], r["parent_topic"],
            r["target_country"], r["target_language"], r["target_audience"], r["search_intent"], r["keyword_type"],
            r["search_volume"] if r["search_volume"] is not None else "Data Unavailable",
            r["kd"] if r["kd"] is not None else "Data Unavailable",
            r["allintitle"] if r["allintitle"] is not None else "Data Unavailable",
            r["kgr"] if r["kgr"] is not None else "Data Unavailable",
            r["kgr_status"],
            r["cpc"] if r["cpc"] is not None else "Data Unavailable",
            r["trends_interest"] if r["trends_interest"] is not None else "Data Unavailable",
            r["trend_growth"] if r["trend_growth"] is not None else "Data Unavailable",
            r["trend_period"], r["trend_category"], r["forecast_3m"], r["forecast_6m"], r["forecast_12m"],
            r["opportunity_score"], r["score_rating"], r["confidence_score"], r["recommendation"],
            r["source_file"], r["data_source"], r["status"]
        ]

    if fmt == "json":
        return {"project_id": project_id, "count": len(items), "keywords": items}

    if fmt == "xlsx":
        wb = Workbook()
        ws = wb.active
        ws.title = "Keyword Research"
        ws.append(headers)
        for i, r in enumerate(items, 1):
            ws.append(_row_vals(i, r))
        buf = io.BytesIO()
        wb.save(buf)
        buf.seek(0)
        return StreamingResponse(
            buf,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="{project_id}_keywords.xlsx"'},
        )

    # Default: CSV with UTF-8 BOM for Bengali Excel support
    out = io.StringIO()
    out.write("\ufeff")
    writer = csv.writer(out)
    writer.writerow(headers)
    for i, r in enumerate(items, 1):
        writer.writerow(_row_vals(i, r))
    return StreamingResponse(
        io.BytesIO(out.getvalue().encode("utf-8")),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{project_id}_keywords.csv"'},
    )


from urllib.parse import urlparse as _urlparse

class LiveSerpPayload(BaseModel):
    query: str
    country_code: str = ""
    exclude_domains: List[str] = []

@router.get("/serp-config")
async def get_serp_config(_: dict = Depends(verify_user)):
    return {
        "pse_cx": settings.GOOGLE_CSE_CX,
        "has_serpapi": bool(settings.SERPAPI_API_KEY),
    }

@router.post("/live-serp-search")
async def live_serp_search(payload: LiveSerpPayload, _: dict = Depends(verify_user)):
    q = payload.query.strip()
    if not q:
        raise HTTPException(status_code=400, detail="সার্চ কিওয়ার্ড লিখুন।")
    if not settings.SERPAPI_API_KEY:
        raise HTTPException(status_code=400, detail="SERPAPI_API_KEY সেট করা নেই।")

    excludes = [d.strip().lower() for d in payload.exclude_domains if d.strip()]
    country = payload.country_code.strip().upper()
    params = {"engine": "google", "q": q, "num": 15, "api_key": settings.SERPAPI_API_KEY}
    if country and country != "GLOBAL":
        params["gl"] = country.lower()

    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.get("https://serpapi.com/search.json", params=params)

    if resp.status_code != 200:
        raise HTTPException(status_code=502, detail=f"SerpApi Error ({resp.status_code})")
    data = resp.json()
    if data.get("error"):
        raise HTTPException(status_code=502, detail=f"SerpApi: {data['error']}")

    results = []
    for item in data.get("organic_results", []):
        link = item.get("link", "")
        domain = _urlparse(link).netloc.lower()
        if any(ex in domain for ex in excludes):
            continue
        results.append({
            "rank": len(results) + 1,
            "title": item.get("title", ""),
            "link": link,
            "domain": domain,
            "snippet": item.get("snippet", ""),
        })
        if len(results) >= 10:
            break

    paa = [p.get("question", "") for p in data.get("related_questions", []) if p.get("question")]
    return {"results": results, "paa": paa}

