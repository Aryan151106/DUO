import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut as firebaseSignOut,
  updateProfile,
  setPersistence,
  indexedDBLocalPersistence,
  browserLocalPersistence,
  type User,
} from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
} from 'firebase/firestore';
import { getFunctions } from 'firebase/functions';

// Firebase config from environment variables (with safe fallback during setup)
export const isFirebaseConfigured = Boolean(
  import.meta.env.VITE_FIREBASE_API_KEY && import.meta.env.VITE_FIREBASE_PROJECT_ID
);

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSy-duo-placeholder-api-key',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'duo-couples.firebaseapp.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'duo-couples',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'duo-couples.appspot.com',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '1234567890',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:1234567890:web:abcdef123456',
};

// Initialize Firebase
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

// Ensure durable local persistence across mobile browser/PWA reloads
const persistenceReady = (async () => {
  if (typeof window === 'undefined') return;
  try {
    await setPersistence(auth, indexedDBLocalPersistence);
  } catch {
    try {
      await setPersistence(auth, browserLocalPersistence);
    } catch (err) {
      console.warn('[Auth] Could not enforce persistent auth storage:', err);
    }
  }
})();

export const db = initializeFirestore(app, {
  ignoreUndefinedProperties: true,
  localCache: persistentLocalCache({
    tabManager: persistentMultipleTabManager(),
  }),
});
export const functions = getFunctions(app);

// Google Auth Provider
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// ─── Auth Functions ─────────────────────────────────────────────

export async function signInWithGoogle() {
  await persistenceReady;
  try {
    const result = await signInWithPopup(auth, googleProvider);
    await ensureProfileExists(result.user);
    return result.user;
  } catch (err: any) {
    if (
      err?.code === 'auth/popup-blocked' ||
      err?.code === 'auth/cancelled-popup-request'
    ) {
      console.warn('[Auth] Popup blocked or failed, attempting redirect login...', err);
      await signInWithRedirect(auth, googleProvider);
      return null;
    }
    throw err;
  }
}

export async function checkRedirectAuthWithError(): Promise<{
  user: User | null;
  error: string | null;
}> {
  await persistenceReady;
  try {
    const result = await getRedirectResult(auth);
    if (result && result.user) {
      await ensureProfileExists(result.user);
      return { user: result.user, error: null };
    }
    return { user: null, error: null };
  } catch (err: any) {
    console.error('Redirect sign-in error:', err);
    if (err?.code === 'auth/unauthorized-domain') {
      return {
        user: null,
        error: `This domain (${typeof window !== 'undefined' ? window.location.hostname : ''}) is not authorized in Firebase Authentication.`,
      };
    }
    if (err?.code === 'auth/missing-initial-state' || err?.message?.includes('missing initial state')) {
      return {
        user: null,
        error: 'Google sign-in redirect was blocked by browser storage settings. Please allow cookies/popups in Chrome or use email login.',
      };
    }
    return {
      user: null,
      error: err?.message || 'Google redirect sign-in failed. Please try again.',
    };
  }
}

export async function checkRedirectAuth(): Promise<User | null> {
  const { user } = await checkRedirectAuthWithError();
  return user;
}

export async function signUpWithEmail(email: string, password: string, displayName: string) {
  await persistenceReady;
  const result = await createUserWithEmailAndPassword(auth, email, password);
  await updateProfile(result.user, { displayName });
  await ensureProfileExists(result.user, displayName);
  return result.user;
}

export async function signInWithEmail(email: string, password: string) {
  await persistenceReady;
  const result = await signInWithEmailAndPassword(auth, email, password);
  await ensureProfileExists(result.user);
  return result.user;
}

export async function signOut() {
  try {
    const { logoutOneSignal } = await import('./oneSignal');
    await logoutOneSignal();
  } catch {}
  return firebaseSignOut(auth);
}

// ─── Profile Management ─────────────────────────────────────────

export interface DuoProfile {
  uid: string;
  displayName: string;
  email: string;
  avatarUrl: string;
  timezone: string;
  theme: 'midnight' | 'sunset' | 'neon' | 'emerald' | 'pastel';
  quietHoursStart: string;
  quietHoursEnd: string;
  moodStatus: string;
  coupleId: string | null;
  createdAt: any;
}

// Deduplicate concurrent profile initialization per UID to avoid race conditions
// between signIn*() and onAuthStateChanged().
const inFlightProfileOps = new Map<string, Promise<DuoProfile | null>>();

/**
 * Ensures a profile document exists in Firestore for the authenticated user
 * and returns it. Idempotent — never overwrites an existing profile or coupleId.
 */
export async function ensureProfileExists(
  user: User,
  overrideName?: string
): Promise<DuoProfile | null> {
  const existingOp = inFlightProfileOps.get(user.uid);
  if (existingOp) return existingOp;

  const op = (async (): Promise<DuoProfile | null> => {
    const profileRef = doc(db, 'profiles', user.uid);
    const snap = await getDoc(profileRef);

    if (snap.exists()) {
      return snap.data() as DuoProfile;
    }

    const fallbackName =
      overrideName ||
      user.displayName ||
      (user.email ? user.email.split('@')[0] : 'Partner');

    const profile: DuoProfile = {
      uid: user.uid,
      displayName: fallbackName,
      email: user.email || '',
      avatarUrl:
        user.photoURL ||
        `https://api.dicebear.com/7.x/avataaars/svg?seed=${user.uid}`,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      theme: 'midnight',
      quietHoursStart: '23:00',
      quietHoursEnd: '07:00',
      moodStatus: 'Welcome to AV ✨',
      coupleId: null,
      createdAt: serverTimestamp(),
    };
    await setDoc(profileRef, profile);
    return profile;
  })().finally(() => {
    inFlightProfileOps.delete(user.uid);
  });

  inFlightProfileOps.set(user.uid, op);
  return op;
}

/**
 * Get the current user's profile from Firestore.
 */
export async function getProfile(uid: string): Promise<DuoProfile | null> {
  const snap = await getDoc(doc(db, 'profiles', uid));
  return snap.exists() ? (snap.data() as DuoProfile) : null;
}

// ─── Auth State Observer ─────────────────────────────────────────

export function onAuthChange(callback: (user: User | null) => void) {
  return onAuthStateChanged(auth, callback);
}
