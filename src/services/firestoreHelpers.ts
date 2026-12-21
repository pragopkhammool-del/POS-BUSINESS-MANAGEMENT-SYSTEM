import {
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
  increment,
  type Transaction,
  collection,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { DEFAULT_STORE_ID } from '../contexts/AuthContext';
import { getBangkokDateParts } from '../utils/formatters';

export async function assertPeriodOpen(monthKey: string): Promise<void> {
  const path = `financialPeriods/${monthKey}`;
  try {
    const snap = await getDoc(doc(db, 'financialPeriods', monthKey));
    if (snap.exists() && snap.data().isClosed === true) {
      throw new Error(`งวดบัญชีเดือน ${monthKey} ถูกปิดแล้ว ไม่สามารถแก้ไขหรือบันทึกรายการย้อนหลังได้`);
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('งวดบัญชี')) throw err;
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export interface PreparedDocSequence {
  seqRef: ReturnType<typeof doc>;
  prefix: string;
  ym: string;
  next: number;
  documentNumber: string;
}

export async function prepareDocumentNumberTx(
  tx: Transaction,
  prefix: 'POS' | 'SO' | 'BD' | 'INV' | 'REC' | 'GRN' | 'DO' | 'QT' | 'RET',
  dateKey?: string
): Promise<PreparedDocSequence> {
  const { monthKey } = getBangkokDateParts();
  const ym = (dateKey ? dateKey.slice(0, 7) : monthKey).replace('-', '');
  const seqId = `${prefix}_${ym}`;
  const seqRef = doc(db, 'documentSequences', seqId);
  const seqSnap = await tx.get(seqRef);
  const current = seqSnap.exists() ? Number(seqSnap.data().lastNumber || 0) : 0;
  const next = current + 1;
  return {
    seqRef,
    prefix,
    ym,
    next,
    documentNumber: `${prefix}-${ym}-${String(next).padStart(5, '0')}`,
  };
}

export function commitDocumentNumberTx(tx: Transaction, prepared: PreparedDocSequence): void {
  tx.set(
    prepared.seqRef,
    {
      prefix: prepared.prefix,
      ym: prepared.ym,
      lastNumber: prepared.next,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export interface SummaryDelta {
  salesCount?: number;
  grossSalesSatang?: number;
  cashSalesSatang?: number;
  creditSalesSatang?: number;
  collectedCashSatang?: number;
  cogsSatang?: number;
  expenseSatang?: number;
  otherIncomeSatang?: number;
  purchaseInSatang?: number;
  unitsIn?: number;
  unitsOut?: number;
}

export function applySummaryDeltaTx(
  tx: Transaction,
  dateKey: string,
  storeId: string,
  delta: SummaryDelta
): void {
  const monthKey = dateKey.slice(0, 7);
  const yearKey = dateKey.slice(0, 4);

  const targets = [
    { col: 'dailySummaries', id: dateKey },
    { col: 'monthlySummaries', id: monthKey },
    { col: 'yearlySummaries', id: yearKey },
  ];

  for (const target of targets) {
    const ref = doc(db, target.col, target.id);
    const payload: Record<string, unknown> = {
      periodKey: target.id,
      storeId: storeId || DEFAULT_STORE_ID,
      salesCount: increment(delta.salesCount ?? 0),
      grossSalesSatang: increment(delta.grossSalesSatang ?? 0),
      cashSalesSatang: increment(delta.cashSalesSatang ?? 0),
      creditSalesSatang: increment(delta.creditSalesSatang ?? 0),
      collectedCashSatang: increment(delta.collectedCashSatang ?? 0),
      cogsSatang: increment(delta.cogsSatang ?? 0),
      expenseSatang: increment(delta.expenseSatang ?? 0),
      otherIncomeSatang: increment(delta.otherIncomeSatang ?? 0),
      purchaseInSatang: increment(delta.purchaseInSatang ?? 0),
      unitsIn: increment(delta.unitsIn ?? 0),
      unitsOut: increment(delta.unitsOut ?? 0),
      updatedAt: serverTimestamp(),
    };
    tx.set(ref, payload, { merge: true });
  }
}

export async function writeAuditLog(
  uid: string,
  action: string,
  entityType: string,
  entityId: string,
  details: string,
  storeId: string = DEFAULT_STORE_ID
): Promise<void> {
  const logRef = doc(collection(db, 'auditLogs'));
  try {
    await setDoc(logRef, {
      action,
      entityType,
      entityId,
      details: details.slice(0, 500),
      storeId,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `auditLogs/${logRef.id}`);
  }
}

export async function createSystemNotification(
  uid: string,
  type: 'low_stock' | 'out_of_stock' | 'overdue_ar' | 'below_cost' | 'import_error' | 'system',
  title: string,
  message: string,
  referenceId?: string,
  storeId: string = DEFAULT_STORE_ID
): Promise<void> {
  const notifRef = doc(collection(db, 'notifications'));
  try {
    await setDoc(notifRef, {
      type,
      title: title.slice(0, 150),
      message: message.slice(0, 400),
      isRead: false,
      referenceId: referenceId || '',
      storeId,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `notifications/${notifRef.id}`);
  }
}
