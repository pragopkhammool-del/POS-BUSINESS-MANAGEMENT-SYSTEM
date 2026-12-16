import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signInWithEmailAndPassword,
  signOut as fbSignOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import { doc, getDoc, setDoc, serverTimestamp, onSnapshot } from 'firebase/firestore';
import { auth, db, googleProvider, testConnection, type ConnectionCheckResult } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { COST_AUTHORIZED_ROLES, MANAGER_ROLES, SALES_ROLES, INVENTORY_ROLES, type AppUser, type UserRole } from '../types/domain';

const BOOTSTRAPPED_OWNER_EMAIL = 'pragopkhammool@gmail.com';
export const DIRECT_OPERATOR_UID = 'store_operator';
export const DEFAULT_STORE_ID = 'main-store';
export const DEFAULT_WAREHOUSE_ID = 'main-warehouse';

const DIRECT_OPERATOR_PROFILE: AppUser = {
  uid: DIRECT_OPERATOR_UID,
  email: BOOTSTRAPPED_OWNER_EMAIL,
  displayName: 'ผู้ดูแลร้าน (พร้อมใช้งาน)',
  role: 'owner',
  storeId: DEFAULT_STORE_ID,
  isActive: true,
};

const DIRECT_OPERATOR_USER = {
  uid: DIRECT_OPERATOR_UID,
  email: BOOTSTRAPPED_OWNER_EMAIL,
  displayName: 'ผู้ดูแลร้าน (พร้อมใช้งาน)',
  emailVerified: true,
} as FirebaseUser;

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  profile: AppUser | null;
  authReady: boolean;
  connection: ConnectionCheckResult | null;
  authError: string | null;
  canViewCosts: boolean;
  canManage: boolean;
  canSell: boolean;
  canManageInventory: boolean;
  isAdmin: boolean;
  signInWithGoogle: () => Promise<void>;
  signInEmail: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshConnection: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(DIRECT_OPERATOR_USER);
  const [profile, setProfile] = useState<AppUser | null>(DIRECT_OPERATOR_PROFILE);
  const [authReady, setAuthReady] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [connection, setConnection] = useState<ConnectionCheckResult | null>(null);

  const refreshConnection = useCallback(async () => {
    const res = await testConnection();
    setConnection(res);
  }, []);

  useEffect(() => {
    void refreshConnection();
  }, [refreshConnection]);

  useEffect(() => {
    let unsubProfile: (() => void) | undefined;

    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = undefined;
      }

      setAuthError(null);

      if (!user) {
        // Direct-access mode: allow immediate usage without login
        setFirebaseUser(DIRECT_OPERATOR_USER);
        setProfile(DIRECT_OPERATOR_PROFILE);
        setAuthReady(true);
        return;
      }

      setFirebaseUser(user);
      const userRef = doc(db, 'users', user.uid);
      try {
        const snap = await getDoc(userRef);
        if (!snap.exists()) {
          const isOwner = user.email?.toLowerCase() === BOOTSTRAPPED_OWNER_EMAIL && user.emailVerified;
          const initialRole: UserRole = isOwner ? 'owner' : 'viewer';
          await setDoc(userRef, {
            uid: user.uid,
            email: user.email || '',
            displayName: user.displayName || user.email?.split('@')[0] || 'Staff User',
            role: initialRole,
            storeId: DEFAULT_STORE_ID,
            isActive: true,
            photoURL: user.photoURL || '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        unsubProfile = onSnapshot(
          userRef,
          (docSnap) => {
            if (docSnap.exists()) {
              setProfile(docSnap.data() as AppUser);
            }
            setAuthReady(true);
          },
          (error) => {
            handleFirestoreError(error, OperationType.GET, `users/${user.uid}`);
          }
        );
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลผู้ใช้งานได้');
        setAuthReady(true);
      }
    });

    return () => {
      unsubAuth();
      if (unsubProfile) unsubProfile();
    };
  }, []);

  const signInWithGoogle = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'เข้าสู่ระบบด้วย Google ไม่สำเร็จ');
    }
  };

  const signInEmail = async (email: string, password: string) => {
    setAuthError(null);
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'เข้าสู่ระบบด้วยอีเมลไม่สำเร็จ (ตรวจสอบการเปิดใช้งาน Email/Password ใน Firebase Console)');
    }
  };

  const signOut = async () => {
    await fbSignOut(auth);
  };

  const effectiveRole: UserRole = 'owner';

  const value: AuthContextValue = {
    firebaseUser,
    profile: profile ? { ...profile, role: effectiveRole } : DIRECT_OPERATOR_PROFILE,
    authReady,
    connection,
    authError,
    canViewCosts: COST_AUTHORIZED_ROLES.includes(effectiveRole),
    canManage: MANAGER_ROLES.includes(effectiveRole),
    canSell: SALES_ROLES.includes(effectiveRole),
    canManageInventory: INVENTORY_ROLES.includes(effectiveRole),
    isAdmin: true,
    signInWithGoogle,
    signInEmail,
    signOut,
    refreshConnection,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
