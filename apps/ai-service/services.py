import asyncio
import logging
import os

import httpx
from dotenv import load_dotenv
from groq import APIConnectionError, APIStatusError, AsyncGroq, RateLimitError
from supabase import create_client

from feature_engine import resolve_uuid
from schemas import HealthScoreOutput

load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), "../../.env"))
load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), "../../.env.local"))

logger = logging.getLogger("ai-service.services")


class Settings:
    MODEL_ID = os.getenv("GROQ_MODEL", "openai/gpt-oss-20b")
    PLAYBOOK_MODEL_ID = os.getenv("GROQ_PLAYBOOK_MODEL", "openai/gpt-oss-120b")


settings = Settings()

# In-memory jobs tracking (bounded TTL + max size to avoid unbounded growth on 512MB instances)
MAX_TRACKED_JOBS = 200
jobs: dict[str, dict] = {}


def prune_jobs(max_items: int = MAX_TRACKED_JOBS) -> None:
    while len(jobs) > max_items:
        oldest_key = next(iter(jobs))
        jobs.pop(oldest_key, None)


MODEL_PRICING_PER_1M: dict[str, tuple[float, float]] = {
    "openai/gpt-oss-20b": (0.075, 0.30),
    "openai/gpt-oss-120b": (0.15, 0.60),
    "llama-3.3-70b-versatile": (0.59, 0.79),
    "llama-3.1-8b-instant": (0.05, 0.08),
}


def estimate_groq_cost(model: str, prompt_tokens: int, completion_tokens: int) -> float:
    input_rate, output_rate = MODEL_PRICING_PER_1M.get(model, (0.15, 0.60))
    return (prompt_tokens * input_rate + completion_tokens * output_rate) / 1_000_000.0


GROQ_API_KEY = os.getenv("GROQ_API_KEY")
groq_client: AsyncGroq | None = None
if GROQ_API_KEY and not GROQ_API_KEY.startswith("your-"):
    try:
        # Keep worst-case retry budget (~17s) well below Express proxy's 45s timeout
        groq_client = AsyncGroq(api_key=GROQ_API_KEY, timeout=8.0, max_retries=0)
        logger.info("✓ Async Groq Client initialized successfully")
    except Exception as e:
        logger.error(f"Failed to initialize Groq client: {e}")
else:
    logger.warning("⚠️ GROQ_API_KEY not set or placeholder. Fallback mode active.")

database_url = os.getenv("DATABASE_URL")
supabase_client = None

if database_url and (database_url.startswith("postgresql://") or database_url.startswith("postgres://")):
    try:
        from compat_db import PostgresSupabaseCompatClient

        supabase_client = PostgresSupabaseCompatClient(database_url)
        logger.info("✓ compat_db PostgresSupabaseCompatClient initialized successfully using DATABASE_URL")
    except Exception as e:
        logger.error(f"Failed to initialize PostgresSupabaseCompatClient: {e}")

if not supabase_client:
    supabase_url = os.getenv("SUPABASE_URL") or os.getenv("NEXT_PUBLIC_SUPABASE_URL") or ""
    # Never fall back to SUPABASE_ANON_KEY (anon has no data-plane access under hardened RLS)
    supabase_service_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY") or ""
    if supabase_url and supabase_service_key:
        try:
            supabase_client = create_client(supabase_url, supabase_service_key)
            logger.info("✓ Supabase Client initialized successfully")
        except Exception as e:
            logger.error(f"Failed to initialize Supabase Client: {e}")


def get_groq_client() -> AsyncGroq | None:
    return groq_client


def set_groq_client(client: AsyncGroq | None):
    global groq_client
    groq_client = client


def get_supabase_client():
    return supabase_client


def set_supabase_client(client):
    global supabase_client
    supabase_client = client


async def call_groq_with_retry(func, *args, **kwargs):
    # Max 2 attempts + 1s backoff with 8s client timeout (~17s worst case < Express 45s timeout)
    backoffs = [1.0]
    for attempt in range(2):
        try:
            return await func(*args, **kwargs)
        except (RateLimitError, APIConnectionError) as e:
            logger.warning(f"GROQ transient error (attempt {attempt + 1}/2): {e}")
            if attempt < 1:
                await asyncio.sleep(backoffs[attempt])
            else:
                raise e
        except APIStatusError as e:
            if e.status_code in (429, 503):
                logger.warning(f"GROQ status error {e.status_code} (attempt {attempt + 1}/2): {e}")
                if attempt < 1:
                    await asyncio.sleep(backoffs[attempt])
                else:
                    raise e
            else:
                raise e


async def select_best_model():
    if not GROQ_API_KEY or GROQ_API_KEY.startswith("your-"):
        logger.warning("GROQ API key unavailable. Model selection skipped.")
        return

    url = "https://api.groq.com/openai/v1/models"
    headers = {"Authorization": f"Bearer {GROQ_API_KEY}"}

    try:
        async with httpx.AsyncClient() as client:
            response = await client.get(url, headers=headers, timeout=10.0)
            if response.status_code == 200:
                data = response.json()
                models = data.get("data", [])
                model_ids = [m.get("id") for m in models if m.get("id")]

                explicit_model = os.getenv("GROQ_MODEL")
                explicit_playbook_model = os.getenv("GROQ_PLAYBOOK_MODEL")

                # 1. Primary scoring & telemetry explanation model
                if explicit_model and explicit_model in model_ids:
                    settings.MODEL_ID = explicit_model
                elif explicit_model:
                    logger.warning(
                        f"Explicit GROQ_MODEL '{explicit_model}' not found in Groq models list. Evaluating alternatives."
                    )
                    if "openai/gpt-oss-20b" in model_ids:
                        settings.MODEL_ID = "openai/gpt-oss-20b"
                    elif "openai/gpt-oss-120b" in model_ids:
                        settings.MODEL_ID = "openai/gpt-oss-120b"
                    elif any("llama-3.3" in m for m in model_ids):
                        settings.MODEL_ID = next(m for m in model_ids if "llama-3.3" in m)
                    elif any("llama-3.1" in m for m in model_ids):
                        settings.MODEL_ID = next(m for m in model_ids if "llama-3.1" in m)
                else:
                    if "openai/gpt-oss-20b" in model_ids:
                        settings.MODEL_ID = "openai/gpt-oss-20b"
                    elif "openai/gpt-oss-120b" in model_ids:
                        settings.MODEL_ID = "openai/gpt-oss-120b"
                    elif any("llama-3.3" in m for m in model_ids):
                        settings.MODEL_ID = next(m for m in model_ids if "llama-3.3" in m)
                    elif any("llama-3.1" in m for m in model_ids):
                        settings.MODEL_ID = next(m for m in model_ids if "llama-3.1" in m)

                # 2. Playbook model (prefers higher reasoning 120b)
                if explicit_playbook_model and explicit_playbook_model in model_ids:
                    settings.PLAYBOOK_MODEL_ID = explicit_playbook_model
                elif explicit_playbook_model:
                    logger.warning(
                        f"Explicit GROQ_PLAYBOOK_MODEL '{explicit_playbook_model}' not found in Groq models list. Falling back."
                    )
                    if "openai/gpt-oss-120b" in model_ids:
                        settings.PLAYBOOK_MODEL_ID = "openai/gpt-oss-120b"
                    else:
                        settings.PLAYBOOK_MODEL_ID = settings.MODEL_ID
                else:
                    if "openai/gpt-oss-120b" in model_ids:
                        settings.PLAYBOOK_MODEL_ID = "openai/gpt-oss-120b"
                    else:
                        settings.PLAYBOOK_MODEL_ID = settings.MODEL_ID

                logger.info(
                    f"✓ Selected Groq models: scoring={settings.MODEL_ID}, playbook={settings.PLAYBOOK_MODEL_ID}"
                )
            else:
                logger.warning(
                    f"Error fetching models: status {response.status_code}. Using defaults: {settings.MODEL_ID}"
                )
    except Exception as e:
        logger.error(f"Startup model fetching failed: {e}. Using defaults: {settings.MODEL_ID}")


async def save_health_score_and_usage(
    customer_id: str,
    org_id: str,
    validated: HealthScoreOutput,
    total_tokens: int,
    cost: float,
    endpoint: str,
    model_used: str | None = None,
    persist_score: bool = True,
):
    client = get_supabase_client()
    if not client:
        logger.warning("Supabase client not initialized, skipping database save.")
        return

    db_cust_id = resolve_uuid(customer_id, "customer")
    db_org_id = resolve_uuid(org_id, "org")

    # Never auto-create dummy organizations or customers from scoring requests.
    # Verify customer belongs to org before persisting.
    try:
        cust_res = (
            client.table("customers").select("id").eq("id", db_cust_id).eq("org_id", db_org_id).limit(1).execute()
        )
        if not cust_res.data:
            logger.warning(f"Skipping score persistence: customer {db_cust_id} not found in org {db_org_id}.")
            return
    except Exception as e:
        logger.error(f"Failed verifying customer {db_cust_id} in org {db_org_id}: {e}")
        return

    # Persist health_score (skipped when Express caller handles persistence)
    if persist_score:
        try:
            client.table("health_scores").insert(
                {
                    "customer_id": db_cust_id,
                    "org_id": db_org_id,
                    "score": validated.health_score,
                    "churn_probability": validated.churn_probability,
                    "risk_tier": validated.risk_tier,
                    "top_risk_factors": validated.top_risk_factors,
                    "recommended_action": validated.recommended_action,
                    "confidence": validated.confidence,
                }
            ).execute()
        except Exception as e:
            logger.error(f"Failed to persist health_score for {db_cust_id}: {e}")

    # 4. Save to groq_usage
    try:
        client.table("groq_usage").insert(
            {
                "org_id": db_org_id,
                "endpoint": endpoint,
                "tokens_used": total_tokens,
                "model": model_used or settings.MODEL_ID,
                "cost_usd": round(cost, 6),
            }
        ).execute()
    except Exception as e:
        logger.error(f"Failed to persist groq_usage for {db_org_id}: {e}")
