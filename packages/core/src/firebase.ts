import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export const COLLECTIONS = {
  users: 'users',
  profiles: 'profiles',
  apiTokens: 'apiTokens',
  restaurants: 'restaurants',
  dishes: 'dishes',
  carts: 'carts',
  previews: 'previews',
  orders: 'orders',
} as const;

let cachedApp: App | null = null;

export function getFirebaseProjectId(): string {
  return (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.GCLOUD_PROJECT ||
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||
    'twiggy-genie-local'
  );
}

export function getAdminApp(): App {
  if (cachedApp) return cachedApp;
  const existing = getApps()[0];
  if (existing) {
    cachedApp = existing;
    return cachedApp;
  }
  cachedApp = initializeApp({
    projectId: getFirebaseProjectId(),
  });
  return cachedApp;
}

export function getDb(): Firestore {
  return getFirestore(getAdminApp());
}

export function getAdminAuth(): Auth {
  return getAuth(getAdminApp());
}

export function resetFirebaseCacheForTests(): void {
  cachedApp = null;
}
