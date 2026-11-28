import { requireAdminSession, apiFetch } from "/static/js/auth.js";

const PROJECT_CREATE_SFX = new Audio("https://res.cloudinary.com/p7kfrr7l/video/upload/v1795851229/kunal_acharjee-evil-roar-271402.mp3");
PROJECT_CREATE_SFX.preload = "auto";

function playProjectCreateRoar() {
    try {
        PROJECT_CREATE_SFX.muted = false;
        PROJECT_CREATE_SFX.volume = 0.05;
        PROJECT_CREATE_SFX.currentTime = 0;
        PROJECT_CREATE_SFX.play().then(() => {
            const dur = 2600;
            const t0 = performance.now();
            const iv = setInterval(() => {
                const p = (performance.now() - t0) / dur;
                if (p < 0.15) PROJECT_CREATE_SFX.volume = Math.min(0.9, (p / 0.15) * 0.9);
                else if (p > 0.75) PROJECT_CREATE_SFX.volume = Math.max(0, ((1 - p) / 0.25) * 0.9);
                else PROJECT_CREATE_SFX.volume = 0.9;
                if (p >= 1) {
                    clearInterval(iv);
                    PROJECT_CREATE_SFX.pause();
                    PROJECT_CREATE_SFX.currentTime = 0;
                }
            }, 40);
        }).catch(() => {});
    } catch {}
}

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
    { code: "GLOBAL", name: "Global / Worldwide" },
];

let SCHEMA = [];
let PSE_CX = "";
let HAS_SERPAPI = false;
let PROJECTS = [];
let SAVED_WEBSITES = [];
let CURRENT_PROJECT_ID = null;
let CURRENT_STEP = 1;
let PROJECT_DATA = { project: null, steps: {}, report: null };
let CURRENT_SCORES = { c1: 0, c2: 0, c3: 0, c4: 0, c5: 0 };
let SERP_COUNTRY_CODE = "";

function todayISO() {
    return new Date().toISOString().slice(0, 10);
}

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

function closeAllDropdowns(except = null) {
    document.querySelectorAll(".custom-dd.open").forEach((dd) => {
        if (dd !== except) dd.classList.remove("open");
    });
}

document.addEventListener("click", (e) => {
    if (!e.target.closest(".custom-dd")) closeAllDropdowns();
});

function createCustomDropdown({ options, value = "", placeholder = "— নির্বাচন করুন —", fieldName = null, searchable = false, onChange = null }) {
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
        searchInput.placeholder = "খুঁজুন...";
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
            empty.textContent = "কোনো ফলাফল নেই";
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

function createMultiCountryDropdown({ value = "", fieldName = null, inputId = null, placeholder = "— ১ বা একাধিক দেশ সিলেক্ট করুন —", onChange = null }) {
    const wrap = document.createElement("div");
    wrap.className = "custom-dd";

    const selected = new Set(
        String(value || "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
    );

    const hidden = document.createElement("input");
    hidden.type = "hidden";
    if (fieldName) hidden.dataset.field = fieldName;
    if (inputId) hidden.id = inputId;
    hidden.value = Array.from(selected).join(", ");
    wrap.appendChild(hidden);

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "custom-dd-trigger";

    const labelSpan = document.createElement("span");
    labelSpan.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";

    function syncLabel() {
        const list = Array.from(selected);
        hidden.value = list.join(", ");
        if (list.length) {
            labelSpan.className = "";
            labelSpan.textContent = list.join(", ");
        } else {
            labelSpan.className = "dd-placeholder";
            labelSpan.textContent = placeholder;
        }
        if (onChange) onChange(hidden.value, list);
    }

    const arrow = document.createElement("span");
    arrow.className = "custom-dd-arrow";
    arrow.textContent = "▼";

    trigger.appendChild(labelSpan);
    trigger.appendChild(arrow);
    wrap.appendChild(trigger);

    const menu = document.createElement("div");
    menu.className = "custom-dd-menu";

    const sw = document.createElement("div");
    sw.className = "custom-dd-search-wrap";
    const searchInput = document.createElement("input");
    searchInput.type = "text";
    searchInput.className = "custom-dd-search";
    searchInput.placeholder = "দেশ খুঁজুন (একাধিক সিলেক্ট করা যাবে)...";
    searchInput.onclick = (e) => e.stopPropagation();
    sw.appendChild(searchInput);
    menu.appendChild(sw);

    const listBox = document.createElement("div");
    menu.appendChild(listBox);

    function renderItems(filterText = "") {
        listBox.innerHTML = "";
        const q = filterText.trim().toLowerCase();
        const filtered = q
            ? COUNTRIES.filter((c) => c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q))
            : COUNTRIES;

        if (!filtered.length) {
            listBox.innerHTML = `<div style="padding:8px 11px;color:#666;font-size:12px;">কোনো দেশ পাওয়া যায়নি</div>`;
            return;
        }

        filtered.forEach((c) => {
            const isSel = selected.has(c.name);
            const item = document.createElement("div");
            item.className = `custom-dd-item multi-item ${isSel ? "selected" : ""}`;
            item.innerHTML = `<span class="multi-check-box">${isSel ? "✓" : ""}</span><span>${c.name} (${c.code})</span>`;
            item.onclick = (e) => {
                e.stopPropagation();
                if (selected.has(c.name)) selected.delete(c.name);
                else selected.add(c.name);
                syncLabel();
                renderItems(searchInput.value);
            };
            listBox.appendChild(item);
        });
    }

    syncLabel();
    renderItems();
    searchInput.addEventListener("input", () => renderItems(searchInput.value));
    wrap.appendChild(menu);

    trigger.onclick = (e) => {
        e.stopPropagation();
        const isOpen = wrap.classList.contains("open");
        closeAllDropdowns(wrap);
        wrap.classList.toggle("open", !isOpen);
        if (!isOpen) {
            searchInput.value = "";
            renderItems();
            setTimeout(() => searchInput.focus(), 20);
        }
    };

    wrap.resetSelection = () => {
        selected.clear();
        syncLabel();
        renderItems();
    };

    return wrap;
}

function initSearchEngines() {
    const statusBox = document.getElementById("serpEngineStatus");
    if (statusBox) {
        statusBox.innerHTML = HAS_SERPAPI
            ? `<strong>সক্রিয়:</strong> <strong>SerpApi (গুগল)</strong> — রিয়েল টপ ১০ রেজাল্ট + People Also Ask। যেকোনো রেজাল্টে ক্লিক করলে সরাসরি নতুন ট্যাবে খুলবে।`
            : `<code>SERPAPI_API_KEY</code> সেট করা নেই।`;
    }

    const notice = document.getElementById("pseNotice");
    if (!PSE_CX) {
        if (notice) {
            notice.style.display = "block";
            notice.innerHTML = `<code>GOOGLE_CSE_CX</code> সেট করা নেই।`;
        }
        return;
    }
    const script = document.createElement("script");
    script.async = true;
    script.src = `https://cse.google.com/cse.js?cx=${encodeURIComponent(PSE_CX)}`;
    document.head.appendChild(script);
}

function switchSearchEngine(engine) {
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
    const wfBtn = document.getElementById("toggleWorkflowPanelBtn");
    if (wfBtn) wfBtn.style.display = mode === "workflow" ? "inline-block" : "none";
}

async function loadSavedWebsites() {
    try {
        const res = await apiFetch("/api/settings/websites");
        const data = await res.json();
        SAVED_WEBSITES = data.websites || [];
        const wrap = document.getElementById("savedWebsitePickerWrap");
        const host = document.getElementById("savedWebsitePicker");
        if (!wrap || !host) return;
        if (!SAVED_WEBSITES.length) {
            wrap.style.display = "none";
            return;
        }
        wrap.style.display = "block";
        host.innerHTML = "";
        host.appendChild(
            createCustomDropdown({
                options: SAVED_WEBSITES.map((w) => ({ value: w.id, label: `${w.website_name} (${w.main_niche || "N/A"})` })),
                value: "",
                placeholder: "— সেভ করা ওয়েবসাইট সিলেক্ট করুন —",
                searchable: true,
                onChange: (wid) => {
                    const found = SAVED_WEBSITES.find((x) => x.id === wid);
                    if (found) {
                        document.getElementById("npWebsite").value = found.website_name || "";
                        document.getElementById("npWebsiteUrl").value = found.website_url || "";
                        document.getElementById("npNiche").value = found.main_niche || "";
                    }
                },
            })
        );
    } catch {}
}

async function boot() {
    bindGlobalEvents();
    await requireAdminSession();

    const sRes = await apiFetch("/api/topic-selection/schema");
    const sJson = await sRes.json();
    SCHEMA = sJson.steps || [];
    PSE_CX = sJson.pse_cx || "";
    HAS_SERPAPI = Boolean(sJson.has_serpapi);

    initSearchEngines();

    const serpCountryHost = document.getElementById("serpCountryWrap");
    if (serpCountryHost) {
        serpCountryHost.innerHTML = "";
        serpCountryHost.appendChild(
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
    }

    await loadSavedWebsites();
    await loadProjects();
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
        btn.innerHTML = `<div style="font-size:10px;opacity:0.75;">ধাপ ${s.code} [${score}/10]</div><div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${s.title}</div>`;
        btn.onclick = () => {
            CURRENT_STEP = s.step;
            renderTabs();
            renderStep(CURRENT_STEP);
        };
        wrap.appendChild(btn);
    });
}

function findMatchingWebsiteConfig(proj, formData) {
    if (!SAVED_WEBSITES.length) return null;
    const pName = String(formData.website_name || proj.website_name || "").trim().toLowerCase();
    const pUrl = String(formData.website_url || proj.website_url || "").trim().toLowerCase();

    let match = SAVED_WEBSITES.find((w) => {
        const wName = String(w.website_name || "").trim().toLowerCase();
        const wUrl = String(w.website_url || "").trim().toLowerCase();
        return (pName && wName === pName) || (pUrl && wUrl === pUrl);
    });

    if (!match && pName) {
        match = SAVED_WEBSITES.find(
            (w) => String(w.website_name || "").toLowerCase().includes(pName) || pName.includes(String(w.website_name || "").toLowerCase())
        );
    }
    if (!match) match = SAVED_WEBSITES[0];
    return match;
}

function applyAutoDefaults(stepNum, formData) {
    const proj = PROJECT_DATA.project || {};
    const pid = proj.id || "TS-NEW";
    const sCode = String(stepNum).padStart(2, "0");
    const today = todayISO();
    const cfg = findMatchingWebsiteConfig(proj, formData);

    if (!formData.research_id) formData.research_id = `${pid}-S${sCode}`;
    if (!formData.problem_id) formData.problem_id = `${pid}-PROB`;
    if (!formData.topic_id) formData.topic_id = `${pid}-TOP`;
    if (!formData.final_research_id) formData.final_research_id = `${pid}-FINAL`;

    if (!formData.research_date) formData.research_date = today;
    if (stepNum === 10 && !formData.approval_date) formData.approval_date = today;

    if (!formData.website_name) formData.website_name = proj.website_name || (cfg ? cfg.website_name : "");
    if (!formData.website_url) formData.website_url = proj.website_url || (cfg ? cfg.website_url : "");
    if (!formData.main_niche) formData.main_niche = proj.main_niche || (cfg ? cfg.main_niche : "");
    if (!formData.parent_niche) formData.parent_niche = proj.main_niche || (cfg ? cfg.main_niche : "");
    if (!formData.topic_title && proj.title) formData.topic_title = proj.title;
    if (!formData.final_topic_title && proj.title) formData.final_topic_title = proj.title;

    const s1 = (PROJECT_DATA.steps["1"] || PROJECT_DATA.steps[1] || {}).form_data || {};
    const s4 = (PROJECT_DATA.steps["4"] || PROJECT_DATA.steps[4] || {}).form_data || {};
    const s5 = (PROJECT_DATA.steps["5"] || PROJECT_DATA.steps[5] || {}).form_data || {};

    const defaultCountry = s1.target_country || (cfg ? cfg.target_country : "");
    if (!formData.target_country && defaultCountry) formData.target_country = defaultCountry;
    if (!formData.search_country && defaultCountry) formData.search_country = defaultCountry;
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

    document.getElementById("stepCodeLabel").textContent = `ধাপ ${schema.code} // ${schema.title}`;
    document.getElementById("stepFormTitle").textContent = schema.form_name;
    document.getElementById("stepPurpose").textContent = schema.purpose;

    document.getElementById("pinnedToolsList").innerHTML = schema.tools
        .map((t) => `<a href="${t.url}" target="_blank" rel="noopener noreferrer" class="tool-link"><span>${t.name}</span><span>↗</span></a>`)
        .join("");
    document.getElementById("pinnedInstructionsList").innerHTML = schema.instructions.map((ins) => `<li>${ins}</li>`).join("");

    const formWrap = document.getElementById("dynamicFormContainer");
    formWrap.innerHTML = "";

    const hasConfigFields = schema.fields.some((f) => ["website_name", "website_url", "target_country", "search_country"].includes(f.name));
    if (hasConfigFields && SAVED_WEBSITES.length > 0) {
        const cfgBar = document.createElement("div");
        cfgBar.className = "field-full";
        cfgBar.style.cssText = "border:1px dashed #333;padding:10px 12px;background:#060606;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;";
        cfgBar.innerHTML = `<span style="font-size:11px;color:#aaa;">🌐 ডাটাবেস ওয়েবসাইট কনফিগ (অটো-ফিল):</span>`;
        const ddHost = document.createElement("div");
        ddHost.style.width = "280px";
        ddHost.appendChild(
            createCustomDropdown({
                options: SAVED_WEBSITES.map((w) => ({ value: w.id, label: `${w.website_name} — ${w.target_country || "Global"}` })),
                value: (findMatchingWebsiteConfig(PROJECT_DATA.project || {}, formData) || {}).id || "",
                placeholder: "— ওয়েবসাইট কনফিগ সিলেক্ট করুন —",
                searchable: true,
                onChange: (wid) => {
                    const w = SAVED_WEBSITES.find((x) => x.id === wid);
                    if (!w) return;
                    const updated = {
                        ...collectFormData(),
                        website_name: w.website_name || "",
                        website_url: w.website_url || "",
                        main_niche: w.main_niche || "",
                        parent_niche: w.main_niche || "",
                        target_country: w.target_country || "",
                        search_country: w.target_country || "",
                    };
                    if (!PROJECT_DATA.steps[String(stepNum)]) PROJECT_DATA.steps[String(stepNum)] = {};
                    PROJECT_DATA.steps[String(stepNum)].form_data = updated;
                    renderStep(stepNum);
                },
            })
        );
        cfgBar.appendChild(ddHost);
        formWrap.appendChild(cfgBar);
    }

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
                createMultiCountryDropdown({
                    value: val,
                    fieldName: fld.name,
                    placeholder: "— ১ বা একাধিক দেশ সিলেক্ট করুন —",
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
    btn.textContent = "সেভ হচ্ছে...";
    btn.disabled = true;

    try {
        const res = await apiFetch(`/api/topic-selection/projects/${CURRENT_PROJECT_ID}/steps/${CURRENT_STEP}`, {
            method: "POST",
            body: JSON.stringify({ form_data: collectFormData(), scores: CURRENT_SCORES, auto_score: autoScore }),
        });
        const out = await res.json();
        document.getElementById("engineDiagnostic").textContent =
            `সেভ হয়েছে! ধাপ ${CURRENT_STEP}: ${out.step_score}/10 | সম্পূর্ণতা: ${out.evaluation.completeness_pct}% | বাকি ফিল্ড: ${out.evaluation.missing_count}`;
        await loadProjectDetail(CURRENT_PROJECT_ID);
    } finally {
        btn.textContent = orig;
        btn.disabled = false;
    }
}

async function runSerpSearch() {
    const q = document.getElementById("serpQueryInput").value.trim();
    if (!q) return;

    const btn = document.getElementById("serpSearchBtn");
    const wrap = document.getElementById("serpApiResultsWrap");
    btn.disabled = true;
    btn.textContent = "খোঁজা হচ্ছে...";
    wrap.innerHTML = `<div style="border:1px dashed #333;padding:14px;color:#888;">"${q}" এর জন্য গুগল রেজাল্ট আনা হচ্ছে...</div>`;

    try {
        const excludeDomains = document.getElementById("serpExcludeInput").value.split(",").map((s) => s.trim()).filter(Boolean);
        const res = await apiFetch("/api/topic-selection/live-serp-search", {
            method: "POST",
            body: JSON.stringify({ query: q, country_code: SERP_COUNTRY_CODE, exclude_domains: excludeDomains }),
        });
        const data = await res.json();
        if (!res.ok) {
            wrap.innerHTML = `<div style="border:1px solid #ff4d4d;padding:12px;color:#ff4d4d;">${data.detail || "সার্চ ব্যর্থ হয়েছে"}</div>`;
            return;
        }

        const results = data.results || [];
        wrap.innerHTML = "";

        if (data.paa && data.paa.length) {
            const paaBox = document.createElement("div");
            paaBox.style.cssText = "border:1px solid #333;padding:12px;margin-bottom:12px;background:#080808;";
            paaBox.innerHTML = `<div style="font-size:11px;color:#888;margin-bottom:6px;">মানুষ আরও যা জিজ্ঞাসা করে (People Also Ask)</div><ul style="margin:0;padding-left:18px;font-size:12px;color:#ddd;">${data.paa.map((p) => `<li>${p}</li>`).join("")}</ul>`;
            wrap.appendChild(paaBox);
        }

        results.forEach((r) => {
            const card = document.createElement("div");
            card.style.cssText = "border:1px solid #2b2b2b;padding:12px;margin-bottom:8px;background:#050505;";
            card.innerHTML = `
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:11px;color:#888;margin-bottom:5px;">
                    <span>র‍্যাংক #${r.rank} // ${r.domain}</span>
                    <a href="${r.link}" target="_blank" rel="noopener noreferrer" class="sharp-btn" style="padding:3px 9px;font-size:10px;text-decoration:none;">ভিজিট করুন ↗</a>
                </div>
                <a href="${r.link}" target="_blank" rel="noopener noreferrer" style="color:#fff;font-weight:700;font-size:14px;text-decoration:none;display:block;margin-bottom:4px;">${r.title}</a>
                <div style="font-size:12px;color:#bbb;">${r.snippet}</div>
            `;
            wrap.appendChild(card);
        });
    } finally {
        btn.disabled = false;
        btn.textContent = "সার্চ করুন";
    }
}

function renderReportModal() {
    const r = PROJECT_DATA.report;
    if (!r) return;
    const rowsHtml = r.step_breakdown
        .map(
            (s) => `<tr>
                <td style="padding:8px;border:1px solid #2b2b2b;">ধাপ ${s.code}</td>
                <td style="padding:8px;border:1px solid #2b2b2b;">${s.title}</td>
                <td style="padding:8px;border:1px solid #2b2b2b;">${s.score} / 10</td>
                <td style="padding:8px;border:1px solid #2b2b2b;">${s.status}</td>
            </tr>`
        )
        .join("");

    document.getElementById("reportContent").innerHTML = `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-bottom:16px;">
            <div class="sketch-box" style="padding:12px;"><div style="font-size:11px;color:#888;">টপিক</div><strong>${r.project_title}</strong></div>
            <div class="sketch-box" style="padding:12px;"><div style="font-size:11px;color:#888;">মোট স্কোর</div><strong>${r.total_score} / 100</strong></div>
            <div class="sketch-box" style="padding:12px;"><div style="font-size:11px;color:#888;">মূল্যায়ন ও সিদ্ধান্ত</div><strong>${r.rating} — ${r.decision}</strong></div>
            <div class="sketch-box" style="padding:12px;"><div style="font-size:11px;color:#888;">স্ট্যাটাস</div><strong>${r.workflow_status} → ${r.next_step}</strong></div>
        </div>
        <table style="width:100%;border-collapse:collapse;margin-bottom:16px;font-size:12px;">
            <thead><tr style="background:#111;">
                <th style="padding:8px;border:1px solid #2b2b2b;text-align:left;">ধাপ</th>
                <th style="padding:8px;border:1px solid #2b2b2b;text-align:left;">মডিউল</th>
                <th style="padding:8px;border:1px solid #2b2b2b;text-align:left;">স্কোর</th>
                <th style="padding:8px;border:1px solid #2b2b2b;text-align:left;">স্ট্যাটাস</th>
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

    const saveBtn = document.getElementById("saveStepBtn");
    const autoBtn = document.getElementById("autoScoreBtn");
    if (saveBtn) saveBtn.onclick = () => saveCurrentStep(false);
    if (autoBtn) autoBtn.onclick = () => saveCurrentStep(true);

    const newProjBtn = document.getElementById("newProjectBtn");
    const cancelProjBtn = document.getElementById("cancelNewProjBtn");
    const confirmProjBtn = document.getElementById("confirmNewProjBtn");
    if (newProjBtn) newProjBtn.onclick = () => document.getElementById("newProjectModal").classList.add("open");
    if (cancelProjBtn) cancelProjBtn.onclick = () => document.getElementById("newProjectModal").classList.remove("open");
    if (confirmProjBtn) {
        confirmProjBtn.onclick = async () => {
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
            if (res.ok) playProjectCreateRoar();
            CURRENT_PROJECT_ID = created.id;
            document.getElementById("npTitle").value = "";
            document.getElementById("npWebsite").value = "";
            document.getElementById("npWebsiteUrl").value = "";
            document.getElementById("npNiche").value = "";
            document.getElementById("newProjectModal").classList.remove("open");
            await loadProjects();
        };
    }

    const serpBtn = document.getElementById("serpSearchBtn");
    const serpInp = document.getElementById("serpQueryInput");
    if (serpBtn) serpBtn.onclick = runSerpSearch;
    if (serpInp) {
        serpInp.addEventListener("keydown", (e) => {
            if (e.key === "Enter") runSerpSearch();
        });
    }

    const pseCol = document.getElementById("googlePseResultsCol");
    if (pseCol) {
        pseCol.addEventListener("click", (e) => {
            const a = e.target.closest("a");
            if (!a) return;
            if (a.classList.contains("gsc-cursor-page") || a.closest(".gsc-cursor-box") || a.closest(".gsc-tabsArea") || a.closest(".gsc-orderby-container")) return;
            const realUrl = unwrapGoogleUrl(a.getAttribute("data-ctorig") || a.href || "");
            if (realUrl && realUrl.startsWith("http")) {
                e.preventDefault();
                e.stopPropagation();
                window.open(realUrl, "_blank", "noopener,noreferrer");
            }
        }, true);
    }

    const wfBtn = document.getElementById("toggleWorkflowPanelBtn");
    const wfGrid = document.getElementById("workflowGrid");
    if (wfBtn && wfGrid) {
        wfBtn.onclick = () => {
            const hidden = wfGrid.classList.toggle("panel-hidden");
            wfBtn.textContent = hidden ? "টুলস ও নির্দেশনা দেখান" : "টুলস ও নির্দেশনা লুকান";
        };
    }

    const openRepBtn = document.getElementById("openReportBtn");
    const closeRepBtn = document.getElementById("closeReportBtn");
    const dlRepBtn = document.getElementById("downloadReportMdBtn");
    if (openRepBtn) openRepBtn.onclick = renderReportModal;
    if (closeRepBtn) closeRepBtn.onclick = () => document.getElementById("reportModal").classList.remove("open");
    if (dlRepBtn) dlRepBtn.onclick = exportReportMarkdown;

    // 3-Dot Menu Toggle & Actions
    const dotWrap = document.getElementById("projectDotMenu");
    const dotBtn = document.getElementById("dotMenuBtn");
    if (dotWrap && dotBtn) {
        dotBtn.onclick = (e) => {
            e.stopPropagation();
            dotWrap.classList.toggle("open");
        };
        document.addEventListener("click", (e) => {
            if (!e.target.closest("#projectDotMenu")) dotWrap.classList.remove("open");
        });
    }

    const delProjBtn = document.getElementById("menuDeleteProjectBtn");
    if (delProjBtn) {
        delProjBtn.onclick = async () => {
            if (dotWrap) dotWrap.classList.remove("open");
            if (!CURRENT_PROJECT_ID) {
                alert("ডিলিট করার মতো কোনো প্রজেক্ট সিলেক্ট করা নেই।");
                return;
            }
            const cur = PROJECTS.find((p) => p.id === CURRENT_PROJECT_ID);
            const title = cur ? cur.title : CURRENT_PROJECT_ID;
            if (!confirm(`"${title}" প্রজেক্টটি স্থায়ীভাবে ডিলিট করতে চান?`)) return;
            await apiFetch(`/api/topic-selection/projects/${CURRENT_PROJECT_ID}`, { method: "DELETE" });
            CURRENT_PROJECT_ID = null;
            await loadProjects();
        };
    }

    const addWebMenuBtn = document.getElementById("menuAddWebsiteBtn");
    const qwModal = document.getElementById("quickWebsiteModal");
    let qwCountryDd = null;
    const qwCountryHost = document.getElementById("qwCountryWrap");
    if (qwCountryHost) {
        qwCountryDd = createMultiCountryDropdown({
            value: "",
            inputId: "qwCountry",
            placeholder: "— ১ বা একাধিক টার্গেট দেশ সিলেক্ট করুন —",
        });
        qwCountryHost.innerHTML = "";
        qwCountryHost.appendChild(qwCountryDd);
    }

    if (addWebMenuBtn && qwModal) {
        addWebMenuBtn.onclick = () => {
            if (dotWrap) dotWrap.classList.remove("open");
            qwModal.classList.add("open");
        };
        document.getElementById("cancelQuickWebBtn").onclick = () => qwModal.classList.remove("open");
        document.getElementById("confirmQuickWebBtn").onclick = async () => {
            const website_name = document.getElementById("qwName").value.trim();
            const website_url = document.getElementById("qwUrl").value.trim();
            const main_niche = document.getElementById("qwNiche").value.trim();
            const target_country = document.getElementById("qwCountry").value.trim();
            if (!website_name || !website_url) {
                alert("ওয়েবসাইটের নাম ও URL আবশ্যিক।");
                return;
            }
            const res = await apiFetch("/api/settings/websites", {
                method: "POST",
                body: JSON.stringify({ website_name, website_url, main_niche, target_country }),
            });
            if (res.ok) {
                document.getElementById("qwName").value = "";
                document.getElementById("qwUrl").value = "";
                document.getElementById("qwNiche").value = "";
                if (qwCountryDd) qwCountryDd.resetSelection();
                qwModal.classList.remove("open");
                await loadSavedWebsites();
            }
        };
    }
}

boot();
