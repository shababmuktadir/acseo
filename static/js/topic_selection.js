function unwrapGoogleUrl(rawUrl) {
    let u = (rawUrl || "").trim();
    for (let i = 0; i < 3; i++) {
        try {
            const parsed = new URL(u);
            if (parsed.hostname.includes("google.") && parsed.pathname.includes("/sorry/")) {
                const cont = parsed.searchParams.get("continue");
                if (cont && cont.startsWith("http")) { u = cont; continue; }
            }
            if (parsed.hostname.includes("google.") && parsed.pathname === "/url") {
                const target = parsed.searchParams.get("q") || parsed.searchParams.get("url");
                if (target && target.startsWith("http")) { u = target; continue; }
            }
        } catch {}
        break;
    }
    return u;
}
import { requireAdminSession, apiFetch } from "/static/js/auth.js";

const COUNTRIES = [
    { code: "BD", name: "Bangladesh" }, { code: "US", name: "United States" },
    { code: "GB", name: "United Kingdom" }, { code: "FR", name: "France" },
    { code: "IT", name: "Italy" }, { code: "CA", name: "Canada" },
    { code: "AU", name: "Australia" }, { code: "DE", name: "Germany" },
    { code: "IN", name: "India" }, { code: "ES", name: "Spain" },
    { code: "NL", name: "Netherlands" }, { code: "SE", name: "Sweden" },
    { code: "CH", name: "Switzerland" }, { code: "JP", name: "Japan" },
    { code: "KR", name: "South Korea" }, { code: "SG", name: "Singapore" },
    { code: "AE", name: "United Arab Emirates" }, { code: "SA", name: "Saudi Arabia" },
    { code: "MY", name: "Malaysia" }, { code: "PK", name: "Pakistan" },
    { code: "ID", name: "Indonesia" }, { code: "PH", name: "Philippines" },
    { code: "BR", name: "Brazil" }, { code: "MX", name: "Mexico" },
    { code: "NZ", name: "New Zealand" }, { code: "IE", name: "Ireland" },
    { code: "PL", name: "Poland" }, { code: "PT", name: "Portugal" },
    { code: "BE", name: "Belgium" }, { code: "AT", name: "Austria" },
    { code: "NO", name: "Norway" }, { code: "DK", name: "Denmark" },
    { code: "FI", name: "Finland" }, { code: "TR", name: "Turkey" },
    { code: "ZA", name: "South Africa" }, { code: "EG", name: "Egypt" },
    { code: "NG", name: "Nigeria" }, { code: "GLOBAL", name: "Global / Worldwide" },
];

let SCHEMA = [];
let PSE_CX = "";
let HAS_SERPAPI = false;
let HAS_SERPER = false;
let ACTIVE_SEARCH_ENGINE = "serpapi";
let PROJECTS = [];
let CURRENT_PROJECT_ID = null;
let CURRENT_STEP = 1;
let PROJECT_DATA = { project: null, steps: {}, report: null };
let CURRENT_SCORES = { c1: 0, c2: 0, c3: 0, c4: 0, c5: 0 };
let FETCHED_ARTICLES = [];
let ACTIVE_ARTICLE_IDX = 0;
let READER_MODE = 'clean';
let SERP_COUNTRY_CODE = "";
let LAST_SERP_URLS = [];

function todayISO() {
    return new Date().toISOString().slice(0, 10);
}

function closeAllDropdowns(except = null) {
    document.querySelectorAll(".custom-dd.open").forEach((dd) => {
        if (dd !== except) dd.classList.remove("open");
    });
}

document.addEventListener("click", (e) => {
    if (!e.target.closest(".custom-dd")) closeAllDropdowns();
});

function createCustomDropdown({ options, value = "", placeholder = "— Select Option —", fieldName = null, searchable = false, onChange = null }) {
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
    } else if (value) {
        labelSpan.textContent = value;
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

    let searchInput = null;
    if (searchable) {
        const sw = document.createElement("div");
        sw.className = "custom-dd-search-wrap";
        searchInput = document.createElement("input");
        searchInput.type = "text";
        searchInput.className = "custom-dd-search";
        searchInput.placeholder = "Search...";
        searchInput.onclick = (e) => e.stopPropagation();
        sw.appendChild(searchInput);
        menu.appendChild(sw);
    }

    const listBox = document.createElement("div");
    menu.appendChild(listBox);

    function renderItems(filterText = "") {
        listBox.innerHTML = "";
        const q = filterText.trim().toLowerCase();
        const filtered = q ? normalized.filter((o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q)) : normalized;

        if (filtered.length === 0) {
            const empty = document.createElement("div");
            empty.style.cssText = "padding:8px 11px;color:#666;font-size:12px;";
            empty.textContent = "No match found";
            listBox.appendChild(empty);
            return;
        }

        filtered.forEach((opt) => {
            const item = document.createElement("div");
            item.className = `custom-dd-item ${opt.value === hidden.value ? "selected" : ""}`;
            item.textContent = opt.label;
            item.onclick = (e) => {
                e.stopPropagation();
                hidden.value = opt.value;
                labelSpan.className = "";
                labelSpan.textContent = opt.label;
                wrap.classList.remove("open");
                if (onChange) onChange(opt.value, opt);
            };
            listBox.appendChild(item);
        });
    }

    renderItems();
    if (searchInput) searchInput.addEventListener("input", () => renderItems(searchInput.value));

    wrap.appendChild(menu);

    trigger.onclick = (e) => {
        e.stopPropagation();
        const isOpen = wrap.classList.contains("open");
        closeAllDropdowns(wrap);
        wrap.classList.toggle("open", !isOpen);
        if (!isOpen && searchInput) {
            searchInput.value = "";
            renderItems();
            setTimeout(() => searchInput.focus(), 20);
        }
    };

    return wrap;
}

function initSearchEngines() {
    const statusBox = document.getElementById("serpEngineStatus");
    if (HAS_SERPAPI) {
        statusBox.innerHTML = `<strong>ACTIVE:</strong> <strong>SerpApi (গুগল)</strong> সক্রিয় — রিয়েল টপ ১০ রেজাল্ট + People Also Ask + Related Searches।`;
    } else if (HAS_SERPER) {
        statusBox.innerHTML = `<strong>ACTIVE:</strong> Serper Google SERP connected.`;
    } else {
        statusBox.innerHTML = `<strong>ACTIVE:</strong> Free Live Web Search. <em>Tip:</em> Add <code>SERPAPI_API_KEY</code> in <code>.env</code> for official SerpApi Google SERP &amp; PAA.`;
    }

    const notice = document.getElementById("pseNotice");
    if (!PSE_CX) {
        notice.style.display = "block";
        notice.innerHTML = `<code>GOOGLE_CSE_CX</code> not set in <code>.env</code>.`;
        return;
    }
    const script = document.createElement("script");
    script.async = true;
    script.src = `https://cse.google.com/cse.js?cx=${encodeURIComponent(PSE_CX)}`;
    document.head.appendChild(script);
}

function switchSearchEngine(engine) {
    ACTIVE_SEARCH_ENGINE = engine;
    document.querySelectorAll("#searchEngineSelector .option-card").forEach((c) => {
        c.classList.toggle("selected", c.dataset.engine === engine);
    });
    document.getElementById("serpApiPanel").style.display = engine === "serpapi" ? "block" : "none";
    document.getElementById("googlePsePanel").style.display = engine === "google_pse" ? "block" : "none";
}

function switchMode(mode) {
    document.querySelectorAll(".mode-tab").forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
    document.getElementById("view-workflow").style.display = mode === "workflow" ? "block" : "none";
    document.getElementById("view-serp").style.display = mode === "serp" ? "block" : "none";
    document.getElementById("view-reader").style.display = mode === "reader" ? "block" : "none";

    const wfBtn = document.getElementById("toggleWorkflowPanelBtn");
    const sqBtn = document.getElementById("toggleSerpQueueBtn");
    if (wfBtn) wfBtn.style.display = mode === "workflow" ? "inline-block" : "none";
    if (sqBtn) sqBtn.style.display = mode === "serp" ? "inline-block" : "none";
}

async function boot() {
    await requireAdminSession();
    const sRes = await apiFetch("/api/topic-selection/schema");
    const sJson = await sRes.json();
    SCHEMA = sJson.steps;
    PSE_CX = sJson.pse_cx || "";
    HAS_SERPAPI = Boolean(sJson.has_serpapi);
    HAS_SERPER = Boolean(sJson.has_serper);

    initSearchEngines();

    document.getElementById("serpCountryWrap").appendChild(
        createCustomDropdown({
            options: COUNTRIES.map((c) => ({ value: c.code, label: `${c.name} (${c.code})` })),
            value: "",
            placeholder: "দেশ ফিল্টার",
            searchable: true,
            onChange: (val) => {
                SERP_COUNTRY_CODE = val === "GLOBAL" ? "" : val;
            },
        })
    );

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
        host.appendChild(createCustomDropdown({ options: [], placeholder: "— এখনো কোনো টপিক নেই —" }));
        document.getElementById("newProjectModal").classList.add("open");
        return;
    }

    if (!CURRENT_PROJECT_ID || !PROJECTS.some((p) => p.id === CURRENT_PROJECT_ID)) {
        CURRENT_PROJECT_ID = PROJECTS[0].id;
    }

    host.appendChild(
        createCustomDropdown({
            options: PROJECTS.map((p) => ({ value: p.id, label: `[${p.total_score}/100] ${p.title}` })),
            value: CURRENT_PROJECT_ID,
            placeholder: "— প্রজেক্ট নির্বাচন করুন —",
            searchable: true,
            onChange: async (val) => {
                CURRENT_PROJECT_ID = val;
                if (CURRENT_PROJECT_ID) await loadProjectDetail(CURRENT_PROJECT_ID);
            },
        })
    );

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

function applyAutoDefaults(stepNum, formData) {
    const proj = PROJECT_DATA.project || {};
    const pid = proj.id || "TS-NEW";
    const sCode = String(stepNum).padStart(2, "0");
    const today = todayISO();

    if (!formData.research_id) formData.research_id = `${pid}-S${sCode}`;
    if (!formData.problem_id) formData.problem_id = `${pid}-PROB`;
    if (!formData.topic_id) formData.topic_id = `${pid}-TOP`;
    if (!formData.final_research_id) formData.final_research_id = `${pid}-FINAL`;

    if (!formData.research_date) formData.research_date = today;
    if (stepNum === 10 && !formData.approval_date) formData.approval_date = today;

    if (!formData.website_name && proj.website_name) formData.website_name = proj.website_name;
    if (!formData.website_url && proj.website_url) formData.website_url = proj.website_url;
    if (!formData.main_niche && proj.main_niche) formData.main_niche = proj.main_niche;
    if (!formData.parent_niche && proj.main_niche) formData.parent_niche = proj.main_niche;
    if (!formData.topic_title && proj.title) formData.topic_title = proj.title;
    if (!formData.final_topic_title && proj.title) formData.final_topic_title = proj.title;

    const s1 = (PROJECT_DATA.steps["1"] || PROJECT_DATA.steps[1] || {}).form_data || {};
    const s4 = (PROJECT_DATA.steps["4"] || PROJECT_DATA.steps[4] || {}).form_data || {};
    const s5 = (PROJECT_DATA.steps["5"] || PROJECT_DATA.steps[5] || {}).form_data || {};
    if (!formData.target_country && s1.target_country) formData.target_country = s1.target_country;
    if (!formData.search_country && s1.target_country) formData.search_country = s1.target_country;
    if (!formData.primary_keyword && (s5.primary_keyword || s4.primary_seed_keyword)) {
        formData.primary_keyword = s5.primary_keyword || s4.primary_seed_keyword;
    }

    return formData;
}

function renderStep(stepNum) {
    const schema = SCHEMA.find((x) => x.step === stepNum);
    if (!schema) return;

    const saved = PROJECT_DATA.steps[String(stepNum)] || PROJECT_DATA.steps[stepNum] || {};
    const formData = applyAutoDefaults(stepNum, { ...(saved.form_data || {}) });
    CURRENT_SCORES = { c1: 0, c2: 0, c3: 0, c4: 0, c5: 0, ...(saved.scores || {}) };

    if (stepNum === 10 && PROJECT_DATA.report) {
        for (let i = 1; i <= 10; i++) {
            const st = PROJECT_DATA.steps[String(i)] || PROJECT_DATA.steps[i];
            formData[`step_${String(i).padStart(2, "0")}_score`] = st ? st.step_score : 0;
        }
        formData["total_score"] = PROJECT_DATA.report.total_score;
        formData["final_rating"] = `${PROJECT_DATA.report.rating} — ${PROJECT_DATA.report.decision}`;
    }

    document.getElementById("stepCodeLabel").textContent = `STEP ${schema.code} // ${schema.title.toUpperCase()}`;
    document.getElementById("stepFormTitle").textContent = schema.form_name;
    document.getElementById("stepPurpose").textContent = schema.purpose;

    document.getElementById("pinnedToolsList").innerHTML = schema.tools
        .map((t) => `<a href="${t.url}" target="_blank" rel="noopener noreferrer" class="tool-link"><span>${t.name}</span><span>↗</span></a>`)
        .join("");
    document.getElementById("pinnedInstructionsList").innerHTML = schema.instructions.map((ins) => `<li>${ins}</li>`).join("");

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
        } else if (fld.type === "country") {
            box.appendChild(
                createCustomDropdown({
                    options: COUNTRIES.map((c) => ({ value: c.name, label: `${c.name} (${c.code})` })),
                    value: val,
                    placeholder: "— দেশ খুঁজুন ও নির্বাচন করুন —",
                    fieldName: fld.name,
                    searchable: true,
                })
            );
        } else if (fld.type === "select") {
            box.appendChild(createCustomDropdown({ options: fld.options, value: val, placeholder: "— অপশন নির্বাচন করুন —", fieldName: fld.name }));
        } else if (fld.type === "textarea") {
            const ta = document.createElement("textarea");
            ta.className = "sharp-textarea";
            ta.rows = 4;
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
        const res = await apiFetch(`/api/topic-selection/projects/${CURRENT_PROJECT_ID}/steps/${CURRENT_STEP}`, {
            method: "POST",
            body: JSON.stringify({ form_data: collectFormData(), scores: CURRENT_SCORES, auto_score: autoScore }),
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

/* --- DUAL SEARCH + IN-SITE CONTENT READER --- */
async function readUrlsInsideSite(urls) {
    if (!urls.length) return;
    const status = document.getElementById("fetchStatusMsg");
    status.textContent = `Loading full content for ${urls.length} site(s)...`;

    const res = await apiFetch("/api/topic-selection/fetch-top-content", {
        method: "POST",
        body: JSON.stringify({ urls }),
    });
    const data = await res.json();
    FETCHED_ARTICLES = data.articles || [];
    ACTIVE_ARTICLE_IDX = 0;
    document.getElementById("readerCountBadge").textContent = `[${FETCHED_ARTICLES.length}]`;
    status.textContent = "";
    renderReaderTab();
    switchMode("reader");
}

function renderQuickCapturedList(urls) {
    const host = document.getElementById("quickCapturedList");
    host.innerHTML = "";
    urls.forEach((u, i) => {
        let domain = u;
        try { domain = new URL(u).hostname; } catch {}
        const row = document.createElement("div");
        row.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:6px;border:1px solid #222;padding:6px 8px;background:#050505;font-size:11px;";
        row.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">#${i + 1} ${domain}</span>`;
        const b = document.createElement("button");
        b.className = "sharp-btn";
        b.style.padding = "3px 8px";
        b.style.fontSize = "10px";
        b.textContent = "READ";
        b.onclick = () => readUrlsInsideSite([u]);
        row.appendChild(b);
        host.appendChild(row);
    });
}

async function runSerpSearch() {
    const q = document.getElementById("serpQueryInput").value.trim();
    if (!q) return;

    const btn = document.getElementById("serpSearchBtn");
    const wrap = document.getElementById("serpApiResultsWrap");
    btn.disabled = true;
    btn.textContent = "খোঁজা হচ্ছে...";
    wrap.innerHTML = `<div style="border:1px dashed #333;padding:14px;color:#888;">Searching live SERP for "${q}"...</div>`;

    try {
        const excludeDomains = document.getElementById("serpExcludeInput").value.split(",").map((s) => s.trim()).filter(Boolean);
        const res = await apiFetch("/api/topic-selection/live-serp-search", {
            method: "POST",
            body: JSON.stringify({ query: q, country_code: SERP_COUNTRY_CODE, exclude_domains: excludeDomains }),
        });
        const data = await res.json();
        if (!res.ok) {
            wrap.innerHTML = `<div style="border:1px solid #ff4d4d;padding:12px;color:#ff4d4d;">${data.detail || "Search failed"}</div>`;
            return;
        }

        const results = data.results || [];
        LAST_SERP_URLS = results.map((r) => r.link);
        document.getElementById("top10UrlsBox").value = LAST_SERP_URLS.join("\n");
        renderQuickCapturedList(LAST_SERP_URLS);
        document.getElementById("fetchStatusMsg").textContent = `Loaded ${results.length} results from ${data.engine}.`;

        wrap.innerHTML = "";

        if (data.paa && data.paa.length) {
            const paaBox = document.createElement("div");
            paaBox.style.cssText = "border:1px solid #333;padding:12px;margin-bottom:12px;background:#080808;";
            paaBox.innerHTML = `<div style="font-size:11px;color:#888;margin-bottom:6px;">PEOPLE ALSO ASK</div><ul style="margin:0;padding-left:18px;font-size:12px;color:#ddd;">${data.paa.map((p) => `<li>${p}</li>`).join("")}</ul>`;
            wrap.appendChild(paaBox);
        }

        results.forEach((r) => {
            const card = document.createElement("div");
            card.style.cssText = "border:1px solid #2b2b2b;padding:12px;margin-bottom:8px;background:#050505;";
            card.innerHTML = `
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:11px;color:#888;margin-bottom:5px;">
                    <span>RANK #${r.rank} // ${r.domain}</span>
                    <div style="display:flex;gap:6px;">
                        <button class="sharp-btn read-single-btn" style="padding:3px 9px;font-size:10px;">এখানেই পড়ুন</button>
                        <a href="${r.link}" target="_blank" rel="noopener noreferrer" class="sharp-btn" style="padding:3px 8px;font-size:10px;text-decoration:none;">লিংক ↗</a>
                    </div>
                </div>
                <div style="color:#fff;font-weight:700;font-size:14px;margin-bottom:4px;">${r.title}</div>
                <div style="font-size:12px;color:#bbb;">${r.snippet}</div>
            `;
            card.querySelector(".read-single-btn").onclick = () => readUrlsInsideSite([r.link]);
            wrap.appendChild(card);
        });
    } finally {
        btn.disabled = false;
        btn.textContent = "সার্চ করুন";
    }
}

function captureLinksFromActiveEngine() {
    if (ACTIVE_SEARCH_ENGINE === "google_pse") {
        const anchors = document.querySelectorAll("#googlePseResultsCol a.gs-title[href]");
        const urls = [];
        anchors.forEach((a) => {
            const href = unwrapGoogleUrl(a.getAttribute("data-ctorig") || a.href || "");
            if (href && href.startsWith("http") && !href.includes("google.com/sorry") && !href.includes("google.com/url") && !urls.includes(href)) {
                urls.push(href);
            }
        });
        const top10 = urls.slice(0, 10);
        document.getElementById("top10UrlsBox").value = top10.join("\n");
        renderQuickCapturedList(top10);
        document.getElementById("fetchStatusMsg").textContent = top10.length
            ? `Captured ${top10.length} links from Google 2-Col Search.`
            : "No Google PSE results found yet. Search in Google bar first.";
    } else if (LAST_SERP_URLS.length) {
        document.getElementById("top10UrlsBox").value = LAST_SERP_URLS.join("\n");
        renderQuickCapturedList(LAST_SERP_URLS);
    }
}

async function fetchTop10Content() {
    const raw = document.getElementById("top10UrlsBox").value;
    const urls = raw.split(/\r?\n/).map((u) => u.trim()).filter(Boolean).slice(0, 10);
    if (!urls.length) return;

    const btn = document.getElementById("fetchTop10Btn");
    btn.disabled = true;
    btn.textContent = "ফেচ হচ্ছে...";
    try {
        await readUrlsInsideSite(urls);
    } finally {
        btn.disabled = false;
        btn.textContent = "⚡ টপ ১০ ফুল কনটেন্ট আনুন";
    }
}

function renderReaderTab() {
    const tabsBar = document.getElementById("readerTabsBar");
    const view = document.getElementById("readerArticleView");
    tabsBar.innerHTML = "";
    if (!FETCHED_ARTICLES.length) return;

    FETCHED_ARTICLES.forEach((art, idx) => {
        const btn = document.createElement("button");
        btn.className = `step-tab ${idx === ACTIVE_ARTICLE_IDX ? "active" : ""}`;
        btn.innerHTML = `<div style="font-size:10px;opacity:0.75;">SITE #${art.rank} ${art.ok ? `(${art.word_count}w)` : "[ERR]"}</div><div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${art.domain}</div>`;
        btn.onclick = () => {
            ACTIVE_ARTICLE_IDX = idx;
            renderReaderTab();
        };
        tabsBar.appendChild(btn);
    });

        const a = FETCHED_ARTICLES[ACTIVE_ARTICLE_IDX];
    if (READER_MODE === "iframe") {
        view.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #2b2b2b;padding-bottom:10px;margin-bottom:12px;">
                <div>
                    <div style="font-size:11px;color:#888;">LIVE SITE FRAME // ${a.domain}</div>
                    <div style="font-size:12px;color:#ccc;">${a.url}</div>
                </div>
                <a href="${a.url}" target="_blank" rel="noopener noreferrer" class="sharp-btn" style="text-decoration:none;">OPEN DIRECT ↗</a>
            </div>
            <div style="font-size:11px;color:#888;margin-bottom:8px;">কিছু বড় সাইট (যেমন YouTube/Reddit) iframe ব্লক করে—তখন উপরের <strong>CLEAN READER</strong> বাটনে ক্লিক করে পুরো কনটেন্ট পড়ো।</div>
            <iframe src="${a.url}" style="width:100%;height:70vh;border:1px solid #333;background:#fff;" referrerpolicy="no-referrer"></iframe>
        `;
        return;
    }

    if (!a.ok) {
        view.innerHTML = `<div style="color:#ff5555;">Failed to fetch <strong>${a.url}</strong>: ${a.error}<br/><br/><a href="${a.url}" target="_blank" rel="noopener noreferrer" class="sharp-btn" style="text-decoration:none;">OPEN DIRECT ↗</a></div>`;
        return;
    }

    view.innerHTML = `
        <div style="border-bottom:1px solid #2b2b2b;padding-bottom:12px;margin-bottom:16px;">
            <div style="font-size:11px;color:#888;">সাইট #${a.rank} // ${a.domain} (${a.source || "Direct"})</div>
            <h2 style="margin:4px 0 6px;font-size:18px;">${a.title || "Untitled Page"}</h2>
            <a href="${a.url}" target="_blank" rel="noopener noreferrer" style="color:#aaa;font-size:12px;">${a.url} ↗</a>
            <div style="display:flex;flex-wrap:wrap;gap:14px;margin-top:10px;font-size:12px;">
                <span style="border:1px solid #333;padding:4px 8px;">শব্দ সংখ্যা: <strong>${a.word_count}</strong></span>
                <span style="border:1px solid #333;padding:4px 8px;">H2s: <strong>${a.h2.length}</strong></span>
                <span style="border:1px solid #333;padding:4px 8px;">H3s: <strong>${a.h3.length}</strong></span>
                <span style="border:1px solid #333;padding:4px 8px;">ইন্টারনাল লিংক: <strong>${a.internal_links}</strong></span>
                <span style="border:1px solid #333;padding:4px 8px;">এক্সটারনাল লিংক: <strong>${a.external_links}</strong></span>
            </div>
        </div>
        ${a.meta_description ? `<div style="border-left:2px solid #fff;padding-left:10px;margin-bottom:16px;color:#bbb;font-size:12px;"><strong>Meta:</strong> ${a.meta_description}</div>` : ""}
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:18px;">
            <div style="border:1px solid #222;padding:12px;background:#050505;">
                <div style="font-size:11px;color:#888;margin-bottom:6px;">H2 HEADINGS</div>
                <ul style="margin:0;padding-left:16px;font-size:12px;color:#ddd;">${a.h2.map((h) => `<li>${h}</li>`).join("") || "<li>None</li>"}</ul>
            </div>
            <div style="border:1px solid #222;padding:12px;background:#050505;">
                <div style="font-size:11px;color:#888;margin-bottom:6px;">H3 HEADINGS</div>
                <ul style="margin:0;padding-left:16px;font-size:12px;color:#ccc;">${a.h3.map((h) => `<li>${h}</li>`).join("") || "<li>None</li>"}</ul>
            </div>
        </div>
        <div style="font-size:11px;color:#888;margin-bottom:6px;">সম্পূর্ণ আর্টিকেল কনটেন্ট (ফুল টেক্সট)</div>
        <div style="white-space:pre-wrap;border:1px solid #222;padding:16px;background:#030303;max-height:72vh;overflow-y:auto;font-size:13px;line-height:1.7;color:#e5e5e5;"></div>
    `;
    view.lastElementChild.textContent = a.full_content || "No readable body content extracted.";
}

function autoFillStep6FromReader() {
    if (!FETCHED_ARTICLES.length) return;
    CURRENT_STEP = 6;
    switchMode("workflow");
    renderTabs();
    renderStep(6);

    const setField = (name, val) => {
        const el = document.querySelector(`[data-field="${name}"]`);
        if (el) el.value = val;
    };
    setField("organic_results_reviewed", String(FETCHED_ARTICLES.length));
    setField("ranking_urls_1_10", FETCHED_ARTICLES.map((a) => `${a.rank}. ${a.url}`).join("\n"));
    setField("ranking_titles_1_10", FETCHED_ARTICLES.map((a) => `${a.rank}. ${a.title || a.domain}`).join("\n"));
    setField("ranking_domains_1_10", FETCHED_ARTICLES.map((a) => `${a.rank}. ${a.domain}`).join("\n"));
    setField("approx_word_counts_1_10", FETCHED_ARTICLES.map((a) => `${a.rank}. ${a.word_count || 0} words`).join("\n"));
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
            <thead><tr style="background:#111;">
                <th style="padding:8px;border:1px solid #2b2b2b;text-align:left;">STEP</th>
                <th style="padding:8px;border:1px solid #2b2b2b;text-align:left;">MODULE</th>
                <th style="padding:8px;border:1px solid #2b2b2b;text-align:left;">SCORE</th>
                <th style="padding:8px;border:1px solid #2b2b2b;text-align:left;">STATUS</th>
            </tr></thead>
            <tbody>${rowsHtml}</tbody>
        </table>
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
        `- **Total Score:** ${r.total_score}/100 (${r.rating})`,
        `- **Decision:** ${r.decision} | **Status:** ${r.workflow_status}`,
        ``,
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
    document.querySelectorAll(".mode-tab").forEach((btn) => {
        btn.onclick = () => switchMode(btn.dataset.mode);
    });

    document.querySelectorAll("#searchEngineSelector .option-card").forEach((card) => {
        card.onclick = () => switchSearchEngine(card.dataset.engine);
    });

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
                website_url: document.getElementById("npWebsiteUrl").value.trim(),
                main_niche: document.getElementById("npNiche").value.trim(),
            }),
        });
        const created = await res.json();
        CURRENT_PROJECT_ID = created.id;
        document.getElementById("npTitle").value = "";
        document.getElementById("npWebsite").value = "";
        document.getElementById("npWebsiteUrl").value = "";
        document.getElementById("npNiche").value = "";
        document.getElementById("newProjectModal").classList.remove("open");
        await loadProjects();
    };

    document.getElementById("serpSearchBtn").onclick = runSerpSearch;
    document.getElementById("serpQueryInput").addEventListener("keydown", (e) => {
        if (e.key === "Enter") runSerpSearch();
    });
    document.getElementById("captureLinksBtn").onclick = captureLinksFromActiveEngine;
    document.getElementById("clearUrlsBtn").onclick = () => {
        document.getElementById("top10UrlsBox").value = "";
        document.getElementById("quickCapturedList").innerHTML = "";
    };
    document.getElementById("fetchTop10Btn").onclick = fetchTop10Content;
    document.getElementById("sendToStep6Btn").onclick = autoFillStep6FromReader;

    document.getElementById("openReportBtn").onclick = renderReportModal;
    document.getElementById("closeReportBtn").onclick = () => document.getElementById("reportModal").classList.remove("open");
    document.getElementById("downloadReportMdBtn").onclick = exportReportMarkdown;
    // Intercept Google PSE clicks BEFORE Google /url redirector (fixes "unusual traffic" & opens inside ABSEO)
    const pseCol = document.getElementById("googlePseResultsCol");
    if (pseCol) {
        pseCol.addEventListener("click", (e) => {
            const a = e.target.closest("a");
            if (!a) return;
            if (a.classList.contains("gsc-cursor-page") || a.closest(".gsc-cursor-box") || a.closest(".gsc-tabsArea") || a.closest(".gsc-orderby-container")) return;

            let realUrl = unwrapGoogleUrl(a.getAttribute("data-ctorig") || a.href || "");
            if (realUrl && realUrl.startsWith("http") && !realUrl.includes("google.com/sorry") && !realUrl.includes("google.com/url")) {
                e.preventDefault();
                e.stopPropagation();
                readUrlsInsideSite([realUrl]);
            }
        }, true);
    }

    // Panel Toggle Buttons (Hide/Show Instructions & Tools / URL Queue)
    const wfBtn = document.getElementById("toggleWorkflowPanelBtn");
    const wfGrid = document.getElementById("workflowGrid");
    if (wfBtn && wfGrid) {
        wfBtn.onclick = () => {
            const hidden = wfGrid.classList.toggle("panel-hidden");
            wfBtn.textContent = hidden ? "টুলস ও নির্দেশনা দেখান" : "টুলস ও নির্দেশনা লুকান";
        };
    }

    const sqBtn = document.getElementById("toggleSerpQueueBtn");
    const serpGrid = document.getElementById("serpGrid");
    if (sqBtn && serpGrid) {
        sqBtn.onclick = () => {
            const hidden = serpGrid.classList.toggle("panel-hidden");
            sqBtn.textContent = hidden ? "URL কিউ দেখান" : "URL কিউ লুকান";
        };
    }

    const quickFetchBtn = document.getElementById("quickCaptureFetchBtn");
    if (quickFetchBtn) {
        quickFetchBtn.onclick = async () => {
            captureLinksFromActiveEngine();
            await fetchTop10Content();
        };
    }

    document.querySelectorAll("#readerViewMode .option-card").forEach((c) => {
        c.onclick = () => {
            READER_MODE = c.dataset.rmode;
            document.querySelectorAll("#readerViewMode .option-card").forEach((el) => el.classList.toggle("selected", el === c));
            renderReaderTab();
        };
    });
}

boot();



