import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DOCS_DIR = DATA_DIR / "docs"
ORDERS_CSV = DATA_DIR / "orders.csv"

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.0-flash")

STAFF_USERNAME = os.getenv("STAFF_USERNAME", "lena")
STAFF_PASSWORD = os.getenv("STAFF_PASSWORD", "")

# Optional – when set, production deployments can switch to Postgres later.
# Current backend uses JSON file persistence (single-instance only).
DATABASE_URL = os.getenv("DATABASE_URL") or os.getenv("POSTGRES_URL")

TODAY = "2026-12-01"

# CORS / frontend
FRONTEND_ORIGIN = os.getenv("FRONTEND_ORIGIN", "http://localhost:3000")
