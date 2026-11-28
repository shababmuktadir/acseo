import { requireAdminSession, apiFetch, initFirebaseAuth } from "/static/js/auth.js";
import { COUNTRIES, NICHES, LANGUAGES, createCustomDropdown, attachDomainAutoFormat, formatDomainUrl } from "/static/js/ui_dropdown.js?v=3";

let PROJECTS = [];
let WEBSITES = [];
let CURRENT_PID = null;
let CURRENT_DATA = { project: null, niche_form: {}, keywords: [], has_serpapi: false };
let CHART_CAT = null;
let CHART_SCORE = null;
let MAPPED_HEADER_IDX = 0;
let MAPPED_SHEET_NAME = "";

let npNicheDd = null;
let npCountryDd = null;
let npLangDd = null;

const NICHE_FIELDS = [
    { key: "website_name", label: "Website Name (Config)" },
    { key: "website_url", label: "Website URL (Auto-Formatted)", isUrl: true },
    { key: "main_niche", label: "Main Niche (Multi-Select)", multiList: NICHES, allowCustom: true },
    { key: "sub_niche", label: "Sub-Niche (Auto from File)" },
    { key: "parent_topic", label: "Parent Topic (Auto from File)" },
    { key: "target_country", label: "Target Countries (Multi-Select)", multiList: COUNTRIES },
    { key: "target_region", label: "Target Region" },
    { key: "target_language", label: "Target Languages (Multi-Select)", multiList: LANGUAGES },
    { key: "secondary_language", label: "Secondary Languages", multiList: LANGUAGES },
    { key: "target_audience", label: "Target Audience (Comma Separated)" },
    { key: "audience_location", label: "Audience Location" },
    { key: "search_engine", label: "Search Engine (Multi / Both)", multiList: ["All / Both", "Google", "Bing", "Firefox", "Yahoo", "DuckDuckGo", "YouTube"] },
    { key: "device_type", label: "Device Type (Multi / Both)", multiList: ["All / Both", "Desktop", "Mobile", "Tablet"] },
    { key: "keyword_type", label: "Keyword Type (Multi / All)", multiList: ["All", "Short-tail", "Long-tail", "Question (WH)", "Informational", "Commercial", "Transactional", "Navigational", "Golden Ratio (KGR)"] },
    { key: "trend_period", label: "Trend Analysis Period", singleList: ["Past 24 Hours", "Past 7 Days", "Past 6 Months", "Past 12 Months", "Custom Date Range"] },
    { key: "research_date", label: "Research Date (Auto)" },
    { key: "min_volume", label: "Minimum Search Volume" },
    { key: "max_kd", label: "Maximum Keyword Difficulty" },
    { key: "min_growth", label: "Minimum Trend Growth %" },
    { key: "max_allintitle", label: "Maximum Allintitle Competition" },
];

const EXPORT_COLS = [
    ["sl", "SL", true],
    ["keyword", "Keyword", true],
    ["kw_category", "Category", true],
    ["search_volume", "Volume", true],
    ["kd", "KD", true],
    ["allintitle", "Allintitle", true],
    ["kgr", "KGR (Golden Ratio)", true],
    ["kgr_status", "KGR Status", true],
    ["opportunity_score", "Score", true],
    ["usage_count", "Use Count", true],
    ["assigned_topic", "Topic", true],
    ["source_link", "Source Link", true],
    ["cpc", "CPC", false],
    ["trends_interest", "Trends Index", true],
    ["trend_growth", "Trend Growth %", true],
    ["target_country", "Country", true],
    ["target_language", "Language", true],
    ["target_audience", "Audience", true],
    ["recommendation", "Recommendation", true],
];

function showCopyToast(text) {
    let toast = document.getElementById("abseoCopyToast");
    if (!toast) {
        toast = document.createElement("div");
        toast.id = "abseoCopyToast";
        toast.style.cssText = "position:fixed;bottom:20px;right:20px;z-index:99999;background:#0d0f12;color:#f3f4f6;border:1px solid #7c3aed;padding:9px 14px;font-size:12px;box-shadow:0 8px 24px rgba(0,0,0,0.6);transition:opacity 0.2s ease;";
        document.body.appendChild(toast);
    }
    toast.textContent = text;
    toast.style.opacity = "1";
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { toast.style.opacity = "0"; }, 1800);
}

async function copyToClipboard(text) {
    try {
        await navigator.clipboard.writeText(text);
    } catch {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
    }
}

function attachKeywordCopy(el, kw) {
    if (!el || !kw) return;
    el.style.cursor = "pointer";
    el.title = `Click: Copy "${kw}" | Double-click: Copy "allintitle:${kw}"`;
    el.addEventListener("mouseenter", () => { el.style.color = "#a78bfa"; });
    el.addEventListener("mouseleave", () => { el.style.color = "#f3f4f6"; });

    let clickTimer = null;
    el.addEventListener("click", (e) => {
        e.stopPropagation();
        clearTimeout(clickTimer);
        clickTimer = setTimeout(async () => {
            await copyToClipboard(kw);
            showCopyToast(`Copied: ${kw}`);
        }, 220);
    });

    el.addEventListener("dblclick", async (e) => {
        e.stopPropagation();
        clearTimeout(clickTimer);
        const aitText = `allintitle:${kw}`;
        await copyToClipboard(aitText);
        showCopyToast(`Copied: ${aitText}`);
    });
}

function switchTab(tab) {
    document.querySelectorAll(".mode-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    ["upload", "niche", "kgr", "dashboard", "master"].forEach((t) => {
        const el = document.getElementById(`tab-${t}`);
        if (el) el.style.display = t === tab ? "block" : "none";
    });
    if (tab === "kgr") renderKgrTab();
    if (tab === "dashboard") renderDashboard();
    if (tab === "master") renderMasterTable();
}

function mountStaticDropdowns() {
    const mount = (id, cfg) => {
        const host = document.getElementById(id);
        if (!host) return null;
        host.innerHTML = "";
        const dd = createCustomDropdown(cfg);
        host.appendChild(dd);
        return dd;
    };

    mount("uploadTrendPeriodWrap", {
        options: ["Past 24 Hours", "Past 7 Days", "Past 6 Months", "Past 12 Months", "Custom Date Range"],
        value: "Past 12 Months",
        searchable: false,
        inputId: "uploadTrendPeriod",
    });

    mount("discCategoryWrap", {
        options: [
            { value: "AUTO", label: "Auto Category" },
            { value: "PK", label: "PK (Primary)" },
            { value: "SPK", label: "SPK (Secondary)" },
            { value: "GUK", label: "GUK (General)" },
            { value: "WK", label: "WK (WH Question)" },
            { value: "Commercial", label: "Commercial" },
            { value: "Golden Ratio", label: "Golden Ratio (KGR)" },
        ],
        value: "AUTO",
        searchable: false,
        inputId: "discCategory",
    });

    mount("discLangModeWrap", {
        options: [
            { value: "bn_to_en", label: "BN → EN (বাংলা থেকে ইংরেজি)" },
            { value: "en_to_bn", label: "EN → BN (ইংরেজি থেকে বাংলা)" },
            { value: "bilingual", label: "Both (BN + EN একসাথে)" },
            { value: "same", label: "Same Language Only" },
        ],
        value: "bn_to_en",
        searchable: false,
        inputId: "discLangMode",
    });

    mount("manCategoryWrap", {
        options: [
            { value: "PK", label: "PK (Primary)" },
            { value: "SPK", label: "SPK (Secondary)" },
            { value: "GUK", label: "GUK (General)" },
            { value: "WK", label: "WK (WH Question)" },
            { value: "Commercial", label: "Commercial" },
            { value: "Golden Ratio", label: "Golden Ratio (KGR)" },
        ],
        value: "GUK",
        searchable: false,
        inputId: "manCategory",
    });

    mount("manSeparatorWrap", {
        options: [
            { value: "auto", label: "Auto (Comma/Tab/Line)" },
            { value: "comma", label: "Comma Separated" },
            { value: "tab", label: "Tab Separated" },
            { value: "space", label: "Space Separated" },
        ],
        value: "auto",
        searchable: false,
        inputId: "manSeparator",
    });

    mount("masterCatFilterWrap", {
        options: [
            { value: "ALL", label: "All Categories" },
            { value: "PK", label: "PK (Primary)" },
            { value: "SPK", label: "SPK (Secondary)" },
            { value: "GUK", label: "GUK (General)" },
            { value: "WK", label: "WK (WH Question)" },
            { value: "Commercial", label: "Commercial" },
            { value: "Golden Ratio", label: "Golden Ratio (KGR)" },
        ],
        value: "ALL",
        searchable: false,
        inputId: "masterCatFilter",
        onChange: () => renderMasterTable(),
    });

    mount("kgrStatusFilterWrap", {
        options: [
            { value: "ALL", label: "All KGR Status" },
            { value: "GOLDEN", label: "Golden Ratio (<=0.25 & Vol<=250)" },
            { value: "LOW", label: "Low KGR (<=0.25)" },
            { value: "MOD", label: "Moderate (0.25 - 1.0)" },
            { value: "HIGH", label: "High Competition (>1.0)" },
            { value: "MISSING", label: "Missing Vol / Allintitle" },
        ],
        value: "ALL",
        searchable: false,
        inputId: "kgrStatusFilter",
        onChange: () => renderKgrTab(),
    });

    mount("bulkTargetCatWrap", {
        options: [
            { value: "SELECTED", label: "Checked Rows Only" },
            { value: "PK", label: "Category: PK (Primary)" },
            { value: "SPK", label: "Category: SPK (Secondary)" },
            { value: "GUK", label: "Category: GUK (General)" },
            { value: "WK", label: "Category: WK (Question)" },
            { value: "Commercial", label: "Category: Commercial" },
            { value: "Golden Ratio", label: "Category: Golden Ratio" },
            { value: "ALL", label: "All Project Keywords" },
        ],
        value: "PK",
        searchable: false,
        inputId: "bulkTargetCat",
    });

    attachDomainAutoFormat(document.getElementById("krNpUrl"));
    npNicheDd = mount("krNpNicheWrap", { options: NICHES, multi: true, allowCustom: true, inputId: "krNpNiche", placeholder: "Select multiple niches..." });
    npCountryDd = mount("krNpCountryWrap", { options: COUNTRIES, multi: true, inputId: "krNpCountry", placeholder: "Select target countries..." });
    npLangDd = mount("krNpLangWrap", { options: LANGUAGES, multi: true, inputId: "krNpLang", placeholder: "Select target languages..." });
}

async function loadWebsites() {
    const res = await apiFetch("/api/settings/websites");
    const data = await res.json();
    WEBSITES = data.websites || [];
    const opts = WEBSITES.map((w) => ({ value: w.id, label: `${w.website_name} (${w.target_country || "Global"})` }));

    const mHost = document.getElementById("krModalSitePickerWrap");
    if (mHost) {
        mHost.innerHTML = "";
        mHost.appendChild(
            createCustomDropdown({
                options: opts,
                placeholder: "Auto-fill from saved website...",
                onChange: (wid) => {
                    const w = WEBSITES.find((x) => x.id === wid);
                    if (!w) return;
                    document.getElementById("krNpWebsite").value = w.website_name || "";
                    document.getElementById("krNpUrl").value = formatDomainUrl(w.website_url || "");
                    if (npNicheDd) npNicheDd.setValue(w.main_niche || "");
                    if (npCountryDd) npCountryDd.setValue(w.target_country || "");
                    if (npLangDd) npLangDd.setValue(w.target_language || "");
                },
            })
        );
    }

    const nHost = document.getElementById("krWebsiteConfigPickerWrap");
    if (nHost) {
        nHost.innerHTML = "";
        nHost.appendChild(
            createCustomDropdown({
                options: opts,
                placeholder: "Load website config...",
                onChange: (wid) => {
                    const w = WEBSITES.find((x) => x.id === wid);
                    if (!w) return;
                    const nf = { ...(CURRENT_DATA.niche_form || {}) };
                    nf.website_name = w.website_name || "";
                    nf.website_url = formatDomainUrl(w.website_url || "");
                    nf.main_niche = w.main_niche || "";
                    nf.target_country = w.target_country || "";
                    nf.target_language = w.target_language || "";
                    nf.audience_location = w.target_country || "";
                    CURRENT_DATA.niche_form = nf;
                    renderNicheForm();
                },
            })
        );
    }
}

async function loadProjects() {
    const res = await apiFetch("/api/keyword-research/projects");
    const data = await res.json();
    PROJECTS = data.projects || [];
    const headerHost = document.getElementById("krProjectSelectWrap");
    const kgrHost = document.getElementById("kgrProjectSelectWrap");

    const mountEmpty = (h) => {
        if (!h) return;
        h.innerHTML = "";
        h.appendChild(createCustomDropdown({ options: [], placeholder: "No projects yet" }));
    };

    if (!PROJECTS.length) {
        mountEmpty(headerHost);
        mountEmpty(kgrHost);
        const modal = document.getElementById("krNewProjModal");
        if (modal) modal.classList.add("open");
        return;
    }
    if (!CURRENT_PID || !PROJECTS.some((p) => p.id === CURRENT_PID)) {
        CURRENT_PID = PROJECTS[0].id;
    }

    const projOpts = PROJECTS.map((p) => ({ value: p.id, label: `${p.title} (${p.id})` }));
    let headerDd = null;
    let kgrDd = null;

    const handleProjectSwitch = async (pid, source) => {
        if (!pid || pid === CURRENT_PID) return;
        CURRENT_PID = pid;
        if (source !== "header" && headerDd) headerDd.setValue(pid);
        if (source !== "kgr" && kgrDd) kgrDd.setValue(pid);
        await loadProjectDetail(CURRENT_PID);
    };

    if (headerHost) {
        headerHost.innerHTML = "";
        headerDd = createCustomDropdown({
            options: projOpts,
            value: CURRENT_PID,
            placeholder: "Select project...",
            onChange: (pid) => handleProjectSwitch(pid, "header"),
        });
        headerHost.appendChild(headerDd);
    }

    if (kgrHost) {
        kgrHost.innerHTML = "";
        kgrDd = createCustomDropdown({
            options: projOpts,
            value: CURRENT_PID,
            placeholder: "Load project...",
            onChange: (pid) => handleProjectSwitch(pid, "kgr"),
        });
        kgrHost.appendChild(kgrDd);
    }

    await loadProjectDetail(CURRENT_PID);
}

async function loadProjectDetail(pid) {
    const res = await apiFetch(`/api/keyword-research/projects/${pid}`);
    CURRENT_DATA = await res.json();
    const badge = document.getElementById("kwTotalBadge");
    if (badge) badge.textContent = (CURRENT_DATA.keywords || []).length;
    renderNicheForm();
    renderKgrTab();
    renderMasterTable();
    renderDashboard();
}

function renderNicheForm() {
    const grid = document.getElementById("nicheFormGrid");
    if (!grid) return;
    const nf = CURRENT_DATA.niche_form || {};
    grid.innerHTML = "";
    NICHE_FIELDS.forEach((f) => {
        const box = document.createElement("div");
        const val = nf[f.key] ?? "";
        const isEmpty = String(val).trim() === "";
        const badgeHtml = isEmpty ? `<span class="manual-badge">Manual</span>` : "";

        const lbl = document.createElement("label");
        lbl.style.cssText = "display:block;font-size:11px;color:#9ca3af;margin-bottom:4px;";
        lbl.innerHTML = `${f.label}${badgeHtml}`;
        box.appendChild(lbl);

        if (f.multiList || f.singleList) {
            const dd = createCustomDropdown({
                options: f.multiList || f.singleList,
                value: val,
                multi: Boolean(f.multiList),
                allowCustom: Boolean(f.allowCustom),
                searchable: Boolean(f.multiList),
                placeholder: "Select manually...",
                dataAttr: { key: "nf", val: f.key },
                onChange: (v) => {
                    const trig = dd.querySelector(".custom-dd-trigger");
                    if (trig) trig.classList.toggle("needs-manual", String(v).trim() === "");
                },
            });
            if (isEmpty) dd.querySelector(".custom-dd-trigger").classList.add("needs-manual");
            box.appendChild(dd);
        } else {
            const inp = document.createElement("input");
            inp.className = `sharp-input ${isEmpty ? "needs-manual" : ""}`;
            inp.dataset.nf = f.key;
            inp.value = String(val);
            inp.placeholder = "Missing in file — enter manually";
            if (f.isUrl) attachDomainAutoFormat(inp);
            inp.addEventListener("input", () => inp.classList.toggle("needs-manual", inp.value.trim() === ""));
            box.appendChild(inp);
        }
        grid.appendChild(box);
    });
    if (window.refreshIcons) window.refreshIcons();
}

function computeLiveKgr(ait, vol) {
    if (ait === null || vol === null || isNaN(ait) || isNaN(vol) || vol <= 0) {
        return { val: null, label: "Data Unavailable", color: "#9ca3af", bucket: "MISSING" };
    }
    const kgr = Math.round((ait / vol) * 10000) / 10000;
    if (vol <= 250 && kgr <= 0.25) return { val: kgr, label: "Golden Ratio (<=0.25)", color: "#22c55e", bucket: "GOLDEN" };
    if (kgr <= 0.25) return { val: kgr, label: "Ultra Low Comp (<=0.25)", color: "#a78bfa", bucket: "LOW" };
    if (kgr <= 1.0) return { val: kgr, label: "Moderate (0.25-1.0)", color: "#f59e0b", bucket: "MOD" };
    return { val: kgr, label: "High Competition (>1.0)", color: "#ef4444", bucket: "HIGH" };
}

function renderKgrTab() {
    const kws = CURRENT_DATA.keywords || [];
    let cGolden = 0, cLow = 0, cMod = 0, cHigh = 0, cMiss = 0;

    kws.forEach((k) => {
        const res = computeLiveKgr(k.allintitle, k.search_volume);
        if (res.bucket === "GOLDEN") cGolden++;
        else if (res.bucket === "LOW") cLow++;
        else if (res.bucket === "MOD") cMod++;
        else if (res.bucket === "HIGH") cHigh++;
        else cMiss++;
    });

    const badge = document.getElementById("kgrGoldenBadge");
    if (badge) badge.textContent = cGolden;

    const sumGrid = document.getElementById("kgrSummaryGrid");
    if (sumGrid) {
        sumGrid.innerHTML = [
            ["Total Keywords", kws.length, "#f3f4f6"],
            ["Golden Ratio (<=0.25)", cGolden, "#22c55e"],
            ["Ultra Low (<=0.25)", cLow, "#a78bfa"],
            ["Moderate (0.25-1.0)", cMod, "#f59e0b"],
            ["High (>1.0)", cHigh, "#ef4444"],
            ["Missing Data", cMiss, "#9ca3af"],
        ].map(([l, v, col]) => `<div class="sketch-box" style="padding:10px 12px;border-top:2px solid ${col};"><div style="font-size:11px;color:#9ca3af;">${l}</div><div style="font-size:19px;font-weight:700;color:${col};">${v}</div></div>`).join("");
    }

    const tbody = document.getElementById("kgrTableBody");
    if (!tbody) return;
    const q = (document.getElementById("kgrSearchInput")?.value || "").trim().toLowerCase();
    const fVal = document.getElementById("kgrStatusFilter")?.value || "ALL";

    const filtered = kws.filter((k) => {
        if (q && !k.keyword.toLowerCase().includes(q)) return false;
        const b = computeLiveKgr(k.allintitle, k.search_volume).bucket;
        if (fVal !== "ALL" && b !== fVal) return false;
        return true;
    });

    if (!filtered.length) {
        tbody.innerHTML = `<tr><td colspan="9" style="padding:18px;text-align:center;color:#9ca3af;">কোনো কিওয়ার্ড নেই। উপরে CSV/Excel আপলোড করুন অথবা ট্যাব ০১ থেকে কিওয়ার্ড যোগ করুন।</td></tr>`;
        return;
    }

    tbody.innerHTML = "";
    filtered.forEach((k, idx) => {
        const tr = document.createElement("tr");
        tr.dataset.kid = k.id;
        tr.style.borderBottom = "1px solid #272b36";

        const live = computeLiveKgr(k.allintitle, k.search_volume);
        const gAit = `https://www.google.com/search?q=${encodeURIComponent('allintitle:"' + k.keyword + '"')}`;
        const mCls = (v) => (v === null || v === undefined || String(v).trim() === "" ? "needs-manual" : "");

        tr.innerHTML = `
            <td style="padding:6px;border:1px solid #272b36;">${idx + 1}</td>
            <td style="padding:6px;border:1px solid #272b36;">
                <div class="kw-copy-target" style="font-weight:700;color:#f3f4f6;">${k.keyword}</div>
                <div style="font-size:10.5px;color:#a78bfa;">${k.kw_category} | Score: ${k.opportunity_score}/100</div>
            </td>
            <td style="padding:6px;border:1px solid #272b36;"><input type="number" class="sharp-input kgr-vol ${mCls(k.search_volume)}" style="padding:5px;" value="${k.search_volume ?? ""}" placeholder="Volume" /></td>
            <td style="padding:6px;border:1px solid #272b36;"><input type="number" step="0.1" class="sharp-input kgr-kd ${mCls(k.kd)}" style="padding:5px;" value="${k.kd ?? ""}" placeholder="KD" /></td>
            <td style="padding:6px;border:1px solid #272b36;"><input type="number" class="sharp-input kgr-ait ${mCls(k.allintitle)}" style="padding:5px;" value="${k.allintitle ?? ""}" placeholder="Allintitle" /></td>
            <td style="padding:6px;border:1px solid #272b36;white-space:nowrap;">
                <a href="${gAit}" target="_blank" rel="noopener" class="sharp-btn" style="padding:4px 8px;font-size:11px;" title="Google allintitle সার্চ">G-AIT</a>
                <button type="button" class="sharp-btn kgr-serp-btn" style="padding:4px 8px;font-size:11px;" title="SerpApi অটো Allintitle"><i data-lucide="zap" class="lucide" style="width:12px;height:12px;"></i></button>
            </td>
            <td style="padding:6px;border:1px solid #272b36;font-weight:700;font-size:13px;" class="kgr-val-cell"><span style="color:${live.color};">${live.val !== null ? live.val : "N/A"}</span></td>
            <td style="padding:6px;border:1px solid #272b36;font-size:11.5px;" class="kgr-status-cell"><span style="color:${live.color};">${live.label}</span></td>
            <td style="padding:6px;border:1px solid #272b36;">
                <button type="button" class="sharp-btn sharp-btn-primary kgr-row-save" style="padding:4px 9px;font-size:11px;"><i data-lucide="save" class="lucide" style="width:12px;height:12px;"></i></button>
            </td>
        `;

        attachKeywordCopy(tr.querySelector(".kw-copy-target"), k.keyword);

        const volInp = tr.querySelector(".kgr-vol");
        const kdInp = tr.querySelector(".kgr-kd");
        const aitInp = tr.querySelector(".kgr-ait");
        const valCell = tr.querySelector(".kgr-val-cell");
        const stCell = tr.querySelector(".kgr-status-cell");

        function updateLiveRow() {
            const v = volInp.value.trim() === "" ? null : Number(volInp.value);
            const a = aitInp.value.trim() === "" ? null : Number(aitInp.value);
            volInp.classList.toggle("needs-manual", v === null);
            kdInp.classList.toggle("needs-manual", kdInp.value.trim() === "");
            aitInp.classList.toggle("needs-manual", a === null);
            const c = computeLiveKgr(a, v);
            valCell.innerHTML = `<span style="color:${c.color};">${c.val !== null ? c.val : "N/A"}</span>`;
            stCell.innerHTML = `<span style="color:${c.color};">${c.label}</span>`;
        }

        volInp.addEventListener("input", updateLiveRow);
        kdInp.addEventListener("input", updateLiveRow);
        aitInp.addEventListener("input", updateLiveRow);

        tr.querySelector(".kgr-row-save").onclick = async () => {
            const toNum = (el) => (el.value.trim() === "" ? null : Number(el.value));
            await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/keywords/${k.id}`, {
                method: "PATCH",
                body: JSON.stringify({ search_volume: toNum(volInp), kd: toNum(kdInp), allintitle: toNum(aitInp) }),
            });
            await loadProjectDetail(CURRENT_PID);
        };

        tr.querySelector(".kgr-serp-btn").onclick = async () => {
            const r = await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/keywords/${k.id}/serp-allintitle`, { method: "POST" });
            if (!r.ok) {
                const err = await r.json();
                alert(err.detail || "Allintitle fetch failed");
            }
            await loadProjectDetail(CURRENT_PID);
        };

        tbody.appendChild(tr);
    });
    if (window.refreshIcons) window.refreshIcons();
}

function renderDashboard() {
    const kws = CURRENT_DATA.keywords || [];
    const rising = kws.filter((k) => k.trend_category === "Rising").length;
    const breakout = kws.filter((k) => k.trend_category === "Breakout").length;
    const golden = kws.filter((k) => (k.kgr !== null && k.kgr <= 0.25) || k.kw_category === "Golden Ratio").length;
    const lowKd = kws.filter((k) => k.kd !== null && k.kd <= 25).length;
    const highVol = kws.filter((k) => k.search_volume !== null && k.search_volume >= 1000).length;
    const bestOpp = kws.filter((k) => k.opportunity_score >= 80).length;

    const kpis = [
        ["Total Unique Keywords", kws.length, "#ef4444"],
        ["Golden Ratio (KGR)", golden, "#22c55e"],
        ["Breakout Keywords", breakout, "#a78bfa"],
        ["Rising Keywords", rising, "#ef4444"],
        ["Low KD (<=25)", lowKd, "#9ca3af"],
        ["High Volume (>=1k)", highVol, "#9ca3af"],
        ["Best Opportunity (80+)", bestOpp, "#a78bfa"],
    ];
    const kpiHost = document.getElementById("krKpiGrid");
    if (kpiHost) {
        kpiHost.innerHTML = kpis
            .map(([l, v, col]) => `<div class="sketch-box" style="padding:12px;border-top:2px solid ${col};"><div style="font-size:11px;color:#9ca3af;">${l}</div><div style="font-size:20px;font-weight:700;color:${col};">${v}</div></div>`)
            .join("");
    }

    if (typeof Chart === "undefined") return;
    const catCanvas = document.getElementById("chartCategory");
    const scCanvas = document.getElementById("chartScore");
    if (!catCanvas || !scCanvas) return;

    const cats = ["PK", "SPK", "GUK", "WK", "Commercial", "Golden Ratio"];
    const catCounts = cats.map((c) => kws.filter((k) => k.kw_category === c).length);
    if (CHART_CAT) CHART_CAT.destroy();
    CHART_CAT = new Chart(catCanvas, {
        type: "bar",
        data: { labels: cats, datasets: [{ label: "Keywords", data: catCounts, backgroundColor: "#7c3aed" }] },
        options: { plugins: { legend: { display: false } }, scales: { x: { ticks: { color: "#9ca3af" } }, y: { ticks: { color: "#9ca3af" } } } },
    });

    const buckets = [0, 0, 0, 0, 0];
    kws.forEach((k) => {
        const s = k.opportunity_score || 0;
        if (s >= 80) buckets[4]++;
        else if (s >= 60) buckets[3]++;
        else if (s >= 40) buckets[2]++;
        else if (s >= 20) buckets[1]++;
        else buckets[0]++;
    });
    if (CHART_SCORE) CHART_SCORE.destroy();
    CHART_SCORE = new Chart(scCanvas, {
        type: "bar",
        data: { labels: ["0-19", "20-39", "40-59", "60-79", "80-100"], datasets: [{ label: "Count", data: buckets, backgroundColor: ["#4b5563", "#6b7280", "#991b1b", "#7c3aed", "#ef4444"] }] },
        options: { plugins: { legend: { display: false } }, scales: { x: { ticks: { color: "#9ca3af" } }, y: { ticks: { color: "#9ca3af" } } } },
    });
}

function parseSourceLinks(raw) {
    return String(raw || "")
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 3)
        .map((s) => (/^https?:\/\//i.test(s) ? s : "https://" + s));
}

function openKeywordDetails(k) {
    const modal = document.getElementById("kwDetailsModal");
    const titleEl = document.getElementById("kwDetTitle");
    const bodyEl = document.getElementById("kwDetBody");
    if (!modal || !bodyEl) return;

    titleEl.textContent = `${k.keyword} [${k.kw_category}]`;

    let breakdown = {};
    try { breakdown = JSON.parse(k.score_breakdown_json || "{}"); } catch {}

    const links = parseSourceLinks(k.source_link);
    const linksHtml = links.length
        ? links.map((u, i) => `<a href="${u}" target="_blank" rel="noopener noreferrer" class="sharp-btn" style="padding:4px 9px;font-size:11px;margin:2px 4px 2px 0;"><i data-lucide="external-link" class="lucide" style="width:12px;height:12px;"></i><span>Use Link ${i + 1}</span></a>`).join("")
        : `<span style="color:#9ca3af;">No reference link added</span>`;

    const criteriaLabels = {
        search_volume: "Search Volume (15)",
        keyword_difficulty: "Keyword Difficulty (15)",
        allintitle_competition: "Allintitle Competition (10)",
        trends_growth: "Google Trends Growth (15)",
        trend_stability: "Trend Stability (10)",
        search_intent: "Search Intent (10)",
        country_demand: "Country Demand (10)",
        content_gap: "Content Gap / KGR (5)",
        cpc_monetization: "CPC & Monetization (5)",
        future_potential: "Future Trend Potential (5)",
    };

    const scoreRows = Object.entries(criteriaLabels).map(([key, label]) => {
        const b = breakdown[key] || { score: null, max: "-", note: "Data Unavailable" };
        const scTxt = b.score !== null && b.score !== undefined ? `${b.score} / ${b.max}` : `Missing (0/${b.max})`;
        return `<tr>
            <td style="padding:6px 8px;border:1px solid #272b36;">${label}</td>
            <td style="padding:6px 8px;border:1px solid #272b36;font-weight:700;color:${b.score !== null ? "#a78bfa" : "#9ca3af"};">${scTxt}</td>
            <td style="padding:6px 8px;border:1px solid #272b36;color:#9ca3af;">${b.note || "—"}</td>
        </tr>`;
    }).join("");

    bodyEl.innerHTML = `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;margin-bottom:12px;">
            <div class="sketch-box" style="padding:10px;"><div style="font-size:10.5px;color:#9ca3af;">Opportunity Score</div><div style="font-size:18px;font-weight:700;color:#ef4444;">${k.opportunity_score} / 100</div><div style="font-size:10.5px;color:#a78bfa;">${k.score_rating} (Conf: ${k.confidence_score}%)</div></div>
            <div class="sketch-box" style="padding:10px;"><div style="font-size:10.5px;color:#9ca3af;">KGR (Golden Ratio)</div><div style="font-size:18px;font-weight:700;">${k.kgr !== null ? k.kgr : "N/A"}</div><div style="font-size:10.5px;color:#9ca3af;">${k.kgr_status}</div></div>
            <div class="sketch-box" style="padding:10px;"><div style="font-size:10.5px;color:#9ca3af;">Volume / KD / Allintitle</div><div style="font-size:14px;font-weight:700;">${k.search_volume ?? "N/A"} / ${k.kd ?? "N/A"} / ${k.allintitle ?? "N/A"}</div><div style="font-size:10.5px;color:#9ca3af;">CPC: ${k.cpc !== null ? "$" + k.cpc : "N/A"}</div></div>
            <div class="sketch-box" style="padding:10px;"><div style="font-size:10.5px;color:#9ca3af;">Content Usage Plan</div><div style="font-size:13px;font-weight:700;">Use: ${k.usage_count || 1}x</div><div style="font-size:10.5px;color:#a78bfa;">Topic: ${k.assigned_topic || "Not assigned"}</div></div>
        </div>

        <div class="sketch-box" style="padding:10px 12px;margin-bottom:12px;">
            <div style="font-size:11px;color:#ef4444;font-weight:700;margin-bottom:6px;">CONTENT REFERENCE SOURCE LINKS</div>
            <div>${linksHtml}</div>
            <div style="font-size:11px;color:#9ca3af;margin-top:6px;">Auto Class: <strong>${k.auto_class}</strong> | Cluster: <strong>${k.cluster_name}</strong> | Intent: <strong>${k.search_intent}</strong> (${k.keyword_type}) | Recommendation: <strong style="color:#a78bfa;">${k.recommendation}</strong></div>
        </div>

        <div class="sketch-box" style="padding:10px 12px;margin-bottom:12px;">
            <div style="font-size:11px;color:#ef4444;font-weight:700;margin-bottom:6px;">TREND ANALYSIS & FORECAST (${k.trend_period || "Past 12 Months"})</div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;font-size:12px;">
                <div>Trends Index: <strong>${k.trends_interest ?? "N/A"}/100</strong></div>
                <div>Growth %: <strong>${k.trend_growth !== null ? k.trend_growth + "%" : "N/A"}</strong></div>
                <div>Category: <strong style="color:#a78bfa;">${k.trend_category}</strong></div>
                <div>Direction: <strong>${k.trend_direction || "—"}</strong></div>
                <div>3M Forecast: <strong>${k.forecast_3m || "—"}</strong></div>
                <div>6M Forecast: <strong>${k.forecast_6m || "—"}</strong></div>
                <div>12M Forecast: <strong>${k.forecast_12m || "—"}</strong></div>
                <div>Country / Lang: <strong>${k.target_country || "—"} / ${k.target_language || "—"}</strong></div>
            </div>
        </div>

        <div style="font-size:11px;color:#ef4444;font-weight:700;margin-bottom:6px;">100-POINT SCORING BREAKDOWN</div>
        <table style="width:100%;border-collapse:collapse;font-size:11.5px;margin-bottom:10px;">
            <thead><tr style="background:#14171d;"><th style="padding:6px 8px;border:1px solid #272b36;text-align:left;">Criteria</th><th style="padding:6px 8px;border:1px solid #272b36;text-align:left;">Score</th><th style="padding:6px 8px;border:1px solid #272b36;text-align:left;">Details</th></tr></thead>
            <tbody>${scoreRows}</tbody>
        </table>
        <div style="font-size:11px;color:#9ca3af;">Source File: ${k.source_file || "Manual"} | Data Source: ${k.data_source || "—"} | SERP Features: ${k.serp_features || "—"}</div>
    `;
    modal.classList.add("open");
    if (window.refreshIcons) window.refreshIcons();
}

function renderMasterTable() {
    const tbody = document.getElementById("masterTableBody");
    if (!tbody) return;
    const q = (document.getElementById("masterSearchInput")?.value || "").trim().toLowerCase();
    const catF = document.getElementById("masterCatFilter")?.value || "ALL";

    const list = (CURRENT_DATA.keywords || []).filter((k) => {
        if (catF !== "ALL" && k.kw_category !== catF) return false;
        if (q && !k.keyword.toLowerCase().includes(q) && !(k.assigned_topic || "").toLowerCase().includes(q)) return false;
        return true;
    });

    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="12" style="padding:18px;text-align:center;color:#9ca3af;">No keywords yet. Upload files or add manually in Tab 01.</td></tr>`;
        return;
    }

    tbody.innerHTML = "";
    list.forEach((k, idx) => {
        const tr = document.createElement("tr");
        tr.style.borderBottom = "1px solid #272b36";
        const gSearch = `https://www.google.com/search?q=${encodeURIComponent(k.keyword)}`;
        const gAit = `https://www.google.com/search?q=${encodeURIComponent('allintitle:"' + k.keyword + '"')}`;
        const kgrColor = k.kgr !== null && k.kgr <= 0.25 ? "#ef4444" : "#9ca3af";
        const mCls = (v) => (v === null || v === undefined || String(v).trim() === "" ? "needs-manual" : "");

        const parsedLinks = parseSourceLinks(k.source_link);
        const openLinkBtns = parsedLinks.length
            ? parsedLinks.slice(0, 2).map((u, i) => `<a href="${u}" target="_blank" rel="noopener noreferrer" class="sharp-btn" style="padding:2px 6px;font-size:10px;margin-top:4px;" title="${u}"><i data-lucide="external-link" class="lucide" style="width:11px;height:11px;"></i><span>Use Link${parsedLinks.length > 1 ? " " + (i + 1) : ""}</span></a>`).join(" ")
            : "";

        tr.innerHTML = `
            <td style="padding:6px;border:1px solid #272b36;text-align:center;">
                <input type="checkbox" class="master-row-chk" data-kid="${k.id}" />
                <div style="font-size:10px;color:#9ca3af;">${idx + 1}</div>
            </td>
            <td style="padding:6px;border:1px solid #272b36;min-width:175px;">
                <div class="kw-copy-target" style="font-weight:700;color:#f3f4f6;">${k.keyword}</div>
                <div style="font-size:10px;color:#a78bfa;">${k.auto_class} | ${k.search_intent}</div>
                <div style="font-size:10px;color:#9ca3af;">${k.cluster_name}</div>
            </td>
            <td style="padding:6px;border:1px solid #272b36;">
                <select class="sharp-input tbl-cat" style="padding:4px 24px 4px 6px;font-size:11px;width:110px;">
                    ${["PK", "SPK", "GUK", "WK", "Commercial", "Golden Ratio"].map((c) => `<option value="${c}" ${k.kw_category === c ? "selected" : ""}>${c}</option>`).join("")}
                </select>
            </td>
            <td style="padding:6px;border:1px solid #272b36;"><input type="number" step="0.1" class="sharp-input tbl-kd ${mCls(k.kd)}" style="width:58px;padding:4px;" value="${k.kd ?? ""}" placeholder="KD" /></td>
            <td style="padding:6px;border:1px solid #272b36;"><input type="number" class="sharp-input tbl-vol ${mCls(k.search_volume)}" style="width:72px;padding:4px;" value="${k.search_volume ?? ""}" placeholder="Vol" /></td>
            <td style="padding:6px;border:1px solid #272b36;min-width:115px;">
                <div style="display:flex;gap:4px;align-items:center;margin-bottom:3px;">
                    <input type="number" class="sharp-input tbl-ait ${mCls(k.allintitle)}" style="width:62px;padding:3px 4px;font-size:11px;" value="${k.allintitle ?? ""}" placeholder="AIT" />
                    <strong style="color:${kgrColor};font-size:11.5px;">${k.kgr !== null ? k.kgr : "N/A"}</strong>
                </div>
                <div style="font-size:10px;color:${kgrColor};">${k.kgr_status}</div>
            </td>
            <td style="padding:6px;border:1px solid #272b36;"><input class="sharp-input tbl-topic ${mCls(k.assigned_topic)}" style="width:145px;padding:4px;" value="${(k.assigned_topic || "").replace(/"/g, "&quot;")}" placeholder="Topic Name" /></td>
            <td style="padding:6px;border:1px solid #272b36;"><input type="number" min="1" class="sharp-input tbl-use" style="width:58px;padding:4px;" value="${k.usage_count || 1}" /></td>
            <td style="padding:6px;border:1px solid #272b36;min-width:165px;">
                <input class="sharp-input tbl-link ${mCls(k.source_link)}" style="width:155px;padding:4px;" value="${(k.source_link || "").replace(/"/g, "&quot;")}" placeholder="Paste Reference Link" />
                <div style="display:flex;flex-wrap:wrap;gap:4px;">${openLinkBtns}</div>
            </td>
            <td style="padding:6px;border:1px solid #272b36;min-width:110px;">
                <strong style="color:#ef4444;font-size:13px;">${k.opportunity_score}/100</strong>
                <div style="font-size:10px;color:#a78bfa;">${k.score_rating}</div>
                <div style="font-size:10px;color:#9ca3af;">Conf: ${k.confidence_score}%</div>
            </td>
            <td style="padding:6px;border:1px solid #272b36;font-size:10.5px;min-width:155px;">
                <div>Idx: <strong>${k.trends_interest ?? "N/A"}/100</strong> | Growth: <strong>${k.trend_growth !== null ? k.trend_growth + "%" : "N/A"}</strong></div>
                <div style="color:#a78bfa;">${k.trend_category} • ${k.trend_direction || "—"}</div>
                <div style="color:#9ca3af;">3M: ${k.forecast_3m || "—"}</div>
            </td>
            <td style="padding:6px;border:1px solid #272b36;white-space:nowrap;">
                <button class="sharp-btn sharp-btn-primary tbl-save" style="padding:4px 7px;font-size:10px;" title="Save Row"><i data-lucide="save" class="lucide" style="width:12px;height:12px;"></i></button>
                <button class="sharp-btn tbl-details" style="padding:4px 7px;font-size:10px;" title="Full Details (Scoring + Trend)"><i data-lucide="info" class="lucide" style="width:12px;height:12px;"></i></button>
                <button class="sharp-btn tbl-ait-btn" style="padding:4px 7px;font-size:10px;" title="SerpApi Allintitle"><i data-lucide="zap" class="lucide" style="width:12px;height:12px;"></i></button>
                <a href="${gAit}" target="_blank" rel="noopener" class="sharp-btn" style="padding:4px 6px;font-size:10px;" title="Google Allintitle">AIT</a>
                <a href="${gSearch}" target="_blank" rel="noopener" class="sharp-btn" style="padding:4px 6px;font-size:10px;" title="Google Search"><i data-lucide="search" class="lucide" style="width:12px;height:12px;"></i></a>
                <button class="sharp-btn sharp-btn-danger tbl-del" style="padding:4px 6px;font-size:10px;" title="Delete"><i data-lucide="trash-2" class="lucide" style="width:12px;height:12px;"></i></button>
            </td>
        `;

        attachKeywordCopy(tr.querySelector(".kw-copy-target"), k.keyword);

        tr.querySelectorAll("input.needs-manual").forEach((inp) => {
            inp.addEventListener("input", () => inp.classList.toggle("needs-manual", inp.value.trim() === ""));
        });

        tr.querySelector(".tbl-details").onclick = () => openKeywordDetails(k);

        tr.querySelector(".tbl-save").onclick = async () => {
            const toNum = (v) => (v === "" ? null : Number(v));
            const payload = {
                kw_category: tr.querySelector(".tbl-cat").value,
                usage_count: Number(tr.querySelector(".tbl-use").value) || 1,
                assigned_topic: tr.querySelector(".tbl-topic").value.trim(),
                source_link: tr.querySelector(".tbl-link").value.trim(),
                search_volume: toNum(tr.querySelector(".tbl-vol").value),
                kd: toNum(tr.querySelector(".tbl-kd").value),
                allintitle: toNum(tr.querySelector(".tbl-ait").value),
            };
            await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/keywords/${k.id}`, {
                method: "PATCH",
                body: JSON.stringify(payload),
            });
            await loadProjectDetail(CURRENT_PID);
        };

        tr.querySelector(".tbl-ait-btn").onclick = async () => {
            const r = await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/keywords/${k.id}/serp-allintitle`, { method: "POST" });
            if (!r.ok) {
                const err = await r.json();
                alert(err.detail || "Allintitle fetch failed");
            }
            await loadProjectDetail(CURRENT_PID);
        };

        tr.querySelector(".tbl-del").onclick = async () => {
            if (!confirm(`Delete "${k.keyword}"?`)) return;
            await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/keywords/${k.id}`, { method: "DELETE" });
            await loadProjectDetail(CURRENT_PID);
        };

        tbody.appendChild(tr);
    });
    if (window.refreshIcons) window.refreshIcons();
}

function initDropzones() {
    document.querySelectorAll(".dropzone-card").forEach((card) => {
        const inputId = card.dataset.input;
        const inp = document.getElementById(inputId);
        const pill = document.getElementById(`pill-${inputId}`);
        if (!inp || !pill) return;

        function updatePill() {
            const count = inp.files.length;
            card.classList.toggle("has-files", count > 0);
            if (count > 0) {
                const names = Array.from(inp.files).map((f) => f.name).join(", ");
                pill.innerHTML = `<i data-lucide="check-circle-2" class="lucide" style="color:#ef4444;"></i><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${count} file(s): ${names}</span>`;
            } else {
                pill.innerHTML = `<i data-lucide="file-up" class="lucide"></i><span>Drag & drop or click to browse / ফাইল সিলেক্ট করুন</span>`;
            }
            if (window.refreshIcons) window.refreshIcons();
        }

        card.addEventListener("click", () => inp.click());
        inp.addEventListener("change", updatePill);
        card.addEventListener("dragover", (e) => { e.preventDefault(); card.classList.add("drag-over"); });
        card.addEventListener("dragleave", () => card.classList.remove("drag-over"));
        card.addEventListener("drop", (e) => {
            e.preventDefault();
            card.classList.remove("drag-over");
            if (e.dataTransfer.files && e.dataTransfer.files.length) {
                inp.files = e.dataTransfer.files;
                updatePill();
            }
        });
        card._resetPill = updatePill;
    });
}

function initExportColCheckboxes() {
    const host = document.getElementById("exportColsWrap");
    if (!host) return;
    host.innerHTML = EXPORT_COLS.map(
        ([k, lbl, chk]) => `<label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;color:#e5e7eb;"><input type="checkbox" class="exp-col-chk" value="${k}" ${chk ? "checked" : ""} /><span>${lbl}</span></label>`
    ).join("");
}

async function downloadExport(fmt) {
    if (!CURRENT_PID) return;
    const auth = await initFirebaseAuth();
    const token = await auth.currentUser.getIdToken();
    const chosen = Array.from(document.querySelectorAll(".exp-col-chk:checked")).map((c) => c.value).join(",");
    const qs = chosen ? `?cols=${encodeURIComponent(chosen)}` : "";
    const res = await fetch(`/api/keyword-research/projects/${CURRENT_PID}/export/${fmt}${qs}`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${CURRENT_PID}_keywords.${fmt}`;
    a.click();
}

function initColumnMapper() {
    const fileInp = document.getElementById("mapFileInput");
    const previewBtn = document.getElementById("mapPreviewBtn");
    const runBtn = document.getElementById("mapRunBtn");
    if (!fileInp || !previewBtn || !runBtn) return;

    function mountColDd(wrapId, inputId, headers, guessWords = []) {
        const host = document.getElementById(wrapId);
        if (!host) return;
        host.innerHTML = "";
        let defaultVal = "";
        for (const h of headers) {
            const low = h.toLowerCase();
            if (guessWords.some((w) => low.includes(w))) { defaultVal = h; break; }
        }
        host.appendChild(
            createCustomDropdown({
                options: [{ value: "", label: "— Skip / None —" }, ...headers.map((h) => ({ value: h, label: h }))],
                value: defaultVal,
                searchable: true,
                inputId,
                placeholder: "Select column...",
            })
        );
    }

    async function doPreview(selectedSheet = "") {
        if (!CURRENT_PID) return alert("প্রথমে একটি প্রজেক্ট সিলেক্ট করুন।");
        if (!fileInp.files.length) return alert("একটি CSV বা Excel ফাইল সিলেক্ট করুন।");

        const fd = new FormData();
        fd.append("file", fileInp.files[0]);
        if (selectedSheet) fd.append("sheet_name", selectedSheet);

        const auth = await initFirebaseAuth();
        const token = await auth.currentUser.getIdToken();
        const res = await fetch(`/api/keyword-research/projects/${CURRENT_PID}/preview-columns`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: fd,
        });
        const out = await res.json();
        if (!res.ok) return alert(out.detail || "কলাম ডিটেক্ট ব্যর্থ হয়েছে।");

        MAPPED_HEADER_IDX = out.header_row_index || 0;
        MAPPED_SHEET_NAME = out.selected_sheet || "";
        const headers = out.headers || [];
        document.getElementById("mapControlsWrap").style.display = "block";

        const shHost = document.getElementById("mapSheetWrap");
        if (shHost) {
            shHost.innerHTML = "";
            shHost.appendChild(
                createCustomDropdown({
                    options: (out.sheets || [MAPPED_SHEET_NAME]).map((s) => ({ value: s, label: s })),
                    value: MAPPED_SHEET_NAME,
                    searchable: false,
                    inputId: "mapSheetSelect",
                    onChange: (newSheet) => {
                        if (newSheet && newSheet !== MAPPED_SHEET_NAME) doPreview(newSheet);
                    },
                })
            );
        }
        const shInfo = document.getElementById("mapSheetInfo");
        if (shInfo) shInfo.textContent = `Sheet: "${MAPPED_SHEET_NAME}" | মোট শিট: ${(out.sheets || []).length} | কলাম: ${headers.length} | রো: ${out.total_rows}`;

        mountColDd("mapColKeywordWrap", "mapColKeyword", headers, ["keyword", "query", "term"]);
        mountColDd("mapColVolumeWrap", "mapColVolume", headers, ["volume", "search", "msv"]);
        mountColDd("mapColKdWrap", "mapColKd", headers, ["kd", "difficulty", "sd"]);
        mountColDd("mapColAitWrap", "mapColAit", headers, ["allintitle", "intitle"]);
        mountColDd("mapColCpcWrap", "mapColCpc", headers, ["cpc", "bid"]);
        mountColDd("mapColCatWrap", "mapColCat", headers, ["category", "cat", "type"]);
        mountColDd("mapColInterestWrap", "mapColInterest", headers, ["interest", "index", "score"]);
        mountColDd("mapColGrowthWrap", "mapColGrowth", headers, ["growth", "increase", "%"]);
        mountColDd("mapColTopicWrap", "mapColTopic", headers, ["topic", "cluster"]);
        mountColDd("mapColUseWrap", "mapColUse", headers, ["use", "count", "freq", "times", "কত"]);
        mountColDd("mapColLinkWrap", "mapColLink", headers, ["link", "url", "source"]);

        const dcHost = document.getElementById("mapDefCatWrap");
        if (dcHost) {
            dcHost.innerHTML = "";
            dcHost.appendChild(
                createCustomDropdown({
                    options: [
                        { value: "", label: "Auto Detect" },
                        { value: "PK", label: "PK (Primary)" },
                        { value: "SPK", label: "SPK (Secondary)" },
                        { value: "GUK", label: "GUK (General)" },
                        { value: "WK", label: "WK (WH Question)" },
                        { value: "Commercial", label: "Commercial" },
                        { value: "Golden Ratio", label: "Golden Ratio (KGR)" },
                    ],
                    value: "",
                    searchable: false,
                    inputId: "mapDefCat",
                })
            );
        }

        const mdHost = document.getElementById("mapModeWrap");
        if (mdHost) {
            mdHost.innerHTML = "";
            mdHost.appendChild(
                createCustomDropdown({
                    options: [
                        { value: "enrich_manual_only", label: "Match My Manual Keywords Only" },
                        { value: "import_and_enrich", label: "Import All + Update Existing" },
                    ],
                    value: "import_and_enrich",
                    searchable: false,
                    inputId: "mapMode",
                })
            );
        }

        document.getElementById("mapStatusMsg").textContent = `ডিটেক্ট হয়েছে: ${headers.length}টি কলাম, ${out.total_rows}টি রো। কলাম মিলিয়ে রান করুন।`;
        if (window.refreshIcons) window.refreshIcons();
    }

    previewBtn.onclick = () => doPreview("");
    fileInp.addEventListener("change", () => { if (fileInp.files.length) doPreview(""); });

    runBtn.onclick = async () => {
        if (!CURRENT_PID || !fileInp.files.length) return;
        const kwCol = document.getElementById("mapColKeyword")?.value || "";
        if (!kwCol) return alert("অবশ্যই একটি Keyword Column সিলেক্ট করুন।");

        const mapping = {
            header_row_index: MAPPED_HEADER_IDX,
            sheet_name: MAPPED_SHEET_NAME,
            keyword_col: kwCol,
            volume_col: document.getElementById("mapColVolume")?.value || "",
            kd_col: document.getElementById("mapColKd")?.value || "",
            allintitle_col: document.getElementById("mapColAit")?.value || "",
            cpc_col: document.getElementById("mapColCpc")?.value || "",
            category_col: document.getElementById("mapColCat")?.value || "",
            default_category: document.getElementById("mapDefCat")?.value || "",
            interest_col: document.getElementById("mapColInterest")?.value || "",
            growth_col: document.getElementById("mapColGrowth")?.value || "",
            topic_col: document.getElementById("mapColTopic")?.value || "",
            usage_count_col: document.getElementById("mapColUse")?.value || "",
            source_link_col: document.getElementById("mapColLink")?.value || "",
            mode: document.getElementById("mapMode")?.value || "import_and_enrich",
        };

        const msg = document.getElementById("mapStatusMsg");
        msg.textContent = "কলাম অনুযায়ী ডেটা অ্যানালাইসিস ও KGR হিসাব হচ্ছে...";

        const fd = new FormData();
        fd.append("file", fileInp.files[0]);
        fd.append("mapping_json", JSON.stringify(mapping));
        const auth = await initFirebaseAuth();
        const token = await auth.currentUser.getIdToken();
        const res = await fetch(`/api/keyword-research/projects/${CURRENT_PID}/import-mapped`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: fd,
        });
        const out = await res.json();
        msg.textContent = res.ok
            ? `সম্পন্ন! নতুন অ্যাড: ${out.added} | আপডেট: ${out.updated} | স্কিপড: ${out.skipped}`
            : (out.detail || "অ্যানালাইসিস ব্যর্থ হয়েছে।");
        await loadProjectDetail(CURRENT_PID);
    };
}

function initKgrTabControls() {
    const searchInp = document.getElementById("kgrSearchInput");
    if (searchInp) searchInp.oninput = renderKgrTab;

    const saveAllBtn = document.getElementById("kgrSaveAllBtn");
    if (saveAllBtn) {
        saveAllBtn.onclick = async () => {
            if (!CURRENT_PID) return;
            const rows = Array.from(document.querySelectorAll("#kgrTableBody tr[data-kid]"));
            if (!rows.length) return;
            const toNum = (el) => (el && el.value.trim() !== "" ? Number(el.value) : null);
            const items = rows.map((tr) => ({
                id: tr.dataset.kid,
                search_volume: toNum(tr.querySelector(".kgr-vol")),
                kd: toNum(tr.querySelector(".kgr-kd")),
                allintitle: toNum(tr.querySelector(".kgr-ait")),
            }));

            const msg = document.getElementById("kgrSaveAllMsg");
            msg.textContent = "সেভ ও KGR হিসাব হচ্ছে...";
            const res = await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/kgr-bulk-update`, {
                method: "POST",
                body: JSON.stringify({ items }),
            });
            const out = await res.json();
            if (res.ok) {
                msg.textContent = `সফল! ${out.updated}টি কিওয়ার্ড সেভ হয়েছে (Golden Ratio: ${out.golden_count})`;
                await loadProjectDetail(CURRENT_PID);
            } else {
                msg.textContent = out.detail || "সেভ ব্যর্থ হয়েছে।";
            }
        };
    }

    const fileInp = document.getElementById("kgrFileInput");
    const detBtn = document.getElementById("kgrDetectColsBtn");
    const runBtn = document.getElementById("kgrRunImportBtn");
    if (!fileInp || !detBtn || !runBtn) return;

    let kgrHeaderIdx = 0;
    let kgrSheet = "";

    function mountKgrDd(wrapId, inputId, headers, guesses = []) {
        const host = document.getElementById(wrapId);
        if (!host) return;
        host.innerHTML = "";
        let defVal = "";
        for (const h of headers) {
            if (guesses.some((g) => h.toLowerCase().includes(g))) { defVal = h; break; }
        }
        host.appendChild(
            createCustomDropdown({
                options: [{ value: "", label: "— Skip —" }, ...headers.map((h) => ({ value: h, label: h }))],
                value: defVal,
                searchable: true,
                inputId,
            })
        );
    }

    async function previewKgrFile(sheetName = "") {
        if (!CURRENT_PID) return alert("প্রথমে একটি প্রজেক্ট সিলেক্ট করুন।");
        if (!fileInp.files.length) return alert("একটি CSV বা Excel ফাইল সিলেক্ট করুন।");

        const fd = new FormData();
        fd.append("file", fileInp.files[0]);
        if (sheetName) fd.append("sheet_name", sheetName);

        const auth = await initFirebaseAuth();
        const token = await auth.currentUser.getIdToken();
        const res = await fetch(`/api/keyword-research/projects/${CURRENT_PID}/preview-columns`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: fd,
        });
        const out = await res.json();
        if (!res.ok) return alert(out.detail || "কলাম ডিটেক্ট ব্যর্থ হয়েছে।");

        kgrHeaderIdx = out.header_row_index || 0;
        kgrSheet = out.selected_sheet || "";
        const headers = out.headers || [];
        document.getElementById("kgrMapBox").style.display = "block";

        const shHost = document.getElementById("kgrSheetWrap");
        shHost.innerHTML = "";
        shHost.appendChild(
            createCustomDropdown({
                options: (out.sheets || [kgrSheet]).map((s) => ({ value: s, label: s })),
                value: kgrSheet,
                searchable: false,
                inputId: "kgrSheetSel",
                onChange: (ns) => { if (ns && ns !== kgrSheet) previewKgrFile(ns); },
            })
        );

        mountKgrDd("kgrColKwWrap", "kgrColKw", headers, ["keyword", "query", "term"]);
        mountKgrDd("kgrColVolWrap", "kgrColVol", headers, ["volume", "search", "msv"]);
        mountKgrDd("kgrColKdWrap", "kgrColKd", headers, ["kd", "difficulty", "sd"]);
        mountKgrDd("kgrColAitWrap", "kgrColAit", headers, ["allintitle", "intitle"]);

        const mdHost = document.getElementById("kgrModeWrap");
        mdHost.innerHTML = "";
        mdHost.appendChild(
            createCustomDropdown({
                options: [
                    { value: "import_and_enrich", label: "Import All + Update KGR" },
                    { value: "enrich_manual_only", label: "Match Existing Keywords Only" },
                ],
                value: "import_and_enrich",
                searchable: false,
                inputId: "kgrModeSel",
            })
        );
        document.getElementById("kgrUploadMsg").textContent = `Sheet "${kgrSheet}" — ${headers.length} columns, ${out.total_rows} rows detected.`;
        if (window.refreshIcons) window.refreshIcons();
    }

    detBtn.onclick = () => previewKgrFile("");
    fileInp.addEventListener("change", () => { if (fileInp.files.length) previewKgrFile(""); });

    runBtn.onclick = async () => {
        if (!CURRENT_PID || !fileInp.files.length) return;
        const kwCol = document.getElementById("kgrColKw")?.value || "";
        if (!kwCol) return alert("Keyword Column সিলেক্ট করুন।");

        const mapping = {
            header_row_index: kgrHeaderIdx,
            sheet_name: kgrSheet,
            keyword_col: kwCol,
            volume_col: document.getElementById("kgrColVol")?.value || "",
            kd_col: document.getElementById("kgrColKd")?.value || "",
            allintitle_col: document.getElementById("kgrColAit")?.value || "",
            mode: document.getElementById("kgrModeSel")?.value || "import_and_enrich",
        };
        const msg = document.getElementById("kgrUploadMsg");
        msg.textContent = "ইম্পোর্ট ও KGR হিসাব হচ্ছে...";

        const fd = new FormData();
        fd.append("file", fileInp.files[0]);
        fd.append("mapping_json", JSON.stringify(mapping));
        const auth = await initFirebaseAuth();
        const token = await auth.currentUser.getIdToken();
        const res = await fetch(`/api/keyword-research/projects/${CURRENT_PID}/import-mapped`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: fd,
        });
        const out = await res.json();
        msg.textContent = res.ok
            ? `সফল! নতুন: ${out.added} | আপডেট: ${out.updated} | স্কিপড: ${out.skipped}`
            : (out.detail || "ইম্পোর্ট ব্যর্থ হয়েছে।");
        await loadProjectDetail(CURRENT_PID);
    };
}

function bindEvents() {
    mountStaticDropdowns();
    initDropzones();
    initExportColCheckboxes();
    initColumnMapper();
    initKgrTabControls();

    document.querySelectorAll(".mode-tab").forEach((b) => {
        b.onclick = () => switchTab(b.dataset.tab);
    });

    const newBtn = document.getElementById("krNewProjectBtn");
    const cancelBtn = document.getElementById("krCancelProjBtn");
    const confirmBtn = document.getElementById("krConfirmProjBtn");
    if (newBtn) newBtn.onclick = () => document.getElementById("krNewProjModal").classList.add("open");
    if (cancelBtn) cancelBtn.onclick = () => document.getElementById("krNewProjModal").classList.remove("open");

    if (confirmBtn) {
        confirmBtn.onclick = async () => {
            const title = document.getElementById("krNpTitle").value.trim();
            if (!title) return;
            const urlFormatted = formatDomainUrl(document.getElementById("krNpUrl").value);
            const res = await apiFetch("/api/keyword-research/projects", {
                method: "POST",
                body: JSON.stringify({
                    title,
                    website_name: document.getElementById("krNpWebsite").value.trim(),
                    website_url: urlFormatted,
                    main_niche: document.getElementById("krNpNiche").value.trim(),
                    target_country: document.getElementById("krNpCountry").value.trim(),
                    target_language: document.getElementById("krNpLang").value.trim(),
                }),
            });
            const out = await res.json();
            CURRENT_PID = out.id;
            document.getElementById("krNpTitle").value = "";
            document.getElementById("krNewProjModal").classList.remove("open");
            await loadProjects();
        };
    }

    const delProjBtn = document.getElementById("krDeleteProjectBtn");
    if (delProjBtn) {
        delProjBtn.onclick = async () => {
            if (!CURRENT_PID || !confirm("এই প্রজেক্ট ও ডাটাবেসে থাকা এর সব কিওয়ার্ড স্থায়ীভাবে ডিলিট করবেন?")) return;
            const r = await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}`, { method: "DELETE" });
            const out = await r.json();
            CURRENT_PID = null;
            if (r.ok) alert(`প্রজেক্ট ও ${out.deleted_keywords || 0}টি কিওয়ার্ড ডাটাবেস থেকে স্থায়ীভাবে ডিলিট করা হয়েছে।`);
            await loadProjects();
        };
    }

    const uploadBtn = document.getElementById("krUploadBtn");
    if (uploadBtn) {
        uploadBtn.onclick = async () => {
            if (!CURRENT_PID) return alert("Select or create a project first.");
            const segMap = [
                ["interest_over_time_files", document.getElementById("segTimelineInput").files],
                ["interest_by_region_files", document.getElementById("segRegionInput").files],
                ["related_topics_files", document.getElementById("segTopicsInput").files],
                ["related_queries_files", document.getElementById("segQueriesInput").files],
            ];
            const fd = new FormData();
            fd.append("trend_period", document.getElementById("uploadTrendPeriod")?.value || "Past 12 Months");
            let fileCount = 0;
            for (const [field, fileList] of segMap) {
                for (const f of fileList) { fd.append(field, f); fileCount++; }
            }
            if (!fileCount) return alert("Select at least 1 file in any segment.");

            const status = document.getElementById("krUploadStatus");
            status.textContent = `Analyzing ${fileCount} file(s)...`;

            const auth = await initFirebaseAuth();
            const token = await auth.currentUser.getIdToken();
            const res = await fetch(`/api/keyword-research/projects/${CURRENT_PID}/upload`, {
                method: "POST",
                headers: { Authorization: `Bearer ${token}` },
                body: fd,
            });
            const out = await res.json();
            status.textContent = `Done! Extracted: ${out.total_extracted} | Added: ${out.added} | Merged: ${out.merged_duplicates}`;
            ["segTimelineInput", "segRegionInput", "segTopicsInput", "segQueriesInput"].forEach((id) => {
                const el = document.getElementById(id);
                if (el) el.value = "";
            });
            document.querySelectorAll(".dropzone-card").forEach((c) => c._resetPill && c._resetPill());
            await loadProjectDetail(CURRENT_PID);
        };
    }

    const discBtn = document.getElementById("krDiscoverBtn");
    if (discBtn) {
        discBtn.onclick = async () => {
            const seed = document.getElementById("discSeedInput").value.trim();
            if (!CURRENT_PID || !seed) return alert("প্রথমে প্রজেক্ট সিলেক্ট করুন এবং সিড কিওয়ার্ড লিখুন।");
            const st = document.getElementById("krDiscoverStatus");
            st.textContent = "অটো ট্রান্সলেট ও ইউনিক কিওয়ার্ড জেনারেট হচ্ছে...";
            const res = await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/auto-generate`, {
                method: "POST",
                body: JSON.stringify({
                    seed_keyword: seed,
                    category: document.getElementById("discCategory")?.value || "AUTO",
                    lang_mode: document.getElementById("discLangMode")?.value || "bn_to_en",
                    country_code: document.getElementById("discCountry").value.trim() || "BD",
                    max_keywords: Number(document.getElementById("discMaxCount")?.value) || 40,
                }),
            });
            const out = await res.json();
            if (!res.ok) {
                st.textContent = out.detail || "জেনারেট ব্যর্থ হয়েছে।";
                return;
            }
            st.textContent = `সফল (${out.category})! Translated: "${out.translated_seed}" | নতুন ইউনিক কিওয়ার্ড যোগ হয়েছে: ${out.added}`;
            await loadProjectDetail(CURRENT_PID);
        };
    }

    const manBtn = document.getElementById("manPasteBtn");
    if (manBtn) {
        manBtn.onclick = async () => {
            const statusEl = document.getElementById("manPasteStatus");
            if (!CURRENT_PID) return alert("প্রথমে একটি প্রজেক্ট তৈরি বা সিলেক্ট করুন।");
            const raw = document.getElementById("manPasteArea").value.trim();
            if (!raw) {
                statusEl.style.color = "#ef4444";
                statusEl.textContent = "কমপক্ষে একটি কিওয়ার্ড লিখুন বা পেস্ট করুন।";
                return;
            }
            const toNum = (id) => {
                const el = document.getElementById(id);
                return el && el.value.trim() !== "" ? Number(el.value) : null;
            };
            statusEl.style.color = "#a78bfa";
            statusEl.textContent = "অ্যাড হচ্ছে...";

            const res = await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/manual-add`, {
                method: "POST",
                body: JSON.stringify({
                    raw_text: raw,
                    category: document.getElementById("manCategory")?.value || "GUK",
                    separator: document.getElementById("manSeparator")?.value || "auto",
                    usage_count: Number(document.getElementById("manUsage").value) || 1,
                    assigned_topic: document.getElementById("manTopic").value.trim(),
                    source_link: document.getElementById("manSourceLink").value.trim(),
                    search_volume: toNum("manVolume"),
                    kd: toNum("manKd"),
                    allintitle: toNum("manAllintitle"),
                }),
            });
            const out = await res.json();
            if (!res.ok) {
                statusEl.style.color = "#ef4444";
                statusEl.textContent = out.detail || "কিওয়ার্ড অ্যাড ব্যর্থ হয়েছে।";
                return;
            }
            statusEl.style.color = "#a78bfa";
            statusEl.textContent = `সফল (${out.category})! নতুন অ্যাড: ${out.added} | আপডেট: ${out.updated}`;
            document.getElementById("manPasteArea").value = "";
            ["manVolume", "manKd", "manAllintitle"].forEach((id) => { const e = document.getElementById(id); if (e) e.value = ""; });
            await loadProjectDetail(CURRENT_PID);
        };
    }

    const saveNicheBtn = document.getElementById("saveNicheFormBtn");
    if (saveNicheBtn) {
        saveNicheBtn.onclick = async () => {
            if (!CURRENT_PID) return;
            const nf = {};
            document.querySelectorAll("[data-nf]").forEach((el) => (nf[el.dataset.nf] = el.value));
            await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/niche-form`, {
                method: "POST",
                body: JSON.stringify({ niche_form: nf }),
            });
            document.getElementById("nicheFormStatus").textContent = "Niche & Targeting form saved.";
            await loadProjectDetail(CURRENT_PID);
        };
    }

    const msInp = document.getElementById("masterSearchInput");
    if (msInp) msInp.oninput = renderMasterTable;

    const expCsv = document.getElementById("expCsvBtn");
    const expXlsx = document.getElementById("expXlsxBtn");
    const expJson = document.getElementById("expJsonBtn");
    const expPdf = document.getElementById("expPdfBtn");
    if (expCsv) expCsv.onclick = () => downloadExport("csv");
    if (expXlsx) expXlsx.onclick = () => downloadExport("xlsx");
    if (expJson) expJson.onclick = () => downloadExport("json");
    if (expPdf) expPdf.onclick = () => window.print();

    const closeDet = document.getElementById("closeKwDetBtn");
    if (closeDet) closeDet.onclick = () => document.getElementById("kwDetailsModal").classList.remove("open");

    const selAllChk = document.getElementById("masterSelectAllChk");
    if (selAllChk) {
        selAllChk.onchange = (e) => {
            document.querySelectorAll(".master-row-chk").forEach((c) => (c.checked = e.target.checked));
        };
    }

    const bulkBtn = document.getElementById("bulkAssignBtn");
    if (bulkBtn) {
        bulkBtn.onclick = async () => {
            if (!CURRENT_PID) return;
            const target = document.getElementById("bulkTargetCat")?.value || "PK";
            const assigned_topic = document.getElementById("bulkTopicInput").value.trim();
            const source_link = document.getElementById("bulkSourceLinkInput").value.trim();
            const uRaw = document.getElementById("bulkUsageInput").value.trim();
            const usage_count = uRaw !== "" ? Number(uRaw) : null;
            const msg = document.getElementById("bulkAssignStatus");

            if (!assigned_topic && !source_link && usage_count === null) {
                msg.textContent = "অন্তত Topic Name, Reference Link অথবা Use Count লিখুন।";
                return;
            }

            let keyword_ids = [];
            let category = target;
            if (target === "SELECTED") {
                keyword_ids = Array.from(document.querySelectorAll(".master-row-chk:checked")).map((c) => c.dataset.kid);
                if (!keyword_ids.length) {
                    msg.textContent = "চেকবক্স থেকে অন্তত একটি কিওয়ার্ড সিলেক্ট করুন।";
                    return;
                }
                category = "";
            }

            const res = await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/bulk-assign-category`, {
                method: "POST",
                body: JSON.stringify({ category, keyword_ids, assigned_topic, source_link, usage_count }),
            });
            const out = await res.json();
            if (!res.ok) {
                msg.textContent = out.detail || "আপডেট ব্যর্থ হয়েছে।";
                return;
            }
            msg.textContent = `সফল! ${out.updated_count}টি কিওয়ার্ডে Topic / Reference Link / Use Count আপডেট হয়েছে।`;
            document.getElementById("bulkTopicInput").value = "";
            document.getElementById("bulkSourceLinkInput").value = "";
            document.getElementById("bulkUsageInput").value = "";
            await loadProjectDetail(CURRENT_PID);
        };
    }
}

async function boot() {
    bindEvents();
    await requireAdminSession();
    await loadWebsites();
    await loadProjects();
    if (window.refreshIcons) window.refreshIcons();
}

boot();
