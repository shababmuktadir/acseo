export const COUNTRIES = [
    { value: "Bangladesh", label: "Bangladesh (BD)" },
    { value: "United States", label: "United States (US)" },
    { value: "United Kingdom", label: "United Kingdom (GB)" },
    { value: "France", label: "France (FR)" },
    { value: "Italy", label: "Italy (IT)" },
    { value: "Canada", label: "Canada (CA)" },
    { value: "Australia", label: "Australia (AU)" },
    { value: "Germany", label: "Germany (DE)" },
    { value: "India", label: "India (IN)" },
    { value: "Spain", label: "Spain (ES)" },
    { value: "Netherlands", label: "Netherlands (NL)" },
    { value: "Sweden", label: "Sweden (SE)" },
    { value: "Switzerland", label: "Switzerland (CH)" },
    { value: "Japan", label: "Japan (JP)" },
    { value: "South Korea", label: "South Korea (KR)" },
    { value: "Singapore", label: "Singapore (SG)" },
    { value: "United Arab Emirates", label: "UAE (AE)" },
    { value: "Saudi Arabia", label: "Saudi Arabia (SA)" },
    { value: "Malaysia", label: "Malaysia (MY)" },
    { value: "Pakistan", label: "Pakistan (PK)" },
    { value: "Indonesia", label: "Indonesia (ID)" },
    { value: "Global", label: "Global / Worldwide" },
];

export const NICHES = [
    "Education", "Mathematics", "Physics", "Chemistry", "Biology", "Primary Science",
    "Bengali Grammar", "Bengali Literature", "English Grammar", "English Literature",
    "Bangladesh History", "Philosophy", "Psychology", "Fine Arts", "Interior Design",
    "Painting & Illustration", "Technology & Web Dev", "SEO & Digital Marketing",
    "Business & Finance", "Health & Wellness", "E-commerce", "Books & Publishing",
    "Travel & Culture", "Career & Jobs", "News & Academic Notices",
];

export const LANGUAGES = [
    "Bengali", "English", "French", "Italian", "Hindi", "Arabic", "Spanish", "German", "Japanese", "Korean",
];

export function formatDomainUrl(raw) {
    let s = String(raw || "").trim().replace(/\s+/g, "");
    if (!s) return "";
    if (!/^https?:\/\//i.test(s)) {
        s = "https://" + s.replace(/^\/+/, "");
    }
    try {
        const u = new URL(s);
        return u.href;
    } catch {
        return s;
    }
}

export function attachDomainAutoFormat(inputEl) {
    if (!inputEl) return;
    inputEl.addEventListener("blur", () => {
        if (inputEl.value.trim()) {
            inputEl.value = formatDomainUrl(inputEl.value);
        }
    });
}

function closeAll(except = null) {
    document.querySelectorAll(".custom-dd.open").forEach((dd) => {
        if (dd !== except) dd.classList.remove("open");
    });
}

document.addEventListener("click", (e) => {
    if (!e.target.closest(".custom-dd")) closeAll();
});

export function createCustomDropdown({
    options = [],
    value = "",
    placeholder = "Select...",
    searchable = true,
    multi = false,
    allowCustom = false,
    inputId = null,
    dataAttr = null,
    onChange = null,
}) {
    const wrap = document.createElement("div");
    wrap.className = "custom-dd";

    let normalized = options.map((o) => (typeof o === "string" ? { value: o, label: o } : o));
    const selected = new Set(
        multi
            ? String(value || "").split(",").map((s) => s.trim()).filter(Boolean)
            : value ? [String(value)] : []
    );

    const hidden = document.createElement("input");
    hidden.type = "hidden";
    if (inputId) hidden.id = inputId;
    if (dataAttr) hidden.dataset[dataAttr.key] = dataAttr.val;
    wrap.appendChild(hidden);

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "custom-dd-trigger";

    const labelSpan = document.createElement("span");
    labelSpan.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;";

    const chev = document.createElement("i");
    chev.setAttribute("data-lucide", "chevron-down");
    chev.className = "lucide";

    trigger.appendChild(labelSpan);
    trigger.appendChild(chev);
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
        searchInput.placeholder = allowCustom ? "Search or type new..." : "Search...";
        searchInput.onclick = (e) => e.stopPropagation();
        sw.appendChild(searchInput);

        if (allowCustom) {
            const addBtn = document.createElement("button");
            addBtn.type = "button";
            addBtn.className = "sharp-btn sharp-btn-primary";
            addBtn.style.cssText = "padding:4px 8px;font-size:11px;";
            addBtn.textContent = "+ Add";
            addBtn.onclick = (e) => {
                e.stopPropagation();
                const customVal = searchInput.value.trim();
                if (!customVal) return;
                if (!normalized.some((x) => x.value.toLowerCase() === customVal.toLowerCase())) {
                    normalized.unshift({ value: customVal, label: customVal });
                }
                if (!multi) selected.clear();
                selected.add(customVal);
                searchInput.value = "";
                sync();
                render();
            };
            sw.appendChild(addBtn);
        }
        menu.appendChild(sw);
    }

    const listBox = document.createElement("div");
    menu.appendChild(listBox);
    wrap.appendChild(menu);

    function sync(triggerCb = true) {
        const arr = Array.from(selected);
        hidden.value = multi ? arr.join(", ") : (arr[0] || "");
        if (arr.length) {
            labelSpan.className = "";
            if (multi) {
                labelSpan.textContent = arr.join(", ");
            } else {
                const found = normalized.find((o) => o.value === arr[0]);
                labelSpan.textContent = found ? found.label : arr[0];
            }
        } else {
            labelSpan.className = "dd-placeholder";
            labelSpan.textContent = placeholder;
        }
        if (triggerCb && onChange) onChange(hidden.value, arr);
    }

    function render(q = "") {
        listBox.innerHTML = "";
        const term = q.trim().toLowerCase();
        const filtered = term
            ? normalized.filter((o) => o.label.toLowerCase().includes(term) || o.value.toLowerCase().includes(term))
            : normalized;

        if (!filtered.length) {
            listBox.innerHTML = `<div style="padding:8px 10px;color:#9ca3af;font-size:12px;">No match found</div>`;
            return;
        }

        filtered.forEach((opt) => {
            const isSel = selected.has(opt.value);
            const item = document.createElement("div");
            item.className = `custom-dd-item ${isSel ? "selected" : ""}`;
            if (multi) {
                item.innerHTML = `<span class="multi-check-box">${isSel ? '<i data-lucide="check" class="lucide" style="width:11px;height:11px;"></i>' : ""}</span><span>${opt.label}</span>`;
            } else {
                item.textContent = opt.label;
            }
            item.onclick = (e) => {
                e.stopPropagation();
                if (multi) {
                    if (selected.has(opt.value)) selected.delete(opt.value);
                    else selected.add(opt.value);
                    sync(true);
                    render(searchInput ? searchInput.value : "");
                } else {
                    selected.clear();
                    selected.add(opt.value);
                    sync(true);
                    wrap.classList.remove("open");
                }
            };
            listBox.appendChild(item);
        });
        if (window.refreshIcons) window.refreshIcons();
    }

    sync(false);
    render();
    if (searchInput) searchInput.addEventListener("input", () => render(searchInput.value));

    trigger.onclick = (e) => {
        e.stopPropagation();
        const willOpen = !wrap.classList.contains("open");
        closeAll(wrap);
        wrap.classList.toggle("open", willOpen);
        if (willOpen && searchInput) {
            searchInput.value = "";
            render();
            setTimeout(() => searchInput.focus(), 20);
        }
    };

    wrap.setValue = (newVal) => {
        selected.clear();
        const items = multi
            ? String(newVal || "").split(",").map((s) => s.trim()).filter(Boolean)
            : newVal ? [String(newVal)] : [];
        items.forEach((it) => {
            if (!normalized.some((o) => o.value === it)) normalized.unshift({ value: it, label: it });
            selected.add(it);
        });
        sync(false);
        render();
    };

    wrap.reset = () => wrap.setValue("");
    return wrap;
}
