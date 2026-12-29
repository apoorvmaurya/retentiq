# Reproducibility Guide

This document details instructions for deterministically reproducing model training, feature generation, scoring tests, and CI/CD pipelines across environments.

---

## 🎲 Deterministic Random Seeds

All stochastic models, synthetic dataset generation, and test fixtures are seeded with `RANDOM_SEED = 42`:

```python
# apps/ai-service/classifier.py
import numpy as np
from lightgbm import LGBMClassifier

np.random.seed(42)
clf = LGBMClassifier(
    n_estimators=100,
    learning_rate=0.1,
    max_depth=3,
    random_state=42,
)
```

---

## 🔒 Dependency Locks & Runtime Versions

To reduce drift across environments:

- **Node.js**: `pnpm-lock.yaml` pins exact npm package versions across all workspaces.
- **Python**: `Dockerfile` and CI install runtime dependencies from `apps/ai-service/requirements.txt` (with `apps/ai-service/requirements-dev.txt` for tests, linting, and vulnerability audits).
- **Docker**: Base images reference `node:24-alpine` and `python:3.11-slim` (digest pinning is recommended for full bit-for-bit reproducibility).

---

## 🧪 Local Deterministic Test Execution

```bash
# 1. Frontend Test Suite (Vitest)
pnpm --filter @retentiq/web test

# 2. API Test Suite (Vitest)
pnpm --filter @retentiq/api test

# 3. AI Service Test Suite (Pytest)
cd apps/ai-service
pytest tests -v --tb=short
```
