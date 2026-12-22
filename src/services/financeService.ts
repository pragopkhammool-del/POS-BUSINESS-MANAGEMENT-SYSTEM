import {
  collection,
  doc,
  getDoc,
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

export interface CreateFinancialTxInput {
  txType: 'income' | 'expense';
  category: string;
  title: string;
  amountBaht: number;
  paymentMethod: 'cash' | 'transfer' | 'qr' | 'card' | 'credit';
  dateKey: string;
  note?: string;
}

export interface CustomFinanceCategories {
  customIncomeCategories: string[];
  customExpenseCategories: string[];
}

const FINANCE_CATEGORIES_DOC_ID = 'finance_categories';

export async function getCustomFinanceCategories(): Promise<CustomFinanceCategories> {
  const path = `settings/${FINANCE_CATEGORIES_DOC_ID}`;
  try {
    const snap = await getDoc(doc(db, 'settings', FINANCE_CATEGORIES_DOC_ID));
    if (!snap.exists()) {
      return { customIncomeCategories: [], customExpenseCategories: [] };
    }
    const data = snap.data();
    return {
      customIncomeCategories: Array.isArray(data.customIncomeCategories)
        ? data.customIncomeCategories.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        : [],
      customExpenseCategories: Array.isArray(data.customExpenseCategories)
        ? data.customExpenseCategories.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        : [],
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveCustomFinanceCategories(
  uid: string,
  categories: CustomFinanceCategories
): Promise<void> {
  const path = `settings/${FINANCE_CATEGORIES_DOC_ID}`;
  const cleanList = (arr: string[]) =>
    Array.from(new Set(arr.map((s) => s.trim()).filter((s) => s.length > 0 && s.length <= 120)));

  try {
    await setDoc(
      doc(db, 'settings', FINANCE_CATEGORIES_DOC_ID),
      {
        customIncomeCategories: cleanList(categories.customIncomeCategories),
        customExpenseCategories: cleanList(categories.customExpenseCategories),
        storeId: DEFAULT_STORE_ID,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function createFinancialTransaction(
  uid: string,
  input: CreateFinancialTxInput
): Promise<string> {
  const ids = await createFinancialTransactionsBatch(uid, [input]);
  return ids[0];
}

/**
 * Saves 1 or many income/expense items atomically inside a single transaction.
 * Aggregates summary deltas per dateKey so multiple rows on the same date never collide.
 */
export async function createFinancialTransactionsBatch(
  uid: string,
  items: CreateFinancialTxInput[]
): Promise<string[]> {
  if (items.length === 0) throw new Error('กรุณาเพิ่มรายการอย่างน้อย 1 รายการ');

  const uniqueMonths = Array.from(new Set(items.map((it) => it.dateKey.slice(0, 7))));
  for (const m of uniqueMonths) {
    await assertPeriodOpen(m);
  }

  const normalized = items.map((it) => {
    const title = it.title.trim();
    const category = it.category.trim();
    const amountSatang = bahtToSatang(it.amountBaht);
    if (!title) throw new Error('กรุณากรอกชื่อรายการให้ครบถ้วน');
    if (!category) throw new Error('กรุณาเลือกหมวดหมู่ให้ครบถ้วน');
    if (amountSatang <= 0) throw new Error(`จำนวนเงินของ "${title}" ต้องมากกว่า 0`);
    return {
      ...it,
      title: title.slice(0, 200),
      category: category.slice(0, 120),
      amountSatang,
      monthKey: it.dateKey.slice(0, 7),
      yearKey: it.dateKey.slice(0, 4),
      note: (it.note || '').slice(0, 500),
    };
  });

  // Aggregate summary deltas per unique dateKey
  const deltaByDate = new Map<
    string,
    { otherIncomeSatang: number; expenseSatang: number; collectedCashSatang: number }
  >();
  for (const it of normalized) {
    const cur = deltaByDate.get(it.dateKey) || {
      otherIncomeSatang: 0,
      expenseSatang: 0,
      collectedCashSatang: 0,
    };
    if (it.txType === 'income') {
      cur.otherIncomeSatang += it.amountSatang;
      if (it.paymentMethod !== 'credit') cur.collectedCashSatang += it.amountSatang;
    } else {
      cur.expenseSatang += it.amountSatang;
    }
    deltaByDate.set(it.dateKey, cur);
  }

  const createdIds: string[] = [];
  const refs = normalized.map(() => {
    const r = doc(collection(db, 'financialTransactions'));
    createdIds.push(r.id);
    return r;
  });

  try {
    await runTransaction(db, async (tx) => {
      normalized.forEach((it, idx) => {
        tx.set(refs[idx], {
          txType: it.txType,
          category: it.category,
          title: it.title,
          amountSatang: it.amountSatang,
          paymentMethod: it.paymentMethod,
          dateKey: it.dateKey,
          monthKey: it.monthKey,
          yearKey: it.yearKey,
          note: it.note,
          status: 'active',
          storeId: DEFAULT_STORE_ID,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          schemaVersion: 1,
        });
      });

      for (const [dKey, delta] of deltaByDate.entries()) {
        applySummaryDeltaTx(tx, dKey, DEFAULT_STORE_ID, delta);
      }
    });

    return createdIds;
  } catch (err) {
    if (err instanceof Error && (err.message.includes('งวดบัญชี') || err.message.includes('กรุณา') || err.message.includes('ต้องมากกว่า'))) {
      throw err;
    }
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
