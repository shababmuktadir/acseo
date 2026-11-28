import re
from typing import Any, Dict, List, Tuple

WH_WORDS = ("what", "how", "why", "when", "where", "who", "which", "whose", "can", "does", "is", "are", "কি", "কী", "কেন", "কিভাবে", "কীভাবে", "কোথায়", "কখন", "কোনটি", "কত")
COMMERCIAL_WORDS = ("best", "top", "review", "vs", "comparison", "compare", "alternative", "cheap", "affordable", "সেরা", "ভালো", "তুলনা", "রিভিউ", "দাম")
TRANSACTIONAL_WORDS = ("buy", "price", "discount", "coupon", "order", "download", "free", "course", "hire", "কিনুন", "ডাউনলোড", "অর্ডার", "কোর্স", "ফ্রি")
NAVIGATIONAL_WORDS = ("login", "sign in", "official", "website", "portal", "app", "লগইন", "ওয়েবসাইট")

def detect_intent_and_type(kw: str) -> Tuple[str, str, str]:
    low = kw.lower().strip()
    words = low.split()
    wc = len(words)

    # Search Intent
    if any(w in low for w in TRANSACTIONAL_WORDS):
        intent = "Transactional"
    elif any(w in low for w in COMMERCIAL_WORDS):
        intent = "Commercial"
    elif any(w in low for w in NAVIGATIONAL_WORDS):
        intent = "Navigational"
    else:
        intent = "Informational"

    # Keyword Type
    is_wh = any(low.startswith(w + " ") or (" " + w + " ") in low or low.endswith("?") for w in WH_WORDS)
    if is_wh:
        ktype = "Question"
    elif intent in ("Commercial", "Transactional"):
        ktype = intent
    elif wc <= 2:
        ktype = "Short-tail"
    else:
        ktype = "Long-tail"

    # User's 5 Core Categories: PK / SPK / GUK / WK / Commercial
    if is_wh:
        cat = "WK"
    elif intent in ("Commercial", "Transactional"):
        cat = "Commercial"
    elif wc <= 2:
        cat = "PK"
    elif wc == 3:
        cat = "SPK"
    else:
        cat = "GUK"

    return intent, ktype, cat

def calculate_kgr(allintitle: int | None, volume: int | None) -> Tuple[float | None, str]:
    if allintitle is None or volume is None or volume <= 0:
        return None, "Data Unavailable"
    kgr = round(allintitle / volume, 4)
    if volume <= 250 and kgr <= 0.25:
        return kgr, "Golden Ratio (<=0.25)"
    if kgr <= 0.25:
        return kgr, "Ultra Low Comp (<=0.25)"
    if kgr <= 1.0:
        return kgr, "Moderate (0.25-1.0)"
    return kgr, "High Competition (>1.0)"

def forecast_trend(interest: int | None, growth: float | None, trend_cat: str) -> Dict[str, str]:
    # Pure Python OLS / Momentum heuristic; explicitly Low Confidence when historical data is missing
    if interest is None and growth is None:
        return {
            "direction": "Data Unavailable",
            "f3": "Low Confidence (No Historical Data)",
            "f6": "Low Confidence (No Historical Data)",
            "f12": "Low Confidence (No Historical Data)",
        }

    base = float(interest if interest is not None else 50)
    g = float(growth if growth is not None else 0.0)
    # Clamp extreme breakout growth for realistic slope projection
    eff_slope = max(-40.0, min(120.0, g)) / 100.0

    if g >= 1000 or trend_cat == "Breakout":
        direction = "Breakout Surge"
    elif g >= 25:
        direction = "Rising Upward"
    elif g <= -15:
        direction = "Declining"
    else:
        direction = "Stable"

    def _proj(months: int) -> str:
        projected = max(5, min(100, round(base * (1 + eff_slope * (months / 12.0)))))
        conf = "Medium Confidence" if (interest is not None and growth is not None) else "Low Confidence"
        return f"Est. Index {projected}/100 ({conf})"

    return {
        "direction": direction,
        "f3": _proj(3),
        "f6": _proj(6),
        "f12": _proj(12),
    }

def score_keyword(item: Dict[str, Any]) -> Dict[str, Any]:
    """
    100-Point Scoring System:
    Volume(15), KD(15), Allintitle(10), Trends Growth(15), Trend Stability(10),
    Intent(10), Country Demand(10), Content Gap(5), CPC(5), Future Potential(5).
    Missing data is NOT penalized as 0; normalized with Confidence Score %.
    """
    breakdown: Dict[str, Dict[str, Any]] = {}
    avail_weight = 0.0
    earned_points = 0.0

    def _add(key: str, max_w: float, pts: float | None, note: str):
        nonlocal avail_weight, earned_points
        if pts is None:
            breakdown[key] = {"score": None, "max": max_w, "note": "Data Unavailable"}
        else:
            clamped = round(max(0.0, min(max_w, pts)), 2)
            avail_weight += max_w
            earned_points += clamped
            breakdown[key] = {"score": clamped, "max": max_w, "note": note}

    vol = item.get("search_volume")
    if vol is not None:
        v_pts = 15 if vol >= 5000 else (12.5 if vol >= 1000 else (10 if vol >= 250 else (7 if vol >= 50 else 4)))
        _add("search_volume", 15, v_pts, f"Volume: {vol}")
    else:
        _add("search_volume", 15, None, "")

    kd = item.get("kd")
    if kd is not None:
        # Lower KD = Higher Score
        kd_pts = round(15 * max(0.0, (100 - min(100, max(0, kd))) / 100.0), 2)
        _add("keyword_difficulty", 15, kd_pts, f"KD: {kd} (কম KD = বেশি স্কোর)")
    else:
        _add("keyword_difficulty", 15, None, "")

    ait = item.get("allintitle")
    if ait is not None:
        a_pts = 10 if ait <= 10 else (8.5 if ait <= 30 else (6.5 if ait <= 63 else (4 if ait <= 200 else 1.5)))
        _add("allintitle_competition", 10, a_pts, f"Allintitle: {ait}")
    else:
        _add("allintitle_competition", 10, None, "")

    growth = item.get("trend_growth")
    if growth is not None:
        g_pts = 15 if growth >= 500 else (13 if growth >= 100 else (10.5 if growth >= 20 else (7.5 if growth >= 0 else 3)))
        _add("trends_growth", 15, g_pts, f"Growth: {growth}%")
    else:
        _add("trends_growth", 15, None, "")

    interest = item.get("trends_interest")
    if interest is not None:
        s_pts = round((min(100, max(0, interest)) / 100.0) * 10, 2)
        _add("trend_stability", 10, s_pts, f"Relative Index: {interest}/100")
    else:
        _add("trend_stability", 10, None, "")

    intent = item.get("search_intent") or "Informational"
    i_map = {"Transactional": 10, "Commercial": 9.5, "Informational": 8.0, "Navigational": 5.0}
    _add("search_intent", 10, i_map.get(intent, 7.5), f"Intent: {intent}")

    ctry = (item.get("target_country") or "").strip()
    if ctry:
        _add("country_demand", 10, 8.5 if "," in ctry else 8.0, f"Target: {ctry}")
    else:
        _add("country_demand", 10, None, "")

    # Content gap opportunity (higher if KGR good or long-tail/question)
    kgr, kgr_status = calculate_kgr(ait, vol)
    if kgr is not None:
        cg_pts = 5.0 if kgr <= 0.25 else (3.5 if kgr <= 1.0 else 1.5)
        _add("content_gap", 5, cg_pts, f"KGR: {kgr}")
    elif item.get("keyword_type") in ("Question", "Long-tail"):
        _add("content_gap", 5, 3.8, "Long-tail/Question gap")
    else:
        _add("content_gap", 5, None, "")

    cpc = item.get("cpc")
    if cpc is not None:
        cpc_pts = 5.0 if cpc >= 2.0 else (3.8 if cpc >= 0.5 else 2.2)
        _add("cpc_monetization", 5, cpc_pts, f"CPC: ${cpc}")
    else:
        _add("cpc_monetization", 5, None, "")

    tcat = item.get("trend_category") or "Stable"
    fp_map = {"Breakout": 5.0, "Rising": 4.5, "Trending": 4.2, "New Opportunity": 4.0, "Seasonal": 3.5, "Stable": 3.2, "Declining": 1.0}
    _add("future_potential", 5, fp_map.get(tcat, 3.0), f"Trend: {tcat}")

    norm_score = round((earned_points / avail_weight) * 100.0, 1) if avail_weight > 0 else 0.0
    confidence = round(avail_weight, 1)

    if norm_score >= 90: rating = "Excellent Opportunity"
    elif norm_score >= 80: rating = "Very Good Opportunity"
    elif norm_score >= 70: rating = "Good Opportunity"
    elif norm_score >= 60: rating = "Moderate Opportunity"
    elif norm_score >= 40: rating = "Low Opportunity"
    else: rating = "Poor Opportunity"

    # Auto Classification & Final Recommendation
    kw_cat = item.get("kw_category") or "GUK"
    if kgr is not None and kgr <= 0.25:
        auto_class = "Golden Ratio Keyword"
        rec = "Use as Primary Keyword"
    elif tcat == "Breakout":
        auto_class = "Breakout Keyword"
        rec = "Create Separate Article"
    elif tcat == "Rising":
        auto_class = "Rising Trend Keyword"
        rec = "Create Separate Article"
    elif kd is not None and kd <= 20:
        auto_class = "Low KD Keyword"
        rec = "Use as Primary Keyword" if norm_score >= 75 else "Use as Secondary Keyword"
    elif tcat == "Declining" or norm_score < 40:
        auto_class = "Reject Keyword"
        rec = "Reject"
    elif kw_cat == "PK" and norm_score >= 70:
        auto_class = "Best Primary Keyword"
        rec = "Use as Primary Keyword"
    elif kw_cat == "SPK":
        auto_class = "Best Secondary Keyword"
        rec = "Use as Secondary Keyword"
    elif kw_cat == "WK":
        auto_class = "Best Long-tail Keyword"
        rec = "Add to Existing Article"
    else:
        auto_class = "Best Supporting Keyword"
        rec = "Use as Supporting Keyword" if norm_score >= 60 else "Monitor for Future"

    # Cluster grouping by root tokens + intent
    tokens = [t for t in re.findall(r"[\w\u0980-\u09FF]+", item.get("keyword", "").lower()) if len(t) > 2]
    cluster_name = (" ".join(tokens[:2]) if tokens else "General") + f" [{intent}]"

    fc = forecast_trend(interest, growth, tcat)

    return {
        "kgr": kgr,
        "kgr_status": kgr_status,
        "opportunity_score": norm_score,
        "score_rating": rating,
        "confidence_score": confidence,
        "score_breakdown": breakdown,
        "auto_class": auto_class,
        "recommendation": rec,
        "cluster_name": cluster_name,
        "trend_direction": fc["direction"],
        "forecast_3m": fc["f3"],
        "forecast_6m": fc["f6"],
        "forecast_12m": fc["f12"],
    }
