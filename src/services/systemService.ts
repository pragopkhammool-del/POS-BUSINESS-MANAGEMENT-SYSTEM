import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { DEFAULT_STORE_ID } from '../contexts/AuthContext';
import type {
  AppUser,
  FinancialTransaction,
  MonthlyLedger,
  NotificationItem,
  Sale,
  StoreSettings,
  SummaryMetric,
  UserRole,
} from '../types/domain';
import { writeAuditLog } from './firestoreHelpers';

export async function getStoreSettings(): Promise<StoreSettings> {
  const path = `settings/${DEFAULT_STORE_ID}`;
  try {
    const snap = await getDoc(doc(db, 'settings', DEFAULT_STORE_ID));
    if (snap.exists()) {
      return { id: snap.id, ...(snap.data() as Omit<StoreSettings, 'id'>) };
    }
    return {
      id: DEFAULT_STORE_ID,
      storeId: DEFAULT_STORE_ID,
      shopName: 'LUXURY WATCH — HOROLOGY & TIMEPIECE BOUTIQUE',
      shopSubtitle: 'ผู้เชี่ยวชาญนาฬิกาหรู นาฬิกาตั้งโต๊ะ ตั้งพื้น ขายส่งและอะไหล่ครบวงจร',
      taxId: '',
      phone: '',
      address: '',
      bankInfo: '',
      currency: 'THB',
      yearFormat: 'BE',
      vatEnabled: false,
      vatRatePercent: 7,
      defaultWarehouseId: 'main-warehouse',
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveStoreSettings(uid: string, settings: Omit<StoreSettings, 'id' | 'updatedAt'>): Promise<void> {
  const path = `settings/${DEFAULT_STORE_ID}`;
  try {
    await setDoc(
      doc(db, 'settings', DEFAULT_STORE_ID),
      {
        ...settings,
        storeId: DEFAULT_STORE_ID,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    await writeAuditLog(uid, 'update_settings', 'settings', DEFAULT_STORE_ID, `อัปเดตตั้งค่าร้านค้า ${settings.shopName}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function listUsers(maxCount = 50): Promise<AppUser[]> {
  const path = 'users';
  try {
    const q = query(
      collection(db, path),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as AppUser);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function updateUserRoleOrStatus(
  adminUid: string,
  targetUid: string,
  updates: { role?: UserRole; isActive?: boolean }
): Promise<void> {
  const path = `users/${targetUid}`;
  try {
    await updateDoc(doc(db, 'users', targetUid), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog(
      adminUid,
      'update_user_role',
      'user',
      targetUid,
      `อัปเดตสิทธิ์ผู้ใช้: role=${updates.role ?? '-'}, isActive=${String(updates.isActive ?? '-')}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function markNotificationRead(id: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', id), {
      isRead: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${id}`);
  }
}

export async function listAuditLogs(maxCount = 100) {
  const path = 'auditLogs';
  try {
    const q = query(
      collection(db, path),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    const items: Array<Record<string, unknown> & { id: string }> = snap.docs.map((d) => ({
      ...(d.data() as Record<string, unknown>),
      id: d.id,
    }));
    return items.sort((a, b) => {
      const ta = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      const tb = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      return tb - ta;
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listSummaries(
  collectionName: 'dailySummaries' | 'monthlySummaries' | 'yearlySummaries',
  maxCount = 90
): Promise<SummaryMetric[]> {
  try {
    const q = query(
      collection(db, collectionName),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<SummaryMetric, 'id'>) }))
      .sort((a, b) => b.periodKey.localeCompare(a.periodKey));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, collectionName);
  }
}

/**
 * Rebuilds daily, monthly, and yearly summaries directly from source transactions (Reconciliation)
 */
export async function rebuildSummariesFromSource(
  sales: Sale[],
  finTxs: FinancialTransaction[]
): Promise<{ dailyCount: number; monthlyCount: number; yearlyCount: number }> {
  const dailyMap = new Map<string, Omit<SummaryMetric, 'id' | 'updatedAt'>>();
  const monthlyMap = new Map<string, Omit<SummaryMetric, 'id' | 'updatedAt'>>();
  const yearlyMap = new Map<string, Omit<SummaryMetric, 'id' | 'updatedAt'>>();

  const ensureBucket = (map: Map<string, Omit<SummaryMetric, 'id' | 'updatedAt'>>, periodKey: string) => {
    let b = map.get(periodKey);
    if (!b) {
      b = {
        periodKey,
        storeId: DEFAULT_STORE_ID,
        salesCount: 0,
        grossSalesSatang: 0,
        cashSalesSatang: 0,
        creditSalesSatang: 0,
        collectedCashSatang: 0,
        cogsSatang: 0,
        expenseSatang: 0,
        otherIncomeSatang: 0,
        purchaseInSatang: 0,
        unitsIn: 0,
        unitsOut: 0,
      };
      map.set(periodKey, b);
    }
    return b;
  };

  for (const s of sales) {
    if (s.status === 'cancelled' || s.status === 'returned') continue;
    for (const [map, key] of [
      [dailyMap, s.dateKey],
      [monthlyMap, s.monthKey],
      [yearlyMap, s.yearKey],
    ] as const) {
      const b = ensureBucket(map, key);
      b.salesCount += 1;
      b.grossSalesSatang += s.grandTotalSatang;
      b.cashSalesSatang = (b.cashSalesSatang || 0) + (s.grandTotalSatang - s.outstandingSatang);
      b.creditSalesSatang = (b.creditSalesSatang || 0) + s.outstandingSatang;
      b.collectedCashSatang = (b.collectedCashSatang || 0) + s.paidAmountSatang;
    }
  }

  for (const tx of finTxs) {
    if (tx.status === 'voided') continue;
    for (const [map, key] of [
      [dailyMap, tx.dateKey],
      [monthlyMap, tx.monthKey],
      [yearlyMap, tx.yearKey],
    ] as const) {
      const b = ensureBucket(map, key);
      if (tx.txType === 'income') {
        b.otherIncomeSatang = (b.otherIncomeSatang || 0) + tx.amountSatang;
        b.collectedCashSatang = (b.collectedCashSatang || 0) + tx.amountSatang;
      } else {
        b.expenseSatang = (b.expenseSatang || 0) + tx.amountSatang;
      }
    }
  }

  const writeMap = async (colName: string, map: Map<string, Omit<SummaryMetric, 'id' | 'updatedAt'>>) => {
    const entries = Array.from(map.entries());
    for (let i = 0; i < entries.length; i += 300) {
      const batch = writeBatch(db);
      for (const [key, val] of entries.slice(i, i + 300)) {
        batch.set(doc(db, colName, key), {
          ...val,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  };

  await writeMap('dailySummaries', dailyMap);
  await writeMap('monthlySummaries', monthlyMap);
  await writeMap('yearlySummaries', yearlyMap);

  return {
    dailyCount: dailyMap.size,
    monthlyCount: monthlyMap.size,
    yearlyCount: yearlyMap.size,
  };
}

export async function listNotifications(maxCount = 30): Promise<NotificationItem[]> {
  const path = 'notifications';
  try {
    const q = query(
      collection(db, path),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationItem, 'id'>) }))
      .sort((a, b) => {
        const ta = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
        const tb = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
        return tb - ta;
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listMonthlyLedgers(maxCount = 48): Promise<MonthlyLedger[]> {
  const path = 'monthlyLedgers';
  try {
    const q = query(
      collection(db, path),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<MonthlyLedger, 'id'>) }))
      .sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}
