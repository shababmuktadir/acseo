import asyncio
import csv, io, json, uuid
from datetime import datetime, timezone
from typing import Any, Dict, List
from urllib.parse import urlparse as _urlparse
import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from pydantic import BaseModel

from app.auth import verify_user
from app.config import settings
from app.db import db_query
from app.tenant import ensure_tenant_schema
from app.tools.keyword_research.parser import parse_uploaded_file, parse_manual_text, _read_all_sheets, _parse_number
from app.tools.keyword_research.engine import detect_intent_and_type, score_keyword

router = APIRouter(prefix="/api/keyword-research", tags=["Keyword Research"])
_now = lambda: datetime.now(timezone.utc).isoformat()

class ProjectCreate(BaseModel):
    title: str; website_name: str = ""; website_url: str = ""; main_niche: str = ""; target_country: str = ""; target_language: str = ""

class NicheFormSave(BaseModel):
    niche_form: Dict[str, Any]

class ManualPastePayload(BaseModel):
    raw_text: str; category: str = "GUK"; separator: str = "auto"; assigned_topic: str = ""
    usage_count: int = 1; source_link: str = ""; target_country: str = ""; target_language: str = ""
    search_intent: str = ""; content_type: str = "Blog / Guide"; intent_rating: float | None = None
    search_volume: int | None = None; kd: float | None = None; allintitle: int | None = None
    serp_results: int | None = None; competitor_count: int | None = None
    weak_ranking_pages: int | None = None; analyzed_serp_pages: int | None = None; cpc: float | None = None
    trends_interest: int | None = None; trends_current: float | None = None; trends_previous: float | None = None
    regional_interest: float | None = None; trends_std_dev: float | None = None; rising_queries: str = ""

class KeywordUpdatePayload(BaseModel):
    kw_category: str | None = None; usage_count: int | None = None; assigned_topic: str | None = None
    source_link: str | None = None; target_country: str | None = None; target_language: str | None = None
    search_intent: str | None = None; content_type: str | None = None; intent_rating: float | None = None
    search_volume: int | None = None; kd: float | None = None; allintitle: int | None = None
    serp_results: int | None = None; competitor_count: int | None = None
    weak_ranking_pages: int | None = None; analyzed_serp_pages: int | None = None; cpc: float | None = None
    trends_interest: int | None = None; trends_current: float | None = None; trends_previous: float | None = None
    trend_growth: float | None = None; regional_interest: float | None = None; trends_std_dev: float | None = None
    rising_queries: str | None = None; status: str | None = None

class KgrRowItem(BaseModel):
    id: str; search_volume: int | None = None; kd: float | None = None; allintitle: int | None = None
    competitor_count: int | None = None; cpc: float | None = None; trends_interest: int | None = None
    trends_current: float | None = None; trends_previous: float | None = None; regional_interest: float | None = None
    trends_std_dev: float | None = None; intent_rating: float | None = None
    weak_ranking_pages: int | None = None; analyzed_serp_pages: int | None = None

class KgrBulkUpdatePayload(BaseModel):
    items: List[KgrRowItem]

class BulkAssignPayload(BaseModel):
    category: str = ""; keyword_ids: List[str] = []; assigned_topic: str = ""; source_link: str = ""; usage_count: int | None = None

class BulkDeleteKeywordsPayload(BaseModel):
    keyword_ids: List[str]

class AutoAllintitleBatchPayload(BaseModel):
    keyword_ids: List[str] = []; only_missing: bool = True

class LiveSerpPayload(BaseModel):
    query: str; country_code: str = ""; exclude_domains: List[str] = []

async def _recalc_project_math(project_id: str, uid: str):
    rows = await db_query("SELECT * FROM kw_items WHERE project_id = ? AND user_id = ?", [project_id, uid])
    if not rows: return
    ctx = {
        "max_volume": max([int(r["search_volume"]) for r in rows if r.get("search_volume") is not None and int(r["search_volume"]) > 0], default=0),
        "max_trends": max([float(r["trends_interest"]) for r in rows if r.get("trends_interest") is not None and float(r["trends_interest"]) > 0], default=0),
        "max_word_count": max([len((r.get("keyword") or "").split()) for r in rows], default=1),
        "max_cpc": max([float(r["cpc"]) for r in rows if r.get("cpc") is not None and float(r["cpc"]) > 0], default=0),
        "max_regional": max([float(r["regional_interest"]) for r in rows if r.get("regional_interest") is not None and float(r["regional_interest"]) > 0], default=0),
        "max_std_dev": max([float(r["trends_std_dev"]) for r in rows if r.get("trends_std_dev") is not None and float(r["trends_std_dev"]) > 0], default=0),
    }
    now = _now()
    sem = asyncio.Semaphore(12)

    async def _upd_one(r):
        sc = score_keyword(dict(r), ctx=ctx)
        async with sem:
            await db_query(
                """UPDATE kw_items SET word_count=?, char_count=?, trend_growth=?, kgr=?, kgr_status=?, kw_efficiency=?,
                   math_opp_score=?, relative_demand=?, allintitle_ratio=?, serp_comp_ratio=?, long_tail_score=?,
                   cpc_value_score=?, content_opp_score=?, regional_demand_score=?, trend_stability_score=?,
                   serp_weakness_score=?, opportunity_score=?, score_rating=?, confidence_score=?,
                   score_breakdown_json=?, auto_class=?, recommendation=?, cluster_name=?, trend_direction=?, updated_at=?
                   WHERE id=? AND user_id=?""",
                [sc["word_count"], sc["char_count"], sc["trend_growth_calc"], sc["kgr"], sc["kgr_status"], sc["kw_efficiency"],
                 sc["math_opp_score"], sc["relative_demand"], sc["allintitle_ratio"], sc["serp_comp_ratio"], sc["long_tail_score"],
                 sc["cpc_value_score"], sc["content_opp_score"], sc["regional_demand_score"], sc["trend_stability_score"],
                 sc["serp_weakness_score"], sc["opportunity_score"], sc["score_rating"], sc["confidence_score"],
                 json.dumps(sc["score_breakdown"], ensure_ascii=False), sc["auto_class"], sc["recommendation"],
                 sc["cluster_name"], sc["trend_direction"], now, r["id"], uid],
            )

    await asyncio.gather(*[_upd_one(r) for r in rows])

async def _insert_or_merge_keyword(project_id: str, uid: str, raw: Dict[str, Any], defaults: Dict[str, Any], overwrite: bool = False) -> str:
    kw = raw["keyword"].strip()
    ctry = (raw.get("target_country") or defaults.get("target_country") or "").strip()
    lang = (raw.get("target_language") or defaults.get("target_language") or "Bengali").strip()
    # Rule 4: একই Keyword-এর Country ও Language আলাদা করে Analysis
    ex = await db_query(
        "SELECT * FROM kw_items WHERE project_id = ? AND user_id = ? AND LOWER(keyword) = LOWER(?) AND LOWER(target_country) = LOWER(?) AND LOWER(target_language) = LOWER(?)",
        [project_id, uid, kw, ctry, lang],
    )
    intent_auto, ktype, auto_cat = detect_intent_and_type(kw)
    now = _now()

    num_fields = ("search_volume", "kd", "allintitle", "serp_results", "competitor_count", "weak_ranking_pages",
                  "analyzed_serp_pages", "cpc", "trends_interest", "trends_current", "trends_previous",
                  "trend_growth", "regional_interest", "trends_std_dev", "intent_rating")
    txt_fields = ("sub_niche", "parent_topic", "assigned_topic", "source_link", "search_intent", "content_type", "rising_queries", "target_audience")

    if ex:
        m = dict(ex[0])
        for f in num_fields:
            if raw.get(f) is not None and (overwrite or m.get(f) is None): m[f] = raw[f]
        for f in txt_fields:
            if raw.get(f) and (overwrite or not m.get(f)): m[f] = raw[f]
        if raw.get("usage_count") is not None and (overwrite or not m.get("usage_count")): m["usage_count"] = max(1, int(raw["usage_count"]))
        if raw.get("kw_category") and (overwrite or raw.get("force_category")): m["kw_category"] = raw["kw_category"]
        await db_query(
            """UPDATE kw_items SET kw_category=?, usage_count=?, assigned_topic=?, source_link=?, search_intent=?, content_type=?,
               intent_rating=?, search_volume=?, kd=?, allintitle=?, serp_results=?, competitor_count=?, weak_ranking_pages=?,
               analyzed_serp_pages=?, cpc=?, trends_interest=?, trends_current=?, trends_previous=?, trend_growth=?,
               regional_interest=?, rising_queries=?, trends_std_dev=?, sub_niche=?, parent_topic=?, target_audience=?,
               data_source=?, updated_at=? WHERE id=? AND user_id=?""",
            [m.get("kw_category", "GUK"), int(m.get("usage_count") or 1), m.get("assigned_topic", ""), m.get("source_link", ""),
             m.get("search_intent", intent_auto), m.get("content_type", "Blog / Guide"), m.get("intent_rating"),
             m.get("search_volume"), m.get("kd"), m.get("allintitle"), m.get("serp_results"), m.get("competitor_count"),
             m.get("weak_ranking_pages"), m.get("analyzed_serp_pages"), m.get("cpc"), m.get("trends_interest"),
             m.get("trends_current"), m.get("trends_previous"), m.get("trend_growth"), m.get("regional_interest"),
             m.get("rising_queries", ""), m.get("trends_std_dev"), m.get("sub_niche", ""), m.get("parent_topic", ""),
             m.get("target_audience", ""), raw.get("data_source") or m.get("data_source", "Manual"), now, ex[0]["id"], uid],
        )
        return "updated"

    kid = f"KW-{uuid.uuid4().hex[:8].upper()}"
    await db_query(
        """INSERT INTO kw_items (id, project_id, user_id, keyword, kw_category, main_niche, sub_niche, parent_topic,
           assigned_topic, usage_count, source_link, target_country, target_language, target_audience, search_intent,
           content_type, intent_rating, keyword_type, search_volume, kd, allintitle, serp_results, competitor_count,
           weak_ranking_pages, analyzed_serp_pages, cpc, trends_interest, trends_current, trends_previous, trend_growth,
           regional_interest, rising_queries, trends_std_dev, trend_period, trend_category, source_file, source_column,
           original_value, data_source, status, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        [kid, project_id, uid, kw, raw.get("kw_category") or auto_cat, raw.get("main_niche") or defaults.get("main_niche", ""),
         raw.get("sub_niche") or defaults.get("sub_niche", ""), raw.get("parent_topic") or defaults.get("parent_topic", ""),
         raw.get("assigned_topic") or raw.get("parent_topic") or defaults.get("parent_topic", ""), max(1, int(raw.get("usage_count") or 1)),
         raw.get("source_link", ""), ctry, lang, raw.get("target_audience") or defaults.get("target_audience", ""),
         raw.get("search_intent") or intent_auto, raw.get("content_type") or "Blog / Guide", raw.get("intent_rating"), ktype,
         raw.get("search_volume"), raw.get("kd"), raw.get("allintitle"), raw.get("serp_results"), raw.get("competitor_count"),
         raw.get("weak_ranking_pages"), raw.get("analyzed_serp_pages"), raw.get("cpc"), raw.get("trends_interest"),
         raw.get("trends_current"), raw.get("trends_previous"), raw.get("trend_growth"), raw.get("regional_interest"),
         raw.get("rising_queries", ""), raw.get("trends_std_dev"), raw.get("trend_period") or defaults.get("trend_period", "Past 12 Months"),
         raw.get("trend_category") or "Stable", raw.get("source_file", "Manual"), raw.get("source_column", ""),
         raw.get("original_value", kw), raw.get("data_source", "Manual"), "Pending", now],
    )
    return "added"

@router.get("/projects")
async def list_kw_projects(user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    is_admin = bool(settings.ADMIN_EMAIL and user.get("email", "").lower() == settings.ADMIN_EMAIL)
    if is_admin:
        # পুরোনো বা ভিন্ন UID-তে থাকা অ্যাডমিনের প্রজেক্টগুলো অটো-ক্লেইম করে দেখানো
        try:
            await db_query("UPDATE kw_projects SET user_id = ? WHERE user_id IS NULL OR user_id = '' OR user_id = ?", [uid, settings.ADMIN_UID])
            await db_query("UPDATE kw_items SET user_id = ? WHERE user_id IS NULL OR user_id = '' OR user_id = ?", [uid, settings.ADMIN_UID])
        except Exception:
            pass
    rows = await db_query("SELECT * FROM kw_projects WHERE user_id = ? ORDER BY updated_at DESC", [uid])
    if is_admin and not rows:
        all_rows = await db_query("SELECT * FROM kw_projects ORDER BY updated_at DESC")
        if all_rows:
            await db_query("UPDATE kw_projects SET user_id = ?", [uid])
            await db_query("UPDATE kw_items SET user_id = ?", [uid])
            rows = all_rows
    return {
        "projects": rows,
        "storage": "cloudflare_d1" if settings.use_worker else "local_sqlite",
    }

@router.post("/projects")
async def create_kw_project(payload: ProjectCreate, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    pid, now = f"KR-{uuid.uuid4().hex[:8].upper()}", _now()
    nf = {"website_name": payload.website_name.strip(), "website_url": payload.website_url.strip(), "main_niche": payload.main_niche.strip(),
          "sub_niche": "", "parent_topic": payload.title.strip(), "target_country": payload.target_country.strip(), "target_region": "",
          "target_language": payload.target_language.strip() or "Bengali", "secondary_language": "English", "target_audience": "",
          "audience_location": payload.target_country.strip(), "search_engine": "Google, Bing", "device_type": "Desktop, Mobile",
          "keyword_type": "Short-tail, Long-tail, Question (WH)", "trend_period": "Past 12 Months", "research_date": now[:10],
          "min_volume": "", "max_kd": "", "min_growth": "", "max_allintitle": ""}
    await db_query("INSERT INTO kw_projects (id, user_id, title, config_json, niche_form_json, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
                   [pid, user["uid"], payload.title.strip(), "{}", json.dumps(nf, ensure_ascii=False), now, now])
    return {"id": pid, "title": payload.title.strip()}

@router.delete("/projects/{project_id}")
async def delete_kw_project(project_id: str, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    if not await db_query("SELECT id FROM kw_projects WHERE id = ? AND user_id = ?", [project_id, uid]):
        raise HTTPException(status_code=404, detail="প্রজেক্ট পাওয়া যায়নি।")
    cnt = await db_query("SELECT COUNT(*) AS cnt FROM kw_items WHERE project_id = ?", [project_id])
    await db_query("DELETE FROM kw_items WHERE project_id = ?", [project_id])
    await db_query("DELETE FROM kw_projects WHERE id = ? AND user_id = ?", [project_id, uid])
    return {"deleted": True, "deleted_keywords": int(cnt[0]["cnt"]) if cnt else 0}

@router.get("/projects/{project_id}")
async def get_kw_project(project_id: str, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    prows = await db_query("SELECT * FROM kw_projects WHERE id = ? AND user_id = ?", [project_id, uid])
    if not prows: raise HTTPException(status_code=404, detail="প্রজেক্ট পাওয়া যায়নি।")
    items = await db_query("SELECT * FROM kw_items WHERE project_id = ? AND user_id = ? ORDER BY opportunity_score DESC, updated_at DESC", [project_id, uid])
    total = len(items)
    lt_cnt = sum(1 for k in items if int(k.get("word_count") or 1) >= 4)
    return {
        "project": prows[0], "niche_form": json.loads(prows[0].get("niche_form_json") or "{}"), "keywords": items,
        "math_summary": {"total_keywords": total, "long_tail_count": lt_cnt, "long_tail_ratio": round((lt_cnt / total) * 100.0, 2) if total else 0.0},
        "has_serpapi": bool(settings.SERPAPI_API_KEY), "has_cloud_api": bool(settings.GOOGLE_CLOUD_API_KEY),
    }

@router.post("/projects/{project_id}/niche-form")
async def save_niche_form(project_id: str, payload: NicheFormSave, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    await db_query("UPDATE kw_projects SET niche_form_json = ?, updated_at = ? WHERE id = ? AND user_id = ?",
                   [json.dumps(payload.niche_form, ensure_ascii=False), _now(), project_id, user["uid"]])
    return {"saved": True}

@router.post("/projects/{project_id}/upload")
async def upload_keyword_files(
    project_id: str, trend_period: str = Form(default="Past 12 Months"),
    interest_over_time_files: List[UploadFile] = File(default=[]), interest_by_region_files: List[UploadFile] = File(default=[]),
    related_topics_files: List[UploadFile] = File(default=[]), related_queries_files: List[UploadFile] = File(default=[]),
    trends_time_series_files: List[UploadFile] = File(default=[]), trends_by_region_files: List[UploadFile] = File(default=[]),
    rising_topics_files: List[UploadFile] = File(default=[]), rising_queries_files: List[UploadFile] = File(default=[]),
    top_topics_files: List[UploadFile] = File(default=[]), top_queries_files: List[UploadFile] = File(default=[]),
    files: List[UploadFile] = File(default=[]), user: dict = Depends(verify_user),
):
    await ensure_tenant_schema()
    uid = user["uid"]
    prows = await db_query("SELECT * FROM kw_projects WHERE id = ? AND user_id = ?", [project_id, uid])
    if not prows: raise HTTPException(status_code=404, detail="প্রজেক্ট পাওয়া যায়নি।")
    nf = json.loads(prows[0].get("niche_form_json") or "{}")
    nf["trend_period"] = trend_period

    total = 0
    agg = {k: set() for k in ("sub_niches", "topics", "countries", "regions", "languages", "audiences")}
    merged_by_key: Dict[str, Dict[str, Any]] = {}

    batches = [
        ("interest_over_time", interest_over_time_files), ("interest_by_region", interest_by_region_files),
        ("related_topics", related_topics_files), ("related_queries", related_queries_files),
        ("trends_time_series", trends_time_series_files), ("trends_by_region", trends_by_region_files),
        ("rising_topics", rising_topics_files), ("rising_queries", rising_queries_files),
        ("top_topics", top_topics_files), ("top_queries", top_queries_files),
        ("related_queries", files),
    ]

    for seg, flist in batches:
        for f in flist:
            if not f or not f.filename: continue
            content = await f.read()
            if not content: continue
            rows, meta = parse_uploaded_file(f.filename, content, segment=seg)
            total += len(rows)
            for mk, ak in [("detected_sub_niches", "sub_niches"), ("detected_topics", "topics"), ("detected_countries", "countries"), ("detected_regions", "regions"), ("detected_languages", "languages"), ("detected_audiences", "audiences")]:
                agg[ak].update(meta.get(mk, []))
            for r in rows:
                r["trend_period"] = trend_period
                kw_low = r["keyword"].strip().lower()
                if kw_low not in merged_by_key:
                    merged_by_key[kw_low] = dict(r)
                else:
                    cur = merged_by_key[kw_low]
                    for k, v in r.items():
                        if v is not None and v != "" and (cur.get(k) is None or cur.get(k) == ""):
                            cur[k] = v

    # প্যারালালভাবে সব ইউনিক কিওয়ার্ড ইনসার্ট/মার্জ করা
    sem = asyncio.Semaphore(12)
    async def _save_item(r):
        async with sem:
            return await _insert_or_merge_keyword(project_id, uid, r, nf, overwrite=False)

    statuses = await asyncio.gather(*[_save_item(r) for r in merged_by_key.values()])
    added = sum(1 for s in statuses if s == "added")
    merged = sum(1 for s in statuses if s != "added")

    if agg["sub_niches"] and not nf.get("sub_niche"): nf["sub_niche"] = ", ".join(sorted(agg["sub_niches"])[:5])
    if agg["topics"] and not nf.get("parent_topic"): nf["parent_topic"] = sorted(agg["topics"])[0]
    if agg["countries"] and not nf.get("target_country"): nf["target_country"] = ", ".join(sorted(agg["countries"])[:5])
    if agg["regions"] and not nf.get("target_region"): nf["target_region"] = ", ".join(sorted(agg["regions"])[:5])
    if agg["languages"]: nf["target_language"] = sorted(agg["languages"])[0]

    await _recalc_project_math(project_id, uid)
    await db_query("UPDATE kw_projects SET niche_form_json = ?, updated_at = ? WHERE id = ? AND user_id = ?", [json.dumps(nf, ensure_ascii=False), _now(), project_id, uid])
    return {"total_extracted": total, "added": added, "merged_duplicates": merged, "niche_form": nf}

@router.post("/projects/{project_id}/preview-columns")
async def preview_file_columns(project_id: str, sheet_name: str = Form(default=""), file: UploadFile = File(...), user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    sheets = _read_all_sheets(file.filename or "data.csv", await file.read())
    if not sheets: raise HTTPException(status_code=400, detail="ফাইলে কোনো শিট পাওয়া যায়নি।")
    chosen_name, chosen_rows = next(((n, r) for n, r in sheets if n == sheet_name), sheets[0])
    rows = [r for r in chosen_rows if any(c.strip() for c in r)]
    if not rows: raise HTTPException(status_code=400, detail="শিটে কোনো ডেটা নেই।")
    h_idx = next((i for i, r in enumerate(rows[:6]) if sum(1 for c in r if c.strip()) >= 2), 0)
    headers = [c.strip() or f"Column_{i+1}" for i, c in enumerate(rows[h_idx])]
    return {"filename": file.filename, "sheets": [s[0] for s in sheets], "selected_sheet": chosen_name, "header_row_index": h_idx, "headers": headers, "total_rows": max(0, len(rows) - h_idx - 1)}

@router.post("/projects/{project_id}/import-mapped")
async def import_mapped_csv(project_id: str, mapping_json: str = Form(...), file: UploadFile = File(...), user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    prows = await db_query("SELECT * FROM kw_projects WHERE id = ? AND user_id = ?", [project_id, uid])
    if not prows: raise HTTPException(status_code=404, detail="প্রজেক্ট পাওয়া যায়নি।")
    nf = json.loads(prows[0].get("niche_form_json") or "{}")
    mp = json.loads(mapping_json or "{}")
    kw_col = mp.get("keyword_col", "")
    if not kw_col: raise HTTPException(status_code=400, detail="Keyword কলাম সিলেক্ট করুন।")

    sheets = _read_all_sheets(file.filename or "mapped.csv", await file.read())
    chosen_name, chosen_rows = next(((n, r) for n, r in sheets if n == mp.get("sheet_name")), sheets[0])
    rows = [r for r in chosen_rows if any(c.strip() for c in r)]
    h_idx = int(mp.get("header_row_index", 0))
    headers = [c.strip() or f"Column_{i+1}" for i, c in enumerate(rows[h_idx])]
    cidx = {h: i for i, h in enumerate(headers)}
    _c = lambda row, col: row[cidx[col]].strip() if (col and col in cidx and cidx[col] < len(row)) else ""
    _n = lambda row, col: _parse_number(_c(row, col))

    ex_set = {r["lkw"] for r in await db_query("SELECT LOWER(keyword) AS lkw FROM kw_items WHERE project_id = ? AND user_id = ?", [project_id, uid])}
    added, updated, skipped = 0, 0, 0
    for row in rows[h_idx + 1:]:
        kw = _c(row, kw_col)
        if len(kw) < 2: continue
        if mp.get("mode") == "enrich_manual_only" and kw.lower() not in ex_set:
            skipped += 1; continue
        v = lambda col, fn=float: fn(_n(row, col)) if _n(row, col) is not None else None
        raw = {
            "keyword": kw, "kw_category": _c(row, mp.get("category_col")) or mp.get("default_category", ""),
            "force_category": bool(_c(row, mp.get("category_col")) or mp.get("default_category")),
            "target_country": _c(row, mp.get("country_col")), "target_language": _c(row, mp.get("language_col")),
            "search_volume": v("volume_col", int), "kd": v("kd_col"), "allintitle": v("allintitle_col", int),
            "serp_results": v("serp_col", int), "competitor_count": v("comp_col", int), "cpc": v("cpc_col"),
            "trends_interest": v("interest_col", int), "trends_current": v("cur_int_col"), "trends_previous": v("prev_int_col"),
            "regional_interest": v("reg_int_col"), "trends_std_dev": v("std_dev_col"),
            "weak_ranking_pages": v("weak_p_col", int), "analyzed_serp_pages": v("anal_p_col", int),
            "intent_rating": v("intent_r_col"), "assigned_topic": _c(row, mp.get("topic_col")),
            "usage_count": v("usage_count_col", int), "source_link": _c(row, mp.get("source_link_col")),
            "source_file": f"[Mapped:{chosen_name}] {file.filename}", "data_source": f"Mapped ({chosen_name})",
        }
        st = await _insert_or_merge_keyword(project_id, uid, raw, nf, overwrite=True)
        if st == "added": added += 1
        else: updated += 1
    await _recalc_project_math(project_id, uid)
    return {"added": added, "updated": updated, "skipped": skipped, "sheet": chosen_name}

@router.post("/projects/{project_id}/manual-add")
async def manual_add_keywords(project_id: str, payload: ManualPastePayload, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    prows = await db_query("SELECT * FROM kw_projects WHERE id = ? AND user_id = ?", [project_id, uid])
    if not prows: raise HTTPException(status_code=404, detail="প্রজেক্ট পাওয়া যায়নি।")
    nf = json.loads(prows[0].get("niche_form_json") or "{}")
    kws = parse_manual_text(payload.raw_text, payload.separator)
    if not kws: raise HTTPException(status_code=400, detail="কোনো বৈধ কিওয়ার্ড পাওয়া যায়নি।")

    added, updated = 0, 0
    base = payload.model_dump(exclude={"raw_text", "separator"})
    base["kw_category"] = payload.category or "GUK"
    base["force_category"] = True
    base["source_file"] = f"Manual ({payload.category})"
    base["data_source"] = "Manually Verified"
    for kw in kws:
        st = await _insert_or_merge_keyword(project_id, uid, {**base, "keyword": kw}, nf, overwrite=True)
        if st == "added": added += 1
        else: updated += 1
    await _recalc_project_math(project_id, uid)
    return {"parsed": len(kws), "added": added, "updated": updated, "category": payload.category}

@router.post("/projects/{project_id}/kgr-bulk-update")
async def kgr_bulk_update(project_id: str, payload: KgrBulkUpdatePayload, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    now = _now()
    updated = 0
    for e in payload.items:
        await db_query(
            """UPDATE kw_items SET search_volume=?, kd=?, allintitle=?, competitor_count=?, cpc=?,
               trends_interest=?, trends_current=?, trends_previous=?, regional_interest=?, trends_std_dev=?,
               intent_rating=?, weak_ranking_pages=?, analyzed_serp_pages=?, data_source=?, updated_at=?
               WHERE id=? AND project_id=? AND user_id=?""",
            [e.search_volume, e.kd, e.allintitle, e.competitor_count, e.cpc, e.trends_interest, e.trends_current,
             e.trends_previous, e.regional_interest, e.trends_std_dev, e.intent_rating, e.weak_ranking_pages,
             e.analyzed_serp_pages, "Matrix Calculator", now, e.id, project_id, uid],
        )
        updated += 1
    await _recalc_project_math(project_id, uid)
    g = await db_query("SELECT COUNT(*) AS cnt FROM kw_items WHERE project_id = ? AND user_id = ? AND kgr IS NOT NULL AND kgr <= 0.25", [project_id, uid])
    return {"updated": updated, "golden_count": int(g[0]["cnt"]) if g else 0}

@router.post("/projects/{project_id}/bulk-assign-category")
async def bulk_assign_category(project_id: str, payload: BulkAssignPayload, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    t, l, u = payload.assigned_topic.strip(), payload.source_link.strip(), (max(1, int(payload.usage_count)) if payload.usage_count is not None else None)
    if not t and not l and u is None: raise HTTPException(status_code=400, detail="অন্তত Topic, Link বা Use Count দিন।")
    if payload.keyword_ids:
        rows = [r[0] for kid in payload.keyword_ids if (r := await db_query("SELECT * FROM kw_items WHERE id=? AND project_id=? AND user_id=?", [kid, project_id, uid]))]
    elif payload.category and payload.category != "ALL":
        rows = await db_query("SELECT * FROM kw_items WHERE project_id=? AND user_id=? AND kw_category=?", [project_id, uid, payload.category])
    else:
        rows = await db_query("SELECT * FROM kw_items WHERE project_id=? AND user_id=?", [project_id, uid])
    now = _now()
    for row in rows:
        await db_query("UPDATE kw_items SET assigned_topic=?, source_link=?, usage_count=?, updated_at=? WHERE id=? AND user_id=?",
                       [t or row.get("assigned_topic", ""), l or row.get("source_link", ""), u if u is not None else int(row.get("usage_count") or 1), now, row["id"], uid])
    return {"updated_count": len(rows)}

@router.post("/projects/{project_id}/delete-poor")
async def delete_poor_keywords(project_id: str, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    cnt_rows = await db_query(
        "SELECT COUNT(*) AS cnt FROM kw_items WHERE project_id=? AND user_id=? AND (score_rating='Poor' OR opportunity_score < 40)",
        [project_id, uid],
    )
    cnt = int(cnt_rows[0]["cnt"]) if cnt_rows else 0
    if cnt > 0:
        await db_query(
            "DELETE FROM kw_items WHERE project_id=? AND user_id=? AND (score_rating='Poor' OR opportunity_score < 40)",
            [project_id, uid],
        )
        await _recalc_project_math(project_id, uid)
    return {"deleted_count": cnt}
@router.post("/projects/{project_id}/bulk-delete-keywords")
async def bulk_delete_keywords(project_id: str, payload: BulkDeleteKeywordsPayload, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    for kid in payload.keyword_ids:
        await db_query("DELETE FROM kw_items WHERE id=? AND project_id=? AND user_id=?", [kid, project_id, uid])
    await _recalc_project_math(project_id, uid)
    return {"deleted_count": len(payload.keyword_ids)}

async def _query_real_allintitle(client: httpx.AsyncClient, keyword: str) -> tuple[int | None, str]:
    q = f'allintitle:"{keyword}"'
    cse_err = ""

    if settings.GOOGLE_CLOUD_API_KEY and settings.GOOGLE_CSE_CX:
        try:
            r = await client.get(
                "https://www.googleapis.com/customsearch/v1",
                params={"key": settings.GOOGLE_CLOUD_API_KEY, "cx": settings.GOOGLE_CSE_CX, "q": q},
                timeout=15.0,
            )
            if r.status_code == 200:
                tot = (r.json().get("searchInformation") or {}).get("totalResults")
                if tot is not None:
                    return int(float(str(tot).replace(",", ""))), "Google Cloud JSON API"
            else:
                try:
                    msg = (r.json().get("error") or {}).get("message", "")
                except Exception:
                    msg = ""
                cse_err = f"Google CSE ({r.status_code}): {msg or 'Custom Search API not enabled on this key'}"
        except Exception as e:
            cse_err = f"Google CSE Exception: {e}"

    if settings.SERPAPI_API_KEY:
        r = await client.get(
            "https://serpapi.com/search.json",
            params={"engine": "google", "q": q, "api_key": settings.SERPAPI_API_KEY},
            timeout=20.0,
        )
        if r.status_code == 200:
            d = r.json()
            if not d.get("error"):
                cnt = (d.get("search_information") or {}).get("total_results")
                return int(cnt if cnt is not None else len(d.get("organic_results") or [])), "SerpApi"
            raise HTTPException(status_code=502, detail=f"SerpApi Error: {d['error']}")
        raise HTTPException(status_code=502, detail=f"SerpApi Error ({r.status_code})")

    if cse_err:
        raise HTTPException(status_code=502, detail=cse_err)
    raise HTTPException(status_code=400, detail="Custom Search API এনাবল করুন অথবা Render-এ SERPAPI_API_KEY সেট করুন।")

@router.post("/projects/{project_id}/keywords/{kw_id}/serp-allintitle")
async def fetch_allintitle_serp(project_id: str, kw_id: str, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    rows = await db_query("SELECT * FROM kw_items WHERE id=? AND project_id=? AND user_id=?", [kw_id, project_id, uid])
    if not rows: raise HTTPException(status_code=404, detail="কিওয়ার্ড পাওয়া যায়নি।")
    async with httpx.AsyncClient() as client:
        ait, src = await _query_real_allintitle(client, rows[0]["keyword"])
    await db_query("UPDATE kw_items SET allintitle=?, data_source=?, updated_at=? WHERE id=? AND user_id=?", [ait, src, _now(), kw_id, uid])
    await _recalc_project_math(project_id, uid)
    return {"allintitle": ait, "source": src}

@router.post("/projects/{project_id}/auto-allintitle-batch")
async def auto_allintitle_batch(project_id: str, payload: AutoAllintitleBatchPayload, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    rows = await db_query("SELECT * FROM kw_items WHERE project_id=? AND user_id=?", [project_id, uid])
    ids = set(payload.keyword_ids or [])
    targets = [dict(r) for r in rows if (not ids or r["id"] in ids) and (not payload.only_missing or r.get("allintitle") is None)]
    batch, updated, src_used, now = targets[:25], 0, "", _now()
    async with httpx.AsyncClient() as client:
        for item in batch:
            ait, src_used = await _query_real_allintitle(client, item["keyword"])
            if ait is not None:
                await db_query("UPDATE kw_items SET allintitle=?, data_source=?, updated_at=? WHERE id=? AND user_id=?", [ait, src_used, now, item["id"], uid])
                updated += 1
    await _recalc_project_math(project_id, uid)
    return {"updated": updated, "remaining": max(0, len(targets) - len(batch)), "source": src_used}

@router.patch("/projects/{project_id}/keywords/{kw_id}")
async def update_keyword_row(project_id: str, kw_id: str, payload: KeywordUpdatePayload, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    rows = await db_query("SELECT * FROM kw_items WHERE id=? AND project_id=? AND user_id=?", [kw_id, project_id, uid])
    if not rows: raise HTTPException(status_code=404, detail="কিওয়ার্ড পাওয়া যায়নি।")
    item = dict(rows[0])
    item.update(payload.model_dump(exclude_unset=True))
    await db_query(
        """UPDATE kw_items SET kw_category=?, usage_count=?, assigned_topic=?, source_link=?, target_country=?, target_language=?,
           search_intent=?, content_type=?, intent_rating=?, search_volume=?, kd=?, allintitle=?, serp_results=?, competitor_count=?,
           weak_ranking_pages=?, analyzed_serp_pages=?, cpc=?, trends_interest=?, trends_current=?, trends_previous=?,
           trend_growth=?, regional_interest=?, trends_std_dev=?, rising_queries=?, status=?, updated_at=? WHERE id=? AND user_id=?""",
        [item.get("kw_category", "GUK"), int(item.get("usage_count") or 1), item.get("assigned_topic", ""), item.get("source_link", ""),
         item.get("target_country", ""), item.get("target_language", ""), item.get("search_intent", "Informational"),
         item.get("content_type", "Blog / Guide"), item.get("intent_rating"), item.get("search_volume"), item.get("kd"),
         item.get("allintitle"), item.get("serp_results"), item.get("competitor_count"), item.get("weak_ranking_pages"),
         item.get("analyzed_serp_pages"), item.get("cpc"), item.get("trends_interest"), item.get("trends_current"),
         item.get("trends_previous"), item.get("trend_growth"), item.get("regional_interest"), item.get("trends_std_dev"),
         item.get("rising_queries", ""), item.get("status", "Pending"), _now(), kw_id, uid],
    )
    await _recalc_project_math(project_id, uid)
    return {"updated": True}

@router.delete("/projects/{project_id}/keywords/{kw_id}")
async def delete_keyword_row(project_id: str, kw_id: str, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    await db_query("DELETE FROM kw_items WHERE id=? AND project_id=? AND user_id=?", [kw_id, project_id, uid])
    await _recalc_project_math(project_id, uid)
    return {"deleted": True}

EXPORT_COL_DEFS = [
    ("sl", "SL", lambda i, r: i),
    ("keyword", "Keyword", lambda i, r: r["keyword"]),
    ("kw_category", "Category", lambda i, r: r["kw_category"]),
    ("target_country", "Country", lambda i, r: r["target_country"]),
    ("target_language", "Language", lambda i, r: r["target_language"]),
    ("search_volume", "Search Volume", lambda i, r: r["search_volume"] if r["search_volume"] is not None else "N/A"),
    ("trends_interest", "Trends Average", lambda i, r: r["trends_interest"] if r["trends_interest"] is not None else "N/A"),
    ("trend_growth", "Trends Growth %", lambda i, r: r["trend_growth"] if r["trend_growth"] is not None else "Undefined"),
    ("allintitle", "Allintitle", lambda i, r: r["allintitle"] if r["allintitle"] is not None else "N/A"),
    ("kd", "KD", lambda i, r: r["kd"] if r["kd"] is not None else "N/A"),
    ("kgr", "KGR", lambda i, r: r["kgr"] if r["kgr"] is not None else "Undefined"),
    ("kw_efficiency", "Keyword Efficiency", lambda i, r: r["kw_efficiency"] if r.get("kw_efficiency") is not None else "N/A"),
    ("math_opp_score", "Keyword Opportunity", lambda i, r: r["math_opp_score"] if r.get("math_opp_score") is not None else "N/A"),
    ("relative_demand", "Relative Demand %", lambda i, r: r["relative_demand"] if r.get("relative_demand") is not None else "N/A"),
    ("serp_comp_ratio", "SERP Comp Ratio", lambda i, r: r["serp_comp_ratio"] if r.get("serp_comp_ratio") is not None else "N/A"),
    ("long_tail_score", "Long-tail Score", lambda i, r: r["long_tail_score"] if r.get("long_tail_score") is not None else "N/A"),
    ("cpc", "CPC", lambda i, r: r["cpc"] if r["cpc"] is not None else "N/A"),
    ("cpc_value_score", "CPC Value Score", lambda i, r: r["cpc_value_score"] if r.get("cpc_value_score") is not None else "N/A"),
    ("content_opp_score", "Content Opportunity (100-KD)", lambda i, r: r["content_opp_score"] if r.get("content_opp_score") is not None else "N/A"),
    ("regional_demand_score", "Regional Demand", lambda i, r: r["regional_demand_score"] if r.get("regional_demand_score") is not None else "N/A"),
    ("trend_stability_score", "Trend Stability", lambda i, r: r["trend_stability_score"] if r.get("trend_stability_score") is not None else "N/A"),
    ("search_intent", "Search Intent", lambda i, r: r["search_intent"]),
    ("intent_rating", "Search Intent Score", lambda i, r: r["intent_rating"] if r.get("intent_rating") is not None else "N/A"),
    ("serp_weakness_score", "SERP Weakness", lambda i, r: r["serp_weakness_score"] if r.get("serp_weakness_score") is not None else "N/A"),
    ("opportunity_score", "Final Score (0-100)", lambda i, r: r["opportunity_score"]),
    ("confidence_score", "Confidence %", lambda i, r: r["confidence_score"]),
    ("score_rating", "Priority", lambda i, r: r["score_rating"]),
    ("recommendation", "Decision", lambda i, r: r["recommendation"]),
    ("assigned_topic", "Topic", lambda i, r: r["assigned_topic"]),
    ("usage_count", "Use Count", lambda i, r: r["usage_count"]),
    ("source_link", "Source Link", lambda i, r: r["source_link"]),
]

@router.get("/projects/{project_id}/export/{fmt}")
async def export_keywords(project_id: str, fmt: str, cols: str = Query(default=""), user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    items = await db_query("SELECT * FROM kw_items WHERE project_id=? AND user_id=? ORDER BY opportunity_score DESC", [project_id, user["uid"]])
    if fmt == "json": return {"project_id": project_id, "count": len(items), "keywords": items}
    sel = [c.strip() for c in cols.split(",") if c.strip()]
    active = [c for c in EXPORT_COL_DEFS if c[0] in sel] if sel else EXPORT_COL_DEFS
    headers, row_fn = [c[1] for c in active], lambda i, r: [c[2](i, r) for c in active]
    if fmt == "xlsx":
        wb = Workbook(); ws = wb.active; ws.title = "Keyword Matrix"; ws.append(headers)
        for i, r in enumerate(items, 1): ws.append(row_fn(i, r))
        buf = io.BytesIO(); wb.save(buf); buf.seek(0)
        return StreamingResponse(buf, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers={"Content-Disposition": f'attachment; filename="{project_id}_matrix.xlsx"'})
    out = io.StringIO(); out.write("\ufeff"); w = csv.writer(out); w.writerow(headers)
    for i, r in enumerate(items, 1): w.writerow(row_fn(i, r))
    return StreamingResponse(io.BytesIO(out.getvalue().encode("utf-8")), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{project_id}_matrix.csv"'})

@router.get("/serp-config")
async def get_serp_config(_: dict = Depends(verify_user)):
    return {"pse_cx": settings.GOOGLE_CSE_CX, "has_serpapi": bool(settings.SERPAPI_API_KEY), "has_cloud_api": bool(settings.GOOGLE_CLOUD_API_KEY)}

@router.post("/live-serp-search")
async def live_serp_search(payload: LiveSerpPayload, _: dict = Depends(verify_user)):
    q = payload.query.strip()
    if not q: raise HTTPException(status_code=400, detail="সার্চ কিওয়ার্ড লিখুন।")
    if not settings.SERPAPI_API_KEY: raise HTTPException(status_code=400, detail="SERPAPI_API_KEY সেট করা নেই।")
    excludes = [d.strip().lower() for d in payload.exclude_domains if d.strip()]
    params = {"engine": "google", "q": q, "num": 15, "api_key": settings.SERPAPI_API_KEY}
    if payload.country_code.strip().upper() not in ("", "GLOBAL"): params["gl"] = payload.country_code.strip().lower()
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.get("https://serpapi.com/search.json", params=params)
    if resp.status_code != 200: raise HTTPException(status_code=502, detail=f"SerpApi Error ({resp.status_code})")
    data = resp.json()
    results = []
    for item in data.get("organic_results", []):
        link, dom = item.get("link", ""), _urlparse(item.get("link", "")).netloc.lower()
        if any(ex in dom for ex in excludes): continue
        results.append({"rank": len(results) + 1, "title": item.get("title", ""), "link": link, "domain": dom, "snippet": item.get("snippet", "")})
        if len(results) >= 10: break
    return {"results": results, "paa": [p.get("question", "") for p in data.get("related_questions", []) if p.get("question")]}




