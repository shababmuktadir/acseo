import re
from typing import Any, Dict, Tuple

WH_WORDS = ("what", "how", "why", "when", "where", "who", "which", "can", "does", "is", "কি", "কী", "কেন", "কিভাবে", "কীভাবে", "কোথায়", "কখন", "কোনটি", "কত")
COMM_WORDS = ("best", "top", "review", "vs", "comparison", "compare", "alternative", "cheap", "সেরা", "ভালো", "তুলনা", "রিভিউ", "দাম")
TRANS_WORDS = ("buy", "price", "discount", "coupon", "order", "download", "free", "course", "কিনুন", "ডাউনলোড", "অর্ডার", "কোর্স", "ফ্রি")

def detect_intent_and_type(kw: str) -> Tuple[str, str, str]:
    low = (kw or "").lower().strip()
    wc = len([w for w in low.split() if w])
    if any(w in low for w in TRANS_WORDS): intent = "Transactional"
    elif any(w in low for w in COMM_WORDS): intent = "Commercial"
    else: intent = "Informational"

    is_wh = any(low.startswith(w + " ") or (" " + w + " ") in low or low.endswith("?") for w in WH_WORDS)
    ktype = "Question" if is_wh else (intent if intent in ("Commercial", "Transactional") else ("Long-tail" if wc >= 4 else ("Short-tail" if wc <= 2 else "Mid-tail")))
    cat = "WK" if is_wh else ("Commercial" if intent in ("Commercial", "Transactional") else ("PK" if wc <= 2 else ("SPK" if wc == 3 else "GUK")))
    return intent, ktype, cat

def calculate_kgr(allintitle: int | None, volume: int | None) -> Tuple[float | None, str]:
    # Rule 1: Search Volume 0 বা None হলে KGR ক্যালকুলেট হবে না
    if allintitle is None or volume is None or volume <= 0:
        return None, "Undefined (Vol=0/Missing)"
    kgr = round(allintitle / volume, 4)
    if volume <= 250 and kgr <= 0.25: return kgr, "Golden Ratio (<=0.25)"
    if kgr <= 0.25: return kgr, "Ultra Low (<=0.25)"
    if kgr <= 1.0: return kgr, "Moderate (0.25-1.0)"
    return kgr, "High (>1.0)"

def compute_14_metrics(item: Dict[str, Any], ctx: Dict[str, float]) -> Dict[str, Any]:
    kw = (item.get("keyword") or "").strip()
    wc = len([w for w in kw.split() if w])
    cc = len(kw)

    vol = item.get("search_volume")
    kd = item.get("kd")
    ait = item.get("allintitle")
    comp_cnt = item.get("competitor_count")
    cpc = item.get("cpc")
    t_avg = item.get("trends_interest")
    t_cur = item.get("trends_current")
    t_prev = item.get("trends_previous")
    t_growth_raw = item.get("trend_growth")
    reg_int = item.get("regional_interest")
    std_dev = item.get("trends_std_dev")
    weak_p = item.get("weak_ranking_pages")
    anal_p = item.get("analyzed_serp_pages")

    # 1. KGR = Allintitle ÷ Search Volume (Rule: Vol=0 -> None)
    kgr, kgr_status = calculate_kgr(ait, vol)

    # 2. Keyword Efficiency = Search Volume ÷ KD
    kw_eff = round(vol / kd, 2) if (vol is not None and kd is not None and kd > 0) else None

    # 3. Keyword Opportunity = Volume × (1 − KD/100)
    kw_opp = round(vol * (1.0 - max(0.0, min(100.0, float(kd))) / 100.0), 2) if (vol is not None and kd is not None) else None

    # 4. Trends Growth % = (Current − Previous) ÷ Previous × 100 (Rule: Previous=0 -> Undefined/None)
    t_growth = None
    if t_cur is not None and t_prev is not None:
        t_growth = round(((float(t_cur) - float(t_prev)) / float(t_prev)) * 100.0, 2) if float(t_prev) > 0 else None
    elif t_growth_raw is not None:
        t_growth = round(float(t_growth_raw), 2)

    # 5. Relative Demand = Keyword Trends ÷ Highest Trends × 100
    max_t = ctx.get("max_trends", 0)
    rel_demand = round((float(t_avg) / max_t) * 100.0, 2) if (t_avg is not None and max_t > 0) else None

    # 6. Allintitle Ratio = Allintitle ÷ Search Volume
    ait_ratio = kgr

    # 7. SERP Competition Ratio = Competitor Count ÷ Search Volume
    serp_comp_ratio = round(float(comp_cnt) / float(vol), 4) if (comp_cnt is not None and vol is not None and vol > 0) else None

    # 8. Long-tail Score = Word Count ÷ Maximum Word Count × 100
    max_wc = ctx.get("max_word_count", 0)
    lt_score = round((wc / max_wc) * 100.0, 2) if (wc > 0 and max_wc > 0) else None

    # 9. CPC Value Score = CPC ÷ Highest CPC × 100
    max_cpc = ctx.get("max_cpc", 0)
    cpc_score = round((float(cpc) / max_cpc) * 100.0, 2) if (cpc is not None and max_cpc > 0) else None

    # 10. Content Opportunity = 100 − KD (Rule: KD না থাকলে তৈরি হবে না)
    content_opp = round(100.0 - max(0.0, min(100.0, float(kd))), 2) if kd is not None else None

    # 11. Regional Demand = Regional Interest ÷ Highest Regional Interest × 100
    max_reg = ctx.get("max_regional", 0)
    reg_demand = round((float(reg_int) / max_reg) * 100.0, 2) if (reg_int is not None and max_reg > 0) else None

    # 12. Trend Stability = 100 − Normalized Standard Deviation
    max_std = ctx.get("max_std_dev", 0)
    if std_dev is not None:
        norm_std = (float(std_dev) / max_std) * 100.0 if max_std > 0 else min(100.0, max(0.0, float(std_dev)))
        trend_stab = round(max(0.0, 100.0 - norm_std), 2)
    else:
        trend_stab = None

    # 13. Search Intent Score = Manual Intent Rating (0–100)
    intent_sc = round(max(0.0, min(100.0, float(item["intent_rating"]))), 2) if item.get("intent_rating") is not None else None

    # 14. SERP Weakness Score = Weak Ranking Pages ÷ Analyzed SERP Pages × 100
    serp_weak = round((float(weak_p) / float(anal_p)) * 100.0, 2) if (weak_p is not None and anal_p is not None and float(anal_p) > 0) else None

    return {
        "word_count": wc, "char_count": cc, "is_long_tail": wc >= 4,
        "kgr": kgr, "kgr_status": kgr_status, "kw_efficiency": kw_eff, "math_opp_score": kw_opp,
        "trend_growth_calc": t_growth, "relative_demand": rel_demand, "allintitle_ratio": ait_ratio,
        "serp_comp_ratio": serp_comp_ratio, "long_tail_score": lt_score, "cpc_value_score": cpc_score,
        "content_opp_score": content_opp, "regional_demand_score": reg_demand,
        "trend_stability_score": trend_stab, "intent_score_calc": intent_sc, "serp_weakness_score": serp_weak,
    }

def score_keyword(item: Dict[str, Any], ctx: Dict[str, float] | None = None) -> Dict[str, Any]:
    ctx = ctx or {}
    m = compute_14_metrics(item, ctx)

    # Final Keyword Scoring Matrix (Total 100% — Missing Data NOT penalized as 0, normalized by Available Weight)
    bd: Dict[str, Dict[str, Any]] = {}
    avail_weight = 0.0
    weighted_sum = 0.0

    def _add(key: str, weight: float, metric_0_100: float | None, note: str):
        nonlocal avail_weight, weighted_sum
        if metric_0_100 is None:
            bd[key] = {"score": None, "weight": weight, "note": "Missing (Excluded from penalty)"}
        else:
            clamped = max(0.0, min(100.0, float(metric_0_100)))
            earned = round((clamped / 100.0) * weight, 2)
            avail_weight += weight
            weighted_sum += earned
            bd[key] = {"score": earned, "weight": weight, "raw_100": round(clamped, 1), "note": note}

    # 1. Search Demand Score (15%): Real Volume Ratio (NEVER Google Trends as Search Volume)
    vol = item.get("search_volume")
    max_vol = ctx.get("max_volume", 0)
    vol_demand = round((float(vol) / max_vol) * 100.0, 2) if (vol is not None and vol > 0 and max_vol > 0) else None
    _add("search_demand", 15, vol_demand, f"Volume: {vol} / Max: {int(max_vol)}")

    # 2. Keyword Difficulty Score (15%): 100 - KD (Rule 2: KD missing -> skip)
    _add("keyword_difficulty", 15, m["content_opp_score"], f"Manual KD: {item.get('kd')}")

    # 3. KGR Score (15%)
    kgr = m["kgr"]
    kgr_100 = (100 if kgr <= 0.15 else 90 if kgr <= 0.25 else 70 if kgr <= 0.5 else 50 if kgr <= 1.0 else 20) if kgr is not None else None
    _add("kgr_score", 15, kgr_100, f"KGR: {kgr} ({m['kgr_status']})")

    # 4. Trends Growth Score (10%)
    tg = m["trend_growth_calc"]
    tg_100 = (100 if tg >= 100 else 85 if tg >= 25 else 65 if tg >= 0 else 35 if tg >= -20 else 15) if tg is not None else None
    _add("trends_growth", 10, tg_100, f"Growth: {tg}%")

    # 5. Trend Stability Score (5%)
    _add("trend_stability", 5, m["trend_stability_score"], f"StdDev: {item.get('trends_std_dev')}")

    # 6. SERP Weakness Score (15%)
    _add("serp_weakness", 15, m["serp_weakness_score"], f"Weak: {item.get('weak_ranking_pages')}/{item.get('analyzed_serp_pages')}")

    # 7. Search Intent Score (10%)
    _add("search_intent", 10, m["intent_score_calc"], f"Manual Intent Rating: {item.get('intent_rating')}")

    # 8. Long-tail Score (5%)
    _add("long_tail", 5, m["long_tail_score"], f"Words: {m['word_count']}")

    # 9. CPC Value Score (5%)
    _add("cpc_value", 5, m["cpc_value_score"], f"CPC: ${item.get('cpc')}")

    # 10. Regional Demand Score (5%)
    _add("regional_demand", 5, m["regional_demand_score"], f"Regional Int: {item.get('regional_interest')}")

    final_score = round((weighted_sum / avail_weight) * 100.0, 1) if avail_weight > 0 else 0.0

    # Score Classification
    if final_score >= 85:
        priority, decision = "Excellent", "First Priority"
    elif final_score >= 70:
        priority, decision = "Very Good", "Target"
    elif final_score >= 55:
        priority, decision = "Good", "Secondary Target"
    elif final_score >= 40:
        priority, decision = "Average", "Further Research"
    else:
        priority, decision = "Poor", "Reject / Low Priority"

    intent = item.get("search_intent") or "Informational"
    tokens = [t for t in re.findall(r"[\w\u0980-\u09FF]+", (item.get("keyword") or "").lower()) if len(t) > 2]
    cluster = (" ".join(tokens[:2]) if tokens else "General") + f" [{intent}]"

    return {
        **m,
        "opportunity_score": final_score,
        "score_rating": priority,
        "recommendation": decision,
        "confidence_score": round(avail_weight, 1),
        "score_breakdown": bd,
        "auto_class": f"{priority} ({m['kgr_status']})" if kgr is not None else priority,
        "cluster_name": cluster,
        "trend_direction": "Rising" if (tg is not None and tg > 15) else ("Declining" if (tg is not None and tg < -15) else "Stable"),
    }
