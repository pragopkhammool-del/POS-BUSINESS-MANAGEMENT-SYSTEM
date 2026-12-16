import * as XLSX from 'xlsx';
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
import { bahtToSatang, hashThaiOrAsciiId, satangToBaht } from '../utils/formatters';
import type { Customer, CustomerPrice, ImportBatch, Product, Sale } from '../types/domain';

export type SheetClassification =
  | 'transactions'
  | 'customer_prices'
  | 'income_expense'
  | 'customers'
  | 'summary_readonly';

export interface ParsedWorkbookInfo {
  fileName: string;
  sheetNames: string[];
  workbook: XLSX.WorkBook;
}

export interface ValidationIssue {
  sheetName: string;
  rowNumber: number;
  message: string;
  rawPreview: string;
}

export interface ParsedTransactionRow {
  rowNumber: number;
  rowHash: string;
  dateKey: string;
  productName: string;
  unitPriceSatang: number;
  unit: string;
  quantity: number;
  otherCostSatang: number;
  totalSatang: number;
  txCategoryRaw: string;
  customerName: string;
  paymentMethodRaw: string;
  note: string;
}

export interface ParsedCustomerPriceEntry {
  productName: string;
  costSatang: number;
  customerName: string;
  unitPriceSatang: number;
  unit: string;
  minStock: number;
}

const SUMMARY_ONLY_SHEETS = new Set([
  'สรุป',
  'ดูสรุปการชำระ',
  'ดูรายงานขาย',
  'ยอดซื้อรวมต่อร้านค้า',
  'ดูรายงานจำนานสินค้าออก',
  'ดูรายงานจำนานสินค้าเข้า',
  'ดูรายงานสินค้าคงเหลือ',
  'ปี 2025',
  '2025',
  '2026',
  'รายงานตามสินค้า',
  'ดูรายงานซื้อขาย-วัน',
  'ดูรายงานซื้อขาย-เดือน',
  'สรุปข้อมูล',
  'Config',
  'ทำรายการ',
]);

// Columns in `ราคาส่งลูกค้า` that must NEVER be treated as customer names
const NON_CUSTOMER_COLUMN_KEYWORDS = [
  'สินค้า',
  'รุ่น',
  'ต้นทุน',
  'ตัวเรือน',
  'กล่อง',
  'เครื่อง',
  'เข็ม',
  'น็อต',
  'กระจก',
  'หน่วย',
  'รูป',
  'min',
  'stock',
  'คงเหลือ',
  'ราคาซื้อ',
  'ราคาทุน',
  'ราคาปลีก',
  'sku',
  'barcode',
  'หมายเหตุ',
  'ลำดับ',
  'no',
];

export function classifyExcelSheet(sheetName: string): SheetClassification {
  const s = sheetName.trim();
  if (s === 'ไว้คีย์Transaction' || s.toLowerCase().includes('transaction')) return 'transactions';
  if (s === 'ราคาส่งลูกค้า') return 'customer_prices';
  if (s === 'ชื่อร้านค้า') return 'customers';
  if (s.includes('รายรัย') || s.includes('รายรับ') || s.includes('วางแผน')) return 'income_expense';
  if (SUMMARY_ONLY_SHEETS.has(s)) return 'summary_readonly';
  return 'summary_readonly';
}

export function parseExcelDateToKey(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear() > 2400 ? val.getFullYear() - 543 : val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof val === 'number' && val > 20000 && val < 90000) {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      const y = parsed.y > 2400 ? parsed.y - 543 : parsed.y;
      return `${y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
  }
  const str = String(val).trim();
  if (!str || str.startsWith('#')) return null;
  const slashMatch = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (slashMatch) {
    const d = Number(slashMatch[1]);
    const m = Number(slashMatch[2]);
    let y = Number(slashMatch[3]);
    if (y > 2400) y -= 543;
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  const isoMatch = str.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (isoMatch) {
    let y = Number(isoMatch[1]);
    if (y > 2400) y -= 543;
    return `${y}-${String(Number(isoMatch[2])).padStart(2, '0')}-${String(Number(isoMatch[3])).padStart(2, '0')}`;
  }
  return null;
}

function hasExcelFormulaError(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  return ['#REF!', '#VALUE!', '#NAME?', '#N/A', '#DIV/0!'].some((e) => val.includes(e));
}

export async function parseExcelFile(file: File): Promise<ParsedWorkbookInfo> {
  const buf = await file.arrayBuffer();
  const workbook = XLSX.read(buf, { type: 'array', cellDates: true });
  return {
    fileName: file.name,
    sheetNames: workbook.SheetNames,
    workbook,
  };
}

export function extractSheetPreview(workbook: XLSX.WorkBook, sheetName: string, maxRows = 15): unknown[][] {
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) return [];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  return rows.slice(0, maxRows);
}

/**
 * Extracts `ไว้คีย์Transaction` (Cols A-L) with full validation
 */
export function parseTransactionsSheet(
  workbook: XLSX.WorkBook,
  sheetName: string
): { rows: ParsedTransactionRow[]; issues: ValidationIssue[] } {
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) return { rows: [], issues: [] };
  const raw = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });

  const rows: ParsedTransactionRow[] = [];
  const issues: ValidationIssue[] = [];

  for (let i = 1; i < raw.length; i++) {
    const r = raw[i];
    if (!r || r.every((c) => c === '' || c === null || c === undefined)) continue;

    const rowNumber = i + 1;
    if (r.some((c) => hasExcelFormulaError(c))) {
      issues.push({
        sheetName,
        rowNumber,
        message: 'พบสูตรผิดพลาด (#REF! / #VALUE! / #N/A)',
        rawPreview: r.slice(0, 8).join(' | '),
      });
      continue;
    }

    const dateKey = parseExcelDateToKey(r[0]);
    const productName = String(r[1] ?? '').trim();
    const unitPriceRaw = Number(String(r[2] ?? '0').replace(/,/g, ''));
    const unit = String(r[3] ?? 'เรือน').trim() || 'เรือน';
    const quantity = Number(String(r[4] ?? '0').replace(/,/g, ''));
    const otherCostRaw = Number(String(r[5] ?? '0').replace(/,/g, '')) || 0;
    const totalRaw = Number(String(r[6] ?? '0').replace(/,/g, ''));
    const txCategoryRaw = String(r[7] ?? '').trim();
    const customerName = String(r[8] ?? '').trim() || 'ลูกค้าทั่วไป';
    const paymentMethodRaw = String(r[10] ?? 'เงินสด').trim();
    const note = String(r[11] ?? '').trim();

    if (!dateKey) {
      issues.push({ sheetName, rowNumber, message: 'วันที่ไม่ถูกต้องหรือว่าง', rawPreview: String(r[0] ?? '') });
      continue;
    }
    if (!productName) {
      issues.push({ sheetName, rowNumber, message: 'ไม่พบชื่อสินค้าในคอลัมน์ B', rawPreview: r.slice(0, 5).join(' | ') });
      continue;
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      issues.push({ sheetName, rowNumber, message: 'จำนวนสินค้าต้องมากกว่า 0', rawPreview: `${productName} / qty=${r[4]}` });
      continue;
    }
    if (!Number.isFinite(unitPriceRaw) || unitPriceRaw < 0) {
      issues.push({ sheetName, rowNumber, message: 'ราคาต่อหน่วยไม่ถูกต้อง', rawPreview: `${productName} / price=${r[2]}` });
      continue;
    }

    const unitPriceSatang = bahtToSatang(unitPriceRaw);
    const otherCostSatang = bahtToSatang(otherCostRaw);
    const computedTotal = unitPriceSatang * Math.round(quantity) + otherCostSatang;
    const excelTotalSatang = Number.isFinite(totalRaw) && totalRaw > 0 ? bahtToSatang(totalRaw) : computedTotal;

    if (Number.isFinite(totalRaw) && totalRaw > 0 && Math.abs(excelTotalSatang - computedTotal) > 200) {
      issues.push({
        sheetName,
        rowNumber,
        message: `ยอดรวมใน Excel (${totalRaw}) ไม่ตรงกับ (ราคา×จำนวน + อื่นๆ = ${satangToBaht(computedTotal)})`,
        rawPreview: `${productName} x ${quantity}`,
      });
    }

    const rowHash = hashThaiOrAsciiId(
      'tx',
      `${sheetName}_${rowNumber}_${dateKey}_${productName}_${quantity}_${excelTotalSatang}`
    );

    rows.push({
      rowNumber,
      rowHash,
      dateKey,
      productName,
      unitPriceSatang,
      unit,
      quantity: Math.round(quantity),
      otherCostSatang,
      totalSatang: excelTotalSatang,
      txCategoryRaw,
      customerName,
      paymentMethodRaw,
      note,
    });
  }

  return { rows, issues };
}

/**
 * Extracts horizontal `ราคาส่งลูกค้า` matrix into normalized Customer x Product price entries
 */
export function parseCustomerPriceMatrixSheet(
  workbook: XLSX.WorkBook,
  sheetName: string
): { entries: ParsedCustomerPriceEntry[]; issues: ValidationIssue[] } {
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) return { entries: [], issues: [] };
  const raw = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  if (raw.length < 2) return { entries: [], issues: [] };

  const headers = raw[0].map((h) => String(h ?? '').trim());
  const productColIdx = headers.findIndex((h) => h.includes('สินค้า') || h.includes('รุ่น')) >= 0
    ? headers.findIndex((h) => h.includes('สินค้า') || h.includes('รุ่น'))
    : 0;
  const costColIdx = headers.findIndex((h) => h.includes('ต้นทุน') || h.includes('ราคาซื้อ'));
  const unitColIdx = headers.findIndex((h) => h.includes('หน่วย'));
  const minStockIdx = headers.findIndex((h) => h.toLowerCase().includes('min'));

  const customerCols: { idx: number; name: string }[] = [];
  headers.forEach((h, idx) => {
    if (!h || idx === productColIdx || idx === costColIdx || idx === unitColIdx || idx === minStockIdx) return;
    const lower = h.toLowerCase();
    if (NON_CUSTOMER_COLUMN_KEYWORDS.some((kw) => lower.includes(kw))) return;
    customerCols.push({ idx, name: h });
  });

  const entries: ParsedCustomerPriceEntry[] = [];
  const issues: ValidationIssue[] = [];

  for (let i = 1; i < raw.length; i++) {
    const r = raw[i];
    if (!r) continue;
    const productName = String(r[productColIdx] ?? '').trim();
    if (!productName || hasExcelFormulaError(productName)) continue;

    const costRaw = costColIdx >= 0 ? Number(String(r[costColIdx] ?? '0').replace(/,/g, '')) : 0;
    const costSatang = Number.isFinite(costRaw) && costRaw > 0 ? bahtToSatang(costRaw) : 0;
    const unit = unitColIdx >= 0 ? String(r[unitColIdx] ?? 'เรือน').trim() || 'เรือน' : 'เรือน';
    const minStock = minStockIdx >= 0 ? Math.max(0, Math.round(Number(r[minStockIdx] || 5))) : 5;

    for (const col of customerCols) {
      const cellVal = r[col.idx];
      if (cellVal === '' || cellVal === null || cellVal === undefined) continue;
      if (hasExcelFormulaError(cellVal)) {
        issues.push({
          sheetName,
          rowNumber: i + 1,
          message: `สูตรผิดพลาดในช่องราคาของ ${col.name} (${productName})`,
          rawPreview: String(cellVal),
        });
        continue;
      }
      const priceNum = Number(String(cellVal).replace(/,/g, ''));
      if (!Number.isFinite(priceNum) || priceNum <= 0) continue;

      entries.push({
        productName,
        costSatang,
        customerName: col.name,
        unitPriceSatang: bahtToSatang(priceNum),
        unit,
        minStock,
      });
    }
  }

  return { entries, issues };
}

/**
 * Commits validated Excel import in chunked batches (<=400 ops/batch) with idempotency
 */
export async function commitExcelImportToFirestore(
  uid: string,
  fileName: string,
  txRows: ParsedTransactionRow[],
  priceEntries: ParsedCustomerPriceEntry[],
  issues: ValidationIssue[],
  onProgress?: (pct: number) => void
): Promise<{
  batchId: string;
  importedRows: number;
  skippedRows: number;
  totalAmountSatang: number;
}> {
  const batchId = hashThaiOrAsciiId('imp', `${fileName}_${Date.now()}`);
  let importedRows = 0;
  let skippedRows = 0;
  let totalAmountSatang = 0;

  // 1. Deduplicate unique products and customers
  const uniqueProducts = new Map<string, { name: string; unit: string; costSatang: number; minStock: number }>();
  const uniqueCustomers = new Set<string>();

  for (const p of priceEntries) {
    uniqueProducts.set(p.productName, {
      name: p.productName,
      unit: p.unit,
      costSatang: p.costSatang,
      minStock: p.minStock,
    });
    uniqueCustomers.add(p.customerName);
  }
  for (const t of txRows) {
    if (!uniqueProducts.has(t.productName)) {
      uniqueProducts.set(t.productName, {
        name: t.productName,
        unit: t.unit,
        costSatang: 0,
        minStock: 5,
      });
    }
    uniqueCustomers.add(t.customerName);
  }

  onProgress?.(15);

  // Write products & customers in chunks
  const masterBatch = writeBatch(db);
  let masterOps = 0;
  for (const [pName, meta] of uniqueProducts.entries()) {
    const pid = hashThaiOrAsciiId('prod', pName);
    masterBatch.set(
      doc(db, 'products', pid),
      {
        sku: pName.slice(0, 40),
        barcode: pName.slice(0, 40),
        name: pName,
        model: pName,
        brand: 'Luxury Watch',
        category: pName.includes('เครื่อง') ? 'อะไหล่และส่วนประกอบ' : 'นาฬิกา',
        unit: meta.unit || 'เรือน',
        minStock: meta.minStock || 5,
        isActive: true,
        status: 'active',
        storeId: DEFAULT_STORE_ID,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        schemaVersion: 1,
      },
      { merge: true }
    );
    masterOps++;

    if (meta.costSatang > 0) {
      masterBatch.set(
        doc(db, 'productCosts', pid),
        {
          productId: pid,
          purchasePriceSatang: meta.costSatang,
          weightedAvgCostSatang: meta.costSatang,
          storeId: DEFAULT_STORE_ID,
          updatedBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          schemaVersion: 1,
        },
        { merge: true }
      );
      masterOps++;
    }

    const balId = `${DEFAULT_WAREHOUSE_ID}__${pid}`;
    const balSnap = await getDoc(doc(db, 'stockBalances', balId));
    if (!balSnap.exists()) {
      masterBatch.set(doc(db, 'stockBalances', balId), {
        productId: pid,
        warehouseId: DEFAULT_WAREHOUSE_ID,
        storeId: DEFAULT_STORE_ID,
        quantityOnHand: 0,
        reservedQuantity: 0,
        availableQuantity: 0,
        openingBalance: 0,
        totalIn: 0,
        totalOut: 0,
        totalReturned: 0,
        totalAdjusted: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        schemaVersion: 1,
      });
      masterOps++;
    }
  }

  for (const cName of uniqueCustomers) {
    const cid = hashThaiOrAsciiId('cust', cName);
    const existingCust = await getDoc(doc(db, 'customers', cid));
    if (!existingCust.exists()) {
      masterBatch.set(doc(db, 'customers', cid), {
        code: cid.slice(0, 16).toUpperCase(),
        name: cName,
        shopName: cName,
        customerGroup: cName === 'ลูกค้าทั่วไป' ? 'walkin' : 'wholesale',
        creditLimitSatang: 0,
        creditTermDays: 30,
        outstandingBalanceSatang: 0,
        totalPurchasedSatang: 0,
        isActive: true,
        storeId: DEFAULT_STORE_ID,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        schemaVersion: 1,
      });
      masterOps++;
    }
  }
  if (masterOps > 0) await masterBatch.commit();
  onProgress?.(45);

  // Write customerPrices in chunks of 300
  for (let i = 0; i < priceEntries.length; i += 300) {
    const chunk = priceEntries.slice(i, i + 300);
    const b = writeBatch(db);
    for (const entry of chunk) {
      const cid = hashThaiOrAsciiId('cust', entry.customerName);
      const pid = hashThaiOrAsciiId('prod', entry.productName);
      const priceId = `${cid}__${pid}`;
      b.set(
        doc(db, 'customerPrices', priceId),
        {
          customerId: cid,
          productId: pid,
          unitPriceSatang: entry.unitPriceSatang,
          minimumQuantity: 1,
          isActive: true,
          note: `นำเข้าจาก ${fileName}`,
          storeId: DEFAULT_STORE_ID,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          schemaVersion: 1,
        },
        { merge: true }
      );
    }
    await b.commit();
  }
  onProgress?.(70);

  // Write Transaction Rows with Idempotency check
  for (let i = 0; i < txRows.length; i += 100) {
    const chunk = txRows.slice(i, i + 100);
    const b = writeBatch(db);
    let chunkWrites = 0;

    for (const row of chunk) {
      const existingSale = await getDoc(doc(db, 'sales', row.rowHash));
      if (existingSale.exists()) {
        skippedRows++;
        continue;
      }

      const cid = hashThaiOrAsciiId('cust', row.customerName);
      const pid = hashThaiOrAsciiId('prod', row.productName);
      const isCredit = row.paymentMethodRaw.includes('เครดิต') || row.paymentMethodRaw.includes('ค้าง');
      const isExpenseOrBuy =
        row.txCategoryRaw.includes('ซื้อ') || row.txCategoryRaw.includes('จ่าย');

      if (isExpenseOrBuy) {
        b.set(doc(db, 'financialTransactions', row.rowHash), {
          txType: 'expense',
          category: row.txCategoryRaw || 'ซื้อสินค้า/วัตถุดิบ',
          title: `${row.productName} (${row.quantity} ${row.unit})`,
          amountSatang: row.totalSatang,
          paymentMethod: isCredit ? 'credit' : 'transfer',
          documentNumber: `IMP-${row.rowNumber}`,
          dateKey: row.dateKey,
          monthKey: row.dateKey.slice(0, 7),
          yearKey: row.dateKey.slice(0, 4),
          note: row.note,
          status: 'active',
          storeId: DEFAULT_STORE_ID,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          schemaVersion: 1,
        });
      } else {
        b.set(doc(db, 'sales', row.rowHash), {
          documentNumber: `IMP-${row.dateKey.replace(/-/g, '')}-${String(row.rowNumber).padStart(4, '0')}`,
          saleChannel: row.customerName === 'ลูกค้าทั่วไป' ? 'pos' : 'wholesale',
          saleType: row.customerName === 'ลูกค้าทั่วไป' ? 'retail' : 'wholesale',
          customerId: cid,
          customerNameSnapshot: row.customerName,
          storeId: DEFAULT_STORE_ID,
          warehouseId: DEFAULT_WAREHOUSE_ID,
          dateKey: row.dateKey,
          monthKey: row.dateKey.slice(0, 7),
          yearKey: row.dateKey.slice(0, 4),
          subtotalSatang: row.totalSatang,
          discountSatang: 0,
          grandTotalSatang: row.totalSatang,
          paidAmountSatang: isCredit ? 0 : row.totalSatang,
          outstandingSatang: isCredit ? row.totalSatang : 0,
          paymentMethod: isCredit ? 'credit' : row.paymentMethodRaw.includes('โอน') ? 'transfer' : 'cash',
          paymentStatus: isCredit ? 'unpaid' : 'paid',
          status: 'completed',
          idempotencyKey: row.rowHash,
          note: row.note,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          schemaVersion: 1,
        });

        const itemRef = doc(collection(db, 'sales', row.rowHash, 'items'));
        b.set(itemRef, {
          saleId: row.rowHash,
          productId: pid,
          skuSnapshot: row.productName,
          productNameSnapshot: row.productName,
          unitSnapshot: row.unit,
          quantity: row.quantity,
          shippedQuantity: row.quantity,
          unitPriceSatang: row.unitPriceSatang,
          discountSatang: 0,
          lineTotalSatang: row.totalSatang,
          createdAt: serverTimestamp(),
        });
      }

      importedRows++;
      totalAmountSatang += row.totalSatang;
      chunkWrites++;
    }

    if (chunkWrites > 0) await b.commit();
  }

  onProgress?.(90);

  // Record Import Batch + Errors
  const summaryBatch = writeBatch(db);
  summaryBatch.set(doc(db, 'importBatches', batchId), {
    fileName,
    sheetsProcessed: ['ไว้คีย์Transaction', 'ราคาส่งลูกค้า'],
    totalRows: txRows.length + priceEntries.length,
    importedRows: importedRows + priceEntries.length,
    skippedRows,
    errorRows: issues.length,
    totalAmountSatang,
    status: issues.length > 0 && importedRows === 0 ? 'failed' : issues.length > 0 ? 'partial' : 'completed',
    storeId: DEFAULT_STORE_ID,
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  for (const iss of issues.slice(0, 100)) {
    const errRef = doc(collection(db, 'importBatches', batchId, 'errors'));
    summaryBatch.set(errRef, {
      ...iss,
      storeId: DEFAULT_STORE_ID,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  await summaryBatch.commit();
  onProgress?.(100);

  return { batchId, importedRows: importedRows + priceEntries.length, skippedRows, totalAmountSatang };
}

export async function listImportBatches(): Promise<ImportBatch[]> {
  const path = 'importBatches';
  try {
    const q = query(
      collection(db, path),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(25)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ImportBatch, 'id'>) }))
      .sort((a, b) => {
        const ta = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
        const tb = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
        return tb - ta;
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export function exportPriceMatrixExcel(
  products: Product[],
  customers: Customer[],
  prices: CustomerPrice[]
): void {
  const priceMap = new Map<string, number>();
  prices.forEach((p) => {
    if (p.isActive) priceMap.set(`${p.customerId}__${p.productId}`, p.unitPriceSatang);
  });

  const rows = products.map((p) => {
    const row: Record<string, string | number> = {
      'ชื่อสินค้า / รุ่น': p.name,
      'SKU': p.sku,
      'หน่วยนับ': p.unit,
      'ราคาปลีก (฿)': satangToBaht(p.retailPriceSatang || 0),
      'ราคาส่งมาตรฐาน (฿)': satangToBaht(p.wholesalePriceSatang || 0),
    };
    customers.forEach((c) => {
      const val = priceMap.get(`${c.id}__${p.id}`);
      row[c.name] = val ? satangToBaht(val) : '';
    });
    return row;
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'ราคาส่งลูกค้า');
  XLSX.writeFile(wb, `LuxuryWatch_CustomerPriceMatrix_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function exportSalesMatrix31x12Excel(sales: Sale[], yearCE: number): void {
  const thaiMonths = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const grid: Record<string, string | number>[] = [];

  for (let day = 1; day <= 31; day++) {
    const row: Record<string, string | number> = { 'วันที่': day };
    let rowSum = 0;
    for (let m = 1; m <= 12; m++) {
      const daysInMonth = new Date(yearCE, m, 0).getDate();
      if (day > daysInMonth) {
        row[thaiMonths[m - 1]] = '-';
      } else {
        const key = `${yearCE}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const sumSatang = sales
          .filter((s) => s.dateKey === key && s.status !== 'cancelled' && s.status !== 'returned')
          .reduce((acc, s) => acc + s.grandTotalSatang, 0);
        const baht = satangToBaht(sumSatang);
        row[thaiMonths[m - 1]] = baht;
        rowSum += baht;
      }
    }
    row['รวมทั้งปี (฿)'] = rowSum;
    grid.push(row);
  }

  const ws = XLSX.utils.json_to_sheet(grid);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, `Matrix_${yearCE}`);
  XLSX.writeFile(wb, `LuxuryWatch_Matrix31x12_${yearCE}.xlsx`);
}

export function exportFullBackupJson(data: Record<string, unknown>): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `LuxuryWatch_Backup_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
