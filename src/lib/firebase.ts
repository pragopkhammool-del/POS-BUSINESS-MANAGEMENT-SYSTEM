import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { getFirestore, doc, getDocFromServer } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import { getFunctions } from 'firebase/functions';
import appletConfig from '../../firebase-applet-config.json';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || appletConfig.apiKey,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || appletConfig.authDomain,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || appletConfig.projectId,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || appletConfig.storageBucket,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || appletConfig.messagingSenderId,
  appId: import.meta.env.VITE_FIREBASE_APP_ID || appletConfig.appId,
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const db = appletConfig.firestoreDatabaseId
  ? getFirestore(app, appletConfig.firestoreDatabaseId)
  : getFirestore(app);

export const storage = getStorage(app);
export const functions = getFunctions(
  app,
  import.meta.env.VITE_FIREBASE_FUNCTIONS_REGION || 'asia-southeast1'
);

export const firebaseProjectInfo = {
  projectId: firebaseConfig.projectId,
  databaseId: appletConfig.firestoreDatabaseId || '(default)',
  storageBucket: firebaseConfig.storageBucket,
  region: import.meta.env.VITE_FIREBASE_FUNCTIONS_REGION || 'asia-southeast1',
};

export interface ConnectionCheckResult {
  firestoreReachable: boolean;
  checkedAt: string;
  error?: string;
}

export async function testConnection(): Promise<ConnectionCheckResult> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return {
      firestoreReachable: true,
      checkedAt: new Date().toISOString(),
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return {
        firestoreReachable: false,
        checkedAt: new Date().toISOString(),
        error: 'Firestore client is offline — please verify Firebase configuration.',
      };
    }
    // Missing permission or non-existent test doc still proves live server round-trip
    if (msg.includes('permission') || msg.includes('Missing or insufficient')) {
      return {
        firestoreReachable: true,
        checkedAt: new Date().toISOString(),
      };
    }
    return {
      firestoreReachable: false,
      checkedAt: new Date().toISOString(),
      error: msg,
    };
  }
}

void testConnection();

export default app;
