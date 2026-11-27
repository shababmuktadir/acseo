import json
import uuid
from datetime import datetime, timezone
from typing import Dict, Any
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.auth import verify_admin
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
    main_niche: str = ""

class StepSavePayload(BaseModel):
    form_data: Dict[str, Any]
    scores: Dict[str, int] | None = None
    auto_score: bool = False

def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()

@router.get("/schema")
async def get_schema(_: dict = Depends(verify_admin)):
    return {"steps": STEPS_SCHEMA}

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
           (id, title, website_name, main_niche, status, total_score, rating, decision, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'Draft', 0, 'Very Poor', 'Reject', ?, ?)""",
        [pid, payload.title.strip(), payload.website_name.strip(), payload.main_niche.strip(), now, now],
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
