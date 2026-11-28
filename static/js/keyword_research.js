import { requireAdminSession, apiFetch, initFirebaseAuth } from "/static/js/auth.js";
import { COUNTRIES, NICHES, LANGUAGES, createCustomDropdown, attachDomainAutoFormat, formatDomainUrl } from "/static/js/ui_dropdown.js?v=4";

let LAST_MASTER_CHK_IDX = null;
let PROJECTS = [], WEBSITES = [], CURRENT_PID = null;
let CURRENT_DATA = { project: null, niche_form: {}, keywords: [], math_summary: {} };
let CHART_CAT = null, CHART_SCORE = null, MAPPED_H_IDX = 0, MAPPED_SHEET = "";
let npNicheDd = null, npCountryDd = null, npLangDd = null;

const NICHE_FIELDS = [
    { key: "website_name", label: "Website Name" },
    { key: "website_url", label: "Website URL", isUrl: true },
    { key: "main_niche", label: "Main Niche", multiList: NICHES, allowCustom: true },
    { key: "sub_niche", label: "Sub-Niche" },
    { key: "parent_topic", label: "Parent Topic" },
    { key: "target_country", label: "Target Countries", multiList: COUNTRIES },
    { key: "target_region", label: "Target Region" },
    { key: "target_language", label: "Target Languages", multiList: LANGUAGES },
    { key: "secondary_language", label: "Secondary Languages", multiList: LANGUAGES },
    { key: "target_audience", label: "Target Audience" },
    { key: "audience_location", label: "Audience Location" },
    { key: "search_engine", label: "Search Engine", multiList: ["All / Both", "Google", "Bing", "Firefox", "YouTube"] },
    { key: "device_type", label: "Device Type", multiList: ["All / Both", "Desktop", "Mobile", "Tablet"] },
    { key: "keyword_type", label: "Keyword Type", multiList: ["All", "Short-tail", "Long-tail", "Question (WH)", "Informational", "Commercial", "Transactional"] },
    { key: "trend_period", label: "Trend Period", singleList: ["Past 24 Hours", "Past 7 Days", "Past 6 Months", "Past 12 Months", "Custom Date Range"] },
    { key: "research_date", label: "Research Date" },
];

const EXPORT_COLS = [
    ["sl", "SL", true], ["keyword", "Keyword", true], ["kw_category", "Category", true],
    ["target_country", "Country", true], ["target_language", "Language", true],
    ["search_volume", "Volume", true], ["trends_interest", "Trends Avg", true], ["trend_growth", "Trends Growth %", true],
    ["allintitle", "Allintitle", true], ["kd", "KD", true], ["kgr", "KGR", true],
    ["kw_efficiency", "Efficiency", true], ["math_opp_score", "Opportunity", true], ["relative_demand", "Rel Demand", true],
    ["serp_comp_ratio", "SERP Ratio", true], ["long_tail_score", "Long-tail Score", true],
    ["cpc", "CPC", true], ["cpc_value_score", "CPC Score", true], ["content_opp_score", "Content Opp (100-KD)", true],
    ["regional_demand_score", "Regional Demand", true], ["trend_stability_score", "Trend Stability", true],
    ["search_intent", "Intent", true], ["intent_rating", "Intent Score", true], ["serp_weakness_score", "SERP Weakness", true],
    ["opportunity_score", "Final Score", true], ["confidence_score", "Confidence %", true],
    ["score_rating", "Priority", true], ["recommendation", "Decision", true],
    ["assigned_topic", "Topic", true], ["usage_count", "Use Count", true], ["source_link", "Source Link", true],
];

const $ = (id) => document.getElementById(id);
const numVal = (el) => (el && el.value.trim() !== "" ? Number(el.value) : null);
const fmt = (v, suffix = "") => (v !== null && v !== undefined && v !== "" ? `${v}${suffix}` : "—");

function showToast(msg) {
    let t = $("abseoToast");
    if (!t) {
        t = document.createElement("div");
        t.id = "abseoToast";
        t.style.cssText = "position:fixed;bottom:20px;right:20px;z-index:99999;background:#0d0f12;color:#f3f4f6;border:1px solid #7c3aed;padding:9px 14px;font-size:12px;";
        document.body.appendChild(t);
    }
    t.textContent = msg; t.style.opacity = "1";
    clearTimeout(t._tm); t._tm = setTimeout(() => { t.style.opacity = "0"; }, 1800);
}

async function copyText(txt) {
    try { await navigator.clipboard.writeText(txt); } catch {
        const ta = document.createElement("textarea"); ta.value = txt; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
    }
}

function bindKwCopy(el, kw) {
    if (!el || !kw) return;
    el.style.cursor = "pointer";
    el.title = `Click: "${kw}" | Double-click: "allintitle:${kw}"`;
    el.onmouseenter = () => (el.style.color = "#a78bfa");
    el.onmouseleave = () => (el.style.color = "#f3f4f6");
    let tm = null;
    el.onclick = (e) => { e.stopPropagation(); clearTimeout(tm); tm = setTimeout(async () => { await copyText(kw); showToast(`Copied: ${kw}`); }, 220); };
    el.ondblclick = async (e) => { e.stopPropagation(); clearTimeout(tm); await copyText(`allintitle:${kw}`); showToast(`Copied: allintitle:${kw}`); };
}

function switchTab(tab) {
    document.querySelectorAll(".mode-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    ["upload", "niche", "kgr", "dashboard", "master"].forEach((t) => { const el = $(`tab-${t}`); if (el) el.style.display = t === tab ? "block" : "none"; });
    if (tab === "kgr") renderKgrTab();
    if (tab === "dashboard") renderDashboard();
    if (tab === "master") renderMasterTable();
}

function mountDd(hostId, cfg) {
    const h = $(hostId); if (!h) return null;
    h.innerHTML = ""; const dd = createCustomDropdown(cfg); h.appendChild(dd); return dd;
}

function mountStaticDropdowns() {
    mountDd("uploadTrendPeriodWrap", { options: ["Past 24 Hours", "Past 7 Days", "Past 6 Months", "Past 12 Months", "Custom Date Range"], value: "Past 12 Months", searchable: false, inputId: "uploadTrendPeriod" });
    const cats = [{ value: "PK", label: "PK (Primary)" }, { value: "SPK", label: "SPK (Secondary)" }, { value: "GUK", label: "GUK (General)" }, { value: "WK", label: "WK (Question)" }, { value: "Commercial", label: "Commercial" }, { value: "Golden Ratio", label: "Golden Ratio" }];
    mountDd("manCategoryWrap", { options: cats, value: "GUK", searchable: false, inputId: "manCategory" });
        mountDd("manSeparatorWrap", { options: [{ value: "auto", label: "Auto (Comma/Tab/Line)" }, { value: "comma", label: "Comma" }, { value: "tab", label: "Tab" }, { value: "space", label: "Space" }], value: "auto", searchable: false, inputId: "manSeparator" });
    mountDd("manCountryWrap", { options: COUNTRIES, multi: true, searchable: true, inputId: "manCountry", placeholder: "Countries (Multi + Search)..." });
    mountDd("manLangWrap", { options: LANGUAGES, multi: true, searchable: true, inputId: "manLang", placeholder: "Languages (Multi + Search)..." });
    mountDd("manIntentWrap", { options: ["Informational", "Commercial", "Transactional", "Navigational", "Mixed"], value: "Informational", searchable: true, inputId: "manIntent", placeholder: "Search Intent..." });
    mountDd("manContentTypeWrap", { options: ["Blog", "Blog / Guide", "Tutorial / How-to", "Listicle", "Review / Comparison", "Video", "Infographic", "Product Page", "Landing Page", "Tool / Calculator", "Case Study", "News / Notice", "FAQ / Q&A", "PDF / Notes", "Course / Ebook"], value: "Blog", searchable: true, allowCustom: true, inputId: "manContentType", placeholder: "Content Type..." });
    mountDd("masterCatFilterWrap", { options: [{ value: "ALL", label: "All Categories" }, ...cats], value: "ALL", searchable: false, inputId: "masterCatFilter", onChange: () => renderMasterTable() });
    mountDd("kgrStatusFilterWrap", { options: [{ value: "ALL", label: "All Priority" }, { value: "Excellent", label: "Excellent (85-100)" }, { value: "Very Good", label: "Very Good (70-84)" }, { value: "Good", label: "Good (55-69)" }, { value: "Average", label: "Average (40-54)" }, { value: "Poor", label: "Poor (0-39)" }], value: "ALL", searchable: false, inputId: "kgrStatusFilter", onChange: () => renderKgrTab() });
    mountDd("bulkTargetCatWrap", { options: [{ value: "SELECTED", label: "Checked Rows Only" }, ...cats, { value: "ALL", label: "All Keywords" }], value: "PK", searchable: false, inputId: "bulkTargetCat" });
    attachDomainAutoFormat($("krNpUrl"));
    npNicheDd = mountDd("krNpNicheWrap", { options: NICHES, multi: true, allowCustom: true, inputId: "krNpNiche", placeholder: "Select niches..." });
    npCountryDd = mountDd("krNpCountryWrap", { options: COUNTRIES, multi: true, inputId: "krNpCountry", placeholder: "Target countries..." });
    npLangDd = mountDd("krNpLangWrap", { options: LANGUAGES, multi: true, inputId: "krNpLang", placeholder: "Target languages..." });
}

async function fetchJsonWithRetry(url, retries = 2) {
    let lastErr = null;
    for (let i = 0; i <= retries; i++) {
        try {
            const res = await apiFetch(url);
            const data = await res.json();
            if (res.ok) return { ok: true, data };
            lastErr = data?.detail || `HTTP ${res.status}`;
        } catch (e) {
            lastErr = e?.message || "Network error";
        }
        if (i < retries) await new Promise((r) => setTimeout(r, 1200));
    }
    return { ok: false, error: lastErr };
}

async function loadWebsites() {
    const out = await fetchJsonWithRetry("/api/settings/websites");
    if (!out.ok) {
        showToast(`Website load error: ${out.error}`);
        return;
    }
    WEBSITES = out.data.websites || [];
    const opts = WEBSITES.map((w) => ({ value: w.id, label: `${w.website_name} (${w.target_country || "Global"})` }));
    mountDd("krModalSitePickerWrap", { options: opts, placeholder: WEBSITES.length ? "Load saved website..." : "No website saved in Settings", onChange: (id) => {
        const w = WEBSITES.find((x) => x.id === id); if (!w) return;
        $("krNpWebsite").value = w.website_name || ""; $("krNpUrl").value = formatDomainUrl(w.website_url || "");
        npNicheDd?.setValue(w.main_niche || ""); npCountryDd?.setValue(w.target_country || ""); npLangDd?.setValue(w.target_language || "");
    }});
    mountDd("krWebsiteConfigPickerWrap", { options: opts, placeholder: "Load website config...", onChange: (id) => {
        const w = WEBSITES.find((x) => x.id === id); if (!w) return;
        CURRENT_DATA.niche_form = { ...(CURRENT_DATA.niche_form || {}), website_name: w.website_name || "", website_url: formatDomainUrl(w.website_url || ""), main_niche: w.main_niche || "", target_country: w.target_country || "", target_language: w.target_language || "" };
        renderNicheForm();
    }});
}

async function loadProjects() {
    const out = await fetchJsonWithRetry("/api/keyword-research/projects");
    if (!out.ok) {
        showToast(`Project load failed: ${out.error} — Refresh বাটনে ক্লিক করুন`);
        mountDd("krProjectSelectWrap", { options: [], placeholder: "Load failed (Click Refresh)" });
        mountDd("kgrProjectSelectWrap", { options: [], placeholder: "Load failed (Click Refresh)" });
        return;
    }
        const dbBadge = $("dbStorageBadge");
    if (dbBadge) {
        const isD1 = out.data.storage === "cloudflare_d1";
        dbBadge.style.color = isD1 ? "#22c55e" : "#f59e0b";
        dbBadge.textContent = isD1
            ? "DB: Cloudflare D1 Connected (Permanent)"
            : "DB: Local SQLite (Render Deploy-এ মুছে যায় — Render-এ CLOUDFLARE_WORKER_URL ও SECRET চেক করুন)";
    }
    PROJECTS = out.data.projects || [];
    if (!PROJECTS.length) {
        mountDd("krProjectSelectWrap", { options: [], placeholder: "No projects" });
        mountDd("kgrProjectSelectWrap", { options: [], placeholder: "No projects" });
        $("krNewProjModal")?.classList.add("open");
        return;
    }
    if (!CURRENT_PID || !PROJECTS.some((p) => p.id === CURRENT_PID)) CURRENT_PID = PROJECTS[0].id;
    const opts = PROJECTS.map((p) => ({ value: p.id, label: `${p.title} (${p.id})` }));
    let hDd = null, kDd = null;
    const onSwitch = async (pid, src) => {
        if (!pid || pid === CURRENT_PID) return;
        CURRENT_PID = pid;
        if (src !== "h") hDd?.setValue(pid);
        if (src !== "k") kDd?.setValue(pid);
        await loadProjectDetail(pid);
    };
    hDd = mountDd("krProjectSelectWrap", { options: opts, value: CURRENT_PID, onChange: (p) => onSwitch(p, "h") });
    kDd = mountDd("kgrProjectSelectWrap", { options: opts, value: CURRENT_PID, onChange: (p) => onSwitch(p, "k") });
    await loadProjectDetail(CURRENT_PID);
}

async function loadProjectDetail(pid) {
    CURRENT_DATA = await (await apiFetch(`/api/keyword-research/projects/${pid}`)).json();
    if ($("kwTotalBadge")) $("kwTotalBadge").textContent = (CURRENT_DATA.keywords || []).length;
    renderNicheForm(); renderKgrTab(); renderMasterTable(); renderDashboard();
}

function renderNicheForm() {
    const grid = $("nicheFormGrid"); if (!grid) return;
    const nf = CURRENT_DATA.niche_form || {}; grid.innerHTML = "";
    NICHE_FIELDS.forEach((f) => {
        const box = document.createElement("div");
        const val = nf[f.key] ?? "", empty = String(val).trim() === "";
        box.innerHTML = `<label style="display:block;font-size:11px;color:#9ca3af;margin-bottom:4px;">${f.label}${empty ? '<span class="manual-badge">Manual</span>' : ""}</label>`;
        if (f.multiList || f.singleList) {
            const dd = createCustomDropdown({ options: f.multiList || f.singleList, value: val, multi: !!f.multiList, allowCustom: !!f.allowCustom, searchable: !!f.multiList, dataAttr: { key: "nf", val: f.key } });
            if (empty) dd.querySelector(".custom-dd-trigger")?.classList.add("needs-manual");
            box.appendChild(dd);
        } else {
            const inp = document.createElement("input");
            inp.className = `sharp-input ${empty ? "needs-manual" : ""}`; inp.dataset.nf = f.key; inp.value = String(val);
            if (f.isUrl) attachDomainAutoFormat(inp);
            inp.oninput = () => inp.classList.toggle("needs-manual", inp.value.trim() === "");
            box.appendChild(inp);
        }
        grid.appendChild(box);
    });
    window.refreshIcons?.();
}

function prioColor(p) {
    return p === "Excellent" ? "#22c55e" : p === "Very Good" ? "#a78bfa" : p === "Good" ? "#38bdf8" : p === "Average" ? "#f59e0b" : "#ef4444";
}

function renderKgrTab() {
    const kws = CURRENT_DATA.keywords || [];
    const gold = kws.filter((k) => k.kgr !== null && k.kgr <= 0.25).length;
    const exc = kws.filter((k) => k.score_rating === "Excellent").length;
    const vg = kws.filter((k) => k.score_rating === "Very Good").length;
    if ($("kgrGoldenBadge")) $("kgrGoldenBadge").textContent = gold;

    if ($("kgrSummaryGrid")) {
        const ms = CURRENT_DATA.math_summary || {};
        $("kgrSummaryGrid").innerHTML = [
            ["Total Keywords", kws.length, "#f3f4f6"],
            ["Golden Ratio (<=0.25)", gold, "#22c55e"],
            ["Long-tail Ratio", `${ms.long_tail_ratio || 0}%`, "#38bdf8"],
            ["Excellent (85-100)", exc, "#22c55e"],
            ["Very Good (70-84)", vg, "#a78bfa"],
        ].map(([l, v, c]) => `<div class="sketch-box" style="padding:10px 12px;border-top:2px solid ${c};"><div style="font-size:11px;color:#9ca3af;">${l}</div><div style="font-size:18px;font-weight:700;color:${c};">${v}</div></div>`).join("");
    }

    const tbody = $("kgrTableBody"); if (!tbody) return;
    const q = ($("kgrSearchInput")?.value || "").trim().toLowerCase();
    const pf = $("kgrStatusFilter")?.value || "ALL";
    const list = kws.filter((k) => (!q || k.keyword.toLowerCase().includes(q)) && (pf === "ALL" || k.score_rating === pf));
    if (!list.length) { tbody.innerHTML = `<tr><td colspan="15" style="padding:16px;text-align:center;color:#9ca3af;">No keywords found.</td></tr>`; return; }

    tbody.innerHTML = "";
    const mc = (v) => (v === null || v === undefined || String(v).trim() === "" ? "needs-manual" : "");
    list.forEach((k, idx) => {
        const tr = document.createElement("tr"); tr.dataset.kid = k.id; tr.style.borderBottom = "1px solid #272b36";
        tr.innerHTML = `
            <td style="padding:5px;border:1px solid #272b36;">${idx + 1}</td>
            <td style="padding:5px;border:1px solid #272b36;min-width:155px;"><div class="kw-cp" style="font-weight:700;color:#f3f4f6;">${k.keyword}</div><div style="font-size:10px;color:#9ca3af;">${k.kw_category} • ${k.word_count || 1}w</div></td>
            <td style="padding:5px;border:1px solid #272b36;"><input type="number" class="sharp-input kv-vol ${mc(k.search_volume)}" style="width:68px;padding:4px;" value="${k.search_volume ?? ""}" /></td>
            <td style="padding:5px;border:1px solid #272b36;"><input type="number" step="0.1" class="sharp-input kv-kd ${mc(k.kd)}" style="width:54px;padding:4px;" value="${k.kd ?? ""}" /></td>
            <td style="padding:5px;border:1px solid #272b36;"><input type="number" class="sharp-input kv-ait ${mc(k.allintitle)}" style="width:62px;padding:4px;" value="${k.allintitle ?? ""}" /></td>
            <td style="padding:5px;border:1px solid #272b36;"><input type="number" class="sharp-input kv-comp ${mc(k.competitor_count)}" style="width:62px;padding:4px;" value="${k.competitor_count ?? ""}" /></td>
            <td style="padding:5px;border:1px solid #272b36;"><input type="number" step="0.01" class="sharp-input kv-cpc ${mc(k.cpc)}" style="width:58px;padding:4px;" value="${k.cpc ?? ""}" /></td>
            <td style="padding:5px;border:1px solid #272b36;"><input type="number" class="sharp-input kv-tavg ${mc(k.trends_interest)}" style="width:56px;padding:4px;" value="${k.trends_interest ?? ""}" /></td>
            <td style="padding:5px;border:1px solid #272b36;white-space:nowrap;">
                <input type="number" step="0.1" class="sharp-input kv-tcur ${mc(k.trends_current)}" style="width:48px;padding:4px;display:inline-block;" value="${k.trends_current ?? ""}" placeholder="Cur" />
                <input type="number" step="0.1" class="sharp-input kv-tprev ${mc(k.trends_previous)}" style="width:48px;padding:4px;display:inline-block;" value="${k.trends_previous ?? ""}" placeholder="Prev" />
            </td>
            <td style="padding:5px;border:1px solid #272b36;"><input type="number" step="0.1" class="sharp-input kv-reg ${mc(k.regional_interest)}" style="width:56px;padding:4px;" value="${k.regional_interest ?? ""}" /></td>
            <td style="padding:5px;border:1px solid #272b36;"><input type="number" step="0.1" class="sharp-input kv-std ${mc(k.trends_std_dev)}" style="width:54px;padding:4px;" value="${k.trends_std_dev ?? ""}" /></td>
            <td style="padding:5px;border:1px solid #272b36;"><input type="number" class="sharp-input kv-int ${mc(k.intent_rating)}" style="width:58px;padding:4px;" value="${k.intent_rating ?? ""}" /></td>
            <td style="padding:5px;border:1px solid #272b36;white-space:nowrap;">
                <input type="number" class="sharp-input kv-weak ${mc(k.weak_ranking_pages)}" style="width:46px;padding:4px;display:inline-block;" value="${k.weak_ranking_pages ?? ""}" placeholder="W" />
                <input type="number" class="sharp-input kv-anal ${mc(k.analyzed_serp_pages)}" style="width:46px;padding:4px;display:inline-block;" value="${k.analyzed_serp_pages ?? ""}" placeholder="A" />
            </td>
            <td style="padding:5px;border:1px solid #272b36;min-width:110px;">
                <div>KGR: <strong>${fmt(k.kgr)}</strong></div>
                <div style="color:${prioColor(k.score_rating)};font-weight:700;">${k.opportunity_score}/100 (${k.score_rating})</div>
            </td>
            <td style="padding:5px;border:1px solid #272b36;"><button class="sharp-btn sharp-btn-primary kv-save" style="padding:4px 8px;"><i data-lucide="save" class="lucide" style="width:12px;height:12px;"></i></button></td>
        `;
                const rowChk = tr.querySelector(".master-row-chk");
        if (rowChk) {
            rowChk.dataset.idx = String(idx);
            rowChk.addEventListener("click", (e) => {
                const allChks = Array.from(document.querySelectorAll(".master-row-chk"));
                const curIdx = allChks.indexOf(rowChk);
                if (e.shiftKey && LAST_MASTER_CHK_IDX !== null && LAST_MASTER_CHK_IDX !== curIdx) {
                    const [start, end] = [Math.min(LAST_MASTER_CHK_IDX, curIdx), Math.max(LAST_MASTER_CHK_IDX, curIdx)];
                    for (let i = start; i <= end; i++) {
                        allChks[i].checked = rowChk.checked;
                    }
                }
                LAST_MASTER_CHK_IDX = curIdx;
            });
        }
        bindKwCopy(tr.querySelector(".kw-cp"), k.keyword);
        tr.querySelector(".kv-save").onclick = async () => {
            const p = {
                search_volume: numVal(tr.querySelector(".kv-vol")), kd: numVal(tr.querySelector(".kv-kd")), allintitle: numVal(tr.querySelector(".kv-ait")),
                competitor_count: numVal(tr.querySelector(".kv-comp")), cpc: numVal(tr.querySelector(".kv-cpc")), trends_interest: numVal(tr.querySelector(".kv-tavg")),
                trends_current: numVal(tr.querySelector(".kv-tcur")), trends_previous: numVal(tr.querySelector(".kv-tprev")),
                regional_interest: numVal(tr.querySelector(".kv-reg")), trends_std_dev: numVal(tr.querySelector(".kv-std")),
                intent_rating: numVal(tr.querySelector(".kv-int")), weak_ranking_pages: numVal(tr.querySelector(".kv-weak")), analyzed_serp_pages: numVal(tr.querySelector(".kv-anal")),
            };
            await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/keywords/${k.id}`, { method: "PATCH", body: JSON.stringify(p) });
            await loadProjectDetail(CURRENT_PID);
        };
        tbody.appendChild(tr);
    });
    window.refreshIcons?.();
}

function openDetailsModal(k) {
    const m = $("kwDetailsModal"), b = $("kwDetBody"); if (!m || !b) return;
    $("kwDetTitle").textContent = `${k.keyword} — ${k.opportunity_score}/100 (${k.score_rating} → ${k.recommendation})`;
    let bd = {}; try { bd = JSON.parse(k.score_breakdown_json || "{}"); } catch {}

    const reportRows = [
        ["Keyword", k.keyword], ["Country / Language", `${k.target_country || "—"} / ${k.target_language || "—"}`],
        ["Search Volume", fmt(k.search_volume)], ["Trends Average", fmt(k.trends_interest)],
        ["Trends Growth %", fmt(k.trend_growth, "%")], ["Allintitle", fmt(k.allintitle)],
        ["KD (Manual)", fmt(k.kd)], ["KGR (Allintitle ÷ Vol)", `${fmt(k.kgr)} (${k.kgr_status})`],
        ["Keyword Efficiency (Vol ÷ KD)", fmt(k.kw_efficiency)], ["Keyword Opportunity", fmt(k.math_opp_score)],
        ["Relative Demand %", fmt(k.relative_demand, "%")], ["SERP Competition Ratio", fmt(k.serp_comp_ratio)],
        ["Long-tail (Words / Score)", `${(k.word_count || 1) >= 4 ? "Yes" : "No"} (${k.word_count || 1}w • ${fmt(k.long_tail_score)})`],
        ["CPC / CPC Value Score", `$${fmt(k.cpc)} / ${fmt(k.cpc_value_score)}`],
        ["Content Opportunity (100−KD)", fmt(k.content_opp_score)], ["Regional Demand", fmt(k.regional_demand_score)],
        ["Trend Stability", fmt(k.trend_stability_score)], ["Search Intent / Rating", `${k.search_intent} (${fmt(k.intent_rating)})`],
        ["SERP Weakness", fmt(k.serp_weakness_score)], ["Final Score / Confidence", `${k.opportunity_score}/100 (${k.confidence_score}% weight)`],
        ["Priority / Decision", `${k.score_rating} → ${k.recommendation}`],
    ].map(([l, v]) => `<tr><td style="padding:5px 8px;border:1px solid #272b36;color:#9ca3af;">${l}</td><td style="padding:5px 8px;border:1px solid #272b36;font-weight:700;">${v}</td></tr>`).join("");

    const weightRows = Object.entries(bd).map(([key, obj]) =>
        `<tr><td style="padding:5px 8px;border:1px solid #272b36;">${key} (${obj.weight}%)</td><td style="padding:5px 8px;border:1px solid #272b36;color:#a78bfa;font-weight:700;">${obj.score !== null ? obj.score + " / " + obj.weight : "Missing"}</td><td style="padding:5px 8px;border:1px solid #272b36;color:#9ca3af;">${obj.note || "—"}</td></tr>`
    ).join("");

    b.innerHTML = `
        <div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px;">
            <div><div style="font-size:11px;color:#ef4444;font-weight:700;margin-bottom:6px;">KEYWORD REPORT & 14-MATRIX</div><table style="width:100%;border-collapse:collapse;font-size:11.5px;"><tbody>${reportRows}</tbody></table></div>
            <div><div style="font-size:11px;color:#ef4444;font-weight:700;margin-bottom:6px;">100-POINT SCORING WEIGHTS</div><table style="width:100%;border-collapse:collapse;font-size:11.5px;"><tbody>${weightRows}</tbody></table></div>
        </div>`;
    m.classList.add("open");
}

function renderMasterTable() {
    const tbody = $("masterTableBody"); if (!tbody) return;
    const q = ($("masterSearchInput")?.value || "").trim().toLowerCase();
    const cf = $("masterCatFilter")?.value || "ALL";
    const list = (CURRENT_DATA.keywords || []).filter((k) => (cf === "ALL" || k.kw_category === cf) && (!q || k.keyword.toLowerCase().includes(q) || (k.assigned_topic || "").toLowerCase().includes(q)));
    if (!list.length) { tbody.innerHTML = `<tr><td colspan="15" style="padding:18px;text-align:center;color:#9ca3af;">No keywords yet.</td></tr>`; return; }

    tbody.innerHTML = "";
    list.forEach((k, idx) => {
        const tr = document.createElement("tr"); tr.style.borderBottom = "1px solid #272b36";
        const links = String(k.source_link || "").split(/[\n,]+/).map((s) => s.trim()).filter((s) => s.length > 3).map((s) => (/^https?:\/\//i.test(s) ? s : "https://" + s));
        const linkBtns = links.slice(0, 2).map((u, i) => `<a href="${u}" target="_blank" rel="noopener" class="sharp-btn" style="padding:2px 6px;font-size:10px;margin-top:3px;">Use Link${links.length > 1 ? " " + (i + 1) : ""}</a>`).join(" ");
        const pCol = prioColor(k.score_rating);

        tr.innerHTML = `
            <td style="padding:6px;border:1px solid #272b36;text-align:center;"><input type="checkbox" class="master-row-chk" data-kid="${k.id}" /><div style="font-size:10px;color:#9ca3af;">${idx + 1}</div></td>
            <td style="padding:6px;border:1px solid #272b36;min-width:165px;"><div class="kw-cp" style="font-weight:700;color:#f3f4f6;">${k.keyword}</div><div style="font-size:10px;color:#9ca3af;">${k.word_count || 1} words • ${k.content_type || "Blog"}</div></td>
            <td style="padding:6px;border:1px solid #272b36;font-size:11px;"><strong>${k.kw_category}</strong><div style="color:#9ca3af;">${k.target_country || "—"} | ${k.target_language || "—"}</div></td>
            <td style="padding:6px;border:1px solid #272b36;font-weight:700;">${fmt(k.search_volume)}</td>
            <td style="padding:6px;border:1px solid #272b36;font-size:11px;">Avg: <strong>${fmt(k.trends_interest)}</strong><div style="color:#a78bfa;">Growth: ${fmt(k.trend_growth, "%")}</div></td>
            <td style="padding:6px;border:1px solid #272b36;font-size:11px;">AIT: <strong>${fmt(k.allintitle)}</strong><div>KD: <strong>${fmt(k.kd)}</strong></div></td>
            <td style="padding:6px;border:1px solid #272b36;font-weight:700;color:${k.kgr !== null && k.kgr <= 0.25 ? "#22c55e" : "#9ca3af"};">${fmt(k.kgr)}<div style="font-size:10px;">${k.kgr_status}</div></td>
            <td style="padding:6px;border:1px solid #272b36;font-size:11px;">Eff: <strong>${fmt(k.kw_efficiency)}</strong><div>Opp: <strong>${fmt(k.math_opp_score)}</strong></div></td>
            <td style="padding:6px;border:1px solid #272b36;font-size:11px;">CPC: <strong>$${fmt(k.cpc)}</strong><div>LT: <strong>${(k.word_count || 1) >= 4 ? "Yes" : "No"}</strong> (${fmt(k.long_tail_score)})</div></td>
            <td style="padding:6px;border:1px solid #272b36;font-size:11px;">${k.search_intent} (${fmt(k.intent_rating)})<div>Weak: <strong>${fmt(k.serp_weakness_score)}</strong></div></td>
            <td style="padding:6px;border:1px solid #272b36;font-size:10.5px;">Rel: ${fmt(k.relative_demand)}%<br/>Reg: ${fmt(k.regional_demand_score)} | Stab: ${fmt(k.trend_stability_score)}</td>
            <td style="padding:6px;border:1px solid #272b36;"><strong style="color:${pCol};font-size:13px;">${k.opportunity_score}</strong><div style="font-size:10.5px;color:${pCol};">${k.score_rating}</div><div style="font-size:10px;color:#9ca3af;">Conf: ${k.confidence_score}%</div></td>
            <td style="padding:6px;border:1px solid #272b36;font-weight:700;color:${pCol};">${k.recommendation}</td>
            <td style="padding:6px;border:1px solid #272b36;min-width:160px;font-size:11px;"><div>${k.assigned_topic || "—"} (${k.usage_count || 1}x)</div><div>${linkBtns}</div></td>
            <td style="padding:6px;border:1px solid #272b36;white-space:nowrap;">
                <button class="sharp-btn tbl-det" style="padding:4px 7px;" title="Full Report & 14-Matrix"><i data-lucide="info" class="lucide" style="width:12px;height:12px;"></i></button>
                <button class="sharp-btn tbl-ait" style="padding:4px 7px;" title="Fetch Real Allintitle"><i data-lucide="zap" class="lucide" style="width:12px;height:12px;"></i></button>
                <button class="sharp-btn sharp-btn-danger tbl-del" style="padding:4px 7px;" title="Delete"><i data-lucide="trash-2" class="lucide" style="width:12px;height:12px;"></i></button>
            </td>
        `;
                const rowChk = tr.querySelector(".master-row-chk");
        if (rowChk) {
            rowChk.dataset.idx = String(idx);
            rowChk.addEventListener("click", (e) => {
                const allChks = Array.from(document.querySelectorAll(".master-row-chk"));
                const curIdx = allChks.indexOf(rowChk);
                if (e.shiftKey && LAST_MASTER_CHK_IDX !== null && LAST_MASTER_CHK_IDX !== curIdx) {
                    const [start, end] = [Math.min(LAST_MASTER_CHK_IDX, curIdx), Math.max(LAST_MASTER_CHK_IDX, curIdx)];
                    for (let i = start; i <= end; i++) {
                        allChks[i].checked = rowChk.checked;
                    }
                }
                LAST_MASTER_CHK_IDX = curIdx;
            });
        }
        bindKwCopy(tr.querySelector(".kw-cp"), k.keyword);
        tr.querySelector(".tbl-det").onclick = () => openDetailsModal(k);
        tr.querySelector(".tbl-ait").onclick = async () => {
            const r = await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/keywords/${k.id}/serp-allintitle`, { method: "POST" });
            if (!r.ok) alert((await r.json()).detail || "Failed");
            await loadProjectDetail(CURRENT_PID);
        };
        tr.querySelector(".tbl-del").onclick = async () => {
            if (!confirm(`Delete "${k.keyword}"?`)) return;
            await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/keywords/${k.id}`, { method: "DELETE" });
            await loadProjectDetail(CURRENT_PID);
        };
        tbody.appendChild(tr);
    });
    window.refreshIcons?.();
}

function renderDashboard() {
    const kws = CURRENT_DATA.keywords || [];
    if ($("krKpiGrid")) {
        const ms = CURRENT_DATA.math_summary || {};
        $("krKpiGrid").innerHTML = [
            ["Total Keywords", kws.length, "#f3f4f6"],
            ["Long-tail Ratio", `${ms.long_tail_ratio || 0}%`, "#38bdf8"],
            ["Excellent (85+)", kws.filter((k) => k.score_rating === "Excellent").length, "#22c55e"],
            ["Very Good (70-84)", kws.filter((k) => k.score_rating === "Very Good").length, "#a78bfa"],
            ["Golden KGR (<=0.25)", kws.filter((k) => k.kgr !== null && k.kgr <= 0.25).length, "#ef4444"],
        ].map(([l, v, c]) => `<div class="sketch-box" style="padding:12px;border-top:2px solid ${c};"><div style="font-size:11px;color:#9ca3af;">${l}</div><div style="font-size:20px;font-weight:700;color:${c};">${v}</div></div>`).join("");
    }
    if (typeof Chart === "undefined" || !$("chartCategory") || !$("chartScore")) return;
    const cats = ["PK", "SPK", "GUK", "WK", "Commercial", "Golden Ratio"];
    CHART_CAT?.destroy();
    CHART_CAT = new Chart($("chartCategory"), { type: "bar", data: { labels: cats, datasets: [{ data: cats.map((c) => kws.filter((k) => k.kw_category === c).length), backgroundColor: "#7c3aed" }] }, options: { plugins: { legend: { display: false } } } });
    const prios = ["Poor", "Average", "Good", "Very Good", "Excellent"];
    CHART_SCORE?.destroy();
    CHART_SCORE = new Chart($("chartScore"), { type: "bar", data: { labels: prios, datasets: [{ data: prios.map((p) => kws.filter((k) => k.score_rating === p).length), backgroundColor: ["#ef4444", "#f59e0b", "#38bdf8", "#a78bfa", "#22c55e"] }] }, options: { plugins: { legend: { display: false } } } });
}

function initDropzones() {
    document.querySelectorAll(".dropzone-card").forEach((card) => {
        const inp = $(card.dataset.input), pill = $(`pill-${card.dataset.input}`); if (!inp || !pill) return;
        const upd = () => {
            const n = inp.files.length; card.classList.toggle("has-files", n > 0);
            pill.innerHTML = n ? `<span>${n} file(s): ${Array.from(inp.files).map((f) => f.name).join(", ")}</span>` : `<i data-lucide="file-up" class="lucide"></i><span>Drop or click to browse</span>`;
            window.refreshIcons?.();
        };
        card.onclick = () => inp.click(); inp.onchange = upd;
        card.ondragover = (e) => { e.preventDefault(); card.classList.add("drag-over"); };
        card.ondragleave = () => card.classList.remove("drag-over");
        card.ondrop = (e) => { e.preventDefault(); card.classList.remove("drag-over"); if (e.dataTransfer.files.length) { inp.files = e.dataTransfer.files; upd(); } };
        card._reset = upd;
    });
}

function initColumnMapper() {
    const fInp = $("mapFileInput"), pBtn = $("mapPreviewBtn"), rBtn = $("mapRunBtn"); if (!fInp || !pBtn || !rBtn) return;
    const mCol = (wId, iId, hdrs, g) => {
        const def = hdrs.find((h) => g.some((x) => h.toLowerCase().includes(x))) || "";
        mountDd(wId, { options: [{ value: "", label: "— Skip —" }, ...hdrs.map((h) => ({ value: h, label: h }))], value: def, searchable: true, inputId: iId });
    };
    const preview = async (sheet = "") => {
        if (!CURRENT_PID || !fInp.files.length) return alert("প্রজেক্ট ও ফাইল সিলেক্ট করুন।");
        const fd = new FormData(); fd.append("file", fInp.files[0]); if (sheet) fd.append("sheet_name", sheet);
        const token = await (await initFirebaseAuth()).currentUser.getIdToken();
        const res = await fetch(`/api/keyword-research/projects/${CURRENT_PID}/preview-columns`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: fd });
        const out = await res.json(); if (!res.ok) return alert(out.detail || "Preview failed");
        MAPPED_H_IDX = out.header_row_index || 0; MAPPED_SHEET = out.selected_sheet || "";
        $("mapControlsWrap").style.display = "block";
        mountDd("mapSheetWrap", { options: (out.sheets || [MAPPED_SHEET]).map((s) => ({ value: s, label: s })), value: MAPPED_SHEET, searchable: false, onChange: (ns) => { if (ns && ns !== MAPPED_SHEET) preview(ns); } });
        $("mapSheetInfo").textContent = `Sheet: ${MAPPED_SHEET} | Cols: ${out.headers.length} | Rows: ${out.total_rows}`;
        const h = out.headers || [];
        mCol("mapColKeywordWrap", "mapColKeyword", h, ["keyword", "query", "term"]);
        mCol("mapColVolumeWrap", "mapColVolume", h, ["volume", "search", "msv"]);
        mCol("mapColKdWrap", "mapColKd", h, ["kd", "difficulty"]);
        mCol("mapColAitWrap", "mapColAit", h, ["allintitle", "intitle"]);
        mCol("mapColCompWrap", "mapColComp", h, ["competitor", "comp"]);
        mCol("mapColCpcWrap", "mapColCpc", h, ["cpc", "bid"]);
        mCol("mapColInterestWrap", "mapColInterest", h, ["trend", "interest"]);
        mCol("mapColRegWrap", "mapColReg", h, ["region", "geo"]);
        mCol("mapColCatWrap", "mapColCat", h, ["category", "cat"]);
        mCol("mapColTopicWrap", "mapColTopic", h, ["topic"]);
        mCol("mapColLinkWrap", "mapColLink", h, ["link", "url"]);
        mountDd("mapModeWrap", { options: [{ value: "import_and_enrich", label: "Import All + Update" }, { value: "enrich_manual_only", label: "Match Manual Only" }], value: "import_and_enrich", searchable: false, inputId: "mapMode" });
    };
    pBtn.onclick = () => preview(""); fInp.onchange = () => { if (fInp.files.length) preview(""); };
    rBtn.onclick = async () => {
        const kwCol = $("mapColKeyword")?.value || ""; if (!kwCol) return alert("Keyword কলাম সিলেক্ট করুন।");
        const mp = { header_row_index: MAPPED_H_IDX, sheet_name: MAPPED_SHEET, keyword_col: kwCol, volume_col: $("mapColVolume")?.value || "", kd_col: $("mapColKd")?.value || "", allintitle_col: $("mapColAit")?.value || "", comp_col: $("mapColComp")?.value || "", cpc_col: $("mapColCpc")?.value || "", interest_col: $("mapColInterest")?.value || "", reg_int_col: $("mapColReg")?.value || "", category_col: $("mapColCat")?.value || "", topic_col: $("mapColTopic")?.value || "", source_link_col: $("mapColLink")?.value || "", mode: $("mapMode")?.value || "import_and_enrich" };
        const fd = new FormData(); fd.append("file", fInp.files[0]); fd.append("mapping_json", JSON.stringify(mp));
        const token = await (await initFirebaseAuth()).currentUser.getIdToken();
        const out = await (await fetch(`/api/keyword-research/projects/${CURRENT_PID}/import-mapped`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: fd })).json();
        $("mapStatusMsg").textContent = `Done! Added: ${out.added} | Updated: ${out.updated} | Skipped: ${out.skipped}`;
        await loadProjectDetail(CURRENT_PID);
    };
}

async function downloadExport(fmt) {
    if (!CURRENT_PID) return alert("প্রথমে একটি প্রজেক্ট সিলেক্ট করুন।");
    try {
        const token = await (await initFirebaseAuth()).currentUser.getIdToken();
        const cols = Array.from(document.querySelectorAll(".exp-col-chk:checked")).map((c) => c.value).join(",");
        const url = `/api/keyword-research/projects/${CURRENT_PID}/export/${fmt}${cols ? "?cols=" + encodeURIComponent(cols) : ""}`;
        const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) {
            alert(`Export ব্যর্থ হয়েছে (HTTP ${res.status})`);
            return;
        }
        const blob = await res.blob();
        const objUrl = URL.createObjectURL(blob);
        let doc = document;
        try { if (window.top && window.top.document) doc = window.top.document; } catch {}
        const a = doc.createElement("a");
        a.href = objUrl;
        a.download = `${CURRENT_PID}_matrix.${fmt}`;
        a.style.display = "none";
        doc.body.appendChild(a);
        a.click();
        setTimeout(() => { a.remove(); URL.revokeObjectURL(objUrl); }, 1500);
        showToast(`Downloaded ${CURRENT_PID}_matrix.${fmt}`);
    } catch (e) {
        alert(`ডাউনলোড এরর: ${e?.message || e}`);
    }
}

function bindEvents() {
    mountStaticDropdowns(); initDropzones(); initColumnMapper();
    if ($("exportColsWrap")) $("exportColsWrap").innerHTML = EXPORT_COLS.map(([k, l, c]) => `<label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;"><input type="checkbox" class="exp-col-chk" value="${k}" ${c ? "checked" : ""} /><span>${l}</span></label>`).join("");
    document.querySelectorAll(".mode-tab").forEach((b) => (b.onclick = () => switchTab(b.dataset.tab)));
    $("krNewProjectBtn").onclick = () => $("krNewProjModal").classList.add("open");
    $("krCancelProjBtn").onclick = () => $("krNewProjModal").classList.remove("open");
    $("closeKwDetBtn").onclick = () => $("kwDetailsModal").classList.remove("open");

    $("krConfirmProjBtn").onclick = async () => {
        const title = $("krNpTitle").value.trim(); if (!title) return;
        const out = await (await apiFetch("/api/keyword-research/projects", { method: "POST", body: JSON.stringify({ title, website_name: $("krNpWebsite").value.trim(), website_url: formatDomainUrl($("krNpUrl").value), main_niche: $("krNpNiche").value.trim(), target_country: $("krNpCountry").value.trim(), target_language: $("krNpLang").value.trim() }) })).json();
        CURRENT_PID = out.id; $("krNpTitle").value = ""; $("krNewProjModal").classList.remove("open"); await loadProjects();
    };

    $("krDeleteProjectBtn").onclick = async () => {
        if (!CURRENT_PID || !confirm("এই প্রজেক্ট ও সব কিওয়ার্ড স্থায়ীভাবে ডিলিট করবেন?")) return;
        await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}`, { method: "DELETE" }); CURRENT_PID = null; await loadProjects();
    };

                $("krUploadBtn").onclick = async () => {
        if (!CURRENT_PID) return alert("প্রথমে একটি প্রজেক্ট সিলেক্ট করুন।");
        const fd = new FormData();
        fd.append("trend_period", $("uploadTrendPeriod")?.value || "Past 12 Months");
        const segPairs = [
            ["trends_time_series_files", "segTimeSeriesInput"],
            ["trends_by_region_files", "segByRegionInput"],
            ["rising_topics_files", "segRisingTopicsInput"],
            ["rising_queries_files", "segRisingQueriesInput"],
            ["top_topics_files", "segTopTopicsInput"],
            ["top_queries_files", "segTopQueriesInput"],
        ];
        let cnt = 0;
        segPairs.forEach(([k, id]) => {
            const el = $(id);
            if (!el || !el.files) return;
            for (const f of el.files) { fd.append(k, f); cnt++; }
        });
        if (!cnt) return alert("অন্তত ১টি ফাইল সিলেক্ট করুন।");

        const btn = $("krUploadBtn");
        const st = $("krUploadStatus");
        btn.disabled = true;
        st.style.color = "#a78bfa";
        st.textContent = `${cnt}টি ফাইল অ্যানালাইসিস হচ্ছে...`;

        try {
            const token = await (await initFirebaseAuth()).currentUser.getIdToken();
            const res = await fetch(`/api/keyword-research/projects/${CURRENT_PID}/upload`, {
                method: "POST",
                headers: { Authorization: `Bearer ${token}` },
                body: fd,
            });
            const rawText = await res.text();
            let out = {};
            try { out = JSON.parse(rawText); } catch { out = { detail: `Server Error (${res.status})` }; }
            if (!res.ok) {
                st.style.color = "#ef4444";
                st.textContent = `এরর: ${out.detail || res.status}`;
                return;
            }
            st.style.color = "#22c55e";
            st.textContent = `সম্পন্ন! Extracted: ${out.total_extracted} | Added: ${out.added} | Merged: ${out.merged_duplicates}`;
            segPairs.forEach(([, id]) => { const el = $(id); if (el) el.value = ""; });
            document.querySelectorAll(".dropzone-card").forEach((c) => c._reset?.());
            await loadProjectDetail(CURRENT_PID);
        } catch (err) {
            st.style.color = "#ef4444";
            st.textContent = `নেটওয়ার্ক/টাইমআউট এরর: ${err?.message || "আবার চেষ্টা করুন"}`;
        } finally {
            btn.disabled = false;
        }
    };

    $("manPasteBtn").onclick = async () => {
        if (!CURRENT_PID || !$("manPasteArea").value.trim()) return alert("প্রজেক্ট ও কিওয়ার্ড দিন।");
        const payload = {
            raw_text: $("manPasteArea").value.trim(), category: $("manCategory")?.value || "GUK", separator: $("manSeparator")?.value || "auto",
            target_country: $("manCountry").value.trim(), target_language: $("manLang").value.trim(), search_intent: $("manIntent").value.trim(),
            content_type: $("manContentType")?.value.trim() || "Blog", assigned_topic: $("manTopic").value.trim(), source_link: $("manSourceLink").value.trim(),
            usage_count: Number($("manUsage").value) || 1, search_volume: numVal($("manVolume")), kd: numVal($("manKd")), allintitle: numVal($("manAllintitle")),
            competitor_count: numVal($("manCompCount")), cpc: numVal($("manCpc")), trends_interest: numVal($("manTrendsAvg")),
            trends_current: numVal($("manTrendsCur")), trends_previous: numVal($("manTrendsPrev")), regional_interest: numVal($("manRegInt")),
            trends_std_dev: numVal($("manStdDev")), intent_rating: numVal($("manIntentRating")), weak_ranking_pages: numVal($("manWeakPages")), analyzed_serp_pages: numVal($("manAnalPages")),
        };
        const out = await (await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/manual-add`, { method: "POST", body: JSON.stringify(payload) })).json();
        $("manPasteStatus").textContent = `সফল (${out.category})! Added: ${out.added} | Updated: ${out.updated}`;
        ["manPasteArea", "manVolume", "manKd", "manAllintitle", "manCompCount", "manCpc", "manTrendsAvg", "manTrendsCur", "manTrendsPrev", "manRegInt", "manStdDev", "manIntentRating", "manWeakPages", "manAnalPages", "manTopic", "manSourceLink"].forEach((id) => ($(id).value = ""));
        $("manUsage").value = "1";
        await loadProjectDetail(CURRENT_PID);
    };

    $("kgrSaveAllBtn").onclick = async () => {
        if (!CURRENT_PID) return;
        const items = Array.from(document.querySelectorAll("#kgrTableBody tr[data-kid]")).map((tr) => ({
            id: tr.dataset.kid, search_volume: numVal(tr.querySelector(".kv-vol")), kd: numVal(tr.querySelector(".kv-kd")),
            allintitle: numVal(tr.querySelector(".kv-ait")), competitor_count: numVal(tr.querySelector(".kv-comp")),
            cpc: numVal(tr.querySelector(".kv-cpc")), trends_interest: numVal(tr.querySelector(".kv-tavg")),
            trends_current: numVal(tr.querySelector(".kv-tcur")), trends_previous: numVal(tr.querySelector(".kv-tprev")),
            regional_interest: numVal(tr.querySelector(".kv-reg")), trends_std_dev: numVal(tr.querySelector(".kv-std")),
            intent_rating: numVal(tr.querySelector(".kv-int")), weak_ranking_pages: numVal(tr.querySelector(".kv-weak")), analyzed_serp_pages: numVal(tr.querySelector(".kv-anal")),
        }));
        const out = await (await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/kgr-bulk-update`, { method: "POST", body: JSON.stringify({ items }) })).json();
        $("kgrSaveAllMsg").textContent = `Saved ${out.updated} rows (Golden KGR: ${out.golden_count})`;
        await loadProjectDetail(CURRENT_PID);
    };

    $("saveNicheFormBtn").onclick = async () => {
        if (!CURRENT_PID) return;
        const nf = {}; document.querySelectorAll("[data-nf]").forEach((el) => (nf[el.dataset.nf] = el.value));
        await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/niche-form`, { method: "POST", body: JSON.stringify({ niche_form: nf }) });
        $("nicheFormStatus").textContent = "Saved!"; await loadProjectDetail(CURRENT_PID);
    };

    $("autoAllintitleAllBtn").onclick = async () => {
        if (!CURRENT_PID) return;
        const ids = Array.from(document.querySelectorAll(".master-row-chk:checked")).map((c) => c.dataset.kid);
        const r = await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/auto-allintitle-batch`, { method: "POST", body: JSON.stringify({ keyword_ids: ids, only_missing: ids.length === 0 }) });
        const out = await r.json();
        alert(r.ok ? `Updated ${out.updated} keywords (${out.source}). Remaining: ${out.remaining}` : (out.detail || "Failed"));
        await loadProjectDetail(CURRENT_PID);
    };

    $("bulkDeleteKwBtn").onclick = async () => {
        const ids = Array.from(document.querySelectorAll(".master-row-chk:checked")).map((c) => c.dataset.kid);
        if (!ids.length || !confirm(`Delete ${ids.length} selected keywords?`)) return;
        await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/bulk-delete-keywords`, { method: "POST", body: JSON.stringify({ keyword_ids: ids }) });
        await loadProjectDetail(CURRENT_PID);
    };

    const delPoorBtn = $("deletePoorKwBtn");
    if (delPoorBtn) {
        delPoorBtn.onclick = async () => {
            if (!CURRENT_PID) return;
            const poorCount = (CURRENT_DATA.keywords || []).filter((k) => k.score_rating === "Poor" || (k.opportunity_score || 0) < 40).length;
            if (!poorCount) return showToast("কোনো Poor (0-39) কিওয়ার্ড নেই।");
            if (!confirm(`মোট ${poorCount}টি Poor (0–39) কিওয়ার্ড স্থায়ীভাবে ডিলিট করবেন?`)) return;
            const r = await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/delete-poor`, { method: "POST" });
            const out = await r.json();
            if (r.ok) showToast(`Deleted ${out.deleted_count} Poor keywords!`);
            await loadProjectDetail(CURRENT_PID);
        };
    }

    $("bulkAssignBtn").onclick = async () => {
        if (!CURRENT_PID) return;
        const target = $("bulkTargetCat")?.value || "PK";
        const ids = target === "SELECTED" ? Array.from(document.querySelectorAll(".master-row-chk:checked")).map((c) => c.dataset.kid) : [];
        const r = await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/bulk-assign-category`, { method: "POST", body: JSON.stringify({ category: target === "SELECTED" ? "" : target, keyword_ids: ids, assigned_topic: $("bulkTopicInput").value.trim(), source_link: $("bulkSourceLinkInput").value.trim(), usage_count: numVal($("bulkUsageInput")) }) });
        const out = await r.json();
        $("bulkAssignStatus").textContent = r.ok ? `Updated ${out.updated_count} keywords.` : (out.detail || "Failed");
        ["bulkTopicInput", "bulkSourceLinkInput", "bulkUsageInput"].forEach((id) => ($(id).value = ""));
        await loadProjectDetail(CURRENT_PID);
    };

    $("masterSelectAllChk").onchange = (e) => document.querySelectorAll(".master-row-chk").forEach((c) => (c.checked = e.target.checked));
    $("masterSearchInput").oninput = renderMasterTable;
    $("kgrSearchInput").oninput = renderKgrTab;
    $("expCsvBtn").onclick = () => downloadExport("csv");
    $("expXlsxBtn").onclick = () => downloadExport("xlsx");
    $("expJsonBtn").onclick = () => downloadExport("json");
    $("expPdfBtn").onclick = () => window.print();
}

(async function boot() {
    bindEvents();
    await requireAdminSession();
    await loadWebsites();
    await loadProjects();
    window.refreshIcons?.();
})();







