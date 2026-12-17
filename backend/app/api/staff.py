"""Staff view API – fail-closed when STAFF_PASSWORD is set OR when NODE-like production flag is on."""
from __future__ import annotations
import os
import secrets
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPBasic, HTTPBasicCredentials

from app.config import STAFF_USERNAME, STAFF_PASSWORD
from app.api.chat import get_all_conversations

router = APIRouter()
security = HTTPBasic(auto_error=False)


def verify_staff(credentials: HTTPBasicCredentials | None = Depends(security)):
    require_auth = bool(STAFF_PASSWORD) or os.getenv("REQUIRE_STAFF_AUTH", "").lower() in {"1", "true", "yes"}
    if require_auth:
        if credentials is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Staff sign-in is required",
                headers={"WWW-Authenticate": "Basic"},
            )
        ok_user = secrets.compare_digest(credentials.username or "", STAFF_USERNAME or "")
        ok_pass = secrets.compare_digest(credentials.password or "", STAFF_PASSWORD or "")
        if not (ok_user and ok_pass):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid staff credentials",
                headers={"WWW-Authenticate": "Basic"},
            )
    return True


@router.get("/staff")
async def staff_view(_: bool = Depends(verify_staff)):
    return get_all_conversations()
