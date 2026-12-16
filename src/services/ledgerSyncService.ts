import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  writeBatch,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { DEFAULT_STORE_ID, DEFAULT_WAREHOUSE_ID } from '../contexts/AuthContext';
import {
  KEY_10_CUSTOMERS,
  type MonthlyLedger,
  type MonthlyLedgerCustomerStat,
  type MonthlyLedgerProductStat,
} from '../types/domain';
import { bahtToSatang, hashThaiOrAsciiId } from '../utils/formatters';

export const ATTACHED_SALES_TSV_URL = '/assets/aistudio/Paste_December_15__2026_-_4_44PM_4a005783';
export const LEDGER_IMPORT_BATCH_ID = 'ledger_2569_initial';

export interface ParsedLedgerLine {
  rowNo: number;
  dateKey: string;
  monthKey: string;
  yearKey: string;
  yearBE: number;
  month: number;
  productId: string;
  productName: string;
  unitPriceSatang: number;
  unit: string;
  quantity: number;
  otherCostSatang: number;
  lineTotalSatang: number;
  customerId: string;
  customerName: string;
  paymentMethod: 'cash' | 'credit';
  paymentLabel: string;
  note: string;
}

export interface GroupedLedgerBill {
  saleId: string;
  documentNumber: string;
  dateKey: string;
  monthKey: string;
  yearKey: string;
  customerId: string;
  customerName: string;
  saleChannel: 'pos' | 'wholesale';
  saleType: 'retail' | 'wholesale';
  paymentMethod: 'cash' | 'credit';
  grandTotalSatang: number;
  paidAmountSatang: number;
  outstandingSatang: number;
  note: string;
  items: ParsedLedgerLine[];
}

export interface ParsedLedgerDataset {
  lines: ParsedLedgerLine[];
  bills: GroupedLedgerBill[];
  monthlyLedgers: MonthlyLedger[];
  products: { productId: string; name: string; unit: string; totalSatang: number; totalUnits: number }[];
  customers: {
    customerId: string;
    name: string;
    totalSatang: number;
    cashSatang: number;
    creditSatang: number;
    billsCount: number;
    rowsCount: number;
    units: number;
    lastPurchaseDate: string;
    isKey10: boolean;
  }[];
  years: string[];
  totalSalesSatang: number;
  totalCashSatang: number;
  totalCreditSatang: number;
  totalUnits: number;
}

function parseCleanNumber(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.trim().replace(/,/g, '');
  if (!cleaned || cleaned === '–' || cleaned === '-') return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function parseDateDDMMYYYY(raw: string | undefined): {
  dateKey: string;
  monthKey: string;
  yearKey: string;
  yearBE: number;
  month: number;
} | null {
  if (!raw) return null;
  const m = raw.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  let yearCE = Number(m[3]);
  if (yearCE > 2400) yearCE -= 543;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const yearKey = String(yearCE);
  const monthKey = `${yearKey}-${String(month).padStart(2, '0')}`;
  const dateKey = `${monthKey}-${String(day).padStart(2, '0')}`;
  return {
    dateKey,
    monthKey,
    yearKey,
    yearBE: yearCE + 543,
    month,
  };
}

export function parseSalesLedgerTsv(tsvText: string): ParsedLedgerDataset {
  const rawLines = tsvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const lines: ParsedLedgerLine[] = [];

  const productUnitMap = new Map<string, string>();
  // First pass to learn default non-blank units per product
  for (let i = 1; i < rawLines.length; i++) {
    const cols = rawLines[i].split('\t');
    const prod = (cols[1] || '').trim();
    const unit = (cols[3] || '').trim();
    if (prod && unit && !productUnitMap.has(prod)) {
      productUnitMap.set(prod, unit);
    }
  }

  for (let i = 1; i < rawLines.length; i++) {
    const cols = rawLines[i].split('\t');
    const parsedDate = parseDateDDMMYYYY(cols[0]);
    const productName = (cols[1] || '').trim();
    if (!parsedDate || !productName) continue;

    const unitPriceBaht = parseCleanNumber(cols[2]);
    const unit = (cols[3] || '').trim() || productUnitMap.get(productName) || 'เรือน';
    const quantity = Math.max(0, Math.round(parseCleanNumber(cols[4])));
    const otherCostBaht = parseCleanNumber(cols[5]);
    const lineTotalBaht = parseCleanNumber(cols[6]);
    const customerName = (cols[8] || '').trim() || 'ขายหน้าร้าน';
    const paymentLabel = (cols[9] || '').trim() || 'เงินสด';
    const paymentMethod: 'cash' | 'credit' =
      paymentLabel.includes('เครดิต') || paymentLabel.includes('ค้าง') ? 'credit' : 'cash';
    const note = (cols[10] || '').trim();
    const rowNo = Number(cols[13]) || i + 1;

    lines.push({
      rowNo,
      dateKey: parsedDate.dateKey,
      monthKey: parsedDate.monthKey,
      yearKey: parsedDate.yearKey,
      yearBE: parsedDate.yearBE,
      month: parsedDate.month,
      productId: hashThaiOrAsciiId('prod', productName),
      productName,
      unitPriceSatang: bahtToSatang(unitPriceBaht),
      unit,
      quantity,
      otherCostSatang: bahtToSatang(otherCostBaht),
      lineTotalSatang: bahtToSatang(lineTotalBaht),
      customerId: hashThaiOrAsciiId('cust', customerName),
      customerName,
      paymentMethod,
      paymentLabel,
      note,
    });
  }

  // Group consecutive lines into logical bills
  const bills: GroupedLedgerBill[] = [];
  let currentBillLines: ParsedLedgerLine[] = [];
  let prevGroupKey = '';

  const flushBill = () => {
    if (currentBillLines.length === 0) return;
    const first = currentBillLines[0];
    const billIndex = bills.length + 1;
    const saleId = hashThaiOrAsciiId(
      'lbill',
      `${first.dateKey}_${first.customerName}_${first.paymentMethod}_${first.rowNo}`
    );
    const notes = currentBillLines.map((l) => l.note).filter(Boolean);
    const grandTotalSatang = currentBillLines.reduce((acc, l) => acc + l.lineTotalSatang, 0);
    const isCredit = first.paymentMethod === 'credit';
    const isWalkin = first.customerName === 'ขายหน้าร้าน';

    bills.push({
      saleId,
      documentNumber: `LDG-${first.dateKey.replace(/-/g, '')}-${String(billIndex).padStart(4, '0')}`,
      dateKey: first.dateKey,
      monthKey: first.monthKey,
      yearKey: first.yearKey,
      customerId: first.customerId,
      customerName: first.customerName,
      saleChannel: isWalkin ? 'pos' : 'wholesale',
      saleType: isWalkin ? 'retail' : 'wholesale',
      paymentMethod: first.paymentMethod,
      grandTotalSatang,
      paidAmountSatang: isCredit ? 0 : grandTotalSatang,
      outstandingSatang: isCredit ? grandTotalSatang : 0,
      note: notes.join(' | ').slice(0, 500),
      items: currentBillLines,
    });
    currentBillLines = [];
  };

  for (const line of lines) {
    const groupKey = `${line.dateKey}|${line.customerName}|${line.paymentMethod}`;
    if (currentBillLines.length > 0 && groupKey !== prevGroupKey) {
      flushBill();
    }
    currentBillLines.push(line);
    prevGroupKey = groupKey;
    if (line.note) {
      flushBill();
      prevGroupKey = '';
    }
  }
  flushBill();

  // Build monthlyLedgers (O(13) compact breakdown docs for Firebase)
  const monthMap = new Map<
    string,
    {
      monthKey: string;
      yearKey: string;
      yearBE: number;
      month: number;
      totalSalesSatang: number;
      cashSalesSatang: number;
      creditSalesSatang: number;
      billsCount: number;
      rowsCount: number;
      totalUnits: number;
      custMap: Map<string, MonthlyLedgerCustomerStat>;
      prodMap: Map<
        string,
        MonthlyLedgerProductStat & { buyerTotals: Map<string, number> }
      >;
    }
  >();

  for (const bill of bills) {
    let mBucket = monthMap.get(bill.monthKey);
    if (!mBucket) {
      const monthNum = Number(bill.monthKey.slice(5, 7));
      const yearNum = Number(bill.yearKey);
      mBucket = {
        monthKey: bill.monthKey,
        yearKey: bill.yearKey,
        yearBE: yearNum + 543,
        month: monthNum,
        totalSalesSatang: 0,
        cashSalesSatang: 0,
        creditSalesSatang: 0,
        billsCount: 0,
        rowsCount: 0,
        totalUnits: 0,
        custMap: new Map(),
        prodMap: new Map(),
      };
      monthMap.set(bill.monthKey, mBucket);
    }
    mBucket.billsCount += 1;

    let cStat = mBucket.custMap.get(bill.customerId);
    if (!cStat) {
      cStat = {
        customerId: bill.customerId,
        customerName: bill.customerName,
        totalSatang: 0,
        cashSatang: 0,
        creditSatang: 0,
        billsCount: 0,
        rowsCount: 0,
        units: 0,
      };
      mBucket.custMap.set(bill.customerId, cStat);
    }
    cStat.billsCount += 1;
  }

  const productMasterMap = new Map<
    string,
    { productId: string; name: string; unit: string; totalSatang: number; totalUnits: number }
  >();
  const customerMasterMap = new Map<
    string,
    {
      customerId: string;
      name: string;
      totalSatang: number;
      cashSatang: number;
      creditSatang: number;
      billsCount: number;
      rowsCount: number;
      units: number;
      lastPurchaseDate: string;
      isKey10: boolean;
    }
  >();

  const key10Set = new Set<string>(KEY_10_CUSTOMERS);

  for (const line of lines) {
    const mBucket = monthMap.get(line.monthKey)!;
    mBucket.totalSalesSatang += line.lineTotalSatang;
    if (line.paymentMethod === 'credit') {
      mBucket.creditSalesSatang += line.lineTotalSatang;
    } else {
      mBucket.cashSalesSatang += line.lineTotalSatang;
    }
    mBucket.rowsCount += 1;
    mBucket.totalUnits += line.quantity;

    const cStat = mBucket.custMap.get(line.customerId)!;
    cStat.totalSatang += line.lineTotalSatang;
    if (line.paymentMethod === 'credit') cStat.creditSatang += line.lineTotalSatang;
    else cStat.cashSatang += line.lineTotalSatang;
    cStat.rowsCount += 1;
    cStat.units += line.quantity;

    let pStat = mBucket.prodMap.get(line.productId);
    if (!pStat) {
      pStat = {
        productId: line.productId,
        productName: line.productName,
        unit: line.unit,
        units: 0,
        totalSatang: 0,
        rowsCount: 0,
        topCustomer: '',
        buyerTotals: new Map(),
      };
      mBucket.prodMap.set(line.productId, pStat);
    }
    pStat.units += line.quantity;
    pStat.totalSatang += line.lineTotalSatang;
    pStat.rowsCount += 1;
    pStat.buyerTotals.set(
      line.customerName,
      (pStat.buyerTotals.get(line.customerName) || 0) + line.lineTotalSatang
    );

    // Master product map
    let pm = productMasterMap.get(line.productId);
    if (!pm) {
      pm = { productId: line.productId, name: line.productName, unit: line.unit, totalSatang: 0, totalUnits: 0 };
      productMasterMap.set(line.productId, pm);
    }
    pm.totalSatang += line.lineTotalSatang;
    pm.totalUnits += line.quantity;

    // Master customer map
    let cm = customerMasterMap.get(line.customerId);
    if (!cm) {
      cm = {
        customerId: line.customerId,
        name: line.customerName,
        totalSatang: 0,
        cashSatang: 0,
        creditSatang: 0,
        billsCount: 0,
        rowsCount: 0,
        units: 0,
        lastPurchaseDate: line.dateKey,
        isKey10: key10Set.has(line.customerName),
      };
      customerMasterMap.set(line.customerId, cm);
    }
    cm.totalSatang += line.lineTotalSatang;
    if (line.paymentMethod === 'credit') cm.creditSatang += line.lineTotalSatang;
    else cm.cashSatang += line.lineTotalSatang;
    cm.rowsCount += 1;
    cm.units += line.quantity;
    if (line.dateKey > cm.lastPurchaseDate) cm.lastPurchaseDate = line.dateKey;
  }

  for (const bill of bills) {
    const cm = customerMasterMap.get(bill.customerId);
    if (cm) cm.billsCount += 1;
  }

  const monthlyLedgers: MonthlyLedger[] = Array.from(monthMap.values())
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
    .map((m) => ({
      id: m.monthKey,
      monthKey: m.monthKey,
      yearKey: m.yearKey,
      yearBE: m.yearBE,
      month: m.month,
      storeId: DEFAULT_STORE_ID,
      totalSalesSatang: m.totalSalesSatang,
      cashSalesSatang: m.cashSalesSatang,
      creditSalesSatang: m.creditSalesSatang,
      billsCount: m.billsCount,
      rowsCount: m.rowsCount,
      totalUnits: m.totalUnits,
      customerStats: Array.from(m.custMap.values()).sort((a, b) => b.totalSatang - a.totalSatang),
      productStats: Array.from(m.prodMap.values())
        .map((p) => {
          let bestBuyer = '';
          let bestVal = -1;
          for (const [bName, bVal] of p.buyerTotals.entries()) {
            if (bVal > bestVal) {
              bestVal = bVal;
              bestBuyer = bName;
            }
          }
          return {
            productId: p.productId,
            productName: p.productName,
            unit: p.unit,
            units: p.units,
            totalSatang: p.totalSatang,
            rowsCount: p.rowsCount,
            topCustomer: bestBuyer,
          };
        })
        .sort((a, b) => b.totalSatang - a.totalSatang),
      updatedBy: '',
      schemaVersion: 1,
    }));

  const years = Array.from(new Set(monthlyLedgers.map((m) => m.yearKey))).sort((a, b) => b.localeCompare(a));
  const totalSalesSatang = monthlyLedgers.reduce((s, m) => s + m.totalSalesSatang, 0);
  const totalCashSatang = monthlyLedgers.reduce((s, m) => s + m.cashSalesSatang, 0);
  const totalCreditSatang = monthlyLedgers.reduce((s, m) => s + m.creditSalesSatang, 0);
  const totalUnits = monthlyLedgers.reduce((s, m) => s + m.totalUnits, 0);

  return {
    lines,
    bills,
    monthlyLedgers,
    products: Array.from(productMasterMap.values()).sort((a, b) => b.totalSatang - a.totalSatang),
    customers: Array.from(customerMasterMap.values()).sort((a, b) => b.totalSatang - a.totalSatang),
    years,
    totalSalesSatang,
    totalCashSatang,
    totalCreditSatang,
    totalUnits,
  };
}

export async function fetchAndParseAttachedSalesLedger(): Promise<ParsedLedgerDataset> {
  const res = await fetch(ATTACHED_SALES_TSV_URL);
  if (!res.ok) {
    throw new Error(`ไม่สามารถโหลดไฟล์ข้อมูลรายการขายได้ (${res.status})`);
  }
  const text = await res.text();
  return parseSalesLedgerTsv(text);
}

export async function getLedgerSyncStatus(): Promise<{
  synced: boolean;
  importedRows: number;
  syncedAtText?: string;
}> {
  try {
    const snap = await getDoc(doc(db, 'importBatches', LEDGER_IMPORT_BATCH_ID));
    if (!snap.exists()) return { synced: false, importedRows: 0 };
    const data = snap.data();
    return {
      synced: data.status === 'completed',
      importedRows: Number(data.importedRows || 0),
    };
  } catch {
    return { synced: false, importedRows: 0 };
  }
}

export interface SyncLedgerProgress {
  pct: number;
  stage: string;
}

/**
 * Persists all 6,680 sales lines (grouped into ~1,809 bills + line items),
 * 25 products, 35 customers, 13 monthlyLedgers, and summaries into Firebase Firestore.
 * Completely idempotent via deterministic IDs.
 */
export async function syncSalesLedgerToFirestore(
  uid: string,
  dataset: ParsedLedgerDataset,
  onProgress?: (p: SyncLedgerProgress) => void
): Promise<{ billsWritten: number; itemsWritten: number; skippedBills: number }> {
  onProgress?.({ pct: 4, stage: 'กำลังตรวจสอบข้อมูลเดิมใน Firebase Firestore...' });

  try {
    const [existingProdsSnap, existingBalsSnap, existingCustsSnap, existingLedgersSnap, existingSalesSnap] =
      await Promise.all([
        getDocs(query(collection(db, 'products'), where('storeId', '==', DEFAULT_STORE_ID), limit(500))),
        getDocs(query(collection(db, 'stockBalances'), where('storeId', '==', DEFAULT_STORE_ID), limit(500))),
        getDocs(query(collection(db, 'customers'), where('storeId', '==', DEFAULT_STORE_ID), limit(500))),
        getDocs(query(collection(db, 'monthlyLedgers'), where('storeId', '==', DEFAULT_STORE_ID), limit(100))),
        getDocs(query(collection(db, 'sales'), where('storeId', '==', DEFAULT_STORE_ID), limit(3000))),
      ]);

    const existingProdIds = new Set(existingProdsSnap.docs.map((d) => d.id));
    const existingBalIds = new Set(existingBalsSnap.docs.map((d) => d.id));
    const existingCustIds = new Set(existingCustsSnap.docs.map((d) => d.id));
    const existingLedgerIds = new Set(existingLedgersSnap.docs.map((d) => d.id));
    const existingSaleIds = new Set(existingSalesSnap.docs.map((d) => d.id));

    // 1. Products, StockBalances & Customers
    onProgress?.({ pct: 12, stage: `กำลังบันทึกสินค้า ${dataset.products.length} รุ่น และลูกค้า ${dataset.customers.length} ราย...` });
    const masterBatch = writeBatch(db);
    let masterOps = 0;

    for (const p of dataset.products) {
      const prodRef = doc(db, 'products', p.productId);
      if (existingProdIds.has(p.productId)) {
        masterBatch.update(prodRef, {
          name: p.name,
          unit: p.unit,
          updatedAt: serverTimestamp(),
        });
      } else {
        masterBatch.set(prodRef, {
          sku: p.name.slice(0, 40),
          barcode: p.name.slice(0, 40),
          name: p.name,
          model: p.name,
          brand: 'Luxury Watch',
          category: p.name.includes('เครื่อง') || p.name.includes('ลูกตุ้ม') ? 'อะไหล่และส่วนประกอบ' : 'นาฬิกา',
          unit: p.unit || 'อัน',
          minStock: 5,
          isActive: true,
          status: 'active',
          storeId: DEFAULT_STORE_ID,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          schemaVersion: 1,
        });
      }
      masterOps++;

      const balId = `${DEFAULT_WAREHOUSE_ID}__${p.productId}`;
      if (!existingBalIds.has(balId)) {
        masterBatch.set(doc(db, 'stockBalances', balId), {
          productId: p.productId,
          warehouseId: DEFAULT_WAREHOUSE_ID,
          storeId: DEFAULT_STORE_ID,
          quantityOnHand: 25,
          reservedQuantity: 0,
          availableQuantity: 25,
          openingBalance: 25,
          totalIn: 25,
          totalOut: p.totalUnits,
          totalReturned: 0,
          totalAdjusted: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          schemaVersion: 1,
        });
        masterOps++;
      }
    }

    for (const c of dataset.customers) {
      const custRef = doc(db, 'customers', c.customerId);
      if (existingCustIds.has(c.customerId)) {
        masterBatch.update(custRef, {
          totalPurchasedSatang: c.totalSatang,
          outstandingBalanceSatang: c.creditSatang,
          lastPurchaseDate: c.lastPurchaseDate,
          updatedAt: serverTimestamp(),
        });
      } else {
        masterBatch.set(custRef, {
          code: c.customerId.slice(0, 16).toUpperCase(),
          name: c.name,
          shopName: c.name,
          customerGroup: c.name === 'ขายหน้าร้าน' ? 'walkin' : c.isKey10 ? 'vip' : 'wholesale',
          creditLimitSatang: 0,
          creditTermDays: 30,
          outstandingBalanceSatang: c.creditSatang,
          totalPurchasedSatang: c.totalSatang,
          lastPurchaseDate: c.lastPurchaseDate,
          isActive: true,
          storeId: DEFAULT_STORE_ID,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          schemaVersion: 1,
        });
      }
      masterOps++;
    }

    if (masterOps > 0) await masterBatch.commit();

    // 2. MonthlyLedgers + MonthlySummaries + YearlySummaries
    onProgress?.({ pct: 24, stage: `กำลังบันทึกสรุปรายเดือน ${dataset.monthlyLedgers.length} เดือนลง Firebase...` });
    const summaryBatch = writeBatch(db);
    const yearlyBuckets = new Map<
      string,
      {
        salesCount: number;
        grossSalesSatang: number;
        cashSalesSatang: number;
        creditSalesSatang: number;
        collectedCashSatang: number;
        unitsOut: number;
      }
    >();

    for (const m of dataset.monthlyLedgers) {
      const ledgerRef = doc(db, 'monthlyLedgers', m.monthKey);
      const ledgerPayload = {
        monthKey: m.monthKey,
        yearKey: m.yearKey,
        yearBE: m.yearBE,
        month: m.month,
        storeId: DEFAULT_STORE_ID,
        totalSalesSatang: m.totalSalesSatang,
        cashSalesSatang: m.cashSalesSatang,
        creditSalesSatang: m.creditSalesSatang,
        billsCount: m.billsCount,
        rowsCount: m.rowsCount,
        totalUnits: m.totalUnits,
        customerStats: m.customerStats,
        productStats: m.productStats,
        updatedBy: uid,
        updatedAt: serverTimestamp(),
        schemaVersion: 1,
      };

      if (existingLedgerIds.has(m.monthKey)) {
        summaryBatch.update(ledgerRef, ledgerPayload);
      } else {
        summaryBatch.set(ledgerRef, {
          ...ledgerPayload,
          createdAt: serverTimestamp(),
        });
      }

      summaryBatch.set(doc(db, 'monthlySummaries', m.monthKey), {
        periodKey: m.monthKey,
        storeId: DEFAULT_STORE_ID,
        salesCount: m.billsCount,
        grossSalesSatang: m.totalSalesSatang,
        cashSalesSatang: m.cashSalesSatang,
        creditSalesSatang: m.creditSalesSatang,
        collectedCashSatang: m.cashSalesSatang,
        unitsOut: m.totalUnits,
        updatedAt: serverTimestamp(),
      });

      const yb = yearlyBuckets.get(m.yearKey) || {
        salesCount: 0,
        grossSalesSatang: 0,
        cashSalesSatang: 0,
        creditSalesSatang: 0,
        collectedCashSatang: 0,
        unitsOut: 0,
      };
      yb.salesCount += m.billsCount;
      yb.grossSalesSatang += m.totalSalesSatang;
      yb.cashSalesSatang += m.cashSalesSatang;
      yb.creditSalesSatang += m.creditSalesSatang;
      yb.collectedCashSatang += m.cashSalesSatang;
      yb.unitsOut += m.totalUnits;
      yearlyBuckets.set(m.yearKey, yb);
    }

    for (const [yearKey, yb] of yearlyBuckets.entries()) {
      summaryBatch.set(doc(db, 'yearlySummaries', yearKey), {
        periodKey: yearKey,
        storeId: DEFAULT_STORE_ID,
        salesCount: yb.salesCount,
        grossSalesSatang: yb.grossSalesSatang,
        cashSalesSatang: yb.cashSalesSatang,
        creditSalesSatang: yb.creditSalesSatang,
        collectedCashSatang: yb.collectedCashSatang,
        unitsOut: yb.unitsOut,
        updatedAt: serverTimestamp(),
      });
    }
    await summaryBatch.commit();

    // 3. Grouped Bills (sales) + Line Items (sales/{saleId}/items/{itemId})
    const billsToWrite = dataset.bills.filter((b) => !existingSaleIds.has(b.saleId));
    const skippedBills = dataset.bills.length - billsToWrite.length;
    let billsWritten = 0;
    let itemsWritten = 0;

    let currentBatch = writeBatch(db);
    let opsInBatch = 0;

    for (let i = 0; i < billsToWrite.length; i++) {
      const bill = billsToWrite[i];
      const validItems = bill.items.filter((it) => it.quantity > 0);
      const neededOps = 1 + validItems.length;

      if (opsInBatch > 0 && opsInBatch + neededOps > 380) {
        await currentBatch.commit();
        currentBatch = writeBatch(db);
        opsInBatch = 0;
        const pct = Math.min(95, 30 + Math.round(((i + 1) / Math.max(1, billsToWrite.length)) * 65));
        onProgress?.({
          pct,
          stage: `กำลังบันทึกรายการขายลง Firestore (${billsWritten.toLocaleString('th-TH')} / ${billsToWrite.length.toLocaleString('th-TH')} บิล)...`,
        });
      }

      const saleRef = doc(db, 'sales', bill.saleId);
      currentBatch.set(saleRef, {
        documentNumber: bill.documentNumber,
        saleChannel: bill.saleChannel,
        saleType: bill.saleType,
        customerId: bill.customerId,
        customerNameSnapshot: bill.customerName,
        storeId: DEFAULT_STORE_ID,
        warehouseId: DEFAULT_WAREHOUSE_ID,
        dateKey: bill.dateKey,
        monthKey: bill.monthKey,
        yearKey: bill.yearKey,
        subtotalSatang: bill.grandTotalSatang,
        discountSatang: 0,
        grandTotalSatang: bill.grandTotalSatang,
        paidAmountSatang: bill.paidAmountSatang,
        outstandingSatang: bill.outstandingSatang,
        paymentMethod: bill.paymentMethod,
        paymentStatus: bill.outstandingSatang > 0 ? 'unpaid' : 'paid',
        status: 'completed',
        idempotencyKey: bill.saleId,
        note: bill.note,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        schemaVersion: 1,
      });
      opsInBatch += 1;
      billsWritten += 1;

      for (const item of validItems) {
        const itemId = hashThaiOrAsciiId('item', String(item.rowNo));
        const itemRef = doc(db, 'sales', bill.saleId, 'items', itemId);
        currentBatch.set(itemRef, {
          saleId: bill.saleId,
          productId: item.productId,
          skuSnapshot: item.productName,
          productNameSnapshot: item.productName,
          unitSnapshot: item.unit,
          quantity: item.quantity,
          shippedQuantity: item.quantity,
          unitPriceSatang: item.unitPriceSatang,
          discountSatang: 0,
          lineTotalSatang: item.lineTotalSatang,
          createdAt: serverTimestamp(),
        });
        opsInBatch += 1;
        itemsWritten += 1;
      }
    }

    if (opsInBatch > 0) {
      await currentBatch.commit();
    }

    // 4. Record import sentinel batch + audit log
    onProgress?.({ pct: 98, stage: 'กำลังสรุปบันทึก Batch และ Audit Log...' });
    const finalizeBatch = writeBatch(db);
    finalizeBatch.set(doc(db, 'importBatches', LEDGER_IMPORT_BATCH_ID), {
      fileName: 'Paste_December_15__2026_-_4_44PM_4a005783 (รายการขายจริง 2568-2569)',
      sheetsProcessed: ['รายการขาย', 'monthlyLedgers', 'customers', 'products'],
      totalRows: dataset.lines.length,
      importedRows: dataset.lines.length,
      skippedRows: skippedBills,
      errorRows: 0,
      totalAmountSatang: dataset.totalSalesSatang,
      status: 'completed',
      storeId: DEFAULT_STORE_ID,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    finalizeBatch.set(doc(collection(db, 'auditLogs')), {
      action: 'sync_annual_sales_ledger',
      entityType: 'importBatch',
      entityId: LEDGER_IMPORT_BATCH_ID,
      details: `บันทึกรายการขาย ${dataset.lines.length} รายการ (${dataset.bills.length} บิล) และสรุป ${dataset.monthlyLedgers.length} เดือนลง Firestore`,
      storeId: DEFAULT_STORE_ID,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await finalizeBatch.commit();

    onProgress?.({ pct: 100, stage: 'บันทึกรายการขายลงฐานข้อมูล Firebase เสร็จสมบูรณ์' });
    return { billsWritten, itemsWritten, skippedBills };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'sales');
  }
}
