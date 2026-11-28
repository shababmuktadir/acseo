import { requireAdminSession, apiFetch, initFirebaseAuth } from "/static/js/auth.js";
import { COUNTRIES, NICHES, LANGUAGES, createCustomDropdown, attachDomainAutoFormat, formatDomainUrl } from "/static/js/ui_dropdown.js?v=3";

let PROJECTS = [];
let WEBSITES = [];
let CURRENT_PID = null;
let CURRENT_DATA = { project: null, niche_form: {}, keywords: [], has_serpapi: false };
let CHART_CAT = null;
let CHART_SCORE = null;

// Modal custom dropdown refs
let npNicheDd, npCountryDd, npLangDd;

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

function switchTab(tab) {
    document.querySelectorAll(".mode-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    ["upload", "niche", "dashboard", "master"].forEach((t) => {
        document.getElementById(`tab-${t}`).style.display = t === tab ? "block" : "none";
    });
    if (tab === "dashboard") renderDashboard();
    if (tab === "master") renderMasterTable();
}

function mountStaticDropdowns() {
    document.getElementById("uploadTrendPeriodWrap").appendChild(
        createCustomDropdown({
            options: ["Past 24 Hours", "Past 7 Days", "Past 6 Months", "Past 12 Months", "Custom Date Range"],
            value: "Past 12 Months",
            searchable: false,
            inputId: "uploadTrendPeriod",
        })
    );

    document.getElementById("discCategoryWrap").appendChild(
        createCustomDropdown({
            options: [
                { value: "AUTO", label: "Auto Category" },
                { value: "PK", label: "PK (Primary)" },
                { value: "SPK", label: "SPK (Secondary)" },
                { value: "GUK", label: "GUK (General)" },
                { value: "WK", label: "WK (WH Question)" },
                { value: "Commercial", label: "Commercial" },
            ],
            value: "AUTO",
            searchable: false,
            inputId: "discCategory",
        })
    );

    const lmHost = document.getElementById("discLangModeWrap");
    if (lmHost) {
        lmHost.appendChild(
            createCustomDropdown({
                options: [
                    { value: "bn_to_en", label: "BN → EN (বাংলা থেকে ইংরেজি)" },
                    { value: "en_to_bn", label: "EN → BN (ইংরেজি থেকে বাংলা)" },
                    { value: "bilingual", label: "Both (BN + EN একসাথে)" },
                    { value: "same", label: "Same Language Only" },
                ],
                value: "bn_to_en",
                searchable: false,
                inputId: "discLangMode",
            })
        );
    }

    document.getElementById("manCategoryWrap").appendChild(
        createCustomDropdown({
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
        })
    );

    document.getElementById("manSeparatorWrap").appendChild(
        createCustomDropdown({
            options: [
                { value: "auto", label: "Auto (Comma/Tab/Line)" },
                { value: "comma", label: "Comma Separated" },
                { value: "tab", label: "Tab Separated" },
                { value: "space", label: "Space Separated" },
            ],
            value: "auto",
            searchable: false,
            inputId: "manSeparator",
        })
    );

    document.getElementById("masterCatFilterWrap").appendChild(
        createCustomDropdown({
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
        })
    );

    // New Project Modal dropdowns
    attachDomainAutoFormat(document.getElementById("krNpUrl"));
    npNicheDd = createCustomDropdown({ options: NICHES, multi: true, allowCustom: true, inputId: "krNpNiche", placeholder: "Select multiple niches..." });
    document.getElementById("krNpNicheWrap").appendChild(npNicheDd);

    npCountryDd = createCustomDropdown({ options: COUNTRIES, multi: true, inputId: "krNpCountry", placeholder: "Select target countries..." });
    document.getElementById("krNpCountryWrap").appendChild(npCountryDd);

    npLangDd = createCustomDropdown({ options: LANGUAGES, multi: true, inputId: "krNpLang", placeholder: "Select target languages..." });
    document.getElementById("krNpLangWrap").appendChild(npLangDd);
}

async function loadWebsites() {
    const res = await apiFetch("/api/settings/websites");
    const data = await res.json();
    WEBSITES = data.websites || [];

    const opts = WEBSITES.map((w) => ({ value: w.id, label: `${w.website_name} (${w.target_country || "Global"})` }));

    const mHost = document.getElementById("krModalSitePickerWrap");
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
                npNicheDd.setValue(w.main_niche || "");
                npCountryDd.setValue(w.target_country || "");
                npLangDd.setValue(w.target_language || "");
            },
        })
    );

    const nHost = document.getElementById("krWebsiteConfigPickerWrap");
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

async function loadProjects() {
    const res = await apiFetch("/api/keyword-research/projects");
    const data = await res.json();
    PROJECTS = data.projects || [];
    const host = document.getElementById("krProjectSelectWrap");
    host.innerHTML = "";

    if (!PROJECTS.length) {
        host.appendChild(createCustomDropdown({ options: [], placeholder: "No projects yet" }));
        document.getElementById("krNewProjModal").classList.add("open");
        return;
    }
    if (!CURRENT_PID || !PROJECTS.some((p) => p.id === CURRENT_PID)) {
        CURRENT_PID = PROJECTS[0].id;
    }

    host.appendChild(
        createCustomDropdown({
            options: PROJECTS.map((p) => ({ value: p.id, label: `${p.title} (${p.id})` })),
            value: CURRENT_PID,
            placeholder: "Select project...",
            onChange: async (pid) => {
                CURRENT_PID = pid;
                if (CURRENT_PID) await loadProjectDetail(CURRENT_PID);
            },
        })
    );
    await loadProjectDetail(CURRENT_PID);
}

async function loadProjectDetail(pid) {
    const res = await apiFetch(`/api/keyword-research/projects/${pid}`);
    CURRENT_DATA = await res.json();
    document.getElementById("kwTotalBadge").textContent = (CURRENT_DATA.keywords || []).length;
    renderNicheForm();
    renderMasterTable();
    renderDashboard();
}

function renderNicheForm() {
    const grid = document.getElementById("nicheFormGrid");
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

function renderDashboard() {
    const kws = CURRENT_DATA.keywords || [];
    const rising = kws.filter((k) => k.trend_category === "Rising").length;
    const breakout = kws.filter((k) => k.trend_category === "Breakout").length;
    const golden = kws.filter((k) => (k.kgr !== null && k.kgr <= 0.25) || k.kw_category === "Golden Ratio").length;
    const lowKd = kws.filter((k) => k.kd !== null && k.kd <= 25).length;
    const highVol = kws.filter((k) => k.search_volume !== null && k.search_volume >= 1000).length;
    const bestOpp = kws.filter((k) => k.opportunity_score >= 80).length;

    const kpis = [
        ["Total Unique Keywords", kws.length, "#c92027"],
        ["Golden Ratio (KGR)", golden, "#dc2626"],
        ["Breakout Keywords", breakout, "#7c3aed"],
        ["Rising Keywords", rising, "#dc2626"],
        ["Low KD (<=25)", lowKd, "#475569"],
        ["High Volume (>=1k)", highVol, "#475569"],
        ["Best Opportunity (80+)", bestOpp, "#7c3aed"],
    ];
    document.getElementById("krKpiGrid").innerHTML = kpis
        .map(([l, v, col]) => `<div class="sketch-box" style="padding:12px;border-top:2px solid ${col};"><div style="font-size:11px;color:#9ca3af;">${l}</div><div style="font-size:20px;font-weight:700;color:${col};">${v}</div></div>`)
        .join("");

    if (typeof Chart === "undefined") return;
    const cats = ["PK", "SPK", "GUK", "WK", "Commercial", "Golden Ratio"];
    const catCounts = cats.map((c) => kws.filter((k) => k.kw_category === c).length);
    if (CHART_CAT) CHART_CAT.destroy();
    CHART_CAT = new Chart(document.getElementById("chartCategory"), {
        type: "bar",
        data: { labels: cats, datasets: [{ label: "Keywords", data: catCounts, backgroundColor: "#8b5cf6" }] },
        options: { plugins: { legend: { display: false } }, scales: { x: { ticks: { color: "#b4bac6" } }, y: { ticks: { color: "#b4bac6" } } } },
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
    CHART_SCORE = new Chart(document.getElementById("chartScore"), {
        type: "bar",
        data: { labels: ["0-19", "20-39", "40-59", "60-79", "80-100"], datasets: [{ label: "Count", data: buckets, backgroundColor: ["#4b5563", "#6b7280", "#73203b", "#8b5cf6", "#dc2626"] }] },
        options: { plugins: { legend: { display: false } }, scales: { x: { ticks: { color: "#b4bac6" } }, y: { ticks: { color: "#b4bac6" } } } },
    });
}

function renderMasterTable() {
    const tbody = document.getElementById("masterTableBody");
    const q = (document.getElementById("masterSearchInput").value || "").trim().toLowerCase();
    const catEl = document.getElementById("masterCatFilter");
    const catF = catEl ? catEl.value : "ALL";

    const list = (CURRENT_DATA.keywords || []).filter((k) => {
        if (catF !== "ALL" && k.kw_category !== catF) return false;
        if (q && !k.keyword.toLowerCase().includes(q) && !(k.assigned_topic || "").toLowerCase().includes(q)) return false;
        return true;
    });

    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="14" style="padding:18px;text-align:center;color:#9ca3af;">No keywords yet. Upload files or add manually in Tab 01.</td></tr>`;
        return;
    }

    tbody.innerHTML = "";
    list.forEach((k, idx) => {
        const tr = document.createElement("tr");
        tr.style.borderBottom = "1px solid #dce3ec";
        const gSearch = `https://www.google.com/search?q=${encodeURIComponent(k.keyword)}`;
        const gAit = `https://www.google.com/search?q=${encodeURIComponent('allintitle:"' + k.keyword + '"')}`;
        const kgrColor = k.kgr !== null && k.kgr <= 0.25 ? "#dc2626" : "#b4bac6";
        const mCls = (v) => (v === null || v === undefined || String(v).trim() === "" ? "needs-manual" : "");

        tr.innerHTML = `
            <td style="padding:6px;border:1px solid #272b36;">${idx + 1}</td>
            <td style="padding:6px;border:1px solid #272b36;min-width:170px;">
                <div style="font-weight:700;color:#f3f4f6;">${k.keyword}</div>
                <div style="font-size:10px;color:#a78bfa;">${k.auto_class} | ${k.cluster_name}</div>
                <div style="font-size:10px;color:#64748b;">Src: ${k.source_file}</div>
            </td>
            <td style="padding:6px;border:1px solid #272b36;">
                <select class="sharp-input tbl-cat" style="padding:4px 24px 4px 6px;font-size:11px;">
                    ${["PK", "SPK", "GUK", "WK", "Commercial", "Golden Ratio"].map((c) => `<option value="${c}" ${k.kw_category === c ? "selected" : ""}>${c}</option>`).join("")}
                </select>
            </td>
            <td style="padding:6px;border:1px solid #272b36;"><input type="number" min="1" class="sharp-input tbl-use" style="width:55px;padding:4px;" value="${k.usage_count || 1}" /></td>
            <td style="padding:6px;border:1px solid #272b36;"><input class="sharp-input tbl-topic ${mCls(k.assigned_topic)}" style="width:140px;padding:4px;" value="${(k.assigned_topic || "").replace(/"/g, "&quot;")}" placeholder="Topic" /></td>
            <td style="padding:6px;border:1px solid #272b36;"><input class="sharp-input tbl-link ${mCls(k.source_link)}" style="width:140px;padding:4px;" value="${(k.source_link || "").replace(/"/g, "&quot;")}" placeholder="Source URL" /></td>
            <td style="padding:6px;border:1px solid #272b36;"><input type="number" class="sharp-input tbl-vol ${mCls(k.search_volume)}" style="width:72px;padding:4px;" value="${k.search_volume ?? ""}" placeholder="Manual" /></td>
            <td style="padding:6px;border:1px solid #272b36;"><input type="number" step="0.1" class="sharp-input tbl-kd ${mCls(k.kd)}" style="width:58px;padding:4px;" value="${k.kd ?? ""}" placeholder="Manual" /></td>
            <td style="padding:6px;border:1px solid #272b36;"><input type="number" class="sharp-input tbl-ait ${mCls(k.allintitle)}" style="width:65px;padding:4px;" value="${k.allintitle ?? ""}" placeholder="Manual" /></td>
            <td style="padding:6px;border:1px solid #272b36;color:${kgrColor};">
                <strong>${k.kgr !== null ? k.kgr : "N/A"}</strong>
                <div style="font-size:10px;">${k.kgr_status}</div>
            </td>
            <td style="padding:6px;border:1px solid #272b36;font-size:10.5px;">
                <div>Idx: ${k.trends_interest ?? "N/A"}/100 | ${k.trend_growth !== null ? k.trend_growth + "%" : "N/A"}</div>
                <div style="color:#ef4444;">${k.trend_category} (${k.trend_period})</div>
                <div style="color:#64748b;">3M: ${k.forecast_3m}</div>
            </td>
            <td style="padding:6px;border:1px solid #272b36;">
                <strong style="color:#f3f4f6;">${k.opportunity_score}/100</strong>
                <div style="font-size:10px;color:#a78bfa;">${k.score_rating}</div>
                <div style="font-size:10px;color:#64748b;">Conf: ${k.confidence_score}%</div>
            </td>
            <td style="padding:6px;border:1px solid #272b36;font-size:10.5px;">
                <div>${k.target_country || "—"} | ${k.target_language || "—"}</div>
                <div style="color:#64748b;">${k.target_audience || "—"}</div>
            </td>
            <td style="padding:6px;border:1px solid #272b36;white-space:nowrap;">
                <button class="sharp-btn sharp-btn-primary tbl-save" style="padding:4px 7px;font-size:10px;" title="Save Row"><i data-lucide="save" class="lucide" style="width:12px;height:12px;"></i></button>
                <button class="sharp-btn tbl-ait-btn" style="padding:4px 7px;font-size:10px;" title="SerpApi Allintitle"><i data-lucide="zap" class="lucide" style="width:12px;height:12px;"></i></button>
                <a href="${gAit}" target="_blank" rel="noopener" class="sharp-btn" style="padding:4px 6px;font-size:10px;" title="Google Allintitle">AIT</a>
                <a href="${gSearch}" target="_blank" rel="noopener" class="sharp-btn" style="padding:4px 6px;font-size:10px;" title="Google Search"><i data-lucide="external-link" class="lucide" style="width:12px;height:12px;"></i></a>
                <button class="sharp-btn sharp-btn-danger tbl-del" style="padding:4px 6px;font-size:10px;" title="Delete"><i data-lucide="trash-2" class="lucide" style="width:12px;height:12px;"></i></button>
            </td>
        `;

        tr.querySelectorAll("input.needs-manual").forEach((inp) => {
            inp.addEventListener("input", () => inp.classList.toggle("needs-manual", inp.value.trim() === ""));
        });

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
                pill.innerHTML = `<i data-lucide="check-circle-2" class="lucide" style="color:#ff6b2b;"></i><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${count} file(s): ${names}</span>`;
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

async function downloadExport(fmt) {
    if (!CURRENT_PID) return;
    const auth = await initFirebaseAuth();
    const token = await auth.currentUser.getIdToken();
    const res = await fetch(`/api/keyword-research/projects/${CURRENT_PID}/export/${fmt}`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${CURRENT_PID}_keywords.${fmt}`;
    a.click();
}

function bindEvents() {
    mountStaticDropdowns();
    initDropzones();

    document.querySelectorAll(".mode-tab").forEach((b) => (b.onclick = () => switchTab(b.dataset.tab)));
    document.getElementById("krNewProjectBtn").onclick = () => document.getElementById("krNewProjModal").classList.add("open");
    document.getElementById("krCancelProjBtn").onclick = () => document.getElementById("krNewProjModal").classList.remove("open");

    document.getElementById("krConfirmProjBtn").onclick = async () => {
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

        document.getElementById("krDeleteProjectBtn").onclick = async () => {
        if (!CURRENT_PID || !confirm("এই প্রজেক্ট ও ডাটাবেসে থাকা এর সব কিওয়ার্ড স্থায়ীভাবে ডিলিট করবেন?")) return;
        const r = await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}`, { method: "DELETE" });
        const out = await r.json();
        CURRENT_PID = null;
        if (r.ok) alert(`প্রজেক্ট ও ${out.deleted_keywords || 0}টি কিওয়ার্ড ডাটাবেস থেকে স্থায়ীভাবে ডিলিট করা হয়েছে।`);
        await loadProjects();
    };

    document.getElementById("krUploadBtn").onclick = async () => {
        if (!CURRENT_PID) return alert("Select or create a project first.");
        const segMap = [
            ["interest_over_time_files", document.getElementById("segTimelineInput").files],
            ["interest_by_region_files", document.getElementById("segRegionInput").files],
            ["related_topics_files", document.getElementById("segTopicsInput").files],
            ["related_queries_files", document.getElementById("segQueriesInput").files],
        ];
        const fd = new FormData();
        fd.append("trend_period", document.getElementById("uploadTrendPeriod").value);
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

        document.getElementById("krDiscoverBtn").onclick = async () => {
        const seed = document.getElementById("discSeedInput").value.trim();
        if (!CURRENT_PID || !seed) return alert("প্রথমে প্রজেক্ট সিলেক্ট করুন এবং সিড কিওয়ার্ড লিখুন।");
        const st = document.getElementById("krDiscoverStatus");
        st.textContent = "অটো ট্রান্সলেট ও ইউনিক কিওয়ার্ড জেনারেট হচ্ছে...";
        const res = await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/auto-generate`, {
            method: "POST",
            body: JSON.stringify({
                seed_keyword: seed,
                category: (document.getElementById("discCategory") || {}).value || "AUTO",
                lang_mode: (document.getElementById("discLangMode") || {}).value || "bn_to_en",
                country_code: document.getElementById("discCountry").value.trim() || "BD",
                max_keywords: Number((document.getElementById("discMaxCount") || {}).value) || 40,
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

    document.getElementById("manPasteBtn").onclick = async () => {
        const raw = document.getElementById("manPasteArea").value.trim();
        if (!CURRENT_PID || !raw) return;
        const res = await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/manual-add`, {
            method: "POST",
            body: JSON.stringify({
                raw_text: raw,
                category: document.getElementById("manCategory").value,
                separator: document.getElementById("manSeparator").value,
                usage_count: Number(document.getElementById("manUsage").value) || 1,
                assigned_topic: document.getElementById("manTopic").value.trim(),
                source_link: document.getElementById("manSourceLink").value.trim(),
            }),
        });
        const out = await res.json();
        document.getElementById("manPasteStatus").textContent = `Added ${out.added} new keyword(s).`;
        document.getElementById("manPasteArea").value = "";
        await loadProjectDetail(CURRENT_PID);
    };

    document.getElementById("saveNicheFormBtn").onclick = async () => {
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

    document.getElementById("masterSearchInput").oninput = renderMasterTable;
    document.getElementById("expCsvBtn").onclick = () => downloadExport("csv");
    document.getElementById("expXlsxBtn").onclick = () => downloadExport("xlsx");
    document.getElementById("expJsonBtn").onclick = () => downloadExport("json");
    document.getElementById("expPdfBtn").onclick = () => window.print();
}

async function boot() {
    bindEvents();
    await requireAdminSession();
    await loadWebsites();
    await loadProjects();
    if (window.refreshIcons) window.refreshIcons();
}

boot();




