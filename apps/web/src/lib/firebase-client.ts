import { getApp, getApps, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, type Auth } from 'firebase/auth';

let cachedAuth: Auth | null = null;
let emulatorConnected = false;

export function isFirebaseClientConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_FIREBASE_API_KEY &&
      process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  );
}

export function getFirebaseClientAuth(): Auth {
  if (cachedAuth) return cachedAuth;

  const app =
    getApps().length > 0
      ? getApp()
      : initializeApp({
          apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || 'demo-api-key',
          authDomain:
            process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ||
            'twiggy-genie-local.firebaseapp.com',
          projectId:
            process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || 'twiggy-genie-local',
          storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
          messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
          appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || '1:000000:web:local',
          measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID,
        });

  const auth = getAuth(app);
  if (
    typeof window !== 'undefined' &&
    !emulatorConnected &&
    process.env.NEXT_PUBLIC_USE_AUTH_EMULATOR === 'true'
  ) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    emulatorConnected = true;
  }

  cachedAuth = auth;
  return auth;
}
