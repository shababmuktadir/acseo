import csv
import io
import json
import uuid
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
    search_volume: int | None = None
    kd: float | None = None
    allintitle: int | None = None
    cpc: float | None = None

class AutoGeneratePayload(BaseModel):
    seed_keyword: str
    category: str = "AUTO"
    lang_mode: str = "bn_to_en"  # bn_to_en | en_to_bn | bilingual | same
    country_code: str = "BD"
    max_keywords: int = 40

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

class LiveSerpPayload(BaseModel):
    query: str
    country_code: str = ""
    exclude_domains: List[str] = []

async def _translate_text(client: httpx.AsyncClient, text: str, target_lang: str) -> str:
    try:
        r = await client.get(
            "https://translate.googleapis.com/translate_a/single",
            params={"client": "gtx", "sl": "auto", "tl": target_lang, "dt": "t", "q": text},
            timeout=8.0,
        )
        if r.status_code == 200:
            data = r.json()
            if isinstance(data, list) and data and isinstance(data[0], list):
                translated = "".join(part[0] for part in data[0] if part and part[0]).strip()
                if translated:
                    return translated
    except Exception:
        pass
    return text

async def _fetch_autocomplete(client: httpx.AsyncClient, query: str, hl: str, gl: str) -> List[str]:
    try:
        r = await client.get(
            "https://suggestqueries.google.com/complete/search",
            params={"client": "firefox", "hl": hl, "gl": gl.lower(), "q": query},
            timeout=7.0,
        )
        if r.status_code == 200:
            arr = r.json()
            if isinstance(arr, list) and len(arr) > 1 and isinstance(arr[1], list):
                return [str(x).strip() for x in arr[1] if str(x).strip()]
    except Exception:
        pass
    return []

async def _insert_or_merge_keyword(project_id: str, uid: str, raw: Dict[str, Any], defaults: Dict[str, Any], overwrite_existing: bool = False) -> str:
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
            if raw.get(field) is not None:
                if overwrite_existing or merged.get(field) is None:
                    merged[field] = raw[field]

        for field in ("sub_niche", "parent_topic", "target_country", "target_language", "target_audience", "source_link", "assigned_topic"):
            if raw.get(field):
                if overwrite_existing or not merged.get(field):
                    merged[field] = raw[field]

        if raw.get("usage_count") is not None and (overwrite_existing or not merged.get("usage_count")):
            merged["usage_count"] = max(1, int(raw["usage_count"]))

        if raw.get("kw_category") and (overwrite_existing or raw.get("force_category")):
            merged["kw_category"] = raw["kw_category"]

        if raw.get("data_source") and overwrite_existing:
            merged["data_source"] = raw["data_source"]

        sc = score_keyword(merged)
        if sc["kgr"] is not None and sc["kgr"] <= 0.25 and not raw.get("force_category") and merged.get("kw_category") == "GUK":
            merged["kw_category"] = "Golden Ratio"

        await db_query(
            """UPDATE kw_items SET
               kw_category=?, usage_count=?, search_volume=?, kd=?, cpc=?, allintitle=?, trends_interest=?, trend_growth=?,
               sub_niche=?, parent_topic=?, target_country=?, target_language=?, target_audience=?,
               source_link=?, assigned_topic=?, kgr=?, kgr_status=?, opportunity_score=?, score_rating=?,
               confidence_score=?, score_breakdown_json=?, auto_class=?, recommendation=?, cluster_name=?,
               trend_direction=?, forecast_3m=?, forecast_6m=?, forecast_12m=?, data_source=?, updated_at=?
               WHERE id=? AND user_id=?""",
            [
                merged.get("kw_category", "GUK"), int(merged.get("usage_count") or 1),
                merged.get("search_volume"), merged.get("kd"), merged.get("cpc"), merged.get("allintitle"),
                merged.get("trends_interest"), merged.get("trend_growth"), merged.get("sub_niche", ""),
                merged.get("parent_topic", ""), merged.get("target_country", ""), merged.get("target_language", ""),
                merged.get("target_audience", ""), merged.get("source_link", ""), merged.get("assigned_topic", ""),
                sc["kgr"], sc["kgr_status"], sc["opportunity_score"], sc["score_rating"], sc["confidence_score"],
                json.dumps(sc["score_breakdown"], ensure_ascii=False), sc["auto_class"], sc["recommendation"],
                sc["cluster_name"], sc["trend_direction"], sc["forecast_3m"], sc["forecast_6m"], sc["forecast_12m"],
                merged.get("data_source", "Uploaded / Manual"), now, cur["id"], uid,
            ],
        )
        return "updated"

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
        "usage_count": max(1, int(raw.get("usage_count") or 1)),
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
    if sc["kgr"] is not None and sc["kgr"] <= 0.25 and not raw.get("force_category"):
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
    return "added"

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
        "search_engine": "Google, Bing",
        "device_type": "Desktop, Mobile",
        "keyword_type": "Short-tail, Long-tail, Question (WH)",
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
    own = await db_query("SELECT id FROM kw_projects WHERE id = ? AND user_id = ?", [project_id, uid])
    if not own:
        raise HTTPException(status_code=404, detail="প্রজেক্ট পাওয়া যায়নি।")

    cnt_rows = await db_query("SELECT COUNT(*) AS cnt FROM kw_items WHERE project_id = ?", [project_id])
    kw_count = int(cnt_rows[0]["cnt"]) if cnt_rows else 0

    # প্রজেক্ট ও তার অধীনে থাকা সমস্ত ডেটা সম্পূর্ণ ডিলিট
    await db_query("DELETE FROM kw_items WHERE project_id = ?", [project_id])
    await db_query("DELETE FROM kw_projects WHERE id = ? AND user_id = ?", [project_id, uid])
    return {"deleted": True, "deleted_keywords": kw_count}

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
                st = await _insert_or_merge_keyword(project_id, uid, r, niche_form, overwrite_existing=False)
                if st == "added": added += 1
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

@router.post("/projects/{project_id}/preview-columns")
async def preview_file_columns(
    project_id: str,
    sheet_name: str = Form(default=""),
    file: UploadFile = File(...),
    user: dict = Depends(verify_user),
):
    await ensure_tenant_schema()
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="ফাইলটি খালি।")
    sheets = _read_all_sheets(file.filename or "data.csv", content)
    if not sheets:
        raise HTTPException(status_code=400, detail="ফাইলে কোনো শিট পাওয়া যায়নি।")

    sheet_names = [s[0] for s in sheets]
    chosen_name, chosen_rows = sheets[0]
    if sheet_name:
        for sname, srows in sheets:
            if sname == sheet_name:
                chosen_name, chosen_rows = sname, srows
                break

    rows = [r for r in chosen_rows if any(c.strip() for c in r)]
    if not rows:
        raise HTTPException(status_code=400, detail=f'"{chosen_name}" শিটে কোনো ডেটা নেই।')

    header_idx = 0
    for idx, r in enumerate(rows[:6]):
        if sum(1 for c in r if c.strip()) >= 2:
            header_idx = idx
            break

    headers = [c.strip() or f"Column_{i+1}" for i, c in enumerate(rows[header_idx])]
    samples = rows[header_idx + 1 : header_idx + 4]
    return {
        "filename": file.filename,
        "sheets": sheet_names,
        "selected_sheet": chosen_name,
        "header_row_index": header_idx,
        "headers": headers,
        "sample_rows": samples,
        "total_rows": max(0, len(rows) - header_idx - 1),
    }

@router.post("/projects/{project_id}/import-mapped")
async def import_mapped_csv(
    project_id: str,
    mapping_json: str = Form(...),
    file: UploadFile = File(...),
    user: dict = Depends(verify_user),
):
    await ensure_tenant_schema()
    uid = user["uid"]
    prows = await db_query("SELECT * FROM kw_projects WHERE id = ? AND user_id = ?", [project_id, uid])
    if not prows:
        raise HTTPException(status_code=404, detail="প্রজেক্ট পাওয়া যায়নি।")

    niche_form = json.loads(prows[0].get("niche_form_json") or "{}")
    mp = json.loads(mapping_json or "{}")
    kw_col = mp.get("keyword_col", "")
    if not kw_col:
        raise HTTPException(status_code=400, detail="Keyword কলাম সিলেক্ট করা আবশ্যিক।")

    mode = mp.get("mode", "import_and_enrich")
    default_cat = mp.get("default_category", "")
    req_sheet = mp.get("sheet_name", "")

    content = await file.read()
    sheets = _read_all_sheets(file.filename or "mapped.csv", content)
    chosen_name, chosen_rows = sheets[0]
    if req_sheet:
        for sname, srows in sheets:
            if sname == req_sheet:
                chosen_name, chosen_rows = sname, srows
                break

    rows = [r for r in chosen_rows if any(c.strip() for c in r)]
    header_idx = int(mp.get("header_row_index", 0))
    headers = [c.strip() or f"Column_{i+1}" for i, c in enumerate(rows[header_idx])]
    col_idx = {h: i for i, h in enumerate(headers)}

    def _cell(row: List[str], col_name: str) -> str:
        if not col_name or col_name not in col_idx:
            return ""
        i = col_idx[col_name]
        return row[i].strip() if i < len(row) else ""

    existing_rows = await db_query("SELECT LOWER(keyword) AS lkw FROM kw_items WHERE project_id = ? AND user_id = ?", [project_id, uid])
    existing_set = {r["lkw"] for r in existing_rows}

    added = 0
    updated = 0
    skipped = 0

    for row in rows[header_idx + 1:]:
        kw = _cell(row, kw_col)
        if not kw or len(kw) < 2:
            continue

        if mode == "enrich_manual_only" and kw.lower() not in existing_set:
            skipped += 1
            continue

        vol = _parse_number(_cell(row, mp.get("volume_col", "")))
        kd = _parse_number(_cell(row, mp.get("kd_col", "")))
        ait = _parse_number(_cell(row, mp.get("allintitle_col", "")))
        cpc = _parse_number(_cell(row, mp.get("cpc_col", "")))
        interest = _parse_number(_cell(row, mp.get("interest_col", "")))
        growth = _parse_number(_cell(row, mp.get("growth_col", "")))
        use_cnt = _parse_number(_cell(row, mp.get("usage_count_col", "")))
        cat_val = _cell(row, mp.get("category_col", "")) or default_cat
        topic_val = _cell(row, mp.get("topic_col", ""))
        link_val = _cell(row, mp.get("source_link_col", ""))

        raw = {
            "keyword": kw,
            "kw_category": cat_val,
            "force_category": bool(cat_val),
            "usage_count": max(1, int(use_cnt)) if use_cnt is not None else None,
            "search_volume": int(vol) if vol is not None else None,
            "kd": round(kd, 2) if kd is not None else None,
            "allintitle": int(ait) if ait is not None else None,
            "cpc": round(cpc, 2) if cpc is not None else None,
            "trends_interest": int(interest) if interest is not None else None,
            "trend_growth": round(growth, 2) if growth is not None else None,
            "assigned_topic": topic_val,
            "source_link": link_val,
            "source_file": f"[Mapped:{chosen_name}] {file.filename}",
            "source_column": kw_col,
            "data_source": f"Mapped ({chosen_name})",
        }
        st = await _insert_or_merge_keyword(project_id, uid, raw, niche_form, overwrite_existing=True)
        if st == "added": added += 1
        else: updated += 1

    return {"added": added, "updated": updated, "skipped": skipped, "sheet": chosen_name, "mode": mode}

@router.post("/projects/{project_id}/manual-add")
async def manual_add_keywords(project_id: str, payload: ManualPastePayload, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    prows = await db_query("SELECT * FROM kw_projects WHERE id = ? AND user_id = ?", [project_id, uid])
    if not prows:
        raise HTTPException(status_code=404, detail="প্রজেক্ট পাওয়া যায়নি।")

    niche_form = json.loads(prows[0].get("niche_form_json") or "{}")
    kws = parse_manual_text(payload.raw_text, payload.separator)
    if not kws:
        raise HTTPException(status_code=400, detail="কোনো বৈধ কিওয়ার্ড পাওয়া যায়নি।")

    added = 0
    updated = 0
    for kw in kws:
        st = await _insert_or_merge_keyword(
            project_id,
            uid,
            {
                "keyword": kw,
                "kw_category": payload.category or "GUK",
                "force_category": True,
                "assigned_topic": payload.assigned_topic.strip(),
                "usage_count": max(1, payload.usage_count),
                "source_link": payload.source_link.strip(),
                "search_volume": payload.search_volume,
                "kd": payload.kd,
                "allintitle": payload.allintitle,
                "cpc": payload.cpc,
                "source_file": f"Manual ({payload.category})",
                "data_source": "Manually Verified",
            },
            niche_form,
            overwrite_existing=True,
        )
        if st == "added": added += 1
        else: updated += 1
    return {"parsed": len(kws), "added": added, "updated": updated, "category": payload.category}

@router.post("/projects/{project_id}/auto-generate")
async def auto_generate_keywords(project_id: str, payload: AutoGeneratePayload, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    seed = payload.seed_keyword.strip()
    if not seed:
        raise HTTPException(status_code=400, detail="একটি সিড কিওয়ার্ড লিখুন।")

    prows = await db_query("SELECT * FROM kw_projects WHERE id = ? AND user_id = ?", [project_id, uid])
    if not prows:
        raise HTTPException(status_code=404, detail="প্রজেক্ট পাওয়া যায়নি।")
    niche_form = json.loads(prows[0].get("niche_form_json") or "{}")

    existing_rows = await db_query("SELECT LOWER(keyword) AS lkw FROM kw_items WHERE project_id = ? AND user_id = ?", [project_id, uid])
    existing_set = {r["lkw"] for r in existing_rows}

    cat = payload.category or "AUTO"
    limit = max(10, min(120, int(payload.max_keywords or 40)))
    gl = (payload.country_code or "BD").strip().lower()

    en_mods = {
        "PK": ["", "guide", "tutorial", "basics", "for beginners", "explained"],
        "SPK": ["examples", "formulas", "rules", "types", "tips", "pdf", "notes"],
        "GUK": ["in daily life", "step by step", "easy method", "complete list", "practice", "tricks", "chart"],
        "WK": ["what is ", "how to learn ", "why is ", "when to use ", "which ", "how does "],
        "Commercial": ["best ", "top ", "best book for ", "best course for ", "review ", "vs ", "free online "],
        "Golden Ratio": ["for beginners step by step", "simple examples", "easy guide", "common mistakes", "quick tips"],
        "AUTO": ["", "how to ", "what is ", "best ", "guide", "examples", "for beginners", "tips"],
    }
    bn_mods = {
        "PK": ["", "পরিচিতি", "কী", "সম্পূর্ণ গাইড", "বেসিক"],
        "SPK": ["সূত্র", "নিয়ম", "উদাহরণ", "প্রকারভেদ", "নোটস", "পিডিএফ"],
        "GUK": ["শেখার সহজ উপায়", "ধাপে ধাপে", "ব্যাখ্যা", "প্রশ্ন উত্তর", "অনুশীলনী", "টিপস"],
        "WK": ["কীভাবে ", "কী ", "কেন ", "কত প্রকার ", "কোনটি "],
        "Commercial": ["সেরা বই ", "সেরা কোর্স ", "ফ্রি ", "তুলনা ", "রিভিউ "],
        "Golden Ratio": ["সহজ উদাহরণ", "নতুনদের জন্য", "দ্রুত শেখার কৌশল", "সাধারণ ভুল"],
        "AUTO": ["", "কীভাবে ", "কী ", "সেরা ", "সূত্র", "উদাহরণ", "সহজ উপায়"],
    }

    candidates: List[tuple[str, str]] = []  # (keyword, target_lang_label)
    translated_seed = seed

    async with httpx.AsyncClient() as client:
        seeds_to_expand: List[tuple[str, str, str]] = []  # (text, hl, lang_label)
        if payload.lang_mode == "bn_to_en":
            translated_seed = await _translate_text(client, seed, "en")
            seeds_to_expand.append((translated_seed, "en", "English"))
        elif payload.lang_mode == "en_to_bn":
            translated_seed = await _translate_text(client, seed, "bn")
            seeds_to_expand.append((translated_seed, "bn", "Bengali"))
        elif payload.lang_mode == "bilingual":
            en_s = await _translate_text(client, seed, "en")
            bn_s = await _translate_text(client, seed, "bn")
            translated_seed = f"{bn_s} / {en_s}"
            seeds_to_expand.append((en_s, "en", "English"))
            seeds_to_expand.append((bn_s, "bn", "Bengali"))
        else:
            hl = "bn" if any("\u0980" <= ch <= "\u09FF" for ch in seed) else "en"
            seeds_to_expand.append((seed, hl, "Bengali" if hl == "bn" else "English"))

        for s_text, hl, lang_lbl in seeds_to_expand:
            mods = bn_mods.get(cat, bn_mods["AUTO"]) if hl == "bn" else en_mods.get(cat, en_mods["AUTO"])
            # ১) সরাসরি Google Autocomplete থেকে ইউনিক কিওয়ার্ড আনা
            for m in mods[:7]:
                q = f"{m}{s_text}".strip() if m.endswith(" ") else (f"{s_text} {m}".strip() if m else s_text)
                suggs = await _fetch_autocomplete(client, q, hl, gl)
                for sg in suggs:
                    candidates.append((sg, lang_lbl))
                if q.lower() != s_text.lower():
                    candidates.append((q, lang_lbl))

            # ২) আরও ইউনিক লং-টেইল আইডিয়ার জন্য অতিরিক্ত সিন্থেটিক কম্বিনেশন
            extra = (
                ["২০২৬", "ক্লাস ৯", "ক্লাস ১০", "সহজ ব্যাখ্যা", "সাজেশন", "সংজ্ঞা"]
                if hl == "bn"
                else ["2026", "checklist", "roadmap", "template", "case study", "comparison", "faq"]
            )
            for ex in extra:
                candidates.append((f"{s_text} {ex}", lang_lbl))

    added = 0
    seen = set(existing_set)
    for kw, lang_lbl in candidates:
        if added >= limit:
            break
        clean_kw = kw.strip()
        if len(clean_kw) < 3 or clean_kw.lower() in seen:
            continue
        seen.add(clean_kw.lower())
        st = await _insert_or_merge_keyword(
            project_id,
            uid,
            {
                "keyword": clean_kw,
                "kw_category": cat if cat != "AUTO" else "",
                "force_category": cat != "AUTO",
                "target_language": lang_lbl,
                "source_file": f"AutoGen ({payload.lang_mode})",
                "data_source": "Auto Keyword Engine",
            },
            niche_form,
            overwrite_existing=False,
        )
        if st == "added":
            added += 1

    return {"seed": seed, "translated_seed": translated_seed, "added": added, "category": cat, "lang_mode": payload.lang_mode}

@router.post("/projects/{project_id}/keywords/{kw_id}/serp-allintitle")
async def fetch_allintitle_serp(project_id: str, kw_id: str, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    rows = await db_query("SELECT * FROM kw_items WHERE id = ? AND project_id = ? AND user_id = ?", [kw_id, project_id, uid])
    if not rows:
        raise HTTPException(status_code=404, detail="কিওয়ার্ড পাওয়া যায়নি।")
    item = dict(rows[0])

    if not settings.SERPAPI_API_KEY:
        raise HTTPException(status_code=400, detail="SERPAPI_API_KEY সেট করা নেই। ম্যানুয়ালি Allintitle বসিয়ে সেভ করুন।")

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

EXPORT_COL_DEFS = [
    ("sl", "SL", lambda i, r: i),
    ("keyword", "Keyword", lambda i, r: r["keyword"]),
    ("kw_category", "Category (PK/SPK/GUK/WK/Commercial/KGR)", lambda i, r: r["kw_category"]),
    ("auto_class", "Auto Classification", lambda i, r: r["auto_class"]),
    ("cluster_name", "Keyword Cluster", lambda i, r: r["cluster_name"]),
    ("usage_count", "Use Count in Content", lambda i, r: r["usage_count"]),
    ("assigned_topic", "Assigned Topic", lambda i, r: r["assigned_topic"]),
    ("source_link", "Open Source Info Link", lambda i, r: r["source_link"]),
    ("search_volume", "Search Volume", lambda i, r: r["search_volume"] if r["search_volume"] is not None else "Data Unavailable"),
    ("kd", "KD", lambda i, r: r["kd"] if r["kd"] is not None else "Data Unavailable"),
    ("allintitle", "Allintitle Count", lambda i, r: r["allintitle"] if r["allintitle"] is not None else "Data Unavailable"),
    ("kgr", "KGR (Golden Ratio)", lambda i, r: r["kgr"] if r["kgr"] is not None else "Data Unavailable"),
    ("kgr_status", "KGR Status", lambda i, r: r["kgr_status"]),
    ("cpc", "CPC", lambda i, r: r["cpc"] if r["cpc"] is not None else "Data Unavailable"),
    ("trends_interest", "Google Trends Interest (0-100)", lambda i, r: r["trends_interest"] if r["trends_interest"] is not None else "Data Unavailable"),
    ("trend_growth", "Trend Growth %", lambda i, r: r["trend_growth"] if r["trend_growth"] is not None else "Data Unavailable"),
    ("trend_category", "Trend Category", lambda i, r: r["trend_category"]),
    ("opportunity_score", "Opportunity Score (0-100)", lambda i, r: r["opportunity_score"]),
    ("score_rating", "Rating", lambda i, r: r["score_rating"]),
    ("confidence_score", "Data Confidence %", lambda i, r: r["confidence_score"]),
    ("recommendation", "Final Recommendation", lambda i, r: r["recommendation"]),
    ("target_country", "Target Country", lambda i, r: r["target_country"]),
    ("target_language", "Target Language", lambda i, r: r["target_language"]),
    ("target_audience", "Target Audience", lambda i, r: r["target_audience"]),
    ("main_niche", "Main Niche", lambda i, r: r["main_niche"]),
    ("sub_niche", "Sub-Niche", lambda i, r: r["sub_niche"]),
    ("source_file", "Source File", lambda i, r: r["source_file"]),
]

@router.get("/projects/{project_id}/export/{fmt}")
async def export_keywords(
    project_id: str,
    fmt: str,
    cols: str = Query(default=""),
    user: dict = Depends(verify_user),
):
    await ensure_tenant_schema()
    uid = user["uid"]
    items = await db_query(
        "SELECT * FROM kw_items WHERE project_id = ? AND user_id = ? ORDER BY opportunity_score DESC",
        [project_id, uid],
    )

    if fmt == "json":
        return {"project_id": project_id, "count": len(items), "keywords": items}

    selected_keys = [c.strip() for c in cols.split(",") if c.strip()]
    active_cols = [c for c in EXPORT_COL_DEFS if c[0] in selected_keys] if selected_keys else EXPORT_COL_DEFS
    if not active_cols:
        active_cols = EXPORT_COL_DEFS

    headers = [c[1] for c in active_cols]
    build_row = lambda idx, r: [c[2](idx, r) for c in active_cols]

    if fmt == "xlsx":
        wb = Workbook()
        ws = wb.active
        ws.title = "Keyword Research"
        ws.append(headers)
        for i, r in enumerate(items, 1):
            ws.append(build_row(i, r))
        buf = io.BytesIO()
        wb.save(buf)
        buf.seek(0)
        return StreamingResponse(
            buf,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="{project_id}_keywords.xlsx"'},
        )

    out = io.StringIO()
    out.write("\ufeff")
    writer = csv.writer(out)
    writer.writerow(headers)
    for i, r in enumerate(items, 1):
        writer.writerow(build_row(i, r))
    return StreamingResponse(
        io.BytesIO(out.getvalue().encode("utf-8")),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{project_id}_keywords.csv"'},
    )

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

class BulkAssignPayload(BaseModel):
    category: str = ""
    keyword_ids: List[str] = []
    assigned_topic: str = ""
    source_link: str = ""
    usage_count: int | None = None

@router.post("/projects/{project_id}/bulk-assign-category")
async def bulk_assign_category(project_id: str, payload: BulkAssignPayload, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    topic = payload.assigned_topic.strip()
    link = payload.source_link.strip()
    use_cnt = max(1, int(payload.usage_count)) if payload.usage_count is not None else None

    if not topic and not link and use_cnt is None:
        raise HTTPException(status_code=400, detail="অন্তত Topic, Source Link অথবা Use Count দিন।")

    if payload.keyword_ids:
        target_rows = []
        for kid in payload.keyword_ids:
            r = await db_query("SELECT * FROM kw_items WHERE id = ? AND project_id = ? AND user_id = ?", [kid, project_id, uid])
            if r:
                target_rows.append(r[0])
    elif payload.category and payload.category != "ALL":
        target_rows = await db_query(
            "SELECT * FROM kw_items WHERE project_id = ? AND user_id = ? AND kw_category = ?",
            [project_id, uid, payload.category],
        )
    else:
        target_rows = await db_query(
            "SELECT * FROM kw_items WHERE project_id = ? AND user_id = ?",
            [project_id, uid],
        )

    now = _now_iso()
    updated = 0
    for row in target_rows:
        new_topic = topic if topic else (row.get("assigned_topic") or "")
        new_link = link if link else (row.get("source_link") or "")
        new_use = use_cnt if use_cnt is not None else int(row.get("usage_count") or 1)
        await db_query(
            "UPDATE kw_items SET assigned_topic = ?, source_link = ?, usage_count = ?, updated_at = ? WHERE id = ? AND user_id = ?",
            [new_topic, new_link, new_use, now, row["id"], uid],
        )
        updated += 1

    return {"updated_count": updated}

class KgrRowItem(BaseModel):
    id: str
    search_volume: int | None = None
    kd: float | None = None
    allintitle: int | None = None

class KgrBulkUpdatePayload(BaseModel):
    items: List[KgrRowItem]

@router.post("/projects/{project_id}/kgr-bulk-update")
async def kgr_bulk_update(project_id: str, payload: KgrBulkUpdatePayload, user: dict = Depends(verify_user)):
    await ensure_tenant_schema()
    uid = user["uid"]
    now = _now_iso()
    updated = 0
    golden = 0

    for entry in payload.items:
        rows = await db_query(
            "SELECT * FROM kw_items WHERE id = ? AND project_id = ? AND user_id = ?",
            [entry.id, project_id, uid],
        )
        if not rows:
            continue
        item = dict(rows[0])
        item["search_volume"] = entry.search_volume
        item["kd"] = entry.kd
        item["allintitle"] = entry.allintitle
        sc = score_keyword(item)

        new_cat = item.get("kw_category") or "GUK"
        if sc["kgr"] is not None and sc["kgr"] <= 0.25 and entry.search_volume is not None and entry.search_volume <= 250:
            golden += 1
            if new_cat == "GUK":
                new_cat = "Golden Ratio"

        await db_query(
            """UPDATE kw_items SET
               kw_category=?, search_volume=?, kd=?, allintitle=?, kgr=?, kgr_status=?,
               opportunity_score=?, score_rating=?, confidence_score=?, score_breakdown_json=?,
               auto_class=?, recommendation=?, data_source=?, updated_at=?
               WHERE id=? AND user_id=?""",
            [
                new_cat, item["search_volume"], item["kd"], item["allintitle"], sc["kgr"], sc["kgr_status"],
                sc["opportunity_score"], sc["score_rating"], sc["confidence_score"],
                json.dumps(sc["score_breakdown"], ensure_ascii=False), sc["auto_class"], sc["recommendation"],
                "KGR Calculator", now, entry.id, uid,
            ],
        )
        updated += 1

    return {"updated": updated, "golden_count": golden}
