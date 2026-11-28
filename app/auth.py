import httpx
from fastapi import Header, HTTPException
from app.config import settings

async def verify_user(authorization: str | None = Header(default=None)) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="লগইন টোকেন পাওয়া যায়নি।")

    id_token = authorization.split(" ", 1)[1].strip()
    if not id_token:
        raise HTTPException(status_code=401, detail="অবৈধ লগইন টোকেন।")

    if not settings.FIREBASE_API_KEY:
        raise HTTPException(status_code=500, detail="FIREBASE_API_KEY কনফিগার করা নেই।")

    url = f"https://identitytoolkit.googleapis.com/v1/accounts:lookup?key={settings.FIREBASE_API_KEY}"
    async with httpx.AsyncClient(timeout=12.0) as client:
        resp = await client.post(url, json={"idToken": id_token})

    if resp.status_code != 200:
        raise HTTPException(status_code=401, detail="সেশন মেয়াদোত্তীর্ণ হয়েছে, আবার লগইন করুন।")

    users = resp.json().get("users") or []
    if not users:
        raise HTTPException(status_code=401, detail="ইউজার পাওয়া যায়নি।")

    u = users[0]
    uid = u.get("localId", "").strip()
    if not uid:
        raise HTTPException(status_code=401, detail="ইউজার আইডি ভেরিফাই হয়নি।")

    return {
        "uid": uid,
        "email": u.get("email", "").lower(),
        "name": u.get("displayName", ""),
    }

# পুরোনো ইমপোর্ট যাতে না ভাঙে সেজন্য alias
verify_admin = verify_user
