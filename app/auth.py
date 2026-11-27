from fastapi import Header, HTTPException
import httpx
from app.config import settings

async def verify_admin(authorization: str = Header(default="")) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing authentication token.")

    id_token = authorization.split(" ", 1)[1].strip()
    if not id_token or not settings.FIREBASE_API_KEY:
        raise HTTPException(status_code=401, detail="Invalid authentication configuration.")

    url = f"https://identitytoolkit.googleapis.com/v1/accounts:lookup?key={settings.FIREBASE_API_KEY}"
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.post(url, json={"idToken": id_token})

    if resp.status_code != 200:
        raise HTTPException(status_code=401, detail="Invalid or expired Firebase token.")

    users = resp.json().get("users", [])
    if not users:
        raise HTTPException(status_code=401, detail="User not found.")

    user = users[0]
    uid = user.get("localId", "")
    email = user.get("email", "").strip().lower()

    if uid != settings.ADMIN_UID or email != settings.ADMIN_EMAIL:
        raise HTTPException(status_code=403, detail="Unauthorized admin account.")

    return {"uid": uid, "email": email}
