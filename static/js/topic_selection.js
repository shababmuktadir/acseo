import { requireAdminSession, apiFetch } from "/static/js/auth.js";

let SCHEMA = [];
let PROJECTS = [];
let CURRENT_PROJECT_ID = null;
let CURRENT_STEP = 1;
let PROJECT_DATA = { project: null, steps: {}, report: null };
let CURRENT_SCORES = { c1: 0, c2: 0, c3: 0, c4: 0, c5: 0 };

function closeAllDropdowns(except = null) {
    document.querySelectorAll(".custom-dd.open").forEach((dd) => {
        if (dd !== except) dd.classList.remove("open");
    });
}

document.addEventListener("click", (e) => {
    if (!e.target.closest(".custom-dd")) closeAllDropdowns();
});

function createCustomDropdown({ options, value = "", placeholder = "— Select Option —", fieldName = null, onChange = null }) {
    const wrap = document.createElement("div");
    wrap.className = "custom-dd";

    const hidden = document.createElement("input");
    hidden.type = "hidden";
    if (fieldName) hidden.dataset.field = fieldName;
    hidden.value = value;
    wrap.appendChild(hidden);

    const normalized = options.map((o) => (typeof o === "string" ? { value: o, label: o } : o));
    const currentObj = normalized.find((o) => o.value === value);

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "custom-dd-trigger";

    const labelSpan = document.createElement("span");
    labelSpan.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
    if (currentObj) {
        labelSpan.textContent = currentObj.label;
    } else {
        labelSpan.className = "dd-placeholder";
        labelSpan.textContent = placeholder;
    }

    const arrow = document.createElement("span");
    arrow.className = "custom-dd-arrow";
    arrow.textContent = "▼";

    trigger.appendChild(labelSpan);
    trigger.appendChild(arrow);
    wrap.appendChild(trigger);

    const menu = document.createElement("div");
    menu.className = "custom-dd-menu";

    normalized.forEach((opt) => {
        const item = document.createElement("div");
        item.className = `custom-dd-item ${opt.value === value ? "selected" : ""}`;
        item.textContent = opt.label;
        item.onclick = (e) => {
            e.stopPropagation();
            hidden.value = opt.value;
            labelSpan.className = "";
            labelSpan.textContent = opt.label;
            menu.querySelectorAll(".custom-dd-item").forEach((el) => el.classList.remove("selected"));
            item.classList.add("selected");
            wrap.classList.remove("open");
            if (onChange) onChange(opt.value);
        };
        menu.appendChild(item);
    });

    wrap.appendChild(menu);

    trigger.onclick = (e) => {
        e.stopPropagation();
        const isOpen = wrap.classList.contains("open");
        closeAllDropdowns(wrap);
        wrap.classList.toggle("open", !isOpen);
    };

    return wrap;
}

async function boot() {
    await requireAdminSession();
    const sRes = await apiFetch("/api/topic-selection/schema");
    const sJson = await sRes.json();
    SCHEMA = sJson.steps;

    await loadProjects();
    bindGlobalEvents();
}

async function loadProjects() {
    const res = await apiFetch("/api/topic-selection/projects");
    const data = await res.json();
    PROJECTS = data.projects || [];

    const host = document.getElementById("projectSelectWrap");
    host.innerHTML = "";

    if (PROJECTS.length === 0) {
        host.appendChild(createCustomDropdown({ options: [], placeholder: "— No Topic Project Yet —" }));
        document.getElementById("newProjectModal").classList.add("open");
        return;
    }

    if (!CURRENT_PROJECT_ID || !PROJECTS.some((p) => p.id === CURRENT_PROJECT_ID)) {
        CURRENT_PROJECT_ID = PROJECTS[0].id;
    }

    const dd = createCustomDropdown({
        options: PROJECTS.map((p) => ({ value: p.id, label: `[${p.total_score}/100] ${p.title}` })),
        value: CURRENT_PROJECT_ID,
        placeholder: "— Select Topic Project —",
        onChange: async (val) => {
            CURRENT_PROJECT_ID = val;
            if (CURRENT_PROJECT_ID) await loadProjectDetail(CURRENT_PROJECT_ID);
        },
    });
    host.appendChild(dd);

    await loadProjectDetail(CURRENT_PROJECT_ID);
}

async function loadProjectDetail(projectId) {
    const res = await apiFetch(`/api/topic-selection/projects/${projectId}`);
    PROJECT_DATA = await res.json();
    updateOverallBar();
    renderTabs();
    renderStep(CURRENT_STEP);
}

function updateOverallBar() {
    const r = PROJECT_DATA.report;
    if (!r) return;
    document.getElementById("overallScoreVal").textContent = `${r.total_score} / 100`;
    document.getElementById("overallRatingVal").textContent = r.rating;
    document.getElementById("overallDecisionVal").textContent = `${r.decision} (${r.workflow_status})`;
}

function renderTabs() {
    const wrap = document.getElementById("stepTabs");
    wrap.innerHTML = "";
    SCHEMA.forEach((s) => {
        const saved = PROJECT_DATA.steps[String(s.step)] || PROJECT_DATA.steps[s.step];
        const score = saved ? saved.step_score : 0;
        const btn = document.createElement("button");
        btn.className = `step-tab ${s.step === CURRENT_STEP ? "active" : ""}`;
        btn.innerHTML = `<div style="font-size:10px;opacity:0.75;">STEP ${s.code} [${score}/10]</div><div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${s.title}</div>`;
        btn.onclick = () => {
            CURRENT_STEP = s.step;
            renderTabs();
            renderStep(CURRENT_STEP);
        };
        wrap.appendChild(btn);
    });
}

function renderStep(stepNum) {
    const schema = SCHEMA.find((x) => x.step === stepNum);
    if (!schema) return;

    const saved = PROJECT_DATA.steps[String(stepNum)] || PROJECT_DATA.steps[stepNum] || {};
    const formData = { ...(saved.form_data || {}) };
    CURRENT_SCORES = { c1: 0, c2: 0, c3: 0, c4: 0, c5: 0, ...(saved.scores || {}) };

    if (stepNum === 10 && PROJECT_DATA.report) {
        for (let i = 1; i <= 10; i++) {
            const st = PROJECT_DATA.steps[String(i)] || PROJECT_DATA.steps[i];
            const key = `step_${String(i).padStart(2, "0")}_score`;
            formData[key] = st ? st.step_score : 0;
        }
        formData["total_score"] = PROJECT_DATA.report.total_score;
        formData["final_rating"] = `${PROJECT_DATA.report.rating} — ${PROJECT_DATA.report.decision}`;
    }

    document.getElementById("stepCodeLabel").textContent = `STEP ${schema.code} // ${schema.title.toUpperCase()}`;
    document.getElementById("stepFormTitle").textContent = schema.form_name;
    document.getElementById("stepPurpose").textContent = schema.purpose;

    const toolsWrap = document.getElementById("pinnedToolsList");
    toolsWrap.innerHTML = schema.tools
        .map(
            (t) => `<a href="${t.url}" target="_blank" rel="noopener noreferrer" class="tool-link">
                        <span>${t.name}</span><span>↗</span>
                    </a>`
        )
        .join("");

    const instWrap = document.getElementById("pinnedInstructionsList");
    instWrap.innerHTML = schema.instructions.map((ins) => `<li>${ins}</li>`).join("");

    const formWrap = document.getElementById("dynamicFormContainer");
    formWrap.innerHTML = "";

    schema.fields.forEach((fld) => {
        const box = document.createElement("div");
        if (fld.type === "textarea" || fld.type === "cards") box.className = "field-full";

        const label = document.createElement("label");
        label.style.cssText = "display:block;font-size:11px;color:#b5b5b5;margin-bottom:5px;text-transform:uppercase;";
        label.textContent = fld.label;
        box.appendChild(label);

        const val = formData[fld.name] ?? "";

        if (fld.type === "cards") {
            const hidden = document.createElement("input");
            hidden.type = "hidden";
            hidden.dataset.field = fld.name;
            hidden.value = val;
            box.appendChild(hidden);

            const cards = document.createElement("div");
            cards.className = "option-cards";
            fld.options.forEach((opt) => {
                const c = document.createElement("div");
                c.className = `option-card ${val === opt ? "selected" : ""}`;
                c.textContent = opt;
                c.onclick = () => {
                    hidden.value = opt;
                    cards.querySelectorAll(".option-card").forEach((el) => el.classList.remove("selected"));
                    c.classList.add("selected");
                };
                cards.appendChild(c);
            });
            box.appendChild(cards);
        } else if (fld.type === "select") {
            box.appendChild(
                createCustomDropdown({
                    options: fld.options,
                    value: val,
                    placeholder: "— Select Option —",
                    fieldName: fld.name,
                })
            );
        } else if (fld.type === "textarea") {
            const ta = document.createElement("textarea");
            ta.className = "sharp-textarea";
            ta.rows = 3;
            ta.dataset.field = fld.name;
            ta.placeholder = fld.hint || "";
            ta.value = val;
            box.appendChild(ta);
        } else {
            const inp = document.createElement("input");
            inp.type = fld.type || "text";
            inp.className = "sharp-input";
            inp.dataset.field = fld.name;
            inp.placeholder = fld.hint || "";
            inp.value = val;
            if (fld.readonly) inp.readOnly = true;
            box.appendChild(inp);
        }

        formWrap.appendChild(box);
    });

    renderScoringMatrix(schema);
}

function renderScoringMatrix(schema) {
    const wrap = document.getElementById("scoringContainer");
    wrap.innerHTML = "";
    schema.scoring_criteria.forEach((cr) => {
        const row = document.createElement("div");
        row.style.cssText = "display:flex;justify-content:space-between;align-items:center;border:1px solid #222;padding:8px 10px;background:#000;";
        row.innerHTML = `<span style="font-size:12px;">${cr.label}</span>`;

        const btns = document.createElement("div");
        btns.className = "option-cards";
        [0, 1, 2].forEach((scoreVal) => {
            const b = document.createElement("div");
            b.className = `option-card ${Number(CURRENT_SCORES[cr.key]) === scoreVal ? "selected" : ""}`;
            b.style.padding = "4px 12px";
            b.textContent = String(scoreVal);
            b.onclick = () => {
                CURRENT_SCORES[cr.key] = scoreVal;
                renderScoringMatrix(schema);
            };
            btns.appendChild(b);
        });
        row.appendChild(btns);
        wrap.appendChild(row);
    });

    const stepSum = Object.values(CURRENT_SCORES).reduce((a, b) => a + Number(b || 0), 0);
    document.getElementById("currentStepScoreVal").textContent = `${stepSum} / 10`;
}

function collectFormData() {
    const data = {};
    document.querySelectorAll("[data-field]").forEach((el) => {
        data[el.dataset.field] = el.value;
    });
    return data;
}

async function saveCurrentStep(autoScore = false) {
    if (!CURRENT_PROJECT_ID) return;
    const btn = autoScore ? document.getElementById("autoScoreBtn") : document.getElementById("saveStepBtn");
    const orig = btn.textContent;
    btn.textContent = "PROCESSING...";
    btn.disabled = true;

    try {
        const payload = {
            form_data: collectFormData(),
            scores: CURRENT_SCORES,
            auto_score: autoScore,
        };
        const res = await apiFetch(`/api/topic-selection/projects/${CURRENT_PROJECT_ID}/steps/${CURRENT_STEP}`, {
            method: "POST",
            body: JSON.stringify(payload),
        });
        const out = await res.json();
        document.getElementById("engineDiagnostic").textContent =
            `Saved! Step ${CURRENT_STEP}: ${out.step_score}/10 | Completeness: ${out.evaluation.completeness_pct}% | Missing: ${out.evaluation.missing_count}`;

        await loadProjectDetail(CURRENT_PROJECT_ID);
    } finally {
        btn.textContent = orig;
        btn.disabled = false;
    }
}

function renderReportModal() {
    const r = PROJECT_DATA.report;
    if (!r) return;
    const rowsHtml = r.step_breakdown
        .map(
            (s) => `<tr>
                <td style="padding:8px;border:1px solid #2b2b2b;">STEP ${s.code}</td>
                <td style="padding:8px;border:1px solid #2b2b2b;">${s.title}</td>
                <td style="padding:8px;border:1px solid #2b2b2b;">${s.score} / 10</td>
                <td style="padding:8px;border:1px solid #2b2b2b;">${s.status}</td>
            </tr>`
        )
        .join("");

    document.getElementById("reportContent").innerHTML = `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-bottom:16px;">
            <div class="sketch-box" style="padding:12px;"><div style="font-size:11px;color:#888;">TOPIC</div><strong>${r.project_title}</strong></div>
            <div class="sketch-box" style="padding:12px;"><div style="font-size:11px;color:#888;">TOTAL SCORE</div><strong>${r.total_score} / 100</strong></div>
            <div class="sketch-box" style="padding:12px;"><div style="font-size:11px;color:#888;">RATING & DECISION</div><strong>${r.rating} — ${r.decision}</strong></div>
            <div class="sketch-box" style="padding:12px;"><div style="font-size:11px;color:#888;">WORKFLOW STATUS</div><strong>${r.workflow_status} → ${r.next_step}</strong></div>
        </div>
        <table style="width:100%;border-collapse:collapse;margin-bottom:16px;font-size:12px;">
            <thead>
                <tr style="background:#111;">
                    <th style="padding:8px;border:1px solid #2b2b2b;text-align:left;">STEP</th>
                    <th style="padding:8px;border:1px solid #2b2b2b;text-align:left;">MODULE</th>
                    <th style="padding:8px;border:1px solid #2b2b2b;text-align:left;">SCORE</th>
                    <th style="padding:8px;border:1px solid #2b2b2b;text-align:left;">STATUS</th>
                </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
        </table>
        ${r.missing_steps.length ? `<div style="border:1px solid #555;padding:10px;font-size:12px;"><strong>Pending / Zero-Score Steps:</strong> ${r.missing_steps.join(", ")}</div>` : ""}
    `;
    document.getElementById("reportModal").classList.add("open");
}

function exportReportMarkdown() {
    const r = PROJECT_DATA.report;
    if (!r) return;
    const lines = [
        `# Final Topic Selection Report: ${r.project_title}`,
        `- **Website:** ${r.website_name}`,
        `- **Main Niche:** ${r.main_niche}`,
        `- **Primary Keyword:** ${r.primary_keyword}`,
        `- **Search Intent:** ${r.search_intent}`,
        `- **Total Score:** ${r.total_score}/100 (${r.rating})`,
        `- **Decision:** ${r.decision} | **Status:** ${r.workflow_status}`,
        `- **Next Step:** ${r.next_step}`,
        ``,
        `## Step-by-Step Score Breakdown`,
        `| Step | Module | Score | Status |`,
        `| :--- | :--- | :--- | :--- |`,
        ...r.step_breakdown.map((s) => `| ${s.code} | ${s.title} | ${s.score}/10 | ${s.status} |`),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${r.project_id}_topic_report.md`;
    a.click();
}

function bindGlobalEvents() {
    document.getElementById("saveStepBtn").onclick = () => saveCurrentStep(false);
    document.getElementById("autoScoreBtn").onclick = () => saveCurrentStep(true);

    document.getElementById("newProjectBtn").onclick = () => document.getElementById("newProjectModal").classList.add("open");
    document.getElementById("cancelNewProjBtn").onclick = () => document.getElementById("newProjectModal").classList.remove("open");
    document.getElementById("confirmNewProjBtn").onclick = async () => {
        const title = document.getElementById("npTitle").value.trim();
        if (!title) return;
        const res = await apiFetch("/api/topic-selection/projects", {
            method: "POST",
            body: JSON.stringify({
                title,
                website_name: document.getElementById("npWebsite").value.trim(),
                main_niche: document.getElementById("npNiche").value.trim(),
            }),
        });
        const created = await res.json();
        CURRENT_PROJECT_ID = created.id;
        document.getElementById("npTitle").value = "";
        document.getElementById("newProjectModal").classList.remove("open");
        await loadProjects();
    };

    document.getElementById("openReportBtn").onclick = renderReportModal;
    document.getElementById("closeReportBtn").onclick = () => document.getElementById("reportModal").classList.remove("open");
    document.getElementById("downloadReportMdBtn").onclick = exportReportMarkdown;
}

boot();
