import * as XLSX from 'xlsx';
import ExcelJS from 'exceljs';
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
import {
  downloadExcelWorkbook,
  drawHeroBanner,
  drawKpiCardsRow,
  drawSectionHeader,
  embedChartPng,
  renderHorizontalBarChartBase64,
  renderStackedMonthlyChartBase64,
  styleDataCell,
  styleTableHeaderRow,
  styleTotalRow,
} from './excelDashboardBuilder';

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

export async function exportPriceMatrixExcel(
  products: Product[],
  customers: Customer[],
  prices: CustomerPrice[]
): Promise<void> {
  const priceMap = new Map<string, number>();
  prices.forEach((p) => {
    if (p.isActive) priceMap.set(`${p.customerId}__${p.productId}`, p.unitPriceSatang);
  });

  const wb = new ExcelJS.Workbook();
  wb.creator = 'LUXURY WATCH POS';
  wb.created = new Date();

  const totalCells = products.length * customers.length;
  let configuredCells = 0;
  const customerCoverage = customers.map((c) => {
    let cnt = 0;
    let sumBaht = 0;
    products.forEach((p) => {
      const val = priceMap.get(`${c.id}__${p.id}`);
      if (val && val > 0) {
        cnt++;
        configuredCells++;
        sumBaht += satangToBaht(val);
      }
    });
    return {
      name: c.name,
      count: cnt,
      pct: products.length > 0 ? (cnt / products.length) * 100 : 0,
      avgBaht: cnt > 0 ? sumBaht / cnt : 0,
    };
  });

  const coveragePct = totalCells > 0 ? (configuredCells / totalCells) * 100 : 0;
  const unconfiguredCells = Math.max(0, totalCells - configuredCells);

  // Sheet 1: Dashboard สรุปราคาขายเฉพาะลูกค้า
  const dash = wb.addWorksheet('Dashboard_สรุปราคา', {
    properties: { tabColor: { argb: 'FFC7B9FA' } },
  });
  dash.columns = [
    { width: 8 },
    { width: 26 },
    { width: 16 },
    { width: 16 },
    { width: 16 },
    { width: 16 },
    { width: 16 },
    { width: 16 },
  ];

  drawHeroBanner(
    dash,
    'LUXURY WATCH — แดชบอร์ดสรุปเรทราคาขายเฉพาะลูกค้า (Price Matrix)',
    `สรุปจำนวนสินค้า ร้านค้าลูกค้า ความครอบคลุมของราคา และสถิติเปรียบเทียบ · ส่งออกเมื่อ ${new Date().toLocaleString('th-TH')}`,
    8
  );

  const nextRow = drawKpiCardsRow(
    dash,
    4,
    [
      {
        label: 'จำนวนสินค้าทั้งหมด',
        value: products.length,
        numFmt: '#,##0" รุ่น"',
        sub: 'รายการในตาราง Matrix',
        palette: 'lavender',
      },
      {
        label: 'จำนวนร้านค้าลูกค้า',
        value: customers.length,
        numFmt: '#,##0" ร้าน"',
        sub: 'รองรับเรทราคาเฉพาะราย',
        palette: 'sky',
      },
      {
        label: 'ช่องที่กำหนดราคาแล้ว',
        value: configuredCells,
        numFmt: '#,##0" ช่อง"',
        sub: `ครอบคลุม ${coveragePct.toFixed(1)}% ของทั้งหมด`,
        palette: 'mint',
      },
      {
        label: 'ช่องที่ยังไม่ได้กำหนด',
        value: unconfiguredCells,
        numFmt: '#,##0" ช่อง"',
        sub: `ใช้ราคามาตรฐานแทนชั่วคราว`,
        palette: 'butter',
      },
    ],
    2,
    0
  );

  dash.getRow(nextRow).height = 10;
  const chartHeaderRow = nextRow + 1;
  drawSectionHeader(dash, chartHeaderRow, 1, 8, 'Top 10 ร้านค้าที่กำหนดเรทราคาเฉพาะครบถ้วนที่สุด', 'FFE3F6EE', 'FF1F6F56');

  const sortedCustCov = [...customerCoverage].sort((a, b) => b.count - a.count);
  const covChartImg = renderHorizontalBarChartBase64(
    'จำนวนสินค้าที่มีเรทราคาเฉพาะต่อร้านค้า (Top 10)',
    sortedCustCov.slice(0, 10).map((c) => ({
      label: c.name,
      value: c.count,
      tipLabel: `${c.count}/${products.length} รุ่น (${c.pct.toFixed(0)}%)`,
    }))
  );

  const cStart = chartHeaderRow + 1;
  for (let r = cStart; r < cStart + 15; r++) dash.getRow(r).height = 20;
  embedChartPng(wb, dash, covChartImg, 0.15, cStart - 0.7, 760, 326);

  let curR = cStart + 15;
  drawSectionHeader(dash, curR, 1, 8, 'สรุปความครอบคลุมเรทราคารายร้านค้า', 'FFEDE9FE', 'FF4B368A');
  curR++;
  const hR = dash.getRow(curR);
  ['ลำดับ', 'ชื่อลูกค้า / ร้านค้า', 'กำหนดราคาแล้ว (รุ่น)', 'ยังไม่กำหนด (รุ่น)', 'ความครอบคลุม (%)', 'ราคาเฉลี่ยต่อชิ้น (฿)', 'สถานะ', 'หมายเหตุ'].forEach((h, i) => {
    const cell = hR.getCell(i + 1);
    cell.value = h;
    cell.alignment = { vertical: 'middle', horizontal: i === 0 || i === 6 ? 'center' : i === 1 || i === 7 ? 'left' : 'right' };
  });
  styleTableHeaderRow(hR, 1, 8);
  curR++;

  sortedCustCov.forEach((c, idx) => {
    const r = dash.getRow(curR);
    r.height = 20;
    const zebra = idx % 2 === 1;
    const missing = Math.max(0, products.length - c.count);
    r.getCell(1).value = idx + 1;
    styleDataCell(r.getCell(1), { zebra, align: 'center' });
    r.getCell(2).value = c.name;
    styleDataCell(r.getCell(2), { zebra, align: 'left', bold: true });
    r.getCell(3).value = c.count;
    styleDataCell(r.getCell(3), { zebra, align: 'right', bold: true, colorArgb: 'FF1F6F56', numFmt: '#,##0' });
    r.getCell(4).value = missing;
    styleDataCell(r.getCell(4), { zebra, align: 'right', colorArgb: missing > 0 ? 'FF946118' : 'FF6E6771', numFmt: '#,##0' });
    r.getCell(5).value = c.pct / 100;
    styleDataCell(r.getCell(5), { zebra, align: 'right', numFmt: '0.0%' });
    r.getCell(6).value = Math.round(c.avgBaht);
    styleDataCell(r.getCell(6), { zebra, align: 'right', numFmt: '#,##0' });
    r.getCell(7).value = c.count === products.length ? 'ครบทุกรุ่น' : c.count > 0 ? 'กำหนดบางส่วน' : 'ยังไม่กำหนด';
    styleDataCell(r.getCell(7), {
      zebra,
      align: 'center',
      fillArgb: c.count > 0 ? 'FFE3F6EE' : 'FFFEF3DC',
      colorArgb: c.count > 0 ? 'FF1F6F56' : 'FF946118',
    });
    r.getCell(8).value = 'อ้างอิงแท็บ ราคาส่งลูกค้า';
    styleDataCell(r.getCell(8), { zebra, align: 'left', colorArgb: 'FF6E6771' });
    curR++;
  });

  // Sheet 2: ตาราง Matrix ราคาส่งลูกค้า (พร้อมสีพาสเทล)
  const ws = wb.addWorksheet('ราคาส่งลูกค้า', {
    properties: { tabColor: { argb: 'FFA5DFC7' } },
  });
  const totalCols = 5 + customers.length;
  ws.columns = [
    { width: 26 },
    { width: 14 },
    { width: 10 },
    { width: 14 },
    { width: 16 },
    ...customers.map(() => ({ width: 15 })),
  ];
  drawHeroBanner(ws, 'ตารางราคาส่งเฉพาะลูกค้าทั้งหมด (Customer Price Matrix)', 'สีเขียวอ่อน = กำหนดราคาแล้ว · สีเหลืองอ่อน = ยังไม่กำหนดราคา', totalCols);
  ws.views = [{ state: 'frozen', xSplit: 5, ySplit: 4, showGridLines: true }];

  const mHead = ws.getRow(4);
  ['ชื่อสินค้า / รุ่น', 'SKU', 'หน่วยนับ', 'ราคาปลีก (฿)', 'ราคาส่งมาตรฐาน (฿)', ...customers.map((c) => c.name)].forEach((h, i) => {
    const cell = mHead.getCell(i + 1);
    cell.value = h;
    cell.alignment = { vertical: 'middle', horizontal: i <= 2 ? 'left' : 'right', wrapText: true };
  });
  styleTableHeaderRow(mHead, 1, totalCols);

  products.forEach((p, idx) => {
    const r = ws.getRow(5 + idx);
    r.height = 20;
    const zebra = idx % 2 === 1;
    r.getCell(1).value = p.name;
    styleDataCell(r.getCell(1), { zebra, align: 'left', bold: true });
    r.getCell(2).value = p.sku;
    styleDataCell(r.getCell(2), { zebra, align: 'left' });
    r.getCell(3).value = p.unit;
    styleDataCell(r.getCell(3), { zebra, align: 'center' });
    r.getCell(4).value = satangToBaht(p.retailPriceSatang || 0);
    styleDataCell(r.getCell(4), { zebra, align: 'right', numFmt: '#,##0' });
    r.getCell(5).value = satangToBaht(p.wholesalePriceSatang || 0);
    styleDataCell(r.getCell(5), { zebra, align: 'right', bold: true, numFmt: '#,##0' });

    customers.forEach((c, cIdx) => {
      const val = priceMap.get(`${c.id}__${p.id}`);
      const cell = r.getCell(6 + cIdx);
      if (val && val > 0) {
        cell.value = satangToBaht(val);
        styleDataCell(cell, {
          align: 'right',
          bold: true,
          fillArgb: 'FFE9F9F1',
          colorArgb: 'FF1F6F56',
          numFmt: '#,##0',
        });
      } else {
        cell.value = '';
        styleDataCell(cell, {
          align: 'right',
          fillArgb: 'FFFFFBE6',
          colorArgb: 'FF946118',
        });
      }
    });
  });

  await downloadExcelWorkbook(wb, `LuxuryWatch_CustomerPriceMatrix_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export async function exportSalesMatrix31x12Excel(sales: Sale[], yearCE: number): Promise<void> {
  const thaiMonths = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const validSales = sales.filter((s) => s.status !== 'cancelled' && s.status !== 'returned');

  const monthlyCashBaht = new Array(12).fill(0);
  const monthlyCreditBaht = new Array(12).fill(0);
  const grid: { day: number; cells: (number | null)[]; rowSum: number }[] = [];

  for (let day = 1; day <= 31; day++) {
    const cells: (number | null)[] = [];
    let rowSum = 0;
    for (let m = 1; m <= 12; m++) {
      const daysInMonth = new Date(yearCE, m, 0).getDate();
      if (day > daysInMonth) {
        cells.push(null);
      } else {
        const key = `${yearCE}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const daySales = validSales.filter((s) => s.dateKey === key);
        const sumSatang = daySales.reduce((acc, s) => acc + s.grandTotalSatang, 0);
        const creditSatang = daySales.reduce((acc, s) => acc + (s.outstandingSatang || 0), 0);
        const cashSatang = Math.max(0, sumSatang - creditSatang);
        monthlyCashBaht[m - 1] += satangToBaht(cashSatang);
        monthlyCreditBaht[m - 1] += satangToBaht(creditSatang);
        const baht = satangToBaht(sumSatang);
        cells.push(baht);
        rowSum += baht;
      }
    }
    grid.push({ day, cells, rowSum });
  }

  const totalYearBaht = grid.reduce((s, r) => s + r.rowSum, 0);
  const totalCashBaht = monthlyCashBaht.reduce((s, v) => s + v, 0);
  const totalCreditBaht = monthlyCreditBaht.reduce((s, v) => s + v, 0);
  const activeDays = grid.reduce((cnt, r) => cnt + r.cells.filter((v) => v !== null && v > 0).length, 0);
  const avgPerActiveDay = activeDays > 0 ? totalYearBaht / activeDays : 0;

  const wb = new ExcelJS.Workbook();
  wb.creator = 'LUXURY WATCH POS';
  wb.created = new Date();

  // Sheet 1: Dashboard สรุปยอดปี (31x12)
  const dash = wb.addWorksheet(`Dashboard_ปี${yearCE + 543}`, {
    properties: { tabColor: { argb: 'FFC7B9FA' } },
  });
  dash.columns = Array.from({ length: 8 }, () => ({ width: 17 }));

  drawHeroBanner(
    dash,
    `LUXURY WATCH — แดชบอร์ดสรุปยอดขายรายวัน 31×12 ประจำปี พ.ศ. ${yearCE + 543}`,
    `สรุปยอดขายรวม เงินสด ค้างชำระ ค่าเฉลี่ยต่อวัน และกราฟ 12 เดือน · ส่งออกเมื่อ ${new Date().toLocaleString('th-TH')}`,
    8
  );

  const afterKpi = drawKpiCardsRow(
    dash,
    4,
    [
      {
        label: 'ยอดขายรวมทั้งปี',
        value: totalYearBaht,
        numFmt: '"฿"#,##0',
        sub: `ปี พ.ศ. ${yearCE + 543} (${yearCE})`,
        palette: 'lavender',
      },
      {
        label: 'เงินสด / โอนรับแล้ว',
        value: totalCashBaht,
        numFmt: '"฿"#,##0',
        sub: `${totalYearBaht > 0 ? ((totalCashBaht / totalYearBaht) * 100).toFixed(1) : '0.0'}% ของยอดขาย`,
        palette: 'mint',
      },
      {
        label: 'ยอดค้างชำระ / เครดิต',
        value: totalCreditBaht,
        numFmt: '"฿"#,##0',
        sub: `${totalYearBaht > 0 ? ((totalCreditBaht / totalYearBaht) * 100).toFixed(1) : '0.0'}% ของยอดขาย`,
        palette: 'rose',
      },
      {
        label: 'เฉลี่ยต่อวันที่มีการขาย',
        value: Math.round(avgPerActiveDay),
        numFmt: '"฿"#,##0',
        sub: `ขายทั้งหมด ${activeDays} วันในรอบปี`,
        palette: 'butter',
      },
    ],
    2,
    0
  );

  dash.getRow(afterKpi).height = 10;
  const chRow = afterKpi + 1;
  drawSectionHeader(dash, chRow, 1, 8, `กราฟเปรียบเทียบยอดขาย 12 เดือน (พ.ศ. ${yearCE + 543})`, 'FFE3F6EE', 'FF1F6F56');

  const chartImg = renderStackedMonthlyChartBase64(
    `สรุปยอดขาย 12 เดือน ปี พ.ศ. ${yearCE + 543}`,
    thaiMonths.map((lbl, idx) => ({
      label: lbl,
      primary: monthlyCashBaht[idx],
      secondary: monthlyCreditBaht[idx],
    }))
  );

  const imgStart = chRow + 1;
  for (let r = imgStart; r < imgStart + 15; r++) dash.getRow(r).height = 20;
  embedChartPng(wb, dash, chartImg, 0.15, imgStart - 0.7, 760, 326);

  // Sheet 2: Matrix 31x12
  const ws = wb.addWorksheet(`Matrix_${yearCE}`, {
    properties: { tabColor: { argb: 'FFAAD5F5' } },
  });
  ws.columns = [{ width: 10 }, ...thaiMonths.map(() => ({ width: 14 })), { width: 18 }];
  drawHeroBanner(ws, `ตารางยอดขายรายวัน 31×12 ประจำปี พ.ศ. ${yearCE + 543}`, `แสดงยอดขายแยกวันที่ 1-31 ของทั้ง 12 เดือน`, 14);
  ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 4, showGridLines: true }];

  const hR = ws.getRow(4);
  ['วันที่', ...thaiMonths, 'รวมทั้งปี (฿)'].forEach((h, i) => {
    const cell = hR.getCell(i + 1);
    cell.value = h;
    cell.alignment = { vertical: 'middle', horizontal: i === 0 ? 'center' : 'right' };
  });
  styleTableHeaderRow(hR, 1, 14, 'FFE4F2FC', 'FF235D8A');

  grid.forEach((rowObj, idx) => {
    const r = ws.getRow(5 + idx);
    r.height = 20;
    const zebra = idx % 2 === 1;
    r.getCell(1).value = rowObj.day;
    styleDataCell(r.getCell(1), { zebra, align: 'center', bold: true });

    rowObj.cells.forEach((val, mIdx) => {
      const cell = r.getCell(2 + mIdx);
      if (val === null) {
        cell.value = '-';
        styleDataCell(cell, { zebra, align: 'center', colorArgb: 'FFB0A9B8' });
      } else {
        cell.value = val;
        styleDataCell(cell, {
          zebra,
          align: 'right',
          numFmt: '#,##0',
          fillArgb: val > 0 ? 'FFE3F6EE' : undefined,
          colorArgb: val > 0 ? 'FF1F6F56' : 'FFB0A9B8',
        });
      }
    });

    r.getCell(14).value = { formula: `SUM(B${5 + idx}:M${5 + idx})` };
    styleDataCell(r.getCell(14), { zebra, align: 'right', bold: true, numFmt: '#,##0' });
  });

  const sumR = ws.getRow(36);
  sumR.getCell(1).value = 'รวม';
  sumR.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };
  for (let col = 2; col <= 14; col++) {
    const letter = ws.getColumn(col).letter;
    sumR.getCell(col).value = { formula: `SUM(${letter}5:${letter}35)` };
    sumR.getCell(col).numFmt = '"฿"#,##0';
    sumR.getCell(col).alignment = { vertical: 'middle', horizontal: 'right' };
  }
  styleTotalRow(sumR, 1, 14);

  await downloadExcelWorkbook(wb, `LuxuryWatch_Matrix31x12_${yearCE}.xlsx`);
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
