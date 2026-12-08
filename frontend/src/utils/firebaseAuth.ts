import { FirebaseApp, getApp, getApps, initializeApp } from "firebase/app";
import {
  Auth,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from "firebase/auth";
import { api } from "../api/client";

export interface GoogleAuthHandle {
  enabled: boolean;
  auth: Auth | null;
}

function getBuildTimeFirebaseConfig() {
  const apiKey = (import.meta.env.VITE_FIREBASE_API_KEY ?? "").trim();
  const authDomain = (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ?? "").trim();
  const projectId = (import.meta.env.VITE_FIREBASE_PROJECT_ID ?? "").trim();
  const appId = (import.meta.env.VITE_FIREBASE_APP_ID ?? "").trim();

  const enabled = Boolean(apiKey && authDomain && projectId && appId);
  return {
    enabled,
    firebase: { apiKey, authDomain, projectId, appId },
  };
}

let cachedAuth: Auth | null = null;

export async function initFirebaseAuth(): Promise<GoogleAuthHandle> {
  if (cachedAuth) {
    return { enabled: true, auth: cachedAuth };
  }

  let cfg = getBuildTimeFirebaseConfig();
  if (!cfg.enabled) {
    try {
      const runtimeCfg = await api.getPublicConfig();
      if (runtimeCfg.googleAuthEnabled) {
        cfg = { enabled: true, firebase: runtimeCfg.firebase };
      }
    } catch {
      return { enabled: false, auth: null };
    }
  }

  if (!cfg.enabled) {
    return { enabled: false, auth: null };
  }

  const app: FirebaseApp = getApps().length > 0 ? getApp() : initializeApp(cfg.firebase);
  cachedAuth = getAuth(app);
  return { enabled: true, auth: cachedAuth };
}

export async function signInWithGoogle(auth: Auth): Promise<User> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const cred = await signInWithPopup(auth, provider);
  return cred.user;
}

export async function signOutGoogle(auth: Auth): Promise<void> {
  await signOut(auth);
}

export function subscribeAuthState(auth: Auth, cb: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, cb);
}

export async function getFirebaseIdToken(user: User | null): Promise<string | null> {
  if (!user) return null;
  try {
    return await user.getIdToken();
  } catch {
    return null;
  }
}
