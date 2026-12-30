# Model Card: RetentIQ Churn Intelligence Engine

## Model Details

- **Architecture**: Hybrid ensemble combining **LightGBM** for numerical telemetry scoring with **Groq-hosted open models** (defaulting to `openai/gpt-oss-20b` and `openai/gpt-oss-120b`, with optional fallback to `llama-3.3` / `llama-3.1` if unavailable) for contextual reasoning, risk factor extraction, and prescriptive retention playbook generation.
- **Model Version**: 1.2.0
- **Primary Use**: B2B SaaS Customer Churn Risk Prediction and Account Health Diagnosis.
- **Frameworks**: `scikit-learn`, `lightgbm`, `fastapi`, `groq-python`, `pydantic`.

---

## Intended Use & Applications

- **Health Scoring**: Generates customer health scores (0–100) and churn probability estimations (0.0–1.0) intended for human-in-the-loop Customer Success review.
- **Explainability**: Computes `TreeExplainer` SHAP (SHapley Additive exPlanations) values to surface the top contributing risk factors per customer.
- **Retention Playbooks**: Drafts actionable 3-step intervention strategies for Customer Success teams tailored to telemetry signals.

---

## Training Data & Evaluation Limitations

- **Rule-Generated Synthetic Baseline Labels**: When no production churn history exists on disk, the baseline LightGBM classifier (`apps/ai-service/classifier.py`) trains on a synthetic dataset whose churn labels are generated from deterministic risk rules (`risk + N(0, 0.05) > 0.50`). It is not trained on real customer churn outcomes.
- **Unevaluated Score Blend**: The final customer health score (`apps/ai-service/scoring.py`) uses a fixed `0.5 * base_score + 0.5 * weighted_score` blend combining the ML base score with tenant-configured heuristic weights. That blend has **no held-out evaluation**.
- **No Validated Accuracy Claims**: RetentIQ does not publish accuracy, precision, recall, F1, or ROC-AUC claims for real-world churn prediction. Treat all scores as an interpretable **baseline**, and validate against labeled historical outcomes once your workspace accumulates real churn events.

---

## Feature Taxonomy (12 Dimensions)

1. `login_frequency_30d`: Average daily logins over 30 days.
2. `login_frequency_14d`: Average daily logins over 14 days (short-term momentum).
3. `login_frequency_7d`: Average daily logins over 7 days.
4. `feature_adoption_score`: Ratio of active core platform features (`distinct_features / 12.0`).
5. `usage_trend`: Week-over-week login change ratio (clamped to `-1.0` to `+1.0` during custom weight blending; unbounded above in raw feature computation).
6. `days_since_last_login`: Inactivity window in integer days (`999` when no login in last 30 days).
7. `support_ticket_volume`: Number of support cases submitted within 30 days.
8. `support_sentiment_score`: Numeric CSAT rating (0–5) rescaled to `-1.0` to `+1.0` (defaults to `0.5` when no CSAT events exist).
9. `billing_events`: Number of overdue/failed payments or churned billing change events.
10. `onboarding_time`: Days elapsed between customer creation and first recorded event.
11. `nps_csat_score`: Latest reported Net Promoter Score from CRM sync (0.0 to 10.0; defaults to `8.0`).
12. `renewal_proximity`: Days remaining until contract renewal (defaults to `365.0`).

---

## Fallback & Graceful Degradation

If Groq LLM inference is temporarily unavailable or rate-limited:

1. The service automatically falls back to deterministic **LightGBM** (`scikit-learn-local` label) probability scoring with rule-based explanation templates.
2. Health scores are clamped strictly between 0 and 100 with `NaN`/`inf` protection and Pydantic validation.
3. Rule-based risk factor templates are synthesized so scoring continues without external LLM calls.
