import csv
import io
import math
import re
from typing import Any, Dict, List, Tuple
from openpyxl import load_workbook

HEADER_ALIASES = {
    "keyword": ["keyword", "keywords", "query", "top queries", "rising queries", "search term", "term", "topic", "top", "rising", "কিওয়ার্ড"],
    "volume": ["volume", "search volume", "monthly search volume", "avg. monthly searches", "msv", "searches"],
    "kd": ["kd", "keyword difficulty", "difficulty", "seo difficulty", "sd"],
    "cpc": ["cpc", "cost per click", "cpc (usd)", "top of page bid"],
    "allintitle": ["allintitle", "allintitle count", "exact match", "intitle"],
    "interest": ["interest", "search interest", "trends interest", "value", "score", "popularity"],
    "growth": ["growth", "increase", "increase percent", "change", "trend growth", "rising %", "percent"],
    "country": ["country", "region", "geo", "location", "target country", "subregion", "city"],
    "language": ["language", "lang"],
    "sub_niche": ["sub-niche", "sub_niche", "subniche", "category", "niche"],
    "parent_topic": ["parent topic", "parent_topic", "topic", "cluster"],
    "audience": ["audience", "target audience", "persona"],
    "source_link": ["source link", "url", "reference", "link"],
}

SEGMENT_LABELS = {
    "interest_over_time": "Interest Over Time",
    "interest_by_region": "Interest by Region",
    "related_topics": "Related Topics",
    "related_queries": "Related Queries",
    "trends_time_series": "Trends Time Series",
    "trends_by_region": "Trends By Region", "rising_topics": "Rising Topics", "rising_queries": "Rising Queries", "top_topics": "Top Topics", "top_queries": "Top Queries", "rising_topics": "Rising Topics", "rising_queries": "Rising Queries", "top_topics": "Top Topics", "top_queries": "Top Queries",
}

def _parse_number(val: Any) -> float | None:
    if val is None:
        return None
    s = str(val).strip()
    if not s or s.lower() in ("n/a", "none", "-", "unavailable", "null"):
        return None
    if s == "<1":
        return 0.5
    if "breakout" in s.lower():
        return 5000.0
    s = s.replace(",", "").replace("$", "").replace("%", "").replace("+", "").strip()
    m = re.search(r"-?\d+(\.\d+)?", s)
    if not m:
        return None
    num = float(m.group(0))
    if "k" in str(val).lower() and num < 1000:
        num *= 1000
    elif "m" in str(val).lower() and num < 1000:
        num *= 1_000_000
    return num

def _detect_col_map(headers: List[str]) -> Dict[str, int]:
    col_map: Dict[str, int] = {}
    low_headers = [str(h or "").strip().lower() for h in headers]
    for field, aliases in HEADER_ALIASES.items():
        for idx, h in enumerate(low_headers):
            if h in aliases or any(a in h for a in aliases):
                if field not in col_map:
                    col_map[field] = idx
                    break
    return col_map

def _detect_language(text: str) -> str:
    if re.search(r"[\u0980-\u09FF]", text): return "Bengali"
    if re.search(r"[\u0600-\u06FF]", text): return "Arabic"
    if re.search(r"[\u0900-\u097F]", text): return "Hindi"
    return "English"

def _read_all_sheets(filename: str, content: bytes) -> List[Tuple[str, List[List[str]]]]:
    ext = filename.lower().rsplit(".", 1)[-1] if "." in filename else "txt"
    sheets: List[Tuple[str, List[List[str]]]] = []
    if ext in ("xlsx", "xlsm", "xls"):
        wb = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
        for sname in wb.sheetnames:
            ws = wb[sname]
            rows = [[str(c).strip() if c is not None else "" for c in r] for r in ws.iter_rows(values_only=True)]
            sheets.append((sname, rows))
    elif ext == "csv":
        text = content.decode("utf-8-sig", errors="replace")
        sheets.append(("CSV", [[c.strip() for c in r] for r in csv.reader(io.StringIO(text))]))
    else:
        text = content.decode("utf-8-sig", errors="replace")
        rows = []
        for line in text.splitlines():
            parts = [p.strip() for p in re.split(r"[\t,;|]+", line) if p.strip()]
            if parts:
                rows.append(parts)
        sheets.append(("TXT", rows))
    return sheets

def parse_uploaded_file(filename: str, content: bytes, segment: str = "related_queries") -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    seg_label = SEGMENT_LABELS.get(segment, "General File")
    extracted: List[Dict[str, Any]] = []
    meta: Dict[str, Any] = {
        "detected_sub_niches": set(),
        "detected_topics": set(),
        "detected_countries": set(),
        "detected_regions": set(),
        "detected_languages": set(),
        "detected_audiences": set(),
        "min_growth": None,
        "sheets": [],
    }

    for sheet_name, rows in _read_all_sheets(filename, content):
        meta["sheets"].append(sheet_name)

        # ১) Interest Over Time & ৫) Trends Time Series (time_series_*.csv -> "Time","keyword")
        if segment in ("interest_over_time", "trends_time_series"):
            header_idx = -1
            headers: List[str] = []
            for idx, r in enumerate(rows[:10]):
                if len(r) >= 2 and any(k in r[0].lower() for k in ("time", "day", "week", "month", "date")):
                    header_idx = idx
                    headers = r
                    break
            if header_idx >= 0:
                series_by_col: Dict[int, List[float]] = {i: [] for i in range(1, len(headers))}
                for r in rows[header_idx + 1:]:
                    for i in range(1, min(len(headers), len(r))):
                        v = _parse_number(r[i])
                        if v is not None:
                            series_by_col[i].append(v)
                for i, vals in series_by_col.items():
                    if not vals:
                        continue
                    raw_kw = re.sub(r":\s*\([^)]+\)\s*$", "", headers[i]).strip()
                    if not raw_kw:
                        continue
                    n = len(vals)
                    mean_v = sum(vals) / n
                    mid = max(1, n // 2)
                    prev_avg = round(sum(vals[:mid]) / len(vals[:mid]), 2)
                    curr_avg = round(sum(vals[mid:]) / len(vals[mid:]), 2) if n > 1 else prev_avg
                    growth_pct = round(((curr_avg - prev_avg) / prev_avg) * 100.0, 2) if prev_avg > 0 else None
                    variance = sum((x - mean_v) ** 2 for x in vals) / n
                    std_dev = round(math.sqrt(variance), 2)

                    meta["detected_languages"].add(_detect_language(raw_kw))
                    tcat = "Breakout" if (growth_pct is not None and growth_pct >= 500) else (
                        "Rising" if (growth_pct is not None and growth_pct > 15) else (
                            "Declining" if (growth_pct is not None and growth_pct < -15) else "Stable"
                        )
                    )
                    extracted.append({
                        "keyword": raw_kw,
                        "trends_interest": round(mean_v),
                        "trends_current": curr_avg,
                        "trends_previous": prev_avg,
                        "trend_growth": growth_pct,
                        "trends_std_dev": std_dev,
                        "trend_category": tcat,
                        "target_language": _detect_language(raw_kw),
                        "source_file": f"[{seg_label}] {filename} ({sheet_name})",
                        "source_column": headers[i],
                        "original_value": f"Avg:{round(mean_v,2)} | Prev:{prev_avg} | Cur:{curr_avg} | Std:{std_dev}",
                    })
                continue

        # ২) Interest by Region & ৬) Trends By Region (by_region_*.csv -> "Region","keyword")
        if segment in ("interest_by_region", "trends_by_region"):
            header_idx = -1
            headers = []
            for idx, r in enumerate(rows[:10]):
                if len(r) >= 2 and any(k in r[0].lower() for k in ("region", "country", "subregion", "city", "metro", "dma")):
                    header_idx = idx
                    headers = r
                    break
            start_at = header_idx + 1 if header_idx >= 0 else 0
            col_regions: Dict[int, List[Tuple[str, float]]] = {i: [] for i in range(1, max(2, len(headers)))}

            for r in rows[start_at:]:
                if len(r) < 2 or not r[0]:
                    continue
                reg_name = r[0].strip()
                for i in range(1, min(len(r), max(2, len(headers)))):
                    val = _parse_number(r[i])
                    if val is not None and val > 0:
                        col_regions[i].append((reg_name, val))
                        meta["detected_regions"].add(reg_name)
                        if header_idx >= 0 and "country" in headers[0].lower():
                            meta["detected_countries"].add(reg_name)

            for i, reg_pairs in col_regions.items():
                if not headers or i >= len(headers):
                    continue
                seed_kw = re.sub(r":\s*\([^)]+\)\s*$", "", headers[i]).strip()
                if not seed_kw or len(seed_kw) < 2:
                    continue
                reg_pairs.sort(key=lambda x: x[1], reverse=True)
                top_names = ", ".join(x[0] for x in reg_pairs[:6])
                top_score = round(reg_pairs[0][1], 2) if reg_pairs else None
                avg_active = round(sum(x[1] for x in reg_pairs) / len(reg_pairs), 2) if reg_pairs else None
                extracted.append({
                    "keyword": seed_kw,
                    "regional_interest": top_score,
                    "target_country": top_names,
                    "target_language": _detect_language(seed_kw),
                    "source_file": f"[{seg_label}] {filename} ({sheet_name})",
                    "source_column": headers[i],
                    "original_value": f"Top:{top_names} (Peak:{top_score}, ActiveAvg:{avg_active})",
                })
            continue

        # ৩) Related Topics ও ৪) Related Queries / General SEO CSV
        current_section = "Rising" if "rising" in segment else "Top"
        col_map: Dict[str, int] = {}
        header_row_values: List[str] = []

        for r_idx, cells in enumerate(rows):
            non_empty = [c for c in cells if c]
            if not non_empty:
                continue
            joined_low = " ".join(non_empty).lower()

            if len(non_empty) == 1:
                if "rising" in joined_low:
                    current_section = "Rising"; continue
                if "top" in joined_low:
                    current_section = "Rising" if "rising" in segment else "Top"; continue
                if "geography:" in joined_low:
                    g = non_empty[0].split(":", 1)[-1].strip()
                    if g: meta["detected_countries"].add(g)
                    continue
                if "category:" in joined_low:
                    continue

            detected = _detect_col_map(cells)
            if "keyword" in detected and r_idx < 10 and (len(detected) >= 2 or cells[detected["keyword"]].lower() in HEADER_ALIASES["keyword"]):
                col_map = detected
                header_row_values = cells
                continue

            kw_idx = col_map.get("keyword", 0)
            if kw_idx >= len(cells):
                continue
            kw = cells[kw_idx].strip()
            if not kw or len(kw) < 2 or kw.lower() in ("top", "rising", "keyword", "query", "category", "topic"):
                continue

            interest = _parse_number(cells[col_map["interest"]]) if "interest" in col_map and col_map["interest"] < len(cells) else None
            growth = _parse_number(cells[col_map["growth"]]) if "growth" in col_map and col_map["growth"] < len(cells) else None
            raw_val = cells[1] if len(cells) > 1 else ""

            if interest is None and growth is None and len(cells) >= 2 and cells[1]:
                if "breakout" in cells[1].lower() or "%" in cells[1] or "+" in cells[1] or current_section == "Rising":
                    growth = _parse_number(cells[1])
                else:
                    v = _parse_number(cells[1])
                    if v is not None and 0 <= v <= 100:
                        interest = v

            vol = _parse_number(cells[col_map["volume"]]) if "volume" in col_map and col_map["volume"] < len(cells) else None
            kd = _parse_number(cells[col_map["kd"]]) if "kd" in col_map and col_map["kd"] < len(cells) else None
            cpc = _parse_number(cells[col_map["cpc"]]) if "cpc" in col_map and col_map["cpc"] < len(cells) else None
            ait = _parse_number(cells[col_map["allintitle"]]) if "allintitle" in col_map and col_map["allintitle"] < len(cells) else None
            ctry = cells[col_map["country"]] if "country" in col_map and col_map["country"] < len(cells) else ""
            lang = cells[col_map["language"]] if "language" in col_map and col_map["language"] < len(cells) else _detect_language(kw)
            sub_n = cells[col_map["sub_niche"]] if "sub_niche" in col_map and col_map["sub_niche"] < len(cells) else ""
            ptopic = cells[col_map["parent_topic"]] if "parent_topic" in col_map and col_map["parent_topic"] < len(cells) else ""
            aud = cells[col_map["audience"]] if "audience" in col_map and col_map["audience"] < len(cells) else ""
            slink = cells[col_map["source_link"]] if "source_link" in col_map and col_map["source_link"] < len(cells) else ""

            if segment in ("related_topics", "rising_topics", "top_topics"):
                meta["detected_topics"].add(kw)
                if not sub_n: meta["detected_sub_niches"].add(kw)
            if sub_n: meta["detected_sub_niches"].add(sub_n)
            if ptopic: meta["detected_topics"].add(ptopic)
            if ctry: meta["detected_countries"].add(ctry)
            if lang: meta["detected_languages"].add(lang)
            if aud: meta["detected_audiences"].add(aud)
            if growth is not None:
                meta["min_growth"] = growth if meta["min_growth"] is None else min(meta["min_growth"], growth)

            trend_cat = "Breakout" if (growth is not None and growth >= 1000) or "breakout" in raw_val.lower() else (
                "Rising" if (current_section == "Rising" or (growth is not None and growth > 20)) else (
                    "Declining" if (growth is not None and growth < -10) else "Stable"
                )
            )

            extracted.append({
                "keyword": kw,
                "search_volume": int(vol) if vol is not None else None,
                "kd": round(kd, 2) if kd is not None else None,
                "cpc": round(cpc, 2) if cpc is not None else None,
                "allintitle": int(ait) if ait is not None else None,
                "trends_interest": int(interest) if interest is not None else None,
                "trend_growth": round(growth, 2) if growth is not None else None,
                "trend_category": trend_cat,
                "target_country": ctry,
                "target_language": lang,
                "sub_niche": sub_n or (kw if segment in ("related_topics", "rising_topics", "top_topics") else ""),
                "parent_topic": ptopic or (kw if segment in ("related_topics", "rising_topics", "top_topics") else ""),
                "target_audience": aud,
                "source_link": slink,
                "source_file": f"[{seg_label}] {filename} ({sheet_name})",
                "source_column": header_row_values[kw_idx] if kw_idx < len(header_row_values) else f"Col {kw_idx + 1}",
                "original_value": " | ".join(non_empty[:5]),
            })

    return extracted, {
        "detected_sub_niches": sorted(meta["detected_sub_niches"]),
        "detected_topics": sorted(meta["detected_topics"]),
        "detected_countries": sorted(meta["detected_countries"]),
        "detected_regions": sorted(meta["detected_regions"]),
        "detected_languages": sorted(meta["detected_languages"]),
        "detected_audiences": sorted(meta["detected_audiences"]),
        "min_growth": meta["min_growth"],
        "sheets": meta["sheets"],
    }

def parse_manual_text(raw_text: str, separator_mode: str = "auto") -> List[str]:
    if not raw_text.strip():
        return []
    if separator_mode == "comma": parts = raw_text.split(",")
    elif separator_mode == "tab": parts = re.split(r"[\t\r\n]+", raw_text)
    elif separator_mode == "space": parts = raw_text.split()
    else: parts = re.split(r"[\r\n,\t]+", raw_text)
    seen, out = set(), []
    for p in parts:
        k = p.strip()
        if len(k) >= 2 and k.lower() not in seen:
            seen.add(k.lower())
            out.append(k)
    return out


