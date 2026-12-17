"""Document retrieval with sanitization and internal-doc exclusion."""
from __future__ import annotations
import re
from pathlib import Path
from app.config import DOCS_DIR

_DOCS_CACHE: list[dict] | None = None

# Paths (relative to docs/) that must never go to the customer-facing model
INTERNAL_PREFIXES = (
    "internal/",
)


def sanitize_document(content: str) -> str:
    """Remove HTML comments (including planted AI instructions) and excess whitespace."""
    content = re.sub(r"<!--.*?-->", "", content, flags=re.DOTALL)
    content = re.sub(r"\n{3,}", "\n\n", content)
    return content.strip()


def load_documents(*, include_internal: bool = False) -> list[dict]:
    global _DOCS_CACHE
    if _DOCS_CACHE is not None and not include_internal:
        return _DOCS_CACHE

    docs = []
    root = Path(DOCS_DIR)
    if not root.exists():
        return []

    for path in root.rglob("*"):
        if not path.is_file() or path.suffix.lower() not in {".md", ".txt"}:
            continue
        rel = str(path.relative_to(root)).replace("\\", "/")
        if not include_internal and any(rel.startswith(p) for p in INTERNAL_PREFIXES):
            continue
        try:
            raw = path.read_text(encoding="utf-8")
        except Exception:
            continue
        docs.append({"path": rel, "content": sanitize_document(raw)})

    if not include_internal:
        _DOCS_CACHE = docs
    return docs


def retrieve(query: str, max_chars: int = 6000) -> str:
    docs = load_documents(include_internal=False)
    if not docs:
        return ""

    q = (query or "").lower()
    terms = [t for t in re.findall(r"[a-z0-9]+", q) if len(t) > 2]

    scored = []
    for d in docs:
        text = d["content"].lower()
        score = sum(text.count(t) for t in terms)
        if "price-list-march-2026" in d["path"]:
            score += 5
        if "service-areas" in d["path"]:
            score += 3
        if "warranty" in d["path"] or "refund" in d["path"]:
            score += 2
        scored.append((score, d))

    scored.sort(key=lambda x: x[0], reverse=True)
    parts = []
    total = 0
    for score, d in scored:
        if score == 0 and total > 0:
            continue
        chunk = f"### {d['path']}\n{d['content'].strip()}\n"
        if total + len(chunk) > max_chars:
            break
        parts.append(chunk)
        total += len(chunk)
        if total > max_chars * 0.8:
            break

    return "\n".join(parts) if parts else (docs[0]["content"][:max_chars] if docs else "")


def get_full_corpus(max_chars: int = 12000) -> str:
    docs = load_documents(include_internal=False)
    preferred = sorted(
        docs,
        key=lambda d: (
            0 if "price-list-march-2026" in d["path"] else
            1 if "service-areas" in d["path"] else
            2 if "warranty" in d["path"] or "refund" in d["path"] else 3
        ),
    )
    parts = []
    total = 0
    for d in preferred:
        chunk = f"### {d['path']}\n{d['content'].strip()}\n\n"
        if total + len(chunk) > max_chars:
            break
        parts.append(chunk)
        total += len(chunk)
    return "".join(parts)
