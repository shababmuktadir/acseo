import asyncio
import json
import re
import uuid
from datetime import datetime, timezone
from typing import Dict, Any, List
from urllib.parse import urlparse, unquote, parse_qs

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
        "pse_cx": settings.GOOGLE_CSE_CX,
        "has_serpapi": bool(settings.SERPAPI_API_KEY),
        "has_serper": bool(settings.SERPER_API_KEY),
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
        raise HTTPException(status_code=404, detail="প্রজেক্ট পাওয়া যায়নি")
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
        raise HTTPException(status_code=400, detail="সঠিক ধাপ নম্বর দিন (১-১০)।")

    eval_result = evaluate_step_algorithmically(step_num, payload.form_data)
    scores = eval_result["suggested_scores"] if payload.auto_score or not payload.scores else {
        k: max(0, min(2, int(payload.scores.get(k, 0)))) for k in ("c1", "c2", "c3", "c4", "c5")
    }
    step_score = sum(scores.values())
    now = _now_iso()
    notes = f"সম্পূর্ণতা: {eval_result['completeness_pct']}% | বাকি ফিল্ড: {eval_result['missing_count']}"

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
        raise HTTPException(status_code=400, detail="সার্চ কিওয়ার্ড লিখুন।")

    excludes = [d.strip().lower() for d in payload.exclude_domains if d.strip()]
    country = payload.country_code.strip().upper()

    if not settings.SERPAPI_API_KEY:
        raise HTTPException(status_code=400, detail=".env ফাইলে SERPAPI_API_KEY সেট করা নেই।")

    params = {
        "engine": "google",
        "q": q,
        "num": 15,
        "api_key": settings.SERPAPI_API_KEY,
    }
    if country and country != "GLOBAL":
        params["gl"] = country.lower()

    async with httpx.AsyncClient(timeout=25.0) as client:
        resp = await client.get("https://serpapi.com/search.json", params=params)

    if resp.status_code != 200:
        raise HTTPException(status_code=502, detail=f"SerpApi এরর ({resp.status_code}): {resp.text[:250]}")

    data = resp.json()
    if data.get("error"):
        raise HTTPException(status_code=502, detail=f"SerpApi: {data['error']}")

    results = []
    for item in data.get("organic_results", []):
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

    paa = [p.get("question", "") for p in data.get("related_questions", []) if p.get("question")]
    related = [r.get("query", "") for r in data.get("related_searches", []) if r.get("query")]
    return {"engine": "SerpApi (গুগল)", "results": results, "paa": paa, "related": related}

def _parse_html_content(html_text: str, url: str, domain: str, rank: int, source_tag: str) -> Dict[str, Any]:
    soup = BeautifulSoup(html_text, "html.parser")
    title = soup.title.get_text(" ", strip=True) if soup.title else ""
    meta_el = soup.find("meta", attrs={"name": re.compile("^description$", re.I)})
    meta_desc = meta_el.get("content", "").strip() if meta_el else ""

    h1s = [h.get_text(" ", strip=True) for h in soup.find_all("h1") if h.get_text(strip=True)][:8]
    h2s = [h.get_text(" ", strip=True) for h in soup.find_all("h2") if h.get_text(strip=True)][:40]
    h3s = [h.get_text(" ", strip=True) for h in soup.find_all("h3") if h.get_text(strip=True)][:50]

    all_links = soup.find_all("a", href=True)
    internal_links = sum(1 for a in all_links if domain in a["href"] or a["href"].startswith("/"))
    external_links = max(0, len(all_links) - internal_links)

    for tag in soup(["script", "style", "noscript", "svg", "nav", "footer", "header", "aside", "form", "iframe"]):
        tag.decompose()

    main_node = soup.find("article") or soup.find("main") or soup.find(id="mw-content-text") or soup.body or soup
    blocks = main_node.find_all(["h1", "h2", "h3", "h4", "p", "li", "blockquote", "pre", "td"])
    lines = []
    seen_lines = set()
    for b in blocks:
        txt = b.get_text(" ", strip=True)
        if len(txt) > 12 and txt not in seen_lines:
            seen_lines.add(txt)
            lines.append(txt)

    full_text = "\n\n".join(lines)
    if len(full_text) < 200:
        full_text = main_node.get_text("\n", strip=True)

    word_count = len(re.findall(r"\S+", full_text))
    return {
        "rank": rank,
        "url": url,
        "domain": domain,
        "ok": True,
        "source": source_tag,
        "title": title,
        "meta_description": meta_desc,
        "h1": h1s,
        "h2": h2s,
        "h3": h3s,
        "word_count": word_count,
        "internal_links": internal_links,
        "external_links": external_links,
        "full_content": full_text,
    }

async def _fetch_via_wikipedia_api(client: httpx.AsyncClient, url: str, domain: str, rank: int) -> Dict[str, Any] | None:
    parsed = urlparse(url)
    if "wikipedia.org" not in domain or "/wiki/" not in parsed.path:
        return None
    page_title = unquote(parsed.path.split("/wiki/", 1)[1])
    api_url = f"https://{domain}/w/api.php"
    headers = {"User-Agent": "ABSEO-ResearchBot/1.0 (https://github.com/shababmuktadir/acseo)"}
    resp = await client.get(
        api_url,
        params={"action": "parse", "page": page_title, "prop": "text|displaytitle", "format": "json"},
        headers=headers,
    )
    if resp.status_code != 200:
        return None
    data = resp.json().get("parse")
    if not data:
        return None
    html = data.get("text", {}).get("*", "")
    res = _parse_html_content(html, url, domain, rank, "Wikipedia API")
    if not res["title"]:
        res["title"] = BeautifulSoup(data.get("displaytitle", page_title), "html.parser").get_text(strip=True)
    return res

async def _fetch_via_jina_reader(client: httpx.AsyncClient, url: str, domain: str, rank: int) -> Dict[str, Any] | None:
    jina_url = f"https://r.jina.ai/{url}"
    headers = {
        "User-Agent": "ABSEO-ResearchBot/1.0",
        "Accept": "text/plain",
        "X-Return-Format": "markdown",
    }
    resp = await client.get(jina_url, headers=headers, timeout=30.0)
    if resp.status_code != 200 or len(resp.text.strip()) < 80:
        return None

    md = resp.text.strip()
    title = ""
    m_title = re.search(r"^Title:\s*(.+)$", md, re.MULTILINE)
    if m_title:
        title = m_title.group(1).strip()

    # Strip Jina metadata header
    body = md.split("Markdown Content:", 1)[1].strip() if "Markdown Content:" in md else md

    h1s = re.findall(r"^#\s+(.+)$", body, re.MULTILINE)[:8]
    h2s = re.findall(r"^##\s+(.+)$", body, re.MULTILINE)[:40]
    h3s = re.findall(r"^###\s+(.+)$", body, re.MULTILINE)[:50]
    if not title and h1s:
        title = h1s[0]

    links = re.findall(r"\[[^\]]+\]\((https?://[^)]+)\)", body)
    internal_links = sum(1 for l in links if domain in l)
    external_links = max(0, len(links) - internal_links)
    word_count = len(re.findall(r"\S+", body))

    return {
        "rank": rank,
        "url": url,
        "domain": domain,
        "ok": True,
        "source": "JS Reader Engine",
        "title": title or domain,
        "meta_description": "",
        "h1": h1s,
        "h2": h2s,
        "h3": h3s,
        "word_count": word_count,
        "internal_links": internal_links,
        "external_links": external_links,
        "full_content": body,
    }

def _unwrap_google_url(raw_url: str) -> str:
    url = raw_url.strip()
    for _ in range(3):
        parsed = urlparse(url)
        host = parsed.netloc.lower()
        qs = parse_qs(parsed.query)
        if "google." in host and "/sorry/" in parsed.path and "continue" in qs:
            url = unquote(qs["continue"][0]).strip()
            continue
        if "google." in host and parsed.path == "/url":
            target = (qs.get("q") or qs.get("url") or [""])[0]
            if target.startswith("http"):
                url = unquote(target).strip()
                continue
        break
    return url

async def _fetch_youtube_oembed(client: httpx.AsyncClient, url: str, domain: str, rank: int) -> Dict[str, Any] | None:
    if not any(h in domain for h in ("youtube.com", "youtu.be")):
        return None
    resp = await client.get("https://www.youtube.com/oembed", params={"url": url, "format": "json"}, timeout=12.0)
    if resp.status_code != 200:
        return None
    data = resp.json()
    title = data.get("title", "YouTube Video")
    author = data.get("author_name", "")
    author_url = data.get("author_url", "")
    summary = f"YouTube Video / Short\nশিরোনাম: {title}\nচ্যানেল: {author}\nচ্যানেল লিংক: {author_url}\nভিডিও URL: {url}"
    return {
        "rank": rank,
        "url": url,
        "domain": domain,
        "ok": True,
        "source": "YouTube oEmbed",
        "title": title,
        "meta_description": f"Channel: {author}",
        "h1": [title],
        "h2": [],
        "h3": [],
        "word_count": len(summary.split()),
        "internal_links": 0,
        "external_links": 1,
        "full_content": summary,
    }

async def _fetch_single_url(client: httpx.AsyncClient, url: str, rank: int) -> Dict[str, Any]:
    url = _unwrap_google_url(url)`n    domain = urlparse(url).netloc.lower()
    last_error = "কনটেন্ট লোড করা যায়নি"

    # Tier 1: Wikipedia Official API (prevents HTTP 429)
    try:
        wiki_res = await _fetch_via_wikipedia_api(client, url, domain, rank)
        if wiki_res and wiki_res["word_count"] >= 50:
            return wiki_res
    except Exception:
        pass

    # Tier 2: Direct HTML Fetch
    try:
        resp = await client.get(url, follow_redirects=True)
        if resp.status_code < 400:
            direct_res = _parse_html_content(resp.text, url, domain, rank, "Direct HTML")
            if direct_res["word_count"] >= 80:
                return direct_res
            last_error = "JS-রেন্ডার করা পেজ"
        else:
            last_error = f"HTTP {resp.status_code}"
    except Exception as e:
        last_error = str(e)[:140]

    # Tier 3: Headless JS Reader Fallback (Khan Academy, Reddit, Cloudflare/429 sites)
    try:
        jina_res = await _fetch_via_jina_reader(client, url, domain, rank)
        if jina_res and jina_res["word_count"] >= 20:
            return jina_res
    except Exception as e:
        last_error = f"{last_error} | Reader: {str(e)[:100]}"

    return {"rank": rank, "url": url, "domain": domain, "ok": False, "error": last_error}

@router.post("/fetch-top-content")
async def fetch_top_content(payload: FetchContentPayload, _: dict = Depends(verify_admin)):
    clean_urls = []
    seen = set()
    for u in payload.urls:
        u = _unwrap_google_url(u)
        if u.startswith(("http://", "https://")) and u not in seen:
            seen.add(u)
            clean_urls.append(u)
        if len(clean_urls) >= 10:
            break

    if not clean_urls:
        raise HTTPException(status_code=400, detail="অন্তত একটি সঠিক http/https URL দিন।")

    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "bn-BD,bn;q=0.9,en-US;q=0.8,en;q=0.7",
    }
    async with httpx.AsyncClient(timeout=20.0, headers=headers) as client:
        tasks = [_fetch_single_url(client, u, i + 1) for i, u in enumerate(clean_urls)]
        articles = await asyncio.gather(*tasks)

    return {"count": len(articles), "articles": articles}

