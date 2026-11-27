from typing import Dict, Any, List, Tuple
from app.tools.topic_selection.schema import STEPS_BY_NUM

def classify_total_score(total: float) -> Tuple[str, str, str]:
    if total >= 90:
        return ("Excellent", "Priority Topic", "Approved")
    if total >= 80:
        return ("Very Good", "Select", "Approved")
    if total >= 70:
        return ("Good", "Select with Improvements", "Approved")
    if total >= 60:
        return ("Average", "Further Research", "Hold")
    if total >= 40:
        return ("Poor", "Reconsider", "Hold")
    return ("Very Poor", "Reject", "Rejected")

def _filled(data: Dict[str, Any], keys: List[str]) -> int:
    return sum(1 for k in keys if str(data.get(k, "")).strip())

def _score_from_ratio(filled_count: int, total_count: int, bonus: bool = False) -> int:
    if total_count == 0 or filled_count == 0:
        return 0
    ratio = filled_count / total_count
    if ratio >= 0.75 or (ratio >= 0.5 and bonus):
        return 2
    if ratio >= 0.35:
        return 1
    return 0

def evaluate_step_algorithmically(step_num: int, form_data: Dict[str, Any]) -> Dict[str, Any]:
    schema = STEPS_BY_NUM[step_num]
    editable_fields = [fld["name"] for fld in schema["fields"] if not fld.get("readonly")]
    missing_fields = [
        fld["label"] for fld in schema["fields"]
        if not fld.get("readonly") and not str(form_data.get(fld["name"], "")).strip()
    ]

    suggested = {"c1": 0, "c2": 0, "c3": 0, "c4": 0, "c5": 0}

    if step_num == 1:
        interest = float(form_data.get("interest_score") or 0)
        suggested["c1"] = 2 if interest >= 50 else (1 if interest >= 20 else _score_from_ratio(_filled(form_data, ["main_niche", "sub_niche", "google_trends_keyword"]), 3))
        suggested["c2"] = 2 if form_data.get("trend_direction") in ("Rising", "Stable") and form_data.get("five_year_trend") in ("Strong Growth", "Stable Evergreen") else (1 if form_data.get("trend_direction") else 0)
        opp = float(form_data.get("total_content_opportunities") or 0)
        suggested["c3"] = 2 if opp >= 30 else (1 if opp >= 10 else _score_from_ratio(_filled(form_data, ["competitor_content_categories"]), 1))
        suggested["c4"] = 2 if form_data.get("monetization_options") in ("Ads + Affiliate", "Multi-Channel (All)", "Product", "Service") else (1 if form_data.get("monetization_options") else 0)
        suggested["c5"] = _score_from_ratio(_filled(form_data, ["target_audience", "target_country", "research_evidence_urls"]), 3, bonus=form_data.get("niche_difficulty") in ("Low", "Medium"))
    elif step_num == 2:
        suggested["c1"] = _score_from_ratio(_filled(form_data, ["age_group", "gender_distribution", "education_level", "occupation", "income_level"]), 5)
        suggested["c2"] = _score_from_ratio(_filled(form_data, ["audience_interest", "active_platforms", "preferred_content_format"]), 3)
        suggested["c3"] = _score_from_ratio(_filled(form_data, ["main_goals", "main_challenges", "frequently_asked_questions"]), 3)
        suggested["c4"] = _score_from_ratio(_filled(form_data, ["search_behaviour", "information_needs", "preferred_content_length"]), 3)
        suggested["c5"] = _score_from_ratio(_filled(form_data, ["audience_persona_name", "persona_description", "audience_evidence_urls"]), 3)
    elif step_num == 3:
        suggested["c1"] = 2 if form_data.get("problem_frequency") in ("High", "Very High") else (1 if form_data.get("problem_frequency") == "Medium" else 0)
        suggested["c2"] = 2 if form_data.get("problem_severity") in ("High", "Critical") else (1 if form_data.get("problem_severity") == "Moderate" else 0)
        suggested["c3"] = _score_from_ratio(_filled(form_data, ["search_demand_evidence", "source_url", "user_question"]), 3)
        suggested["c4"] = 2 if form_data.get("existing_solution_quality") in ("Poor", "Outdated") and form_data.get("unanswered_questions") else _score_from_ratio(_filled(form_data, ["existing_solutions", "unanswered_questions"]), 2)
        suggested["c5"] = _score_from_ratio(_filled(form_data, ["possible_content_solution", "content_type", "commercial_potential"]), 3, bonus=form_data.get("commercial_potential") == "High")
    elif step_num == 4:
        suggested["c1"] = 2 if form_data.get("topic_relevance") == "High" else (1 if form_data.get("topic_relevance") == "Medium" else 0)
        suggested["c2"] = _score_from_ratio(_filled(form_data, ["audience_level", "search_intent", "content_format"]), 3)
        suggested["c3"] = _score_from_ratio(_filled(form_data, ["primary_seed_keyword", "related_keywords", "long_tail_keywords", "source_url"]), 4)
        suggested["c4"] = 2 if form_data.get("duplicate_check") == "Unique (Passed)" else (1 if form_data.get("duplicate_check") == "Needs Merge" else 0)
        suggested["c5"] = _score_from_ratio(_filled(form_data, ["question_keywords", "comparison_topics", "tutorial_topics", "problem_solving_topics"]), 4)
    elif step_num == 5:
        suggested["c1"] = _score_from_ratio(_filled(form_data, ["primary_keyword", "search_intent", "dominant_search_intent"]), 3)
        suggested["c2"] = _score_from_ratio(_filled(form_data, ["serp_result_1_url", "serp_result_2_url", "serp_result_3_url", "google_search_url"]), 4)
        suggested["c3"] = _score_from_ratio(_filled(form_data, ["top_10_dominant_content_type", "required_content_format"]), 2)
        suggested["c4"] = _score_from_ratio(_filled(form_data, ["intent_match_strategy", "research_evidence_urls"]), 2)
        suggested["c5"] = _score_from_ratio(_filled(form_data, ["people_also_ask_questions", "related_searches"]), 2)
    elif step_num == 6:
        reviewed = float(form_data.get("organic_results_reviewed") or 0)
        suggested["c1"] = 2 if reviewed >= 10 and _filled(form_data, ["ranking_urls_1_10", "ranking_titles_1_10"]) == 2 else (1 if reviewed >= 5 else 0)
        suggested["c2"] = _score_from_ratio(_filled(form_data, ["weak_ranking_pages", "content_quality_1_10"]), 2)
        suggested["c3"] = _score_from_ratio(_filled(form_data, ["content_improvement_opportunities", "serp_dominant_format"]), 2)
        suggested["c4"] = _score_from_ratio(_filled(form_data, ["featured_snippet", "paa_presence", "video_presence", "ai_overview_presence"]), 4)
        suggested["c5"] = 2 if form_data.get("ranking_difficulty_assessment") in ("Easy", "Moderate") else (1 if form_data.get("ranking_difficulty_assessment") == "Hard" else 0)
    elif step_num == 7:
        suggested["c1"] = _score_from_ratio(_filled(form_data, ["competitor_name", "competitor_article_url", "domain_authority_metric", "approx_word_count"]), 4)
        suggested["c2"] = _score_from_ratio(_filled(form_data, ["article_title", "h1", "h2_headings", "h3_headings"]), 4)
        suggested["c3"] = _score_from_ratio(_filled(form_data, ["content_depth", "topic_coverage", "author_expertise", "pagespeed_score"]), 4)
        suggested["c4"] = _score_from_ratio(_filled(form_data, ["competitor_weaknesses", "missing_topics"]), 2)
        suggested["c5"] = _score_from_ratio(_filled(form_data, ["our_improvement_strategy", "research_evidence_urls"]), 2)
    elif step_num == 8:
        suggested["c1"] = _score_from_ratio(_filled(form_data, ["missing_subtopics", "missing_keywords", "missing_entities"]), 3)
        suggested["c2"] = _score_from_ratio(_filled(form_data, ["missing_questions", "audience_unmet_needs"]), 2)
        suggested["c3"] = _score_from_ratio(_filled(form_data, ["missing_examples", "missing_statistics", "missing_images", "missing_tables", "outdated_information"]), 5)
        suggested["c4"] = _score_from_ratio(_filled(form_data, ["unique_information", "content_differentiation_strategy"]), 2, bonus=form_data.get("first_hand_experience_opportunity") == "High")
        suggested["c5"] = _score_from_ratio(_filled(form_data, ["evidence_urls", "competitor_coverage", "better_content_opportunities"]), 3)
    elif step_num == 9:
        vol = float(form_data.get("search_volume") or 0)
        suggested["c1"] = 2 if vol >= 500 or form_data.get("audience_demand") == "High" else (1 if vol >= 100 or form_data.get("audience_demand") == "Medium" else 0)
        suggested["c2"] = 2 if form_data.get("serp_competition") == "Low" or form_data.get("competitor_strength") == "Weak" else (1 if form_data.get("serp_competition") == "Medium" else 0)
        suggested["c3"] = 2 if form_data.get("trend_12_month") in ("Rising", "Stable") and form_data.get("evergreen_potential") == "High" else (1 if form_data.get("trend_12_month") else 0)
        suggested["c4"] = 2 if form_data.get("monetization_potential") == "High" else (1 if form_data.get("monetization_potential") == "Medium" else 0)
        suggested["c5"] = 2 if form_data.get("traffic_potential") in ("High", "Very High") else (1 if form_data.get("traffic_potential") == "Medium" else 0)
    elif step_num == 10:
        suggested["c1"] = _score_from_ratio(_filled(form_data, ["final_research_id", "final_topic_title", "research_evidence_urls"]), 3)
        suggested["c2"] = _score_from_ratio(_filled(form_data, ["primary_keyword", "secondary_keywords", "search_intent", "content_format"]), 4)
        suggested["c3"] = _score_from_ratio(_filled(form_data, ["unique_value_proposition", "main_content_angle", "planned_h2_topics"]), 3)
        suggested["c4"] = _score_from_ratio(_filled(form_data, ["article_objective", "planned_h3_topics", "faq_questions"]), 3)
        suggested["c5"] = _score_from_ratio(_filled(form_data, ["aeo_opportunity", "geo_opportunity", "internal_link_opportunities"]), 3)

    step_total = sum(suggested.values())
    completeness_pct = round(((len(editable_fields) - len(missing_fields)) / max(len(editable_fields), 1)) * 100)

    return {
        "suggested_scores": suggested,
        "suggested_total": step_total,
        "completeness_pct": completeness_pct,
        "missing_count": len(missing_fields),
        "missing_fields": missing_fields[:12],
    }

def build_final_report(project: Dict[str, Any], steps_map: Dict[int, Dict[str, Any]]) -> Dict[str, Any]:
    step_breakdown = []
    total_score = 0.0
    missing_steps = []

    for num in range(1, 11):
        schema = STEPS_BY_NUM[num]
        record = steps_map.get(num)
        score = float(record["step_score"]) if record else 0.0
        total_score += score
        if not record or score == 0:
            missing_steps.append(f"Step {schema['code']}: {schema['title']}")
        step_breakdown.append({
            "step": num,
            "code": schema["code"],
            "title": schema["title"],
            "form_name": schema["form_name"],
            "score": score,
            "max_score": 10,
            "status": "Completed" if score >= 7 else ("Partial" if score > 0 else "Pending"),
        })

    rating, decision, workflow_status = classify_total_score(total_score)
    s1 = (steps_map.get(1) or {}).get("form_data", {})
    s4 = (steps_map.get(4) or {}).get("form_data", {})
    s5 = (steps_map.get(5) or {}).get("form_data", {})
    s10 = (steps_map.get(10) or {}).get("form_data", {})

    return {
        "project_id": project["id"],
        "project_title": s10.get("final_topic_title") or project["title"],
        "website_name": s10.get("website_name") or s1.get("website_name") or project.get("website_name", ""),
        "main_niche": s1.get("main_niche") or project.get("main_niche", ""),
        "primary_keyword": s10.get("primary_keyword") or s5.get("primary_keyword") or s4.get("primary_seed_keyword", ""),
        "search_intent": s10.get("search_intent") or s5.get("dominant_search_intent", ""),
        "total_score": round(total_score, 1),
        "max_score": 100,
        "rating": rating,
        "decision": decision,
        "workflow_status": s10.get("final_decision") or workflow_status,
        "next_step": "Keyword Research Workflow" if workflow_status == "Approved" else "Complete Missing Research / Re-evaluate",
        "step_breakdown": step_breakdown,
        "missing_steps": missing_steps,
        "uvp": s10.get("unique_value_proposition", ""),
        "planned_h2": s10.get("planned_h2_topics", ""),
        "faq": s10.get("faq_questions", ""),
    }
