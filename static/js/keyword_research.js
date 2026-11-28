import { requireAdminSession, apiFetch, initFirebaseAuth } from "/static/js/auth.js";

let PROJECTS = [];
let WEBSITES = [];
let CURRENT_PID = null;
let CURRENT_DATA = { project: null, niche_form: {}, keywords: [], has_serpapi: false };
let CHART_CAT = null;
let CHART_SCORE = null;

const NICHE_FIELDS = [
    { key: "website_name", label: "Website Name (Config)" },
    { key: "website_url", label: "Website URL (Config)" },
    { key: "main_niche", label: "Main Niche (Config)" },
    { key: "sub_niche", label: "Sub-Niche (Auto from File)" },
    { key: "parent_topic", label: "Parent Topic (Auto from File)" },
    { key: "target_country", label: "Target Country (Comma Separated)" },
    { key: "target_region", label: "Target Region" },
    { key: "target_language", label: "Target Language", options: ["Bengali", "English", "French", "Italian", "Hindi", "Arabic", "Spanish"] },
    { key: "secondary_language", label: "Secondary Language", options: ["", "English", "Bengali", "French", "Italian", "Spanish"] },
    { key: "target_audience", label: "Target Audience (Comma Separated)" },
    { key: "audience_location", label: "Audience Location" },
    { key: "search_engine", label: "Search Engine", options: ["Google", "Bing", "Firefox"] },
    { key: "device_type", label: "Device Type", options: ["Both", "Desktop", "Mobile"] },
    { key: "keyword_type", label: "Keyword Type", options: ["Long-tail", "Short-tail", "Question", "Informational", "Commercial", "Transactional"] },
    { key: "trend_period", label: "Trend Analysis Period", options: ["Past 24 Hours", "Past 7 Days", "Past 6 Months", "Past 12 Months", "Custom Date Range"] },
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

async function loadWebsites() {
    const res = await apiFetch("/api/settings/websites");
    const data = await res.json();
    WEBSITES = data.websites || [];

    const fillSelect = (sel) => {
        if (!sel) return;
        sel.innerHTML = `<option value="">— ওয়েবসাইট কনফিগ থেকে অটো-ফিল —</option>` +
            WEBSITES.map((w) => `<option value="${w.id}">${w.website_name} (${w.target_country || "Global"})</option>`).join("");
    };
    fillSelect(document.getElementById("krWebsiteConfigPicker"));
    fillSelect(document.getElementById("krModalSitePicker"));
}

async function loadProjects() {
    const res = await apiFetch("/api/keyword-research/projects");
    const data = await res.json();
    PROJECTS = data.projects || [];
    const sel = document.getElementById("krProjectSelect");
    if (!PROJECTS.length) {
        sel.innerHTML = `<option value="">— কোনো প্রজেক্ট নেই —</option>`;
        document.getElementById("krNewProjModal").classList.add("open");
        return;
    }
    if (!CURRENT_PID || !PROJECTS.some((p) => p.id === CURRENT_PID)) {
        CURRENT_PID = PROJECTS[0].id;
    }
    sel.innerHTML = PROJECTS.map((p) => `<option value="${p.id}" ${p.id === CURRENT_PID ? "selected" : ""}>${p.title} (${p.id})</option>`).join("");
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
        if (f.options) {
            box.innerHTML = `<label style="display:block;font-size:11px;color:#aaa;margin-bottom:4px;">${f.label}</label>
                <select class="sharp-input" data-nf="${f.key}">${f.options.map((o) => `<option value="${o}" ${o === val ? "selected" : ""}>${o || "—"}</option>`).join("")}</select>`;
        } else {
            box.innerHTML = `<label style="display:block;font-size:11px;color:#aaa;margin-bottom:4px;">${f.label}</label>
                <input class="sharp-input" data-nf="${f.key}" value="${String(val).replace(/"/g, "&quot;")}" />`;
        }
        grid.appendChild(box);
    });
}

function renderDashboard() {
    const kws = CURRENT_DATA.keywords || [];
    const rising = kws.filter((k) => k.trend_category === "Rising").length;
    const breakout = kws.filter((k) => k.trend_category === "Breakout").length;
    const golden = kws.filter((k) => k.kgr !== null && k.kgr <= 0.25 || k.kw_category === "Golden Ratio").length;
    const lowKd = kws.filter((k) => k.kd !== null && k.kd <= 25).length;
    const highVol = kws.filter((k) => k.search_volume !== null && k.search_volume >= 1000).length;
    const bestOpp = kws.filter((k) => k.opportunity_score >= 80).length;

    const kpis = [
        ["মোট ইউনিক কিওয়ার্ড", kws.length],
        ["Golden Ratio (KGR)", golden],
        ["Breakout Keywords", breakout],
        ["Rising Keywords", rising],
        ["Low KD (<=25)", lowKd],
        ["High Volume (>=1k)", highVol],
        ["Best Opportunity (80+)", bestOpp],
    ];
    document.getElementById("krKpiGrid").innerHTML = kpis
        .map(([l, v]) => `<div class="sketch-box" style="padding:12px;"><div style="font-size:11px;color:#888;">${l}</div><div style="font-size:20px;font-weight:700;">${v}</div></div>`)
        .join("");

    if (typeof Chart === "undefined") return;
    const cats = ["PK", "SPK", "GUK", "WK", "Commercial", "Golden Ratio"];
    const catCounts = cats.map((c) => kws.filter((k) => k.kw_category === c).length);
    if (CHART_CAT) CHART_CAT.destroy();
    CHART_CAT = new Chart(document.getElementById("chartCategory"), {
        type: "bar",
        data: { labels: cats, datasets: [{ label: "Keywords", data: catCounts, backgroundColor: "#00ff66" }] },
        options: { plugins: { legend: { display: false } }, scales: { x: { ticks: { color: "#ccc" } }, y: { ticks: { color: "#ccc" } } } },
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
        data: { labels: ["0-19", "20-39", "40-59", "60-79", "80-100"], datasets: [{ label: "Count", data: buckets, backgroundColor: "#ffffff" }] },
        options: { plugins: { legend: { display: false } }, scales: { x: { ticks: { color: "#ccc" } }, y: { ticks: { color: "#ccc" } } } },
    });
}

function renderMasterTable() {
    const tbody = document.getElementById("masterTableBody");
    const q = (document.getElementById("masterSearchInput").value || "").trim().toLowerCase();
    const catF = document.getElementById("masterCatFilter").value;

    const list = (CURRENT_DATA.keywords || []).filter((k) => {
        if (catF !== "ALL" && k.kw_category !== catF) return false;
        if (q && !k.keyword.toLowerCase().includes(q) && !(k.assigned_topic || "").toLowerCase().includes(q)) return false;
        return true;
    });

    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="14" style="padding:18px;text-align:center;color:#777;">কোনো কিওয়ার্ড নেই। ট্যাব ০১ থেকে ফাইল আপলোড বা ম্যানুয়ালি যোগ করুন।</td></tr>`;
        return;
    }

    tbody.innerHTML = "";
    list.forEach((k, idx) => {
        const tr = document.createElement("tr");
        tr.style.borderBottom = "1px solid #222";
        const gSearch = `https://www.google.com/search?q=${encodeURIComponent(k.keyword)}`;
        const gAit = `https://www.google.com/search?q=${encodeURIComponent('allintitle:"' + k.keyword + '"')}`;
        const kgrColor = k.kgr !== null && k.kgr <= 0.25 ? "#00ff66" : "#ccc";

        tr.innerHTML = `
            <td style="padding:6px;border:1px solid #222;">${idx + 1}</td>
            <td style="padding:6px;border:1px solid #222;min-width:170px;">
                <div style="font-weight:700;color:#fff;">${k.keyword}</div>
                <div style="font-size:10px;color:#888;">${k.auto_class} | ${k.cluster_name}</div>
                <div style="font-size:10px;color:#666;">Src: ${k.source_file}</div>
            </td>
            <td style="padding:6px;border:1px solid #222;">
                <select class="sharp-input tbl-cat" style="padding:4px;font-size:11px;">
                    ${["PK", "SPK", "GUK", "WK", "Commercial", "Golden Ratio"].map((c) => `<option value="${c}" ${k.kw_category === c ? "selected" : ""}>${c}</option>`).join("")}
                </select>
            </td>
            <td style="padding:6px;border:1px solid #222;"><input type="number" min="1" class="sharp-input tbl-use" style="width:55px;padding:4px;" value="${k.usage_count || 1}" /></td>
            <td style="padding:6px;border:1px solid #222;"><input class="sharp-input tbl-topic" style="width:140px;padding:4px;" value="${(k.assigned_topic || "").replace(/"/g, "&quot;")}" placeholder="টপিক লিখুন" /></td>
            <td style="padding:6px;border:1px solid #222;"><input class="sharp-input tbl-link" style="width:140px;padding:4px;" value="${(k.source_link || "").replace(/"/g, "&quot;")}" placeholder="https://..." /></td>
            <td style="padding:6px;border:1px solid #222;"><input type="number" class="sharp-input tbl-vol" style="width:72px;padding:4px;" value="${k.search_volume ?? ""}" placeholder="N/A" /></td>
            <td style="padding:6px;border:1px solid #222;"><input type="number" step="0.1" class="sharp-input tbl-kd" style="width:58px;padding:4px;" value="${k.kd ?? ""}" placeholder="N/A" /></td>
            <td style="padding:6px;border:1px solid #222;"><input type="number" class="sharp-input tbl-ait" style="width:65px;padding:4px;" value="${k.allintitle ?? ""}" placeholder="N/A" /></td>
            <td style="padding:6px;border:1px solid #222;color:${kgrColor};">
                <strong>${k.kgr !== null ? k.kgr : "N/A"}</strong>
                <div style="font-size:10px;">${k.kgr_status}</div>
            </td>
            <td style="padding:6px;border:1px solid #222;font-size:10.5px;">
                <div>Idx: ${k.trends_interest ?? "N/A"}/100 | ${k.trend_growth !== null ? k.trend_growth + "%" : "N/A"}</div>
                <div style="color:#00ff66;">${k.trend_category} (${k.trend_period})</div>
                <div style="color:#888;">3M: ${k.forecast_3m}</div>
            </td>
            <td style="padding:6px;border:1px solid #222;">
                <strong>${k.opportunity_score}/100</strong>
                <div style="font-size:10px;color:#aaa;">${k.score_rating}</div>
                <div style="font-size:10px;color:#888;">Conf: ${k.confidence_score}%</div>
            </td>
            <td style="padding:6px;border:1px solid #222;font-size:10.5px;">
                <div>${k.target_country || "—"} | ${k.target_language || "—"}</div>
                <div style="color:#888;">${k.target_audience || "—"}</div>
            </td>
            <td style="padding:6px;border:1px solid #222;white-space:nowrap;">
                <button class="sharp-btn tbl-save" style="padding:3px 7px;font-size:10px;">✓ Save</button>
                <button class="sharp-btn tbl-ait-btn" style="padding:3px 7px;font-size:10px;" title="SerpApi Allintitle চেক">⚡ AIT</button>
                <a href="${gAit}" target="_blank" rel="noopener" class="sharp-btn" style="padding:3px 6px;font-size:10px;text-decoration:none;">G-AIT↗</a>
                <a href="${gSearch}" target="_blank" rel="noopener" class="sharp-btn" style="padding:3px 6px;font-size:10px;text-decoration:none;">G↗</a>
                <button class="sharp-btn tbl-del" style="padding:3px 6px;font-size:10px;border-color:#ff4d4d;color:#ff5555;">✕</button>
            </td>
        `;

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
            const btn = tr.querySelector(".tbl-ait-btn");
            btn.textContent = "...";
            const r = await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/keywords/${k.id}/serp-allintitle`, { method: "POST" });
            if (!r.ok) {
                const err = await r.json();
                alert(err.detail || "Allintitle fetch failed");
            }
            await loadProjectDetail(CURRENT_PID);
        };

        tr.querySelector(".tbl-del").onclick = async () => {
            if (!confirm(`"${k.keyword}" মুছে ফেলবেন?`)) return;
            await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/keywords/${k.id}`, { method: "DELETE" });
            await loadProjectDetail(CURRENT_PID);
        };

        tbody.appendChild(tr);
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
    document.querySelectorAll(".mode-tab").forEach((b) => (b.onclick = () => switchTab(b.dataset.tab)));

    document.getElementById("krProjectSelect").onchange = async (e) => {
        CURRENT_PID = e.target.value;
        if (CURRENT_PID) await loadProjectDetail(CURRENT_PID);
    };

    document.getElementById("krNewProjectBtn").onclick = () => document.getElementById("krNewProjModal").classList.add("open");
    document.getElementById("krCancelProjBtn").onclick = () => document.getElementById("krNewProjModal").classList.remove("open");

    document.getElementById("krModalSitePicker").onchange = (e) => {
        const w = WEBSITES.find((x) => x.id === e.target.value);
        if (!w) return;
        document.getElementById("krNpWebsite").value = w.website_name || "";
        document.getElementById("krNpUrl").value = w.website_url || "";
        document.getElementById("krNpNiche").value = w.main_niche || "";
        document.getElementById("krNpCountry").value = w.target_country || "";
    };

    document.getElementById("krConfirmProjBtn").onclick = async () => {
        const title = document.getElementById("krNpTitle").value.trim();
        if (!title) return;
        const res = await apiFetch("/api/keyword-research/projects", {
            method: "POST",
            body: JSON.stringify({
                title,
                website_name: document.getElementById("krNpWebsite").value.trim(),
                website_url: document.getElementById("krNpUrl").value.trim(),
                main_niche: document.getElementById("krNpNiche").value.trim(),
                target_country: document.getElementById("krNpCountry").value.trim(),
            }),
        });
        const out = await res.json();
        CURRENT_PID = out.id;
        document.getElementById("krNpTitle").value = "";
        document.getElementById("krNewProjModal").classList.remove("open");
        await loadProjects();
    };

    document.getElementById("krDeleteProjectBtn").onclick = async () => {
        if (!CURRENT_PID || !confirm("এই প্রজেক্ট ও সব কিওয়ার্ড স্থায়ীভাবে মুছে ফেলবেন?")) return;
        await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}`, { method: "DELETE" });
        CURRENT_PID = null;
        await loadProjects();
    };

    document.getElementById("krUploadBtn").onclick = async () => {
        const files = document.getElementById("krFileInput").files;
        if (!CURRENT_PID || !files.length) return alert("অন্তত একটি ফাইল সিলেক্ট করুন।");
        const status = document.getElementById("krUploadStatus");
        status.textContent = "ফাইল পার্স ও অ্যানালাইসিস হচ্ছে...";

        const fd = new FormData();
        fd.append("trend_period", document.getElementById("uploadTrendPeriod").value);
        for (const f of files) fd.append("files", f);

        const auth = await initFirebaseAuth();
        const token = await auth.currentUser.getIdToken();
        const res = await fetch(`/api/keyword-research/projects/${CURRENT_PID}/upload`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: fd,
        });
        const out = await res.json();
        status.textContent = `✓ সফল! মোট: ${out.total_extracted} | নতুন: ${out.added} | মার্জড ডুপ্লিকেট: ${out.merged_duplicates}`;
        await loadProjectDetail(CURRENT_PID);
    };

    document.getElementById("krDiscoverBtn").onclick = async () => {
        const seed = document.getElementById("discSeedInput").value.trim();
        if (!CURRENT_PID || !seed) return;
        const st = document.getElementById("krDiscoverStatus");
        st.textContent = "Google Autocomplete থেকে কিওয়ার্ড আনা হচ্ছে...";
        const res = await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/discover`, {
            method: "POST",
            body: JSON.stringify({
                seed_keyword: seed,
                country_code: document.getElementById("discCountry").value.trim() || "BD",
                language: document.getElementById("discLang").value.trim() || "bn",
                category: document.getElementById("discCategory").value,
            }),
        });
        const out = await res.json();
        st.textContent = `✓ পাওয়া গেছে: ${out.found} | নতুন যোগ হয়েছে: ${out.added}`;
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
        document.getElementById("manPasteStatus").textContent = `✓ ${out.added}টি নতুন কিওয়ার্ড যোগ হয়েছে!`;
        document.getElementById("manPasteArea").value = "";
        await loadProjectDetail(CURRENT_PID);
    };

    document.getElementById("krWebsiteConfigPicker").onchange = (e) => {
        const w = WEBSITES.find((x) => x.id === e.target.value);
        if (!w) return;
        const setVal = (k, v) => {
            const el = document.querySelector(`[data-nf="${k}"]`);
            if (el) el.value = v || "";
        };
        setVal("website_name", w.website_name);
        setVal("website_url", w.website_url);
        setVal("main_niche", w.main_niche);
        setVal("target_country", w.target_country);
        setVal("audience_location", w.target_country);
    };

    document.getElementById("saveNicheFormBtn").onclick = async () => {
        if (!CURRENT_PID) return;
        const nf = {};
        document.querySelectorAll("[data-nf]").forEach((el) => (nf[el.dataset.nf] = el.value));
        await apiFetch(`/api/keyword-research/projects/${CURRENT_PID}/niche-form`, {
            method: "POST",
            body: JSON.stringify({ niche_form: nf }),
        });
        document.getElementById("nicheFormStatus").textContent = "✓ Niche ও Targeting ফর্ম সেভ হয়েছে!";
        await loadProjectDetail(CURRENT_PID);
    };

    document.getElementById("masterSearchInput").oninput = renderMasterTable;
    document.getElementById("masterCatFilter").onchange = renderMasterTable;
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
}

boot();
