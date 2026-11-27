import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";

let authInstance = null;

export async function initFirebaseAuth() {
    if (authInstance) return authInstance;
    const res = await fetch("/api/auth/public-config");
    const cfg = await res.json();
    const app = initializeApp(cfg);
    authInstance = getAuth(app);
    return authInstance;
}

export async function requireAdminSession() {
    const auth = await initFirebaseAuth();
    return new Promise((resolve) => {
        onAuthStateChanged(auth, async (user) => {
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

export { signInWithEmailAndPassword, signOut };
