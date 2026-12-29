import asyncio
import hmac
import logging
import os
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from routers import explain, legacy, playbook, scoring
from scoring import classifier
from services import (
    get_groq_client,
    get_supabase_client,
    select_best_model,
    settings,
)

# Load environment variables
load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), "../../.env"))
load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), "../../.env.local"))

log_level_name = os.getenv("LOG_LEVEL", "INFO").upper()
logging.basicConfig(level=getattr(logging, log_level_name, logging.INFO))
logger = logging.getLogger("ai-service")

_background_tasks: set[asyncio.Task] = set()

_PLACEHOLDER_MARKERS = ("your-", "placeholder", "changeme", "change-me", "replace-me")


def _get_configured_internal_key() -> str:
    key = (os.getenv("AI_INTERNAL_KEY") or "").strip()
    lower = key.lower()
    if not key or any(marker in lower for marker in _PLACEHOLDER_MARKERS):
        raise RuntimeError(
            "AI_INTERNAL_KEY is missing or set to a placeholder. "
            "Set a strong random AI_INTERNAL_KEY environment variable before starting the AI service."
        )
    return key


# Fail closed at module load so the service can never run unauthenticated.
_get_configured_internal_key()


def verify_internal_api_key(
    x_internal_api_key: str | None = Header(default=None, alias="X-Internal-API-Key"),
) -> None:
    expected = _get_configured_internal_key()
    if not x_internal_api_key or not hmac.compare_digest(x_internal_api_key, expected):
        raise HTTPException(status_code=401, detail="Unauthorized: invalid or missing X-Internal-API-Key")


async def background_startup_training():
    logger.info("Starting background scikit-learn classifier training...")
    try:
        supabase_client = get_supabase_client()
        await asyncio.to_thread(classifier.train_model, supabase_client)
        logger.info("✓ Background scikit-learn classifier training completed successfully.")
    except Exception as e:
        logger.error(f"Failed background scikit-learn classifier training: {e}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    _get_configured_internal_key()
    logger.info("Starting up RetentIQ AI microservice...")
    await select_best_model()
    task = asyncio.create_task(background_startup_training())
    _background_tasks.add(task)
    task.add_done_callback(_background_tasks.discard)
    yield


enable_docs = os.getenv("ENABLE_DOCS", "false").lower() == "true"

app = FastAPI(
    title="RetentIQ AI Churn Intelligence Service",
    description="Python FastAPI service interfacing with LightGBM and Groq for churn prediction",
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/docs" if enable_docs else None,
    redoc_url="/redoc" if enable_docs else None,
    openapi_url="/openapi.json" if enable_docs else None,
)

# Restrict CORS to explicit origins from env (default empty = no browser origins allowed)
allowed_origins = [origin.strip() for origin in os.getenv("ALLOWED_ORIGINS", "").split(",") if origin.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=bool(allowed_origins),
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "X-Internal-API-Key"],
)


@app.get("/health")
@app.head("/health")
def health():
    return {"status": "ok", "model": settings.MODEL_ID}


@app.get("/ready")
async def ready():
    client = get_supabase_client()
    db_ok = False
    if client:
        try:
            await asyncio.to_thread(lambda: client.table("organizations").select("id").limit(1).execute())
            db_ok = True
        except Exception as e:
            logger.error(f"Readiness DB check failed: {e}")
    model_ok = getattr(classifier, "model", None) is not None
    if not (db_ok and model_ok):
        raise HTTPException(
            status_code=503,
            detail={"status": "not_ready", "db": db_ok, "model_loaded": model_ok},
        )
    return {"status": "ready", "db": db_ok, "model_loaded": model_ok}


@app.get("/")
@app.head("/")
def read_root():
    return {
        "status": "healthy",
        "service": "RetentIQ AI Churn Service",
        "groq_enabled": get_groq_client() is not None,
        "model": settings.MODEL_ID,
    }


# Include modular routers behind internal API key authentication
_auth_dependencies = [Depends(verify_internal_api_key)]
app.include_router(scoring.router, dependencies=_auth_dependencies)
app.include_router(explain.router, dependencies=_auth_dependencies)
app.include_router(playbook.router, dependencies=_auth_dependencies)
app.include_router(legacy.router, dependencies=_auth_dependencies)

if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)
