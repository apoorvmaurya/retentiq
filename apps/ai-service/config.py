import os
import sys

from dotenv import load_dotenv

# Ensure env variables are loaded
load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), "../../.env"))
load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), "../../.env.local"))

required_vars = ["GROQ_API_KEY", "AI_INTERNAL_KEY"]

missing = []

for var in required_vars:
    val = os.getenv(var)
    if not val or val.startswith("your-") or "your-stripe" in val or "your-smtp" in val or "placeholder" in val.lower():
        missing.append(var)

if missing:
    for m in missing:
        print(f"Missing env var: {m}")
    sys.exit(1)
