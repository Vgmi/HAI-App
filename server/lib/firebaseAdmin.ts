import fs from 'node:fs';
import path from 'node:path';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
  appId?: string;
  authDomain?: string;
}

let cachedConfig: FirebaseAppletConfig | null = null;

export function getFirebaseAppletConfig(): FirebaseAppletConfig {
  if (cachedConfig) return cachedConfig;
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;
  if (
    !parsed.projectId ||
    parsed.projectId === 'remixed-project-id' ||
    parsed.projectId === 'YOUR_FIREBASE_PROJECT_ID'
  ) {
    throw new Error('Firebase project is not configured in firebase-applet-config.json.');
  }
  cachedConfig = parsed;
  return parsed;
}

const config = getFirebaseAppletConfig();

export const adminApp: App =
  getApps().length > 0 ? getApp() : initializeApp({ projectId: config.projectId });

export const adminAuth: Auth = getAuth(adminApp);

const databaseId = config.firestoreDatabaseId?.trim();
export const db: Firestore =
  databaseId && databaseId !== '(default)'
    ? getFirestore(adminApp, databaseId)
    : getFirestore(adminApp);

export function isAdminUid(uid: string | undefined): boolean {
  if (!uid) return false;
  const raw = process.env.ADMIN_UIDS || '';
  const allowlist = raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return allowlist.includes(uid);
}
