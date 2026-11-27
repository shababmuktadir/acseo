import sqlite3
from pathlib import Path
from typing import Any, List, Dict
import httpx
from app.config import settings

LOCAL_DB_PATH = Path("acseo_local.db")

def _init_local_sqlite():
    conn = sqlite3.connect(LOCAL_DB_PATH)
    conn.row_factory = sqlite3.Row
    sql_path = Path("migrations/0001_init.sql")
    if sql_path.exists():
        conn.executescript(sql_path.read_text(encoding="utf-8"))
    conn.commit()
    return conn

async def db_query(sql: str, params: List[Any] | None = None) -> List[Dict[str, Any]]:
    params = params or []
    if settings.use_d1:
        url = (
            f"https://api.cloudflare.com/client/v4/accounts/"
            f"{settings.CF_ACCOUNT_ID}/d1/database/{settings.CF_D1_DATABASE_ID}/query"
        )
        headers = {
            "Authorization": f"Bearer {settings.CF_API_TOKEN}",
            "Content-Type": "application/json",
        }
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(url, headers=headers, json={"sql": sql, "params": params})
        data = resp.json()
        if resp.status_code != 200 or not data.get("success"):
            raise RuntimeError(f"Cloudflare D1 Error: {data}")
        results = data.get("result", [])
        if not results:
            return []
        return results[0].get("results", [])

    conn = _init_local_sqlite()
    try:
        cur = conn.cursor()
        cur.execute(sql, params)
        if sql.strip().upper().startswith("SELECT"):
            rows = [dict(r) for r in cur.fetchall()]
        else:
            conn.commit()
            rows = []
        return rows
    finally:
        conn.close()
