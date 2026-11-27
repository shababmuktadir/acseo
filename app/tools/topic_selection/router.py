import asyncio
import json
import re
import uuid
from datetime import datetime, timezone
from typing import Dict, Any, List
from urllib.parse import urlparse, parse_qs, unquote

import httpx
from bs4 import BeautifulSoup
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.auth import verify_admin
from app.config import settings
from app.db import db_query
from app.tools.topic_selection.schema import STEPS_SCHEMA, STEPS_BY_NUM
from app.tools.topic_selection.engine import (
    evaluate_step_algorithmically,
    classify_total_score,
    build_final_report,
)

router = APIRouter(prefix="/api/topic-selection", tags=["Topic Selection"])

DDG_REGIONS = {
    "US": "us-en", "GB": "uk-en", "CA": "ca-en", "AU": "au-en",
    "FR": "fr-fr", "IT": "it-it", "DE": "de-de", "IN": "in-en",
    "ES": "es-es", "NL": "nl-nl", "SG": "sg-en", "MY": "my-en",
    "PK": "pk-en", "ID": "id-en", "PH": "ph-en", "BR": "br-pt",
}

class ProjectCreate(BaseModel):
    title: str
    website_name: str = ""
    website_url: str = ""
    main_niche: str = ""

class StepSavePayload(BaseModel):
    form_data: Dict[str, Any]
    scores: Dict[str, int] | None = None
    auto_score: bool = False

class SerpSearchPayload(BaseModel):
    query: str
    country_code: str = ""
    exclude_domains: List[str] = []

class FetchContentPayload(BaseModel):
    urls: List[str]

def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()

@router.get("/schema")
async def get_schema(_: dict = Depends(verify_admin)):
    return {
        "steps": STEPS_SCHEMA,
        "serp_engine": "serper_google" if settings.SERPER_API_KEY else "free_web_search",
    }

@router.get("/projects")
async def list_projects(_: dict = Depends(verify_admin)):
    rows = await db_query("SELECT * FROM topic_projects ORDER BY updated_at DESC")
    return {"projects": rows}

@router.post("/projects")
async def create_project(payload: ProjectCreate, _: dict = Depends(verify_admin)):
    pid = f"TS-{uuid.uuid4().hex[:8].upper()}"
    now = _now_iso()
    await db_query(
        """INSERT INTO topic_projects
           (id, title, website_name, website_url, main_niche, status, total_score, rating, decision, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'Draft', 0, 'Very Poor', 'Reject', ?, ?)""",
        [
            pid,
            payload.title.strip(),
            payload.website_name.strip(),
            payload.website_url.strip(),
            payload.main_niche.strip(),
            now,
            now,
        ],
    )
    return {"id": pid, "title": payload.title.strip()}

@router.delete("/projects/{project_id}")
async def delete_project(project_id: str, _: dict = Depends(verify_admin)):
    await db_query("DELETE FROM topic_step_data WHERE project_id = ?", [project_id])
    await db_query("DELETE FROM topic_projects WHERE id = ?", [project_id])
    return {"deleted": True}

@router.get("/projects/{project_id}")
async def get_project_detail(project_id: str, _: dict = Depends(verify_admin)):
    proj_rows = await db_query("SELECT * FROM topic_projects WHERE id = ?", [project_id])
    if not proj_rows:
        raise HTTPException(status_code=404, detail="Project not found")
    project = proj_rows[0]

    step_rows = await db_query("SELECT * FROM topic_step_data WHERE project_id = ?", [project_id])
    steps_map: Dict[int, Dict[str, Any]] = {}
    for r in step_rows:
        snum = int(r["step_num"])
        steps_map[snum] = {
            "form_data": json.loads(r["form_data"]) if r["form_data"] else {},
            "scores": json.loads(r["scores"]) if r["scores"] else {"c1": 0, "c2": 0, "c3": 0, "c4": 0, "c5": 0},
            "step_score": float(r["step_score"] or 0),
            "engine_notes": r.get("engine_notes", ""),
            "updated_at": r.get("updated_at", ""),
        }

    report = build_final_report(project, steps_map)
    return {"project": project, "steps": steps_map, "report": report}

@router.post("/projects/{project_id}/steps/{step_num}")
async def save_step(project_id: str, step_num: int, payload: StepSavePayload, _: dict = Depends(verify_admin)):
    if step_num not in STEPS_BY_NUM:
        raise HTTPException(status_code=400, detail="Invalid step number (1-10).")

    eval_result = evaluate_step_algorithmically(step_num, payload.form_data)
    scores = eval_result["suggested_scores"] if payload.auto_score or not payload.scores else {
        k: max(0, min(2, int(payload.scores.get(k, 0)))) for k in ("c1", "c2", "c3", "c4", "c5")
    }
    step_score = sum(scores.values())
    now = _now_iso()
    notes = f"Completeness: {eval_result['completeness_pct']}% | Missing fields: {eval_result['missing_count']}"

    await db_query(
        """INSERT INTO topic_step_data (project_id, step_num, form_data, scores, step_score, engine_notes, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(project_id, step_num) DO UPDATE SET
               form_data=excluded.form_data,
               scores=excluded.scores,
               step_score=excluded.step_score,
               engine_notes=excluded.engine_notes,
               updated_at=excluded.updated_at""",
        [project_id, step_num, json.dumps(payload.form_data, ensure_ascii=False), json.dumps(scores), step_score, notes, now],
    )

    w_name = str(payload.form_data.get("website_name", "")).strip()
    w_url = str(payload.form_data.get("website_url", "")).strip()
    m_niche = str(payload.form_data.get("main_niche", "")).strip()
    if w_name or w_url or m_niche:
        proj_rows = await db_query("SELECT website_name, website_url, main_niche FROM topic_projects WHERE id = ?", [project_id])
        if proj_rows:
            cur = proj_rows[0]
            await db_query(
                "UPDATE topic_projects SET website_name = ?, website_url = ?, main_niche = ? WHERE id = ?",
                [w_name or cur.get("website_name", ""), w_url or cur.get("website_url", ""), m_niche or cur.get("main_niche", ""), project_id],
            )

    all_steps = await db_query("SELECT step_num, step_score FROM topic_step_data WHERE project_id = ?", [project_id])
    total_score = sum(float(r["step_score"] or 0) for r in all_steps)
    rating, decision, status = classify_total_score(total_score)

    await db_query(
        """UPDATE topic_projects
           SET total_score = ?, rating = ?, decision = ?, status = ?, updated_at = ?
           WHERE id = ?""",
        [total_score, rating, decision, status, now, project_id],
    )

    return {
        "saved": True,
        "step_num": step_num,
        "scores": scores,
        "step_score": step_score,
        "total_score": total_score,
        "rating": rating,
        "decision": decision,
        "status": status,
        "evaluation": eval_result,
    }

@router.post("/live-serp-search")
async def live_serp_search(payload: SerpSearchPayload, _: dict = Depends(verify_admin)):
    q = payload.query.strip()
    if not q:
        raise HTTPException(status_code=400, detail="Search query is required.")

    excludes = [d.strip().lower() for d in payload.exclude_domains if d.strip()]
    country = payload.country_code.strip().upper()

    # Mode 1: Real Google SERP via Serper.dev (when SERPER_API_KEY is set)
    if settings.SERPER_API_KEY:
        body = {"q": q, "num": 15}
        if country and country != "GLOBAL":
            body["gl"] = country.lower()
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                "https://google.serper.dev/search",
                headers={"X-API-KEY": settings.SERPER_API_KEY, "Content-Type": "application/json"},
                json=body,
            )
        if resp.status_code != 200:
            raise HTTPException(status_code=resp.status_code, detail=f"Serper API Error: {resp.text[:200]}")
        data = resp.json()
        results = []
        for item in data.get("organic", []):
            link = item.get("link", "")
            domain = urlparse(link).netloc.lower()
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
        paa = [p.get("question", "") for p in data.get("peopleAlsoAsk", []) if p.get("question")]
        related = [r.get("query", "") for r in data.get("relatedSearches", []) if r.get("query")]
        return {"engine": "Google SERP (Serper)", "results": results, "paa": paa, "related": related}

    # Mode 2: Free Web Search Fallback (DuckDuckGo HTML — zero API key required)
    kl = DDG_REGIONS.get(country, "wt-wt")
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9,bn;q=0.8",
    }
    async with httpx.AsyncClient(timeout=15.0, headers=headers, follow_redirects=True) as client:
        resp = await client.post("https://html.duckduckgo.com/html/", data={"q": q, "kl": kl})

    if resp.status_code != 200:
        raise HTTPException(status_code=502, detail=f"Free search blocked (HTTP {resp.status_code}). Add a free SERPER_API_KEY in .env for guaranteed Google SERP.")

    soup = BeautifulSoup(resp.text, "html.parser")
    results = []
    for block in soup.select(".result"):
        a = block.select_one("a.result__a")
        if not a:
            continue
        raw_href = a.get("href", "")
        parsed = urlparse(raw_href)
        qs = parse_qs(parsed.query)
        link = unquote(qs["uddg"][0]) if "uddg" in qs else raw_href
        if not link.startswith("http"):
            continue
        domain = urlparse(link).netloc.lower()
        if "duckduckgo.com" in domain or any(ex in domain for ex in excludes):
            continue
        snip_el = block.select_one(".result__snippet")
        results.append({
            "rank": len(results) + 1,
            "title": a.get_text(" ", strip=True),
            "link": link,
            "domain": domain,
            "snippet": snip_el.get_text(" ", strip=True) if snip_el else "",
        })
        if len(results) >= 10:
            break

    return {"engine": "Free Web Search", "results": results, "paa": [], "related": []}

async def _fetch_single_url(client: httpx.AsyncClient, url: str, rank: int) -> Dict[str, Any]:
    domain = urlparse(url).netloc
    try:
        resp = await client.get(url, follow_redirects=True)
        if resp.status_code >= 400:
            return {"rank": rank, "url": url, "domain": domain, "ok": False, "error": f"HTTP {resp.status_code}"}

        soup = BeautifulSoup(resp.text, "html.parser")
        title = soup.title.get_text(" ", strip=True) if soup.title else ""
        meta_el = soup.find("meta", attrs={"name": re.compile("^description$", re.I)})
        meta_desc = meta_el.get("content", "").strip() if meta_el else ""

        h1s = [h.get_text(" ", strip=True) for h in soup.find_all("h1") if h.get_text(strip=True)][:5]
        h2s = [h.get_text(" ", strip=True) for h in soup.find_all("h2") if h.get_text(strip=True)][:25]
        h3s = [h.get_text(" ", strip=True) for h in soup.find_all("h3") if h.get_text(strip=True)][:30]

        all_links = soup.find_all("a", href=True)
        internal_links = sum(1 for a in all_links if domain in a["href"] or a["href"].startswith("/"))
        external_links = max(0, len(all_links) - internal_links)

        for tag in soup(["script", "style", "noscript", "svg", "nav", "footer", "header", "aside", "form"]):
            tag.decompose()

        main_node = soup.find("article") or soup.find("main") or soup.body or soup
        paragraphs = [p.get_text(" ", strip=True) for p in main_node.find_all(["p", "li", "h1", "h2", "h3", "blockquote"])]
        clean_lines = [ln for ln in paragraphs if len(ln) > 15]
        full_text = "\n\n".join(clean_lines)
        word_count = len(re.findall(r"\S+", full_text))

        return {
            "rank": rank,
            "url": url,
            "domain": domain,
            "ok": True,
            "title": title,
            "meta_description": meta_desc,
            "h1": h1s,
            "h2": h2s,
            "h3": h3s,
            "word_count": word_count,
            "internal_links": internal_links,
            "external_links": external_links,
            "full_content": full_text[:25000],
        }
    except Exception as e:
        return {"rank": rank, "url": url, "domain": domain, "ok": False, "error": str(e)[:180]}

@router.post("/fetch-top-content")
async def fetch_top_content(payload: FetchContentPayload, _: dict = Depends(verify_admin)):
    clean_urls = []
    seen = set()
    for u in payload.urls:
        u = u.strip()
        if u.startswith(("http://", "https://")) and u not in seen:
            seen.add(u)
            clean_urls.append(u)
        if len(clean_urls) >= 10:
            break

    if not clean_urls:
        raise HTTPException(status_code=400, detail="Provide at least one valid http/https URL.")

    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9,bn;q=0.8",
    }
    async with httpx.AsyncClient(timeout=15.0, headers=headers) as client:
        tasks = [_fetch_single_url(client, u, i + 1) for i, u in enumerate(clean_urls)]
        articles = await asyncio.gather(*tasks)

    return {"count": len(articles), "articles": articles}
