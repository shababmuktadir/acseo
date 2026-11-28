from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, RedirectResponse, FileResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel

from app.config import settings
from app.tools.registry import TOOLS_REGISTRY
from app.tools.topic_selection.router import router as topic_selection_router
from app.tools.keyword_research.router import router as keyword_research_router
from app.settings_router import router as settings_router

app = FastAPI(title="ABSEO — Keyword Research & SEO Engine", docs_url=None, redoc_url=None)
app.mount("/static", StaticFiles(directory="static"), name="static")
templates = Jinja2Templates(directory="templates")

app.include_router(keyword_research_router)
app.include_router(topic_selection_router)
app.include_router(settings_router)

class EmailGateCheck(BaseModel):
    email: str

@app.get("/favicon.ico", include_in_schema=False)
async def favicon():
    return FileResponse("static/favicon.svg", media_type="image/svg+xml")

@app.get("/api/health")
async def health():
    return {"status": "ok", "storage": "cloudflare_worker_d1" if settings.use_worker else "local_sqlite"}

@app.get("/api/auth/public-config")
async def firebase_public_config():
    return {
        "apiKey": settings.FIREBASE_API_KEY,
        "authDomain": settings.FIREBASE_AUTH_DOMAIN,
        "projectId": settings.FIREBASE_PROJECT_ID,
    }

@app.post("/api/auth/check-email")
async def check_email_gate(payload: EmailGateCheck):
    allowed = payload.email.strip().lower() == settings.ADMIN_EMAIL and bool(settings.ADMIN_EMAIL)
    return {"allowed": allowed}

@app.api_route("/", methods=["GET", "HEAD"], response_class=HTMLResponse)
async def root():
    return RedirectResponse(url="/tools/keyword-research")

@app.get("/login", response_class=HTMLResponse)
async def login_page(request: Request):
    return templates.TemplateResponse(request=request, name="login.html")

@app.get("/tools/keyword-research", response_class=HTMLResponse)
async def keyword_research_page(request: Request):
    return templates.TemplateResponse(
        request=request,
        name="tools/keyword_research.html",
        context={"tools": TOOLS_REGISTRY, "active_slug": "keyword-research"},
    )

@app.get("/tools/topic-selection", response_class=HTMLResponse)
async def topic_selection_page(request: Request):
    return templates.TemplateResponse(
        request=request,
        name="tools/topic_selection.html",
        context={"tools": TOOLS_REGISTRY, "active_slug": "topic-selection"},
    )

@app.get("/settings", response_class=HTMLResponse)
async def settings_page(request: Request):
    return templates.TemplateResponse(
        request=request,
        name="settings.html",
        context={"tools": TOOLS_REGISTRY, "active_slug": "settings"},
    )
