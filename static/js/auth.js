import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
    getAuth,
    signInWithEmailAndPassword,
    createUserWithEmailAndPassword,
    updateProfile,
    GoogleAuthProvider,
    signInWithPopup,
    onAuthStateChanged,
    signOut,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";

let authPromise = null;

function showAuthBanner(msg) {
    let box = document.getElementById("globalAuthErr");
    if (!box) {
        box = document.createElement("div");
        box.id = "globalAuthErr";
        box.style.cssText = "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:9999;background:#000;border:1px solid #ff4d4d;color:#ff4d4d;padding:12px 18px;font-size:12px;max-width:90%;";
        document.body.appendChild(box);
    }
    box.textContent = msg;
}

export function initFirebaseAuth() {
    if (authPromise) return authPromise;
    authPromise = (async () => {
        const res = await fetch("/api/auth/public-config");
        const cfg = await res.json();
        if (!cfg.apiKey || !cfg.authDomain || !cfg.projectId) {
            showAuthBanner("Firebase Env Vars missing on Render.");
            throw new Error("Missing Firebase configuration");
        }
        const app = getApps().length ? getApp() : initializeApp(cfg);
        return getAuth(app);
    })();
    return authPromise;
}

export async function signInWithGoogle() {
    const auth = await initFirebaseAuth();
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    return signInWithPopup(auth, provider);
}

export async function requireAdminSession() {
    const auth = await initFirebaseAuth();
    return new Promise((resolve) => {
        const unsub = onAuthStateChanged(auth, async (user) => {
            unsub();
            if (!user) {
                window.location.href = "/login";
                return;
            }
            const token = await user.getIdToken();
            resolve({ user, token, auth });
        });
    });
}

export async function apiFetch(url, options = {}) {
    const auth = await initFirebaseAuth();
    const user = auth.currentUser;
    if (!user) {
        window.location.href = "/login";
        throw new Error("Not authenticated");
    }
    const token = await user.getIdToken();
    const headers = {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`,
        ...(options.headers || {}),
    };
    const resp = await fetch(url, { ...options, headers });
    if (resp.status === 401 || resp.status === 403) {
        await signOut(auth);
        window.location.href = "/login";
        throw new Error("Unauthorized");
    }
    return resp;
}

export { signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile, signOut };
