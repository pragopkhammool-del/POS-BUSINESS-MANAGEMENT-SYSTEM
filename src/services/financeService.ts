import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { DEFAULT_STORE_ID } from '../contexts/AuthContext';
import type {
  BudgetItem,
  CustomerPayment,
  FinancialPeriod,
  FinancialTransaction,
} from '../types/domain';
import { bahtToSatang, getBangkokDateParts } from '../utils/formatters';
import {
  applySummaryDeltaTx,
  assertPeriodOpen,
  commitDocumentNumberTx,
  prepareDocumentNumberTx,
} from './firestoreHelpers';

export async function listFinancialTransactions(maxCount = 250): Promise<FinancialTransaction[]> {
  const path = 'financialTransactions';
  try {
    const q = query(
      collection(db, path),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<FinancialTransaction, 'id'>) }))
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createFinancialTransaction(
  uid: string,
  input: {
    txType: 'income' | 'expense';
    category: string;
    title: string;
    amountBaht: number;
    paymentMethod: 'cash' | 'transfer' | 'qr' | 'card' | 'credit';
    dateKey: string;
    note?: string;
  }
): Promise<string> {
  const monthKey = input.dateKey.slice(0, 7);
  const yearKey = input.dateKey.slice(0, 4);
  await assertPeriodOpen(monthKey);

  const amountSatang = bahtToSatang(input.amountBaht);
  if (amountSatang <= 0) throw new Error('จำนวนเงินต้องมากกว่า 0');

  const txRef = doc(collection(db, 'financialTransactions'));

  try {
    await runTransaction(db, async (tx) => {
      tx.set(txRef, {
        txType: input.txType,
        category: input.category,
        title: input.title.trim(),
        amountSatang,
        paymentMethod: input.paymentMethod,
        dateKey: input.dateKey,
        monthKey,
        yearKey,
        note: (input.note || '').slice(0, 500),
        status: 'active',
        storeId: DEFAULT_STORE_ID,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        schemaVersion: 1,
      });

      applySummaryDeltaTx(tx, input.dateKey, DEFAULT_STORE_ID, {
        otherIncomeSatang: input.txType === 'income' ? amountSatang : 0,
        expenseSatang: input.txType === 'expense' ? amountSatang : 0,
        collectedCashSatang:
          input.txType === 'income' && input.paymentMethod !== 'credit' ? amountSatang : 0,
      });
    });

    return txRef.id;
  } catch (err) {
    if (err instanceof Error && err.message.includes('งวดบัญชี')) throw err;
    handleFirestoreError(err, OperationType.CREATE, 'financialTransactions');
  }
}

export async function voidFinancialTransaction(txRecord: FinancialTransaction): Promise<void> {
  if (txRecord.status === 'voided') return;
  await assertPeriodOpen(txRecord.monthKey);

  try {
    await runTransaction(db, async (tx) => {
      tx.update(doc(db, 'financialTransactions', txRecord.id), {
        status: 'voided',
        updatedAt: serverTimestamp(),
      });
      applySummaryDeltaTx(tx, txRecord.dateKey, txRecord.storeId, {
        otherIncomeSatang: txRecord.txType === 'income' ? -txRecord.amountSatang : 0,
        expenseSatang: txRecord.txType === 'expense' ? -txRecord.amountSatang : 0,
      });
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('งวดบัญชี')) throw err;
    handleFirestoreError(err, OperationType.UPDATE, `financialTransactions/${txRecord.id}`);
  }
}

export async function listCustomerPayments(maxCount = 150): Promise<CustomerPayment[]> {
  const path = 'customerPayments';
  try {
    const q = query(
      collection(db, path),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<CustomerPayment, 'id'>) }))
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

/**
 * Records customer AR payment WITHOUT duplicating sales revenue!
 */
export async function recordCustomerPayment(
  uid: string,
  input: {
    customerId: string;
    customerName: string;
    saleId?: string;
    amountBaht: number;
    paymentMethod: 'cash' | 'transfer' | 'qr' | 'card';
    dateKey?: string;
    note?: string;
  }
): Promise<string> {
  const { dateKey: todayKey } = getBangkokDateParts();
  const dateKey = input.dateKey || todayKey;
  await assertPeriodOpen(dateKey.slice(0, 7));

  const amountSatang = bahtToSatang(input.amountBaht);
  if (amountSatang <= 0) throw new Error('จำนวนเงินรับชำระต้องมากกว่า 0');

  const paymentRef = doc(collection(db, 'customerPayments'));

  try {
    const recNumber = await runTransaction(db, async (tx) => {
      // 1. ALL READS FIRST
      const preparedRec = await prepareDocumentNumberTx(tx, 'REC', dateKey);
      const generatedRec = preparedRec.documentNumber;
      const custRef = doc(db, 'customers', input.customerId);
      const custSnap = await tx.get(custRef);

      let saleSnap = null;
      const saleRef = input.saleId ? doc(db, 'sales', input.saleId) : null;
      if (saleRef) {
        saleSnap = await tx.get(saleRef);
      }

      // 2. ALL WRITES
      commitDocumentNumberTx(tx, preparedRec);

      tx.set(paymentRef, {
        documentNumber: generatedRec,
        customerId: input.customerId,
        customerNameSnapshot: input.customerName,
        saleId: input.saleId || '',
        amountSatang,
        paymentMethod: input.paymentMethod,
        dateKey,
        note: (input.note || '').slice(0, 500),
        storeId: DEFAULT_STORE_ID,
        createdBy: uid,
        createdAt: serverTimestamp(),
        schemaVersion: 1,
      });

      if (custSnap.exists()) {
        const prevOutstanding = Number(custSnap.data().outstandingBalanceSatang || 0);
        tx.update(custRef, {
          outstandingBalanceSatang: Math.max(0, prevOutstanding - amountSatang),
          updatedAt: serverTimestamp(),
        });
      }

      if (saleRef && saleSnap && saleSnap.exists()) {
        const s = saleSnap.data();
        const prevPaid = Number(s.paidAmountSatang || 0);
        const grandTotal = Number(s.grandTotalSatang || 0);
        const newPaid = Math.min(grandTotal, prevPaid + amountSatang);
        const newOutstanding = Math.max(0, grandTotal - newPaid);
        tx.update(saleRef, {
          paidAmountSatang: newPaid,
          outstandingSatang: newOutstanding,
          paymentStatus: newOutstanding === 0 ? 'paid' : 'partial',
          status:
            newOutstanding === 0 && (s.status === 'shipped' || s.status === 'confirmed')
              ? 'completed'
              : s.status,
          updatedAt: serverTimestamp(),
        });
      }

      // Only increment collectedCashSatang — NEVER increment grossSalesSatang!
      applySummaryDeltaTx(tx, dateKey, DEFAULT_STORE_ID, {
        collectedCashSatang: amountSatang,
      });

      return generatedRec;
    });

    return recNumber;
  } catch (err) {
    if (err instanceof Error && err.message.includes('งวดบัญชี')) throw err;
    handleFirestoreError(err, OperationType.WRITE, 'customerPayments');
  }
}

export async function listBudgets(monthKey?: string): Promise<BudgetItem[]> {
  const path = 'budgets';
  try {
    const q = query(
      collection(db, path),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(150)
    );
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BudgetItem, 'id'>) }));
    return monthKey ? items.filter((b) => b.monthKey === monthKey) : items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveBudget(
  uid: string,
  monthKey: string,
  category: string,
  txType: 'income' | 'expense',
  plannedAmountBaht: number
): Promise<void> {
  const id = `${monthKey}_${txType}_${category.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 40)}_${Math.abs(category.split('').reduce((a, b) => a + b.charCodeAt(0), 0))}`;
  try {
    await setDoc(
      doc(db, 'budgets', id),
      {
        monthKey,
        category,
        txType,
        plannedAmountSatang: bahtToSatang(plannedAmountBaht),
        storeId: DEFAULT_STORE_ID,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `budgets/${id}`);
  }
}

export async function listFinancialPeriods(): Promise<FinancialPeriod[]> {
  const path = 'financialPeriods';
  try {
    const q = query(
      collection(db, path),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(36)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FinancialPeriod, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function setPeriodClosedState(
  uid: string,
  monthKey: string,
  isClosed: boolean,
  note?: string
): Promise<void> {
  const ref = doc(db, 'financialPeriods', monthKey);
  try {
    await setDoc(
      ref,
      {
        monthKey,
        isClosed,
        note: note || '',
        storeId: DEFAULT_STORE_ID,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `financialPeriods/${monthKey}`);
  }
}
