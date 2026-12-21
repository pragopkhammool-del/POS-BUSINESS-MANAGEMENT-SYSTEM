import ExcelJS from 'exceljs';
import { KEY_10_CUSTOMERS, type MonthlyLedger, type Sale } from '../types/domain';
import { satangToBaht } from '../utils/formatters';
import {
  fetchAndParseAttachedSalesLedger,
  type GroupedLedgerBill,
  type ParsedLedgerLine,
} from './ledgerSyncService';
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

export const THAI_MONTHS_SHORT = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
];

export const THAI_MONTHS_FULL = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
];

export interface CustomerAnnualSummaryRow {
  customerId: string;
  customerName: string;
  isKey10: boolean;
  keyOrder: number;
  monthlySatang: number[]; // 12 months [0..11]
  totalSatang: number;
  cashSatang: number;
  creditSatang: number;
  billsCount: number;
  rowsCount: number;
  units: number;
  sharePct: number;
}

export interface ProductAnnualSummaryRow {
  rank: number;
  productId: string;
  productName: string;
  unit: string;
  units: number;
  totalSatang: number;
  rowsCount: number;
  avgPriceSatang: number;
  sharePct: number;
  topCustomer: string;
}

export interface AggregatedPeriodView {
  totalSalesSatang: number;
  cashSalesSatang: number;
  creditSalesSatang: number;
  billsCount: number;
  rowsCount: number;
  totalUnits: number;
  activeCustomersCount: number;
  monthlyRows: {
    month: number;
    label: string;
    fullLabel: string;
    totalSatang: number;
    cashSatang: number;
    creditSatang: number;
    billsCount: number;
    units: number;
    sharePct: number;
  }[];
  customerRows: CustomerAnnualSummaryRow[];
  top10Products: ProductAnnualSummaryRow[];
  allProducts: ProductAnnualSummaryRow[];
}

export function aggregateLedgersForPeriod(
  ledgers: MonthlyLedger[],
  yearKey: string, // 'all' | '2026' | '2025'
  monthFilter: number | 'all' // 'all' | 1..12
): AggregatedPeriodView {
  const yearFiltered =
    yearKey === 'all' ? ledgers : ledgers.filter((l) => l.yearKey === yearKey);
  const periodFiltered =
    monthFilter === 'all'
      ? yearFiltered
      : yearFiltered.filter((l) => l.month === monthFilter);

  const totalSalesSatang = periodFiltered.reduce((s, l) => s + l.totalSalesSatang, 0);
  const cashSalesSatang = periodFiltered.reduce((s, l) => s + l.cashSalesSatang, 0);
  const creditSalesSatang = periodFiltered.reduce((s, l) => s + l.creditSalesSatang, 0);
  const billsCount = periodFiltered.reduce((s, l) => s + l.billsCount, 0);
  const rowsCount = periodFiltered.reduce((s, l) => s + l.rowsCount, 0);
  const totalUnits = periodFiltered.reduce((s, l) => s + l.totalUnits, 0);

  // 12-month bars (always show full 12-month context for selected year)
  const yearTotalForShare = Math.max(
    1,
    yearFiltered.reduce((s, l) => s + l.totalSalesSatang, 0)
  );
  const monthlyRows = Array.from({ length: 12 }, (_, idx) => {
    const m = idx + 1;
    const matches = yearFiltered.filter((l) => l.month === m);
    const mTotal = matches.reduce((s, l) => s + l.totalSalesSatang, 0);
    const mCash = matches.reduce((s, l) => s + l.cashSalesSatang, 0);
    const mCredit = matches.reduce((s, l) => s + l.creditSalesSatang, 0);
    const mBills = matches.reduce((s, l) => s + l.billsCount, 0);
    const mUnits = matches.reduce((s, l) => s + l.totalUnits, 0);
    return {
      month: m,
      label: THAI_MONTHS_SHORT[idx],
      fullLabel: THAI_MONTHS_FULL[idx],
      totalSatang: mTotal,
      cashSatang: mCash,
      creditSatang: mCredit,
      billsCount: mBills,
      units: mUnits,
      sharePct: (mTotal / yearTotalForShare) * 100,
    };
  });

  // Customer monthly matrix (from yearFiltered for monthly columns, while totals reflect monthFilter!)
  const key10Index = new Map<string, number>();
  KEY_10_CUSTOMERS.forEach((name, idx) => key10Index.set(name, idx));

  const custMap = new Map<string, CustomerAnnualSummaryRow>();

  // Pre-seed the 10 key customers so they always appear clearly even if 0 in a single month
  KEY_10_CUSTOMERS.forEach((name, idx) => {
    custMap.set(name, {
      customerId: `key10_${idx}`,
      customerName: name,
      isKey10: true,
      keyOrder: idx,
      monthlySatang: new Array(12).fill(0),
      totalSatang: 0,
      cashSatang: 0,
      creditSatang: 0,
      billsCount: 0,
      rowsCount: 0,
      units: 0,
      sharePct: 0,
    });
  });

  for (const l of yearFiltered) {
    const mIdx = Math.max(0, Math.min(11, l.month - 1));
    const matchesPeriod = monthFilter === 'all' || l.month === monthFilter;
    for (const c of l.customerStats) {
      let row = custMap.get(c.customerName);
      if (!row) {
        const kIdx = key10Index.get(c.customerName);
        row = {
          customerId: c.customerId,
          customerName: c.customerName,
          isKey10: kIdx !== undefined,
          keyOrder: kIdx !== undefined ? kIdx : 999,
          monthlySatang: new Array(12).fill(0),
          totalSatang: 0,
          cashSatang: 0,
          creditSatang: 0,
          billsCount: 0,
          rowsCount: 0,
          units: 0,
          sharePct: 0,
        };
        custMap.set(c.customerName, row);
      } else if (c.customerId && row.customerId.startsWith('key10_')) {
        row.customerId = c.customerId;
      }

      row.monthlySatang[mIdx] += c.totalSatang;
      if (matchesPeriod) {
        row.totalSatang += c.totalSatang;
        row.cashSatang += c.cashSatang;
        row.creditSatang += c.creditSatang;
        row.billsCount += c.billsCount;
        row.rowsCount += c.rowsCount;
        row.units += c.units;
      }
    }
  }

  const periodDenom = Math.max(1, totalSalesSatang);
  const customerRows = Array.from(custMap.values())
    .map((c) => ({
      ...c,
      sharePct: (c.totalSatang / periodDenom) * 100,
    }))
    .sort((a, b) => b.totalSatang - a.totalSatang || a.keyOrder - b.keyOrder);

  const activeCustomersCount = customerRows.filter((c) => c.totalSatang > 0 || c.billsCount > 0).length;

  // Products aggregation for selected period
  const prodMap = new Map<
    string,
    {
      productId: string;
      productName: string;
      unit: string;
      units: number;
      totalSatang: number;
      rowsCount: number;
      buyerAmounts: Map<string, number>;
    }
  >();

  for (const l of periodFiltered) {
    for (const p of l.productStats) {
      let existing = prodMap.get(p.productName);
      if (!existing) {
        existing = {
          productId: p.productId,
          productName: p.productName,
          unit: p.unit,
          units: 0,
          totalSatang: 0,
          rowsCount: 0,
          buyerAmounts: new Map(),
        };
        prodMap.set(p.productName, existing);
      }
      existing.units += p.units;
      existing.totalSatang += p.totalSatang;
      existing.rowsCount += p.rowsCount;
      if (p.topCustomer) {
        existing.buyerAmounts.set(
          p.topCustomer,
          (existing.buyerAmounts.get(p.topCustomer) || 0) + p.totalSatang
        );
      }
    }
  }

  const allProducts: ProductAnnualSummaryRow[] = Array.from(prodMap.values())
    .sort((a, b) => b.totalSatang - a.totalSatang || b.units - a.units)
    .map((p, idx) => {
      let topCustomer = '—';
      let bestVal = -1;
      for (const [bName, bVal] of p.buyerAmounts.entries()) {
        if (bVal > bestVal) {
          bestVal = bVal;
          topCustomer = bName;
        }
      }
      return {
        rank: idx + 1,
        productId: p.productId,
        productName: p.productName,
        unit: p.unit,
        units: p.units,
        totalSatang: p.totalSatang,
        rowsCount: p.rowsCount,
        avgPriceSatang: p.units > 0 ? Math.round(p.totalSatang / p.units) : 0,
        sharePct: (p.totalSatang / periodDenom) * 100,
        topCustomer,
      };
    });

  return {
    totalSalesSatang,
    cashSalesSatang,
    creditSalesSatang,
    billsCount,
    rowsCount,
    totalUnits,
    activeCustomersCount,
    monthlyRows,
    customerRows,
    top10Products: allProducts.slice(0, 10),
    allProducts,
  };
}

export interface AnnualExcelExportOptions {
  sales?: Sale[];
  datasetLines?: ParsedLedgerLine[];
  datasetBills?: GroupedLedgerBill[];
}

export async function exportAnnualReportExcel(
  ledgers: MonthlyLedger[],
  yearKey: string,
  monthFilter: number | 'all',
  options?: AnnualExcelExportOptions
): Promise<void> {
  const view = aggregateLedgersForPeriod(ledgers, yearKey, monthFilter);
  const yearLabel = yearKey === 'all' ? 'ทุกปี' : `พ.ศ.${Number(yearKey) + 543}`;
  const periodLabel = monthFilter === 'all' ? 'ทั้งปี' : THAI_MONTHS_FULL[monthFilter - 1];
  const generatedAt = new Date().toLocaleString('th-TH');

  // Auto-load parsed dataset lines/bills if not provided so detailed sales tabs are always complete
  let rawLines = options?.datasetLines || [];
  let rawBills = options?.datasetBills || [];
  if (rawLines.length === 0 && rawBills.length === 0) {
    try {
      const parsed = await fetchAndParseAttachedSalesLedger();
      rawLines = parsed.lines;
      rawBills = parsed.bills;
    } catch {
      // Proceed gracefully with available Firestore sales
    }
  }

  const periodFilterMatch = (yKey: string, monthNum: number) =>
    (yearKey === 'all' || yKey === yearKey) && (monthFilter === 'all' || monthNum === monthFilter);

  const filteredLines = rawLines.filter((l) => periodFilterMatch(l.yearKey, l.month));

  // Merge Firestore live sales + attached ledger bills without duplication by documentNumber
  const billMap = new Map<
    string,
    {
      docNo: string;
      dateKey: string;
      month: number;
      customerName: string;
      channel: string;
      paymentMethod: string;
      subtotalBaht: number;
      adjustmentBaht: number;
      totalBaht: number;
      paidBaht: number;
      itemCount: number;
      note: string;
    }
  >();

  rawBills.forEach((b) => {
    const mNum = Number(b.monthKey.slice(5, 7));
    if (!periodFilterMatch(b.yearKey, mNum)) return;
    const totalB = satangToBaht(b.grandTotalSatang);
    const paidB = satangToBaht(b.paidAmountSatang);
    const itemsSub = satangToBaht(b.items.reduce((s, i) => s + i.quantity * i.unitPriceSatang, 0));
    billMap.set(b.documentNumber, {
      docNo: b.documentNumber,
      dateKey: b.dateKey,
      month: mNum,
      customerName: b.customerName,
      channel: b.saleChannel === 'wholesale' ? 'ขายส่ง' : 'หน้าร้าน POS',
      paymentMethod: b.paymentMethod === 'credit' ? 'เครดิต' : 'เงินสด',
      subtotalBaht: itemsSub,
      adjustmentBaht: Number((totalB - itemsSub).toFixed(2)),
      totalBaht: totalB,
      paidBaht: paidB,
      itemCount: b.items.reduce((s, i) => s + i.quantity, 0),
      note: b.note || '',
    });
  });

  (options?.sales || []).forEach((s) => {
    if (s.status === 'cancelled' || s.status === 'returned') return;
    const mNum = Number(s.monthKey.slice(5, 7));
    if (!periodFilterMatch(s.yearKey, mNum)) return;
    const totalB = satangToBaht(s.grandTotalSatang);
    const paidB = satangToBaht(s.paidAmountSatang);
    const subB = satangToBaht(s.subtotalSatang);
    const existing = billMap.get(s.documentNumber);
    billMap.set(s.documentNumber, {
      docNo: s.documentNumber,
      dateKey: s.dateKey,
      month: mNum,
      customerName: s.customerNameSnapshot,
      channel: s.saleChannel === 'wholesale' ? 'ขายส่ง' : s.saleChannel === 'online' ? 'ออนไลน์' : 'หน้าร้าน POS',
      paymentMethod: s.paymentMethod === 'credit' ? 'เครดิต' : s.paymentMethod === 'transfer' ? 'โอนเงิน' : s.paymentMethod === 'qr' ? 'QR' : 'เงินสด',
      subtotalBaht: subB,
      adjustmentBaht: Number((totalB - subB).toFixed(2)),
      totalBaht: totalB,
      paidBaht: paidB,
      itemCount: existing?.itemCount ?? 1,
      note: s.note || existing?.note || '',
    });
  });

  const compiledBills = Array.from(billMap.values()).sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.docNo.localeCompare(b.docNo));

  const wb = new ExcelJS.Workbook();
  wb.creator = 'LUXURY WATCH POS';
  wb.created = new Date();

  const totalBaht = satangToBaht(view.totalSalesSatang);
  const cashBaht = satangToBaht(view.cashSalesSatang);
  const creditBaht = satangToBaht(view.creditSalesSatang);
  const cashPct = totalBaht > 0 ? (cashBaht / totalBaht) * 100 : 0;
  const creditPct = totalBaht > 0 ? (creditBaht / totalBaht) * 100 : 0;

  // Target row on 'สรุปรายเดือน' (row 17 for full year, or rows 5..16 for specific month)
  const monthlyRefRow = monthFilter === 'all' ? 17 : 4 + monthFilter;
  const custLastRow = 4 + Math.max(1, view.customerRows.length);

  // =========================================================================
  // SHEET 1: DASHBOARD สรุปภาพรวม (Pastel Executive Dashboard + Formulas + Charts)
  // =========================================================================
  const dash = wb.addWorksheet('Dashboard_สรุปภาพรวม', {
    properties: { tabColor: { argb: 'FFC7B9FA' } },
  });

  dash.columns = [
    { width: 8 },
    { width: 24 },
    { width: 16 },
    { width: 16 },
    { width: 16 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 18 },
  ];

  drawHeroBanner(
    dash,
    `LUXURY WATCH — แดชบอร์ดสรุปยอดขาย รายงาน และรายการขาย (${yearLabel} · ${periodLabel})`,
    `เชื่อมสูตรอัตโนมัติกับชีตรายงานและรายการขายทั้งหมด (${compiledBills.length.toLocaleString('th-TH')} บิล · ${filteredLines.length.toLocaleString('th-TH')} รายการ) · ส่งออกเมื่อ ${generatedAt}`,
    10
  );

  const afterKpiRow = drawKpiCardsRow(
    dash,
    4,
    [
      {
        label: 'ยอดขายรวมสุทธิ',
        value: { formula: `'สรุปรายเดือน'!B${monthlyRefRow}`, result: totalBaht },
        numFmt: '"฿"#,##0',
        sub: `${view.billsCount.toLocaleString('th-TH')} บิล · ${view.totalUnits.toLocaleString('th-TH')} ชิ้น`,
        palette: 'lavender',
      },
      {
        label: 'ยอดเงินสดรับชำระแล้ว',
        value: { formula: `'สรุปรายเดือน'!C${monthlyRefRow}`, result: cashBaht },
        numFmt: '"฿"#,##0',
        sub: `คิดเป็น ${cashPct.toFixed(1)}% ของยอดขาย`,
        palette: 'mint',
      },
      {
        label: 'ยอดเครดิต / ค้างชำระ',
        value: { formula: `'สรุปรายเดือน'!D${monthlyRefRow}`, result: creditBaht },
        numFmt: '"฿"#,##0',
        sub: `คิดเป็น ${creditPct.toFixed(1)}% ของยอดขาย`,
        palette: 'rose',
      },
      {
        label: 'จำนวนสินค้าขายออก',
        value: { formula: `'สรุปรายเดือน'!F${monthlyRefRow}`, result: view.totalUnits },
        numFmt: '#,##0" ชิ้น"',
        sub: `จากสินค้าที่มีการซื้อ ${view.allProducts.length} รุ่น`,
        palette: 'butter',
      },
      {
        label: 'ลูกค้าที่มียอดซื้อ',
        value: { formula: `COUNTIF('ลูกค้าทั้งหมด'!P5:P${custLastRow},">0")`, result: view.activeCustomersCount },
        numFmt: '#,##0" ราย"',
        sub: `รวมลูกค้าสำคัญ 10 รายหลัก`,
        palette: 'sky',
      },
    ],
    2,
    0
  );

  dash.getRow(afterKpiRow).height = 10;

  // Embedded Charts Section
  const chartHeaderRow = afterKpiRow + 1;
  drawSectionHeader(dash, chartHeaderRow, 1, 5, 'กราฟยอดขายรายเดือน (เงินสด vs ค้างชำระ/เครดิต)', 'FFE3F6EE', 'FF1F6F56');
  drawSectionHeader(dash, chartHeaderRow, 6, 10, 'สินค้าขายดีที่สุด 10 อันดับแรก (Top 10)', 'FFFDE8EE', 'FFA63C60');

  const monthlyChartImg = renderStackedMonthlyChartBase64(
    `ยอดขายรายเดือน ${yearLabel} (เงินสด vs เครดิต)`,
    view.monthlyRows.map((m) => ({
      label: m.label,
      primary: satangToBaht(m.cashSatang),
      secondary: satangToBaht(m.creditSatang),
    }))
  );
  const top10ChartImg = renderHorizontalBarChartBase64(
    `Top 10 สินค้าขายดี (${periodLabel})`,
    view.top10Products.map((p) => ({
      label: p.productName,
      value: satangToBaht(p.totalSatang),
      tipLabel: `${p.units.toLocaleString('th-TH')} ${p.unit} · ฿${Math.round(satangToBaht(p.totalSatang)).toLocaleString('th-TH')}`,
    }))
  );

  const chartStartRow = chartHeaderRow + 1;
  for (let r = chartStartRow; r < chartStartRow + 15; r++) {
    dash.getRow(r).height = 20;
  }

  embedChartPng(wb, dash, monthlyChartImg, 0.1, chartStartRow - 0.7, 560, 240);
  embedChartPng(wb, dash, top10ChartImg, 5.1, chartStartRow - 0.7, 560, 240);

  // Executive Key 10 Customers Table right on Dashboard
  const key10Rows = view.customerRows
    .filter((c) => c.isKey10)
    .sort((a, b) => a.keyOrder - b.keyOrder);

  let curRow = chartStartRow + 15;
  drawSectionHeader(
    dash,
    curRow,
    1,
    10,
    `สรุปยอดซื้อ ลูกค้าคนสำคัญ 10 รายหลัก (${yearLabel} · ${periodLabel})`,
    'FFEDE9FE',
    'FF4B368A'
  );
  curRow++;

  const dashCustHeaders = [
    'ลำดับ',
    'ชื่อลูกค้า',
    'ยอดซื้อรวม (฿)',
    'เงินสด (฿)',
    'ค้างชำระ/เครดิต (฿)',
    'จำนวนบิล',
    'จำนวนชิ้น',
    'สัดส่วน',
    'สถานะเครดิต',
    'กลุ่มลูกค้า',
  ];
  const hRow = dash.getRow(curRow);
  dashCustHeaders.forEach((h, i) => {
    const cell = hRow.getCell(i + 1);
    cell.value = h;
    cell.alignment = { vertical: 'middle', horizontal: i === 0 ? 'center' : i === 1 || i >= 8 ? 'left' : 'right' };
  });
  styleTableHeaderRow(hRow, 1, 10);
  curRow++;

  const firstKey10DataRow = curRow;
  key10Rows.forEach((c, idx) => {
    const r = dash.getRow(curRow);
    r.height = 21;
    const zebra = idx % 2 === 1;
    const cTotal = satangToBaht(c.totalSatang);
    const cCash = satangToBaht(c.cashSatang);
    const cCredit = satangToBaht(c.creditSatang);

    r.getCell(1).value = idx + 1;
    styleDataCell(r.getCell(1), { zebra, align: 'center', bold: true, colorArgb: 'FF6B5A8E' });

    r.getCell(2).value = c.customerName;
    styleDataCell(r.getCell(2), { zebra, align: 'left', bold: true });

    r.getCell(3).value = { formula: `'ลูกค้าสำคัญ_10ราย'!P${5 + idx}`, result: cTotal };
    styleDataCell(r.getCell(3), { zebra, align: 'right', bold: true, numFmt: '#,##0' });

    r.getCell(4).value = { formula: `'ลูกค้าสำคัญ_10ราย'!Q${5 + idx}`, result: cCash };
    styleDataCell(r.getCell(4), { zebra, align: 'right', colorArgb: 'FF1F6F56', numFmt: '#,##0' });

    r.getCell(5).value = { formula: `'ลูกค้าสำคัญ_10ราย'!R${5 + idx}`, result: cCredit };
    styleDataCell(r.getCell(5), {
      zebra,
      align: 'right',
      colorArgb: cCredit > 0 ? 'FFA63C60' : 'FF6E6771',
      fillArgb: cCredit > 0 ? 'FFFFF1F4' : undefined,
      bold: cCredit > 0,
      numFmt: '#,##0',
    });

    r.getCell(6).value = { formula: `'ลูกค้าสำคัญ_10ราย'!S${5 + idx}`, result: c.billsCount };
    styleDataCell(r.getCell(6), { zebra, align: 'right', numFmt: '#,##0' });

    r.getCell(7).value = { formula: `'ลูกค้าสำคัญ_10ราย'!T${5 + idx}`, result: c.units };
    styleDataCell(r.getCell(7), { zebra, align: 'right', numFmt: '#,##0' });

    const key10SumRowRef = firstKey10DataRow + key10Rows.length;
    r.getCell(8).value = {
      formula: `IF($C$${key10SumRowRef}>0,C${curRow}/$C$${key10SumRowRef},0)`,
      result: c.sharePct / 100,
    };
    styleDataCell(r.getCell(8), { zebra, align: 'right', numFmt: '0.0%' });

    r.getCell(9).value = {
      formula: `IF(E${curRow}>0,"มียอดค้างชำระ",IF(C${curRow}>0,"ชำระครบแล้ว","ยังไม่มียอดช่วงนี้"))`,
      result: cCredit > 0 ? 'มียอดค้างชำระ' : cTotal > 0 ? 'ชำระครบแล้ว' : 'ยังไม่มียอดช่วงนี้',
    };
    styleDataCell(r.getCell(9), {
      zebra,
      align: 'center',
      colorArgb: cCredit > 0 ? 'FFA63C60' : cTotal > 0 ? 'FF1F6F56' : 'FF6E6771',
      fillArgb: cCredit > 0 ? 'FFFDE8EE' : cTotal > 0 ? 'FFE3F6EE' : undefined,
    });

    r.getCell(10).value = 'ลูกค้าสำคัญ 10 ราย';
    styleDataCell(r.getCell(10), { zebra, align: 'center', colorArgb: 'FF5A459E' });

    curRow++;
  });

  const lastKey10DataRow = curRow - 1;
  if (key10Rows.length > 0) {
    const tRow = dash.getRow(curRow);
    tRow.getCell(1).value = '';
    tRow.getCell(2).value = `รวมลูกค้าสำคัญ (${key10Rows.length} ราย)`;
    tRow.getCell(3).value = { formula: `SUM(C${firstKey10DataRow}:C${lastKey10DataRow})` };
    tRow.getCell(3).numFmt = '"฿"#,##0';
    tRow.getCell(4).value = { formula: `SUM(D${firstKey10DataRow}:D${lastKey10DataRow})` };
    tRow.getCell(4).numFmt = '"฿"#,##0';
    tRow.getCell(5).value = { formula: `SUM(E${firstKey10DataRow}:E${lastKey10DataRow})` };
    tRow.getCell(5).numFmt = '"฿"#,##0';
    tRow.getCell(6).value = { formula: `SUM(F${firstKey10DataRow}:F${lastKey10DataRow})` };
    tRow.getCell(6).numFmt = '#,##0';
    tRow.getCell(7).value = { formula: `SUM(G${firstKey10DataRow}:G${lastKey10DataRow})` };
    tRow.getCell(7).numFmt = '#,##0';
    tRow.getCell(8).value = { formula: `SUM(H${firstKey10DataRow}:H${lastKey10DataRow})` };
    tRow.getCell(8).numFmt = '0.0%';
    tRow.getCell(9).value = '';
    tRow.getCell(10).value = '';
    styleTotalRow(tRow, 1, 10);
    for (let c = 3; c <= 8; c++) {
      tRow.getCell(c).alignment = { vertical: 'middle', horizontal: 'right' };
    }
    curRow += 2;
  }

  // Monthly Quick Summary right below on Dashboard (Formula-linked to 'สรุปรายเดือน')
  drawSectionHeader(
    dash,
    curRow,
    1,
    10,
    `ตารางสรุปยอดขาย 12 เดือน (${yearLabel}) — เชื่อมสูตรจากชีต สรุปรายเดือน`,
    'FFE4F2FC',
    'FF235D8A'
  );
  curRow++;

  const mDashHeaders = [
    'เดือนที่',
    'ชื่อเดือน',
    'ยอดขายรวม (฿)',
    'ยอดเงินสด (฿)',
    'ยอดเครดิต (฿)',
    'จำนวนบิล',
    'จำนวนชิ้น',
    'สัดส่วนทั้งปี',
    'อัตราเก็บเงินสด',
    'หมายเหตุ',
  ];
  const mhRow = dash.getRow(curRow);
  mDashHeaders.forEach((h, i) => {
    const cell = mhRow.getCell(i + 1);
    cell.value = h;
    cell.alignment = { vertical: 'middle', horizontal: i === 0 ? 'center' : i === 1 || i === 9 ? 'left' : 'right' };
  });
  styleTableHeaderRow(mhRow, 1, 10, 'FFE4F2FC', 'FF235D8A');
  curRow++;

  const mFirst = curRow;
  const mSumDashRow = mFirst + view.monthlyRows.length;
  view.monthlyRows.forEach((m, idx) => {
    const r = dash.getRow(curRow);
    r.height = 20;
    const zebra = idx % 2 === 1;
    const tot = satangToBaht(m.totalSatang);
    const csh = satangToBaht(m.cashSatang);
    const crd = satangToBaht(m.creditSatang);
    const cashRatio = tot > 0 ? csh / tot : 0;
    const isSelected = monthFilter === m.month;
    const srcRow = 5 + idx;

    r.getCell(1).value = m.month;
    styleDataCell(r.getCell(1), { zebra, align: 'center', fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    r.getCell(2).value = { formula: `'สรุปรายเดือน'!A${srcRow}`, result: m.fullLabel };
    styleDataCell(r.getCell(2), { zebra, align: 'left', bold: isSelected || tot > 0, fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    r.getCell(3).value = { formula: `'สรุปรายเดือน'!B${srcRow}`, result: tot };
    styleDataCell(r.getCell(3), { zebra, align: 'right', bold: true, numFmt: '#,##0', fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    r.getCell(4).value = { formula: `'สรุปรายเดือน'!C${srcRow}`, result: csh };
    styleDataCell(r.getCell(4), { zebra, align: 'right', colorArgb: 'FF1F6F56', numFmt: '#,##0', fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    r.getCell(5).value = { formula: `'สรุปรายเดือน'!D${srcRow}`, result: crd };
    styleDataCell(r.getCell(5), { zebra, align: 'right', colorArgb: crd > 0 ? 'FFA63C60' : 'FF6E6771', numFmt: '#,##0', fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    r.getCell(6).value = { formula: `'สรุปรายเดือน'!E${srcRow}`, result: m.billsCount };
    styleDataCell(r.getCell(6), { zebra, align: 'right', numFmt: '#,##0', fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    r.getCell(7).value = { formula: `'สรุปรายเดือน'!F${srcRow}`, result: m.units };
    styleDataCell(r.getCell(7), { zebra, align: 'right', numFmt: '#,##0', fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    r.getCell(8).value = { formula: `IF($C$${mSumDashRow}>0,C${curRow}/$C$${mSumDashRow},0)`, result: m.sharePct / 100 };
    styleDataCell(r.getCell(8), { zebra, align: 'right', numFmt: '0.0%', fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    r.getCell(9).value = { formula: `IF(C${curRow}>0,D${curRow}/C${curRow},0)`, result: cashRatio };
    styleDataCell(r.getCell(9), { zebra, align: 'right', numFmt: '0.0%', fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    r.getCell(10).value = isSelected ? 'เดือนที่เลือกดูรายงาน' : tot > 0 ? 'มีรายการขาย' : '-';
    styleDataCell(r.getCell(10), { zebra, align: 'center', colorArgb: isSelected ? 'FF4B368A' : 'FF6E6771', fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    curRow++;
  });
  const mLast = curRow - 1;
  const mtRow = dash.getRow(curRow);
  mtRow.getCell(1).value = '';
  mtRow.getCell(2).value = `รวมทั้งปี (${yearLabel})`;
  mtRow.getCell(3).value = { formula: `SUM(C${mFirst}:C${mLast})`, result: satangToBaht(view.monthlyRows.reduce((s, x) => s + x.totalSatang, 0)) };
  mtRow.getCell(3).numFmt = '"฿"#,##0';
  mtRow.getCell(4).value = { formula: `SUM(D${mFirst}:D${mLast})`, result: satangToBaht(view.monthlyRows.reduce((s, x) => s + x.cashSatang, 0)) };
  mtRow.getCell(4).numFmt = '"฿"#,##0';
  mtRow.getCell(5).value = { formula: `SUM(E${mFirst}:E${mLast})`, result: satangToBaht(view.monthlyRows.reduce((s, x) => s + x.creditSatang, 0)) };
  mtRow.getCell(5).numFmt = '"฿"#,##0';
  mtRow.getCell(6).value = { formula: `SUM(F${mFirst}:F${mLast})`, result: view.monthlyRows.reduce((s, x) => s + x.billsCount, 0) };
  mtRow.getCell(6).numFmt = '#,##0';
  mtRow.getCell(7).value = { formula: `SUM(G${mFirst}:G${mLast})`, result: view.monthlyRows.reduce((s, x) => s + x.units, 0) };
  mtRow.getCell(7).numFmt = '#,##0';
  mtRow.getCell(8).value = { formula: `SUM(H${mFirst}:H${mLast})`, result: 1 };
  mtRow.getCell(8).numFmt = '0.0%';
  mtRow.getCell(9).value = { formula: `IF(C${curRow}>0,D${curRow}/C${curRow},0)` };
  mtRow.getCell(9).numFmt = '0.0%';
  mtRow.getCell(10).value = '';
  styleTotalRow(mtRow, 1, 10);
  for (let c = 3; c <= 9; c++) {
    mtRow.getCell(c).alignment = { vertical: 'middle', horizontal: 'right' };
  }

  // Top 10 Products Summary directly on Dashboard (Formula-linked to 'รายงานสินค้าทั้งหมด')
  if (view.top10Products.length > 0) {
    curRow += 2;
    drawSectionHeader(
      dash,
      curRow,
      1,
      10,
      `สินค้าขายดีที่สุด 10 อันดับแรก (${yearLabel} · ${periodLabel}) — เชื่อมสูตรจากชีต รายงานสินค้าทั้งหมด`,
      'FFFDE8EE',
      'FFA63C60'
    );
    curRow++;
    const tpHeaders = [
      'อันดับ',
      'ชื่อสินค้า / รุ่น',
      'ยอดขายรวม (฿)',
      'จำนวนที่ขาย',
      'หน่วย',
      'ราคาเฉลี่ย/หน่วย (฿)',
      'สัดส่วนรายได้',
      'ลูกค้าที่ซื้อเด่น',
      'อันดับขายดี',
      'หมายเหตุ',
    ];
    const tpHeadRow = dash.getRow(curRow);
    tpHeaders.forEach((h, i) => {
      const cell = tpHeadRow.getCell(i + 1);
      cell.value = h;
      cell.alignment = { vertical: 'middle', horizontal: i === 0 || i === 4 || i === 8 ? 'center' : i === 1 || i === 7 || i === 9 ? 'left' : 'right' };
    });
    styleTableHeaderRow(tpHeadRow, 1, 10, 'FFFDE8EE', 'FFA63C60');
    curRow++;

    const tpFirst = curRow;
    view.top10Products.forEach((p, idx) => {
      const r = dash.getRow(curRow);
      r.height = 20;
      const zebra = idx % 2 === 1;
      const srcRow = 5 + idx;
      const revB = satangToBaht(p.totalSatang);
      const avgB = satangToBaht(p.avgPriceSatang);

      r.getCell(1).value = p.rank;
      styleDataCell(r.getCell(1), { zebra, align: 'center', bold: true, colorArgb: 'FFA63C60' });
      r.getCell(2).value = { formula: `'รายงานสินค้าทั้งหมด'!B${srcRow}`, result: p.productName };
      styleDataCell(r.getCell(2), { zebra, align: 'left', bold: true });
      r.getCell(3).value = { formula: `'รายงานสินค้าทั้งหมด'!E${srcRow}`, result: revB };
      styleDataCell(r.getCell(3), { zebra, align: 'right', bold: true, numFmt: '#,##0' });
      r.getCell(4).value = { formula: `'รายงานสินค้าทั้งหมด'!D${srcRow}`, result: p.units };
      styleDataCell(r.getCell(4), { zebra, align: 'right', bold: true, colorArgb: 'FF4B368A', numFmt: '#,##0' });
      r.getCell(5).value = p.unit;
      styleDataCell(r.getCell(5), { zebra, align: 'center' });
      r.getCell(6).value = { formula: `IF(D${curRow}>0,C${curRow}/D${curRow},0)`, result: avgB };
      styleDataCell(r.getCell(6), { zebra, align: 'right', numFmt: '#,##0' });
      r.getCell(7).value = { formula: `'รายงานสินค้าทั้งหมด'!G${srcRow}`, result: p.sharePct / 100 };
      styleDataCell(r.getCell(7), { zebra, align: 'right', numFmt: '0.0%' });
      r.getCell(8).value = p.topCustomer;
      styleDataCell(r.getCell(8), { zebra, align: 'left', colorArgb: 'FF1F6F56' });
      r.getCell(9).value = `Top ${idx + 1}`;
      styleDataCell(r.getCell(9), { zebra, align: 'center', fillArgb: idx < 3 ? 'FFFDE8EE' : 'FFEDE9FE', colorArgb: idx < 3 ? 'FFA63C60' : 'FF4B368A' });
      r.getCell(10).value = 'ขายดีเด่น';
      styleDataCell(r.getCell(10), { zebra, align: 'left', colorArgb: 'FF6E6771' });
      curRow++;
    });

    const tpLast = curRow - 1;
    const tpSum = dash.getRow(curRow);
    tpSum.getCell(1).value = '';
    tpSum.getCell(2).value = `รวม Top ${view.top10Products.length} สินค้า`;
    tpSum.getCell(3).value = { formula: `SUM(C${tpFirst}:C${tpLast})` };
    tpSum.getCell(3).numFmt = '"฿"#,##0';
    tpSum.getCell(4).value = { formula: `SUM(D${tpFirst}:D${tpLast})` };
    tpSum.getCell(4).numFmt = '#,##0';
    tpSum.getCell(6).value = { formula: `IF(D${curRow}>0,C${curRow}/D${curRow},0)` };
    tpSum.getCell(6).numFmt = '"฿"#,##0';
    tpSum.getCell(7).value = { formula: `SUM(G${tpFirst}:G${tpLast})` };
    tpSum.getCell(7).numFmt = '0.0%';
    styleTotalRow(tpSum, 1, 10);
    [3, 4, 6, 7].forEach((c) => (tpSum.getCell(c).alignment = { vertical: 'middle', horizontal: 'right' }));
  }

  // =========================================================================
  // SHEET 2: สรุปรายเดือน (Detail Sheet with Freeze & Formulas)
  // =========================================================================
  const wsMonthly = wb.addWorksheet('สรุปรายเดือน', {
    properties: { tabColor: { argb: 'FFA5DFC7' } },
  });
  wsMonthly.columns = [
    { width: 18 },
    { width: 20 },
    { width: 20 },
    { width: 22 },
    { width: 14 },
    { width: 18 },
    { width: 14 },
    { width: 18 },
  ];
  drawHeroBanner(wsMonthly, `สรุปยอดขายรายเดือน — ${yearLabel}`, `ช่วงข้อมูล: ${periodLabel} · อัปเดต ${generatedAt}`, 8);
  wsMonthly.views = [{ state: 'frozen', ySplit: 4, showGridLines: true }];

  const mHead = wsMonthly.getRow(4);
  ['เดือน', 'ยอดขายรวม (บาท)', 'ยอดเงินสด (บาท)', 'ยอดเครดิต/ค้างชำระ (บาท)', 'จำนวนบิล', 'จำนวนชิ้นที่ขาย', 'สัดส่วน (%)', 'อัตราเก็บเงินสด (%)'].forEach((h, i) => {
    const cell = mHead.getCell(i + 1);
    cell.value = h;
    cell.alignment = { vertical: 'middle', horizontal: i === 0 ? 'left' : 'right' };
  });
  styleTableHeaderRow(mHead, 1, 8, 'FFE3F6EE', 'FF1F6F56');

  view.monthlyRows.forEach((m, idx) => {
    const rowIdx = 5 + idx;
    const r = wsMonthly.getRow(rowIdx);
    r.height = 21;
    const zebra = idx % 2 === 1;
    const csh = satangToBaht(m.cashSatang);
    const crd = satangToBaht(m.creditSatang);
    const tot = satangToBaht(m.totalSatang);

    r.getCell(1).value = m.fullLabel;
    styleDataCell(r.getCell(1), { zebra, align: 'left', bold: true });
    r.getCell(2).value = { formula: `C${rowIdx}+D${rowIdx}`, result: tot };
    styleDataCell(r.getCell(2), { zebra, align: 'right', bold: true, numFmt: '#,##0' });
    r.getCell(3).value = csh;
    styleDataCell(r.getCell(3), { zebra, align: 'right', colorArgb: 'FF1F6F56', numFmt: '#,##0' });
    r.getCell(4).value = crd;
    styleDataCell(r.getCell(4), { zebra, align: 'right', colorArgb: 'FFA63C60', numFmt: '#,##0' });
    r.getCell(5).value = m.billsCount;
    styleDataCell(r.getCell(5), { zebra, align: 'right', numFmt: '#,##0' });
    r.getCell(6).value = m.units;
    styleDataCell(r.getCell(6), { zebra, align: 'right', numFmt: '#,##0' });
    r.getCell(7).value = { formula: `IF($B$17>0,B${rowIdx}/$B$17,0)`, result: m.sharePct / 100 };
    styleDataCell(r.getCell(7), { zebra, align: 'right', numFmt: '0.00%' });
    r.getCell(8).value = { formula: `IF(B${rowIdx}>0,C${rowIdx}/B${rowIdx},0)`, result: tot > 0 ? csh / tot : 0 };
    styleDataCell(r.getCell(8), { zebra, align: 'right', numFmt: '0.00%' });
  });

  const mSumRow = wsMonthly.getRow(17);
  mSumRow.getCell(1).value = `รวมทั้งปี (${yearLabel})`;
  mSumRow.getCell(2).value = { formula: 'SUM(B5:B16)', result: satangToBaht(view.monthlyRows.reduce((s, m) => s + m.totalSatang, 0)) };
  mSumRow.getCell(2).numFmt = '"฿"#,##0';
  mSumRow.getCell(3).value = { formula: 'SUM(C5:C16)', result: satangToBaht(view.monthlyRows.reduce((s, m) => s + m.cashSatang, 0)) };
  mSumRow.getCell(3).numFmt = '"฿"#,##0';
  mSumRow.getCell(4).value = { formula: 'SUM(D5:D16)', result: satangToBaht(view.monthlyRows.reduce((s, m) => s + m.creditSatang, 0)) };
  mSumRow.getCell(4).numFmt = '"฿"#,##0';
  mSumRow.getCell(5).value = { formula: 'SUM(E5:E16)', result: view.monthlyRows.reduce((s, m) => s + m.billsCount, 0) };
  mSumRow.getCell(5).numFmt = '#,##0';
  mSumRow.getCell(6).value = { formula: 'SUM(F5:F16)', result: view.monthlyRows.reduce((s, m) => s + m.units, 0) };
  mSumRow.getCell(6).numFmt = '#,##0';
  mSumRow.getCell(7).value = { formula: 'SUM(G5:G16)', result: 1 };
  mSumRow.getCell(7).numFmt = '0.00%';
  mSumRow.getCell(8).value = { formula: 'IF(B17>0,C17/B17,0)' };
  mSumRow.getCell(8).numFmt = '0.00%';
  styleTotalRow(mSumRow, 1, 8);
  for (let c = 2; c <= 8; c++) mSumRow.getCell(c).alignment = { vertical: 'middle', horizontal: 'right' };

  // =========================================================================
  // SHEETS 3 & 4: ลูกค้าสำคัญ 10 ราย & ลูกค้าทั้งหมด (12-month horizontal + Formulas)
  // =========================================================================
  const appendCustomerSheet = (sheetTitle: string, rows: CustomerAnnualSummaryRow[], tabHex: string) => {
    const ws = wb.addWorksheet(sheetTitle, {
      properties: { tabColor: { argb: tabHex } },
    });
    const totalCols = 21;
    ws.columns = [
      { width: 8 },
      { width: 24 },
      { width: 20 },
      ...THAI_MONTHS_SHORT.map(() => ({ width: 13 })),
      { width: 18 },
      { width: 16 },
      { width: 18 },
      { width: 11 },
      { width: 11 },
      { width: 12 },
    ];
    drawHeroBanner(ws, `${sheetTitle} — ${yearLabel} (${periodLabel})`, `ตารางสรุปยอดซื้อรายเดือน แยกเงินสด / ค้างชำระ (เครดิต) พร้อมสูตรรวมอัตโนมัติ`, totalCols);
    ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 4, showGridLines: true }];

    const headers = [
      'อันดับ',
      'ชื่อลูกค้า',
      'กลุ่ม',
      ...THAI_MONTHS_SHORT,
      'ยอดซื้อรวม (฿)',
      'เงินสด (฿)',
      'ค้างชำระ/เครดิต (฿)',
      'จำนวนบิล',
      'จำนวนชิ้น',
      'สัดส่วน',
    ];
    const hR = ws.getRow(4);
    headers.forEach((h, i) => {
      const cell = hR.getCell(i + 1);
      cell.value = h;
      cell.alignment = { vertical: 'middle', horizontal: i === 0 ? 'center' : i <= 2 ? 'left' : 'right' };
    });
    styleTableHeaderRow(hR, 1, totalCols);

    const sumRowIdx = 5 + rows.length;
    rows.forEach((c, idx) => {
      const rowIdx = 5 + idx;
      const r = ws.getRow(rowIdx);
      r.height = 20;
      const zebra = idx % 2 === 1;
      r.getCell(1).value = idx + 1;
      styleDataCell(r.getCell(1), { zebra, align: 'center' });
      r.getCell(2).value = c.customerName;
      styleDataCell(r.getCell(2), { zebra, align: 'left', bold: true });
      r.getCell(3).value = c.isKey10 ? 'ลูกค้าสำคัญ 10 ราย' : 'ลูกค้าทั่วไป';
      styleDataCell(r.getCell(3), { zebra, align: 'left', colorArgb: c.isKey10 ? 'FF4B368A' : 'FF6E6771' });

      c.monthlySatang.forEach((mVal, mIdx) => {
        const valBaht = satangToBaht(mVal);
        const cell = r.getCell(4 + mIdx);
        cell.value = valBaht;
        styleDataCell(cell, {
          zebra,
          align: 'right',
          colorArgb: valBaht > 0 ? 'FF242126' : 'FFB0A9B8',
          numFmt: '#,##0',
        });
      });

      const totB = satangToBaht(c.totalSatang);
      const cashB = satangToBaht(c.cashSatang);
      const credB = satangToBaht(c.creditSatang);

      if (monthFilter === 'all') {
        r.getCell(16).value = { formula: `SUM(D${rowIdx}:O${rowIdx})`, result: totB };
      } else {
        const monthColLetter = ws.getColumn(3 + monthFilter).letter;
        r.getCell(16).value = { formula: `${monthColLetter}${rowIdx}`, result: totB };
      }
      styleDataCell(r.getCell(16), { zebra, align: 'right', bold: true, numFmt: '#,##0' });

      r.getCell(17).value = cashB;
      styleDataCell(r.getCell(17), { zebra, align: 'right', colorArgb: 'FF1F6F56', numFmt: '#,##0' });
      r.getCell(18).value = credB;
      styleDataCell(r.getCell(18), { zebra, align: 'right', colorArgb: credB > 0 ? 'FFA63C60' : 'FF6E6771', numFmt: '#,##0' });
      r.getCell(19).value = c.billsCount;
      styleDataCell(r.getCell(19), { zebra, align: 'right', numFmt: '#,##0' });
      r.getCell(20).value = c.units;
      styleDataCell(r.getCell(20), { zebra, align: 'right', numFmt: '#,##0' });
      r.getCell(21).value = { formula: `IF($P$${sumRowIdx}>0,P${rowIdx}/$P$${sumRowIdx},0)`, result: c.sharePct / 100 };
      styleDataCell(r.getCell(21), { zebra, align: 'right', numFmt: '0.00%' });
    });

    if (rows.length > 0) {
      const sumR = ws.getRow(sumRowIdx);
      const lastR = 4 + rows.length;
      sumR.getCell(1).value = '';
      sumR.getCell(2).value = `รวมทั้งหมด (${rows.length} ราย)`;
      sumR.getCell(3).value = '';
      for (let col = 4; col <= 21; col++) {
        const colLetter = ws.getColumn(col).letter;
        sumR.getCell(col).value = { formula: `SUM(${colLetter}5:${colLetter}${lastR})` };
        sumR.getCell(col).numFmt = col === 21 ? '0.00%' : col >= 16 && col <= 18 ? '"฿"#,##0' : '#,##0';
        sumR.getCell(col).alignment = { vertical: 'middle', horizontal: 'right' };
      }
      styleTotalRow(sumR, 1, totalCols);
    }
  };

  appendCustomerSheet('ลูกค้าสำคัญ_10ราย', key10Rows, 'FFD8B7EA');
  appendCustomerSheet('ลูกค้าทั้งหมด', view.customerRows, 'FFAAD5F5');

  // =========================================================================
  // SHEET 5: รายงานสินค้าทั้งหมด (All Products Ranked with Formulas)
  // =========================================================================
  const wsProd = wb.addWorksheet('รายงานสินค้าทั้งหมด', {
    properties: { tabColor: { argb: 'FFF7B9CC' } },
  });
  wsProd.columns = [
    { width: 9 },
    { width: 28 },
    { width: 12 },
    { width: 16 },
    { width: 20 },
    { width: 18 },
    { width: 15 },
    { width: 22 },
  ];
  drawHeroBanner(wsProd, `รายงานสรุปยอดขายสินค้าทั้งหมด (${yearLabel} · ${periodLabel})`, `จัดอันดับสินค้าขายดีทุกรุ่น (${view.allProducts.length} รุ่น) พร้อมสูตรคำนวณราคาเฉลี่ยและสัดส่วน`, 8);
  wsProd.views = [{ state: 'frozen', ySplit: 4, showGridLines: true }];

  const pHead = wsProd.getRow(4);
  ['อันดับ', 'สินค้า', 'หน่วย', 'จำนวนที่ขาย', 'ยอดขายรวม (บาท)', 'ราคาเฉลี่ย/หน่วย (บาท)', 'สัดส่วนรายได้', 'ลูกค้าที่ซื้อเด่น'].forEach((h, i) => {
    const cell = pHead.getCell(i + 1);
    cell.value = h;
    cell.alignment = { vertical: 'middle', horizontal: i === 0 || i === 2 ? 'center' : i === 1 || i === 7 ? 'left' : 'right' };
  });
  styleTableHeaderRow(pHead, 1, 8, 'FFFDE8EE', 'FFA63C60');

  const prodSumRowIdx = 5 + view.allProducts.length;
  view.allProducts.forEach((p, idx) => {
    const rowIdx = 5 + idx;
    const r = wsProd.getRow(rowIdx);
    r.height = 21;
    const zebra = idx % 2 === 1;
    const isTop10 = idx < 10;
    const revB = satangToBaht(p.totalSatang);
    const avgB = satangToBaht(p.avgPriceSatang);

    r.getCell(1).value = p.rank;
    styleDataCell(r.getCell(1), { zebra, align: 'center', bold: true, fillArgb: isTop10 ? 'FFFFF6F8' : undefined });
    r.getCell(2).value = p.productName;
    styleDataCell(r.getCell(2), { zebra, align: 'left', bold: isTop10, fillArgb: isTop10 ? 'FFFFF6F8' : undefined });
    r.getCell(3).value = p.unit;
    styleDataCell(r.getCell(3), { zebra, align: 'center' });
    r.getCell(4).value = p.units;
    styleDataCell(r.getCell(4), { zebra, align: 'right', bold: true, colorArgb: 'FF4B368A', numFmt: '#,##0' });
    r.getCell(5).value = revB;
    styleDataCell(r.getCell(5), { zebra, align: 'right', bold: true, numFmt: '#,##0' });
    r.getCell(6).value = { formula: `IF(D${rowIdx}>0,E${rowIdx}/D${rowIdx},0)`, result: avgB };
    styleDataCell(r.getCell(6), { zebra, align: 'right', numFmt: '#,##0' });
    r.getCell(7).value = { formula: `IF($E$${prodSumRowIdx}>0,E${rowIdx}/$E$${prodSumRowIdx},0)`, result: p.sharePct / 100 };
    styleDataCell(r.getCell(7), { zebra, align: 'right', numFmt: '0.00%' });
    r.getCell(8).value = p.topCustomer;
    styleDataCell(r.getCell(8), { zebra, align: 'left', colorArgb: 'FF1F6F56' });
  });

  if (view.allProducts.length > 0) {
    const pSum = wsProd.getRow(prodSumRowIdx);
    const lastP = 4 + view.allProducts.length;
    pSum.getCell(1).value = '';
    pSum.getCell(2).value = `รวมสินค้าทั้งหมด (${view.allProducts.length} รุ่น)`;
    pSum.getCell(3).value = '';
    pSum.getCell(4).value = { formula: `SUM(D5:D${lastP})` };
    pSum.getCell(4).numFmt = '#,##0';
    pSum.getCell(5).value = { formula: `SUM(E5:E${lastP})` };
    pSum.getCell(5).numFmt = '"฿"#,##0';
    pSum.getCell(6).value = { formula: `IF(D${prodSumRowIdx}>0,E${prodSumRowIdx}/D${prodSumRowIdx},0)` };
    pSum.getCell(6).numFmt = '"฿"#,##0';
    pSum.getCell(7).value = { formula: `SUM(G5:G${lastP})` };
    pSum.getCell(7).numFmt = '0.00%';
    pSum.getCell(8).value = '';
    styleTotalRow(pSum, 1, 8);
    [4, 5, 6, 7].forEach((c) => (pSum.getCell(c).alignment = { vertical: 'middle', horizontal: 'right' }));
  }

  // =========================================================================
  // SHEET 6: สรุปบิลรายการขาย (Compiled Sales Bills with Formulas)
  // =========================================================================
  const wsBills = wb.addWorksheet('สรุปบิลรายการขาย', {
    properties: { tabColor: { argb: 'FFF8D58D' } },
  });
  wsBills.columns = [
    { width: 8 },
    { width: 20 },
    { width: 13 },
    { width: 12 },
    { width: 24 },
    { width: 14 },
    { width: 12 },
    { width: 12 },
    { width: 16 },
    { width: 15 },
    { width: 17 },
    { width: 16 },
    { width: 16 },
    { width: 12 },
    { width: 15 },
  ];
  drawHeroBanner(
    wsBills,
    `รวบรวมบิลรายการขายทั้งหมด (${yearLabel} · ${periodLabel})`,
    `จำนวน ${compiledBills.length.toLocaleString('th-TH')} บิล พร้อมสูตรคำนวณยอดสุทธิ ค้างชำระ และเปอร์เซ็นต์รับชำระ`,
    15
  );
  wsBills.views = [{ state: 'frozen', xSplit: 2, ySplit: 4, showGridLines: true }];

  const bHeaders = [
    'ลำดับ',
    'เลขที่เอกสาร / บิล',
    'วันที่ขาย',
    'เดือน',
    'ชื่อลูกค้า',
    'ช่องทาง',
    'วิธีชำระ',
    'จำนวนชิ้น',
    'ยอดสินค้า (฿)',
    'ปรับปรุง/ส่วนต่าง (฿)',
    'ยอดสุทธิ (฿)',
    'ชำระแล้ว (฿)',
    'ค้างชำระ (฿)',
    '% ชำระแล้ว',
    'สถานะชำระ',
  ];
  const bHead = wsBills.getRow(4);
  bHeaders.forEach((h, i) => {
    const cell = bHead.getCell(i + 1);
    cell.value = h;
    cell.alignment = { vertical: 'middle', horizontal: i === 0 || i === 2 || i === 3 || i === 14 ? 'center' : i <= 6 ? 'left' : 'right' };
  });
  styleTableHeaderRow(bHead, 1, 15, 'FFFEF3DC', 'FF946118');

  compiledBills.forEach((b, idx) => {
    const rowIdx = 5 + idx;
    const r = wsBills.getRow(rowIdx);
    r.height = 20;
    const zebra = idx % 2 === 1;
    const outB = Math.max(0, b.totalBaht - b.paidBaht);
    const pctPaid = b.totalBaht > 0 ? b.paidBaht / b.totalBaht : 0;

    r.getCell(1).value = idx + 1;
    styleDataCell(r.getCell(1), { zebra, align: 'center' });
    r.getCell(2).value = b.docNo;
    styleDataCell(r.getCell(2), { zebra, align: 'left', bold: true });
    r.getCell(3).value = b.dateKey;
    styleDataCell(r.getCell(3), { zebra, align: 'center' });
    r.getCell(4).value = THAI_MONTHS_SHORT[Math.max(0, Math.min(11, b.month - 1))];
    styleDataCell(r.getCell(4), { zebra, align: 'center' });
    r.getCell(5).value = b.customerName;
    styleDataCell(r.getCell(5), { zebra, align: 'left', bold: true });
    r.getCell(6).value = b.channel;
    styleDataCell(r.getCell(6), { zebra, align: 'left' });
    r.getCell(7).value = b.paymentMethod;
    styleDataCell(r.getCell(7), { zebra, align: 'left' });
    r.getCell(8).value = b.itemCount;
    styleDataCell(r.getCell(8), { zebra, align: 'right', numFmt: '#,##0' });
    r.getCell(9).value = b.subtotalBaht;
    styleDataCell(r.getCell(9), { zebra, align: 'right', numFmt: '#,##0.00' });
    r.getCell(10).value = b.adjustmentBaht;
    styleDataCell(r.getCell(10), { zebra, align: 'right', numFmt: '#,##0.00' });
    r.getCell(11).value = { formula: `I${rowIdx}+J${rowIdx}`, result: b.totalBaht };
    styleDataCell(r.getCell(11), { zebra, align: 'right', bold: true, numFmt: '#,##0.00' });
    r.getCell(12).value = b.paidBaht;
    styleDataCell(r.getCell(12), { zebra, align: 'right', colorArgb: 'FF1F6F56', numFmt: '#,##0.00' });
    r.getCell(13).value = { formula: `MAX(0,K${rowIdx}-L${rowIdx})`, result: outB };
    styleDataCell(r.getCell(13), {
      zebra,
      align: 'right',
      colorArgb: outB > 0 ? 'FFA63C60' : 'FF6E6771',
      bold: outB > 0,
      numFmt: '#,##0.00',
    });
    r.getCell(14).value = { formula: `IF(K${rowIdx}>0,L${rowIdx}/K${rowIdx},0)`, result: pctPaid };
    styleDataCell(r.getCell(14), { zebra, align: 'right', numFmt: '0.0%' });
    r.getCell(15).value = {
      formula: `IF(M${rowIdx}>0,"ค้างชำระ",IF(K${rowIdx}>0,"ชำระครบ","-"))`,
      result: outB > 0 ? 'ค้างชำระ' : b.totalBaht > 0 ? 'ชำระครบ' : '-',
    };
    styleDataCell(r.getCell(15), {
      zebra,
      align: 'center',
      fillArgb: outB > 0 ? 'FFFDE8EE' : 'FFE3F6EE',
      colorArgb: outB > 0 ? 'FFA63C60' : 'FF1F6F56',
    });
  });

  if (compiledBills.length > 0) {
    const bSumRow = wsBills.getRow(5 + compiledBills.length);
    const lastB = 4 + compiledBills.length;
    bSumRow.getCell(2).value = `รวมทั้งหมด (${compiledBills.length.toLocaleString('th-TH')} บิล)`;
    [8, 9, 10, 11, 12, 13].forEach((col) => {
      const letter = wsBills.getColumn(col).letter;
      bSumRow.getCell(col).value = { formula: `SUM(${letter}5:${letter}${lastB})` };
      bSumRow.getCell(col).numFmt = col === 8 ? '#,##0' : '"฿"#,##0.00';
      bSumRow.getCell(col).alignment = { vertical: 'middle', horizontal: 'right' };
    });
    bSumRow.getCell(14).value = { formula: `IF(K${5 + compiledBills.length}>0,L${5 + compiledBills.length}/K${5 + compiledBills.length},0)` };
    bSumRow.getCell(14).numFmt = '0.0%';
    bSumRow.getCell(14).alignment = { vertical: 'middle', horizontal: 'right' };
    styleTotalRow(bSumRow, 1, 15);
  }

  // =========================================================================
  // SHEET 7: รายการขายละเอียด_ทั้งหมด (All Individual Sales Rows with Formulas)
  // =========================================================================
  if (filteredLines.length > 0) {
    const wsLines = wb.addWorksheet('รายการขายละเอียด_ทั้งหมด', {
      properties: { tabColor: { argb: 'FFAAD5F5' } },
    });
    wsLines.columns = [
      { width: 8 },
      { width: 13 },
      { width: 10 },
      { width: 22 },
      { width: 26 },
      { width: 9 },
      { width: 11 },
      { width: 15 },
      { width: 14 },
      { width: 17 },
      { width: 12 },
      { width: 16 },
      { width: 16 },
      { width: 18 },
    ];
    drawHeroBanner(
      wsLines,
      `รวบรวมรายการขายละเอียดทั้งหมด (${yearLabel} · ${periodLabel})`,
      `ครบทุกรายการ (${filteredLines.length.toLocaleString('th-TH')} รายการ) พร้อมสูตรคำนวณยอดรวม เงินสด และเครดิตทุกบรรทัด`,
      14
    );
    wsLines.views = [{ state: 'frozen', xSplit: 4, ySplit: 4, showGridLines: true }];

    const lHeaders = [
      'ลำดับ',
      'วันที่ขาย',
      'เดือน',
      'ชื่อลูกค้า',
      'สินค้า / รุ่น',
      'หน่วย',
      'จำนวน',
      'ราคา/หน่วย (฿)',
      'ค่าใช้จ่ายอื่น (฿)',
      'ยอดรวม (฿)',
      'ประเภทชำระ',
      'ยอดเงินสด (฿)',
      'ยอดเครดิต (฿)',
      'หมายเหตุ',
    ];
    const lHead = wsLines.getRow(4);
    lHeaders.forEach((h, i) => {
      const cell = lHead.getCell(i + 1);
      cell.value = h;
      cell.alignment = { vertical: 'middle', horizontal: i === 0 || i === 1 || i === 2 || i === 5 || i === 10 ? 'center' : i <= 4 || i === 13 ? 'left' : 'right' };
    });
    styleTableHeaderRow(lHead, 1, 14, 'FFE4F2FC', 'FF235D8A');

    filteredLines.forEach((line, idx) => {
      const rowIdx = 5 + idx;
      const r = wsLines.getRow(rowIdx);
      r.height = 19;
      const zebra = idx % 2 === 1;
      const unitB = satangToBaht(line.unitPriceSatang);
      const otherB = satangToBaht(line.otherCostSatang);
      const totalB = satangToBaht(line.lineTotalSatang);
      const payTxt = line.paymentMethod === 'credit' ? 'เครดิต' : 'เงินสด';

      r.getCell(1).value = idx + 1;
      styleDataCell(r.getCell(1), { zebra, align: 'center' });
      r.getCell(2).value = line.dateKey;
      styleDataCell(r.getCell(2), { zebra, align: 'center' });
      r.getCell(3).value = THAI_MONTHS_SHORT[Math.max(0, Math.min(11, line.month - 1))];
      styleDataCell(r.getCell(3), { zebra, align: 'center' });
      r.getCell(4).value = line.customerName;
      styleDataCell(r.getCell(4), { zebra, align: 'left', bold: true });
      r.getCell(5).value = line.productName;
      styleDataCell(r.getCell(5), { zebra, align: 'left' });
      r.getCell(6).value = line.unit;
      styleDataCell(r.getCell(6), { zebra, align: 'center' });
      r.getCell(7).value = line.quantity;
      styleDataCell(r.getCell(7), { zebra, align: 'right', numFmt: '#,##0' });
      r.getCell(8).value = unitB;
      styleDataCell(r.getCell(8), { zebra, align: 'right', numFmt: '#,##0.00' });
      r.getCell(9).value = otherB;
      styleDataCell(r.getCell(9), { zebra, align: 'right', numFmt: '#,##0.00' });
      r.getCell(10).value = { formula: `G${rowIdx}*H${rowIdx}+I${rowIdx}`, result: totalB };
      styleDataCell(r.getCell(10), { zebra, align: 'right', bold: true, numFmt: '#,##0.00' });
      r.getCell(11).value = payTxt;
      styleDataCell(r.getCell(11), {
        zebra,
        align: 'center',
        fillArgb: payTxt === 'เครดิต' ? 'FFFDE8EE' : 'FFE3F6EE',
        colorArgb: payTxt === 'เครดิต' ? 'FFA63C60' : 'FF1F6F56',
      });
      r.getCell(12).value = { formula: `IF(K${rowIdx}="เงินสด",J${rowIdx},0)`, result: payTxt === 'เงินสด' ? totalB : 0 };
      styleDataCell(r.getCell(12), { zebra, align: 'right', colorArgb: 'FF1F6F56', numFmt: '#,##0.00' });
      r.getCell(13).value = { formula: `IF(K${rowIdx}="เครดิต",J${rowIdx},0)`, result: payTxt === 'เครดิต' ? totalB : 0 };
      styleDataCell(r.getCell(13), { zebra, align: 'right', colorArgb: payTxt === 'เครดิต' ? 'FFA63C60' : 'FF6E6771', numFmt: '#,##0.00' });
      r.getCell(14).value = line.note || '';
      styleDataCell(r.getCell(14), { zebra, align: 'left', colorArgb: 'FF6E6771' });
    });

    const lSumRow = wsLines.getRow(5 + filteredLines.length);
    const lastL = 4 + filteredLines.length;
    lSumRow.getCell(4).value = `รวมรายการขายทั้งหมด (${filteredLines.length.toLocaleString('th-TH')} รายการ)`;
    [7, 9, 10, 12, 13].forEach((col) => {
      const letter = wsLines.getColumn(col).letter;
      lSumRow.getCell(col).value = { formula: `SUM(${letter}5:${letter}${lastL})` };
      lSumRow.getCell(col).numFmt = col === 7 ? '#,##0' : '"฿"#,##0.00';
      lSumRow.getCell(col).alignment = { vertical: 'middle', horizontal: 'right' };
    });
    styleTotalRow(lSumRow, 1, 14);
  }

  await downloadExcelWorkbook(wb, `LuxuryWatch_AnnualDashboard_${yearLabel}_${periodLabel}.xlsx`);
}

export async function exportSalesListExcel(
  sales: Sale[],
  options?: { modeLabel?: string }
): Promise<void> {
  const modeLabel = options?.modeLabel || 'รายการขายทั้งหมด';
  const generatedAt = new Date().toLocaleString('th-TH');

  // Auto-load attached 6,680-line sales ledger and merge with live Firestore sales
  let datasetBills: GroupedLedgerBill[] = [];
  let datasetLines: ParsedLedgerLine[] = [];
  try {
    const parsed = await fetchAndParseAttachedSalesLedger();
    datasetBills = parsed.bills;
    datasetLines = parsed.lines;
  } catch {
    // Graceful fallback to Firestore sales only
  }

  const billMap = new Map<
    string,
    {
      docNo: string;
      dateKey: string;
      monthKey: string;
      customerName: string;
      channel: string;
      paymentMethod: string;
      status: string;
      itemCount: number;
      subtotalBaht: number;
      adjustmentBaht: number;
      totalBaht: number;
      paidBaht: number;
      note: string;
    }
  >();

  // Only include historical dataset bills in "all" mode or matching wholesale channel
  const isWholesaleOnly = modeLabel.includes('ขายส่ง');
  datasetBills.forEach((b) => {
    if (isWholesaleOnly && b.saleChannel !== 'wholesale') return;
    const totB = satangToBaht(b.grandTotalSatang);
    const paidB = satangToBaht(b.paidAmountSatang);
    const subB = satangToBaht(b.items.reduce((s, i) => s + i.quantity * i.unitPriceSatang, 0));
    billMap.set(b.documentNumber, {
      docNo: b.documentNumber,
      dateKey: b.dateKey,
      monthKey: b.monthKey,
      customerName: b.customerName,
      channel: b.saleChannel === 'wholesale' ? 'ขายส่ง' : 'หน้าร้าน POS',
      paymentMethod: b.paymentMethod === 'credit' ? 'เครดิต' : 'เงินสด',
      status: b.outstandingSatang > 0 ? 'ค้างชำระ' : 'เสร็จสิ้น',
      itemCount: b.items.reduce((s, i) => s + i.quantity, 0),
      subtotalBaht: subB,
      adjustmentBaht: Number((totB - subB).toFixed(2)),
      totalBaht: totB,
      paidBaht: paidB,
      note: b.note || '',
    });
  });

  sales.forEach((s) => {
    if (isWholesaleOnly && s.saleType !== 'wholesale') return;
    const totB = satangToBaht(s.grandTotalSatang);
    const paidB = satangToBaht(s.paidAmountSatang);
    const subB = satangToBaht(s.subtotalSatang);
    const existing = billMap.get(s.documentNumber);
    billMap.set(s.documentNumber, {
      docNo: s.documentNumber,
      dateKey: s.dateKey,
      monthKey: s.monthKey,
      customerName: s.customerNameSnapshot,
      channel: s.saleChannel === 'wholesale' ? 'ขายส่ง' : s.saleChannel === 'online' ? 'ออนไลน์' : 'หน้าร้าน POS',
      paymentMethod: s.paymentMethod === 'credit' ? 'เครดิต' : s.paymentMethod === 'transfer' ? 'โอนเงิน' : s.paymentMethod === 'qr' ? 'QR' : 'เงินสด',
      status: s.status,
      itemCount: existing?.itemCount ?? 1,
      subtotalBaht: subB,
      adjustmentBaht: Number((totB - subB).toFixed(2)),
      totalBaht: totB,
      paidBaht: paidB,
      note: s.note || existing?.note || '',
    });
  });

  const bills = Array.from(billMap.values()).sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.docNo.localeCompare(a.docNo));
  const activeBills = bills.filter((b) => b.status !== 'cancelled' && b.status !== 'returned');

  const totalSalesB = activeBills.reduce((s, b) => s + b.totalBaht, 0);
  const totalPaidB = activeBills.reduce((s, b) => s + b.paidBaht, 0);
  const totalOutB = Math.max(0, totalSalesB - totalPaidB);
  const paidRate = totalSalesB > 0 ? totalPaidB / totalSalesB : 0;

  // Monthly & Customer aggregates for Charts + SUMIF Customer Sheet
  const monthAgg = THAI_MONTHS_SHORT.map((lbl, idx) => {
    const mm = `-${String(idx + 1).padStart(2, '0')}`;
    const ms = activeBills.filter((b) => b.monthKey.endsWith(mm));
    const paid = ms.reduce((s, b) => s + b.paidBaht, 0);
    const credit = ms.reduce((s, b) => s + Math.max(0, b.totalBaht - b.paidBaht), 0);
    return { label: lbl, primary: paid, secondary: credit };
  });

  const custSumMap = new Map<string, number>();
  activeBills.forEach((b) => {
    custSumMap.set(b.customerName, (custSumMap.get(b.customerName) || 0) + b.totalBaht);
  });
  const sortedCustomers = Array.from(custSumMap.entries()).sort((a, b) => b[1] - a[1]);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'LUXURY WATCH POS';
  wb.created = new Date();

  const billsLastRow = 4 + Math.max(1, bills.length);
  const billsSumRow = 5 + bills.length;

  // =========================================================================
  // SHEET 1: Dashboard_รายการขาย
  // =========================================================================
  const dash = wb.addWorksheet('Dashboard_รายการขาย', {
    properties: { tabColor: { argb: 'FFC7B9FA' } },
  });
  dash.columns = Array.from({ length: 10 }, () => ({ width: 15 }));
  dash.getColumn(2).width = 24;

  drawHeroBanner(
    dash,
    `LUXURY WATCH — แดชบอร์ดสรุปรายการขาย (${modeLabel})`,
    `รวบรวมบิลขายทั้งหมด ${bills.length.toLocaleString('th-TH')} บิล พร้อมสูตรคำนวณเชื่อมโยงอัตโนมัติ · ส่งออกเมื่อ ${generatedAt}`,
    10
  );

  const afterKpi = drawKpiCardsRow(
    dash,
    4,
    [
      {
        label: 'ยอดขายรวมสุทธิ',
        value: { formula: `'รายการขายทั้งหมด'!K${billsSumRow}`, result: totalSalesB },
        numFmt: '"฿"#,##0',
        sub: `จากทั้งหมด ${bills.length.toLocaleString('th-TH')} บิล`,
        palette: 'lavender',
      },
      {
        label: 'รับชำระเงินแล้ว',
        value: { formula: `'รายการขายทั้งหมด'!L${billsSumRow}`, result: totalPaidB },
        numFmt: '"฿"#,##0',
        sub: `คิดเป็น ${(paidRate * 100).toFixed(1)}% ของยอดขาย`,
        palette: 'mint',
      },
      {
        label: 'ยอดค้างชำระคงเหลือ',
        value: { formula: `'รายการขายทั้งหมด'!M${billsSumRow}`, result: totalOutB },
        numFmt: '"฿"#,##0',
        sub: `บิลที่ยังค้างชำระ`,
        palette: 'rose',
      },
      {
        label: 'จำนวนรายการสินค้า',
        value: { formula: `'รายการขายทั้งหมด'!H${billsSumRow}`, result: activeBills.reduce((s, b) => s + b.itemCount, 0) },
        numFmt: '#,##0" ชิ้น"',
        sub: `จำนวนลูกค้ารวม ${sortedCustomers.length} ราย`,
        palette: 'butter',
      },
      {
        label: 'อัตราเก็บเงินสำเร็จ',
        value: { formula: `IF('รายการขายทั้งหมด'!K${billsSumRow}>0,'รายการขายทั้งหมด'!L${billsSumRow}/'รายการขายทั้งหมด'!K${billsSumRow},0)`, result: paidRate },
        numFmt: '0.0%',
        sub: `เชื่อมสูตรจากรายการขายทั้งหมด`,
        palette: 'sky',
      },
    ],
    2,
    0
  );

  dash.getRow(afterKpi).height = 10;
  const chRow = afterKpi + 1;
  drawSectionHeader(dash, chRow, 1, 5, 'กราฟยอดขายรายเดือน (รับชำระแล้ว vs ค้างชำระ)', 'FFE3F6EE', 'FF1F6F56');
  drawSectionHeader(dash, chRow, 6, 10, 'Top 10 ลูกค้ายอดซื้อสูงสุด', 'FFFDE8EE', 'FFA63C60');

  const mImg = renderStackedMonthlyChartBase64('ยอดขายรายเดือน (รับชำระแล้ว vs ค้างชำระ)', monthAgg, 'ชำระแล้ว', 'ค้างชำระ');
  const cImg = renderHorizontalBarChartBase64(
    'Top 10 ลูกค้ายอดซื้อสูงสุด',
    sortedCustomers.slice(0, 10).map(([name, val]) => ({
      label: name,
      value: val,
      tipLabel: `฿${Math.round(val).toLocaleString('th-TH')}`,
    }))
  );

  const imgStart = chRow + 1;
  for (let r = imgStart; r < imgStart + 15; r++) dash.getRow(r).height = 20;
  embedChartPng(wb, dash, mImg, 0.1, imgStart - 0.7, 560, 240);
  embedChartPng(wb, dash, cImg, 5.1, imgStart - 0.7, 560, 240);

  // =========================================================================
  // SHEET 2: รายการขายทั้งหมด (All Bills with Formulas)
  // =========================================================================
  const wsBills = wb.addWorksheet('รายการขายทั้งหมด', {
    properties: { tabColor: { argb: 'FFA5DFC7' } },
  });
  wsBills.columns = [
    { width: 8 },
    { width: 20 },
    { width: 13 },
    { width: 11 },
    { width: 24 },
    { width: 14 },
    { width: 12 },
    { width: 12 },
    { width: 16 },
    { width: 16 },
    { width: 17 },
    { width: 16 },
    { width: 16 },
    { width: 12 },
    { width: 15 },
    { width: 20 },
  ];
  drawHeroBanner(wsBills, `รวบรวมหน้ารายการขายทั้งหมด (${modeLabel})`, `ครบทุกบิล (${bills.length.toLocaleString('th-TH')} บิล) พร้อมสูตรคำนวณยอดสุทธิ ค้างชำระ และสถานะ`, 16);
  wsBills.views = [{ state: 'frozen', xSplit: 2, ySplit: 4, showGridLines: true }];

  const bHeaders = [
    'ลำดับ',
    'เลขที่เอกสาร',
    'วันที่ขาย',
    'เดือน',
    'ลูกค้า',
    'ช่องทาง',
    'วิธีชำระ',
    'จำนวนชิ้น',
    'ยอดสินค้า (฿)',
    'ส่วนลด/ค่าส่ง (฿)',
    'ยอดสุทธิ (฿)',
    'ชำระแล้ว (฿)',
    'ค้างชำระ (฿)',
    '% ชำระแล้ว',
    'สถานะชำระ',
    'หมายเหตุ',
  ];
  const bHead = wsBills.getRow(4);
  bHeaders.forEach((h, i) => {
    const cell = bHead.getCell(i + 1);
    cell.value = h;
    cell.alignment = { vertical: 'middle', horizontal: i === 0 || i === 2 || i === 3 || i === 14 ? 'center' : i <= 6 || i === 15 ? 'left' : 'right' };
  });
  styleTableHeaderRow(bHead, 1, 16, 'FFE3F6EE', 'FF1F6F56');

  bills.forEach((b, idx) => {
    const rowIdx = 5 + idx;
    const r = wsBills.getRow(rowIdx);
    r.height = 20;
    const zebra = idx % 2 === 1;
    const outB = Math.max(0, b.totalBaht - b.paidBaht);
    const pctPaid = b.totalBaht > 0 ? b.paidBaht / b.totalBaht : 0;

    r.getCell(1).value = idx + 1;
    styleDataCell(r.getCell(1), { zebra, align: 'center' });
    r.getCell(2).value = b.docNo;
    styleDataCell(r.getCell(2), { zebra, align: 'left', bold: true });
    r.getCell(3).value = b.dateKey;
    styleDataCell(r.getCell(3), { zebra, align: 'center' });
    r.getCell(4).value = b.monthKey;
    styleDataCell(r.getCell(4), { zebra, align: 'center' });
    r.getCell(5).value = b.customerName;
    styleDataCell(r.getCell(5), { zebra, align: 'left', bold: true });
    r.getCell(6).value = b.channel;
    styleDataCell(r.getCell(6), { zebra, align: 'left' });
    r.getCell(7).value = b.paymentMethod;
    styleDataCell(r.getCell(7), { zebra, align: 'left' });
    r.getCell(8).value = b.itemCount;
    styleDataCell(r.getCell(8), { zebra, align: 'right', numFmt: '#,##0' });
    r.getCell(9).value = b.subtotalBaht;
    styleDataCell(r.getCell(9), { zebra, align: 'right', numFmt: '#,##0.00' });
    r.getCell(10).value = b.adjustmentBaht;
    styleDataCell(r.getCell(10), { zebra, align: 'right', numFmt: '#,##0.00' });
    r.getCell(11).value = { formula: `I${rowIdx}+J${rowIdx}`, result: b.totalBaht };
    styleDataCell(r.getCell(11), { zebra, align: 'right', bold: true, numFmt: '#,##0.00' });
    r.getCell(12).value = b.paidBaht;
    styleDataCell(r.getCell(12), { zebra, align: 'right', colorArgb: 'FF1F6F56', numFmt: '#,##0.00' });
    r.getCell(13).value = { formula: `MAX(0,K${rowIdx}-L${rowIdx})`, result: outB };
    styleDataCell(r.getCell(13), { zebra, align: 'right', bold: outB > 0, colorArgb: outB > 0 ? 'FFA63C60' : 'FF6E6771', numFmt: '#,##0.00' });
    r.getCell(14).value = { formula: `IF(K${rowIdx}>0,L${rowIdx}/K${rowIdx},0)`, result: pctPaid };
    styleDataCell(r.getCell(14), { zebra, align: 'right', numFmt: '0.0%' });
    r.getCell(15).value = { formula: `IF(M${rowIdx}>0,"ค้างชำระ",IF(K${rowIdx}>0,"ชำระครบ","-"))`, result: outB > 0 ? 'ค้างชำระ' : 'ชำระครบ' };
    styleDataCell(r.getCell(15), {
      zebra,
      align: 'center',
      fillArgb: outB > 0 ? 'FFFDE8EE' : 'FFE3F6EE',
      colorArgb: outB > 0 ? 'FFA63C60' : 'FF1F6F56',
    });
    r.getCell(16).value = b.note;
    styleDataCell(r.getCell(16), { zebra, align: 'left', colorArgb: 'FF6E6771' });
  });

  if (bills.length > 0) {
    const sumR = wsBills.getRow(billsSumRow);
    sumR.getCell(2).value = `รวมทั้งหมด (${bills.length.toLocaleString('th-TH')} บิล)`;
    [8, 9, 10, 11, 12, 13].forEach((col) => {
      const letter = wsBills.getColumn(col).letter;
      sumR.getCell(col).value = { formula: `SUM(${letter}5:${letter}${billsLastRow})` };
      sumR.getCell(col).numFmt = col === 8 ? '#,##0' : '"฿"#,##0.00';
      sumR.getCell(col).alignment = { vertical: 'middle', horizontal: 'right' };
    });
    sumR.getCell(14).value = { formula: `IF(K${billsSumRow}>0,L${billsSumRow}/K${billsSumRow},0)`, result: paidRate };
    sumR.getCell(14).numFmt = '0.0%';
    sumR.getCell(14).alignment = { vertical: 'middle', horizontal: 'right' };
    styleTotalRow(sumR, 1, 16);
  }

  // =========================================================================
  // SHEET 3: สรุปตามลูกค้า_สูตร (Dynamic COUNTIF & SUMIF Formulas)
  // =========================================================================
  const wsCust = wb.addWorksheet('สรุปตามลูกค้า_สูตร', {
    properties: { tabColor: { argb: 'FFD8B7EA' } },
  });
  wsCust.columns = [
    { width: 8 },
    { width: 26 },
    { width: 14 },
    { width: 18 },
    { width: 18 },
    { width: 18 },
    { width: 14 },
    { width: 15 },
  ];
  drawHeroBanner(wsCust, 'สรุปยอดขายตามลูกค้า (คำนวณด้วยสูตร COUNTIF & SUMIF อัตโนมัติ)', `ดึงผลรวมตรงจากชีต รายการขายทั้งหมด`, 8);
  wsCust.views = [{ state: 'frozen', xSplit: 2, ySplit: 4, showGridLines: true }];

  const cHeaders = ['ลำดับ', 'ชื่อลูกค้า', 'จำนวนบิล', 'ยอดซื้อรวม (฿)', 'ชำระแล้ว (฿)', 'ค้างชำระ (฿)', 'สัดส่วนยอดขาย', 'สถานะ'];
  const cHead = wsCust.getRow(4);
  cHeaders.forEach((h, i) => {
    const cell = cHead.getCell(i + 1);
    cell.value = h;
    cell.alignment = { vertical: 'middle', horizontal: i === 0 || i === 7 ? 'center' : i === 1 ? 'left' : 'right' };
  });
  styleTableHeaderRow(cHead, 1, 8);

  const custEndRow = 4 + sortedCustomers.length;
  const custTotalRow = 5 + sortedCustomers.length;
  sortedCustomers.forEach(([custName, custTotB], idx) => {
    const rowIdx = 5 + idx;
    const r = wsCust.getRow(rowIdx);
    r.height = 20;
    const zebra = idx % 2 === 1;
    const custBills = activeBills.filter((b) => b.customerName === custName);
    const paidVal = custBills.reduce((s, b) => s + b.paidBaht, 0);
    const outVal = Math.max(0, custTotB - paidVal);

    r.getCell(1).value = idx + 1;
    styleDataCell(r.getCell(1), { zebra, align: 'center' });
    r.getCell(2).value = custName;
    styleDataCell(r.getCell(2), { zebra, align: 'left', bold: true });
    r.getCell(3).value = {
      formula: `COUNTIF('รายการขายทั้งหมด'!$E$5:$E$${billsLastRow},B${rowIdx})`,
      result: custBills.length,
    };
    styleDataCell(r.getCell(3), { zebra, align: 'right', numFmt: '#,##0' });
    r.getCell(4).value = {
      formula: `SUMIF('รายการขายทั้งหมด'!$E$5:$E$${billsLastRow},B${rowIdx},'รายการขายทั้งหมด'!$K$5:$K$${billsLastRow})`,
      result: custTotB,
    };
    styleDataCell(r.getCell(4), { zebra, align: 'right', bold: true, numFmt: '#,##0.00' });
    r.getCell(5).value = {
      formula: `SUMIF('รายการขายทั้งหมด'!$E$5:$E$${billsLastRow},B${rowIdx},'รายการขายทั้งหมด'!$L$5:$L$${billsLastRow})`,
      result: paidVal,
    };
    styleDataCell(r.getCell(5), { zebra, align: 'right', colorArgb: 'FF1F6F56', numFmt: '#,##0.00' });
    r.getCell(6).value = { formula: `MAX(0,D${rowIdx}-E${rowIdx})`, result: outVal };
    styleDataCell(r.getCell(6), { zebra, align: 'right', bold: outVal > 0, colorArgb: outVal > 0 ? 'FFA63C60' : 'FF6E6771', numFmt: '#,##0.00' });
    r.getCell(7).value = { formula: `IF($D$${custTotalRow}>0,D${rowIdx}/$D$${custTotalRow},0)`, result: totalSalesB > 0 ? custTotB / totalSalesB : 0 };
    styleDataCell(r.getCell(7), { zebra, align: 'right', numFmt: '0.00%' });
    r.getCell(8).value = { formula: `IF(F${rowIdx}>0,"มียอดค้าง","ชำระครบ")`, result: outVal > 0 ? 'มียอดค้าง' : 'ชำระครบ' };
    styleDataCell(r.getCell(8), {
      zebra,
      align: 'center',
      fillArgb: outVal > 0 ? 'FFFDE8EE' : 'FFE3F6EE',
      colorArgb: outVal > 0 ? 'FFA63C60' : 'FF1F6F56',
    });
  });

  if (sortedCustomers.length > 0) {
    const cSum = wsCust.getRow(custTotalRow);
    cSum.getCell(2).value = `รวมทั้งหมด (${sortedCustomers.length} ราย)`;
    [3, 4, 5, 6, 7].forEach((col) => {
      const letter = wsCust.getColumn(col).letter;
      cSum.getCell(col).value = { formula: `SUM(${letter}5:${letter}${custEndRow})` };
      cSum.getCell(col).numFmt = col === 3 ? '#,##0' : col === 7 ? '0.00%' : '"฿"#,##0.00';
      cSum.getCell(col).alignment = { vertical: 'middle', horizontal: 'right' };
    });
    styleTotalRow(cSum, 1, 8);
  }

  // =========================================================================
  // SHEET 4: รายการสินค้ารายบรรทัด (Line-by-Line with Formulas)
  // =========================================================================
  const filteredLines = isWholesaleOnly ? datasetLines.filter((l) => l.customerName !== 'ขายหน้าร้าน') : datasetLines;
  if (filteredLines.length > 0) {
    const wsLines = wb.addWorksheet('รายการสินค้ารายบรรทัด', {
      properties: { tabColor: { argb: 'FFAAD5F5' } },
    });
    wsLines.columns = [
      { width: 8 },
      { width: 13 },
      { width: 10 },
      { width: 22 },
      { width: 26 },
      { width: 9 },
      { width: 11 },
      { width: 15 },
      { width: 14 },
      { width: 17 },
      { width: 12 },
      { width: 16 },
      { width: 16 },
    ];
    drawHeroBanner(wsLines, 'รายละเอียดรายการขายแยกตามสินค้า (ครบทุกบรรทัดพร้อมสูตร)', `จำนวน ${filteredLines.length.toLocaleString('th-TH')} รายการ`, 13);
    wsLines.views = [{ state: 'frozen', xSplit: 4, ySplit: 4, showGridLines: true }];

    const lHead = wsLines.getRow(4);
    ['ลำดับ', 'วันที่ขาย', 'เดือน', 'ลูกค้า', 'สินค้า', 'หน่วย', 'จำนวน', 'ราคา/หน่วย (฿)', 'ค่าใช้จ่ายอื่น (฿)', 'ยอดรวม (฿)', 'ชำระ', 'เงินสด (฿)', 'เครดิต (฿)'].forEach((h, i) => {
      const cell = lHead.getCell(i + 1);
      cell.value = h;
      cell.alignment = { vertical: 'middle', horizontal: i === 0 || i === 1 || i === 2 || i === 5 || i === 10 ? 'center' : i <= 4 ? 'left' : 'right' };
    });
    styleTableHeaderRow(lHead, 1, 13, 'FFE4F2FC', 'FF235D8A');

    filteredLines.forEach((line, idx) => {
      const rowIdx = 5 + idx;
      const r = wsLines.getRow(rowIdx);
      r.height = 19;
      const zebra = idx % 2 === 1;
      const unitB = satangToBaht(line.unitPriceSatang);
      const otherB = satangToBaht(line.otherCostSatang);
      const totalB = satangToBaht(line.lineTotalSatang);
      const payTxt = line.paymentMethod === 'credit' ? 'เครดิต' : 'เงินสด';

      r.getCell(1).value = idx + 1;
      styleDataCell(r.getCell(1), { zebra, align: 'center' });
      r.getCell(2).value = line.dateKey;
      styleDataCell(r.getCell(2), { zebra, align: 'center' });
      r.getCell(3).value = THAI_MONTHS_SHORT[Math.max(0, Math.min(11, line.month - 1))];
      styleDataCell(r.getCell(3), { zebra, align: 'center' });
      r.getCell(4).value = line.customerName;
      styleDataCell(r.getCell(4), { zebra, align: 'left', bold: true });
      r.getCell(5).value = line.productName;
      styleDataCell(r.getCell(5), { zebra, align: 'left' });
      r.getCell(6).value = line.unit;
      styleDataCell(r.getCell(6), { zebra, align: 'center' });
      r.getCell(7).value = line.quantity;
      styleDataCell(r.getCell(7), { zebra, align: 'right', numFmt: '#,##0' });
      r.getCell(8).value = unitB;
      styleDataCell(r.getCell(8), { zebra, align: 'right', numFmt: '#,##0.00' });
      r.getCell(9).value = otherB;
      styleDataCell(r.getCell(9), { zebra, align: 'right', numFmt: '#,##0.00' });
      r.getCell(10).value = { formula: `G${rowIdx}*H${rowIdx}+I${rowIdx}`, result: totalB };
      styleDataCell(r.getCell(10), { zebra, align: 'right', bold: true, numFmt: '#,##0.00' });
      r.getCell(11).value = payTxt;
      styleDataCell(r.getCell(11), { zebra, align: 'center', fillArgb: payTxt === 'เครดิต' ? 'FFFDE8EE' : 'FFE3F6EE', colorArgb: payTxt === 'เครดิต' ? 'FFA63C60' : 'FF1F6F56' });
      r.getCell(12).value = { formula: `IF(K${rowIdx}="เงินสด",J${rowIdx},0)`, result: payTxt === 'เงินสด' ? totalB : 0 };
      styleDataCell(r.getCell(12), { zebra, align: 'right', colorArgb: 'FF1F6F56', numFmt: '#,##0.00' });
      r.getCell(13).value = { formula: `IF(K${rowIdx}="เครดิต",J${rowIdx},0)`, result: payTxt === 'เครดิต' ? totalB : 0 };
      styleDataCell(r.getCell(13), { zebra, align: 'right', colorArgb: payTxt === 'เครดิต' ? 'FFA63C60' : 'FF6E6771', numFmt: '#,##0.00' });
    });

    const lSum = wsLines.getRow(5 + filteredLines.length);
    const lLast = 4 + filteredLines.length;
    lSum.getCell(4).value = `รวมทั้งหมด (${filteredLines.length.toLocaleString('th-TH')} รายการ)`;
    [7, 9, 10, 12, 13].forEach((col) => {
      const letter = wsLines.getColumn(col).letter;
      lSum.getCell(col).value = { formula: `SUM(${letter}5:${letter}${lLast})` };
      lSum.getCell(col).numFmt = col === 7 ? '#,##0' : '"฿"#,##0.00';
      lSum.getCell(col).alignment = { vertical: 'middle', horizontal: 'right' };
    });
    styleTotalRow(lSum, 1, 13);
  }

  await downloadExcelWorkbook(wb, `LuxuryWatch_SalesList_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

/**
 * Exports a standalone, interactive Pastel HTML Dashboard file
 * with embedded Month selector ("ทั้งหมด" / เดือน 1-12), Year selector,
 * Key 10 Customers + All Customers monthly & cash/credit table, and Top 10 Products.
 */
export function exportStandalonePastelDashboardHtml(
  ledgers: MonthlyLedger[],
  initialYearKey: string,
  initialMonth: number | 'all'
): void {
  const payload = JSON.stringify({
    ledgers: ledgers.map((l) => ({
      monthKey: l.monthKey,
      yearKey: l.yearKey,
      yearBE: l.yearBE,
      month: l.month,
      totalSalesSatang: l.totalSalesSatang,
      cashSalesSatang: l.cashSalesSatang,
      creditSalesSatang: l.creditSalesSatang,
      billsCount: l.billsCount,
      rowsCount: l.rowsCount,
      totalUnits: l.totalUnits,
      customerStats: l.customerStats,
      productStats: l.productStats,
    })),
    key10: KEY_10_CUSTOMERS,
    initialYearKey,
    initialMonth,
  }).replace(/</g, '\\u003c');

  const html = `<!doctype html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>LUXURY WATCH — รายงานแดชบอร์ดยอดขายประจำปี (โทนพาสเทล)</title>
  <style>
    :root {
      --bg: #FAF7F5;
      --surface: #FFFFFF;
      --border: #EAE2DC;
      --ink: #242126;
      --muted: #6E6771;
      --rose-bg: #FDE8EE;
      --rose-ink: #A63C60;
      --mint-bg: #E3F6EE;
      --mint-ink: #1F6F56;
      --lav-bg: #EDE9FE;
      --lav-ink: #5A459E;
      --butter-bg: #FEF3DC;
      --butter-ink: #946118;
      --sky-bg: #E4F2FC;
      --sky-ink: #235D8A;
      --peach-bg: #FDECE3;
      --peach-ink: #A14C2C;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans Thai", sans-serif;
      background: var(--bg);
      color: var(--ink);
      line-height: 1.5;
      padding: 28px 20px 64px;
    }
    .container { max-width: 1360px; margin: 0 auto; }
    .header {
      background: linear-gradient(135deg, #FFF7FA 0%, #F4FBF8 55%, #F4F0FD 100%);
      border: 1px solid var(--border);
      border-radius: 18px;
      padding: 24px 28px;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      margin-bottom: 24px;
    }
    h1 { margin: 0 0 4px; font-size: 24px; font-weight: 700; }
    .subtitle { font-size: 13px; color: var(--muted); }
    .controls { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    select, input, button {
      font: inherit;
      font-size: 13px;
      padding: 8px 14px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: #FFFFFF;
      color: var(--ink);
    }
    button.primary {
      background: #4B3E5E;
      color: #FFFFFF;
      border-color: #4B3E5E;
      cursor: pointer;
    }
    .month-tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 20px;
    }
    .month-btn {
      padding: 7px 13px;
      border-radius: 9px;
      border: 1px solid var(--border);
      background: var(--surface);
      cursor: pointer;
      font-size: 12px;
      font-weight: 500;
      color: var(--muted);
    }
    .month-btn.active {
      background: #EDE9FE;
      color: #4B368A;
      border-color: #C7B9FA;
      font-weight: 700;
    }
    .kpis {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 14px;
      margin-bottom: 24px;
    }
    .kpi {
      border-radius: 14px;
      padding: 16px 18px;
      border: 1px solid rgba(0,0,0,0.06);
    }
    .kpi-label { font-size: 12px; font-weight: 600; opacity: 0.85; }
    .kpi-val { font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; margin: 6px 0 2px; }
    .kpi-sub { font-size: 11px; opacity: 0.78; font-variant-numeric: tabular-nums; }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 20px;
      margin-bottom: 20px;
    }
    .card h2 { margin: 0 0 4px; font-size: 17px; }
    .card-sub { font-size: 12px; color: var(--muted); margin-bottom: 16px; }
    .grid-2 { display: grid; grid-template-columns: 1.4fr 1fr; gap: 20px; margin-bottom: 20px; }
    @media (max-width: 980px) { .grid-2 { grid-template-columns: 1fr; } }
    .bar-chart { display: flex; align-items: flex-end; gap: 8px; height: 220px; padding-top: 20px; }
    .bar-col { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 6px; height: 100%; justify-content: flex-end; cursor: pointer; }
    .bar-stack { width: 100%; max-width: 36px; display: flex; flex-direction: column-reverse; border-radius: 7px 7px 0 0; overflow: hidden; background: #F5F2F0; }
    .bar-cash { background: #8AD4B7; }
    .bar-credit { background: #F4A9C1; }
    .bar-lbl { font-size: 11px; color: var(--muted); }
    .bar-val { font-size: 10px; font-variant-numeric: tabular-nums; color: var(--ink); }
    table { width: 100%; border-collapse: collapse; font-size: 12px; font-variant-numeric: tabular-nums; }
    th, td { padding: 9px 10px; border-bottom: 1px solid #F0EAE6; text-align: right; white-space: nowrap; }
    th:first-child, td:first-child, th:nth-child(2), td:nth-child(2) { text-align: left; }
    thead th { background: #FAF6F3; font-weight: 600; color: var(--muted); position: sticky; top: 0; }
    tfoot td { background: #FAF6F3; font-weight: 700; border-top: 2px solid var(--border); }
    .table-wrap { overflow-x: auto; }
    .num-cash { color: var(--mint-ink); font-weight: 600; }
    .num-credit { color: var(--rose-ink); font-weight: 600; }
    .prod-row { margin-bottom: 11px; }
    .prod-head { display: flex; justify-content: space-between; font-size: 12px; margin-bottom: 4px; }
    .prod-track { display: flex; align-items: center; height: 14px; border-radius: 99px; background: #F4EFEA; overflow: hidden; }
    .prod-fill { height: 100%; border-radius: 99px; }
    .prod-bar-qty { font-size: 11px; font-weight: 600; color: var(--ink); margin-left: 8px; white-space: nowrap; font-variant-numeric: tabular-nums; }
    @media print {
      body { padding: 0; background: #fff; }
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div>
        <h1>LUXURY WATCH — รายงานสรุปยอดขายและลูกค้ารายเดือน</h1>
        <div class="subtitle" id="periodSubtitle">กำลังโหลดข้อมูล...</div>
      </div>
      <div class="controls no-print">
        <select id="yearSelect"></select>
        <select id="monthSelect"></select>
        <button class="primary" onclick="window.print()">พิมพ์ / บันทึก PDF</button>
      </div>
    </div>

    <div class="month-tabs no-print" id="monthTabs"></div>
    <div class="kpis" id="kpiGrid"></div>

    <div class="grid-2">
      <div class="card">
        <h2>กราฟยอดขายรายเดือน (เงินสด vs ค้างชำระ/เครดิต)</h2>
        <div class="card-sub">คลิกที่แท่งเดือนเพื่อเลือกดูรายงานเฉพาะเดือนนั้น หรือเลือก "ทั้งหมด" เพื่อดูรวมทั้งปี</div>
        <div class="bar-chart" id="monthlyChart"></div>
      </div>
      <div class="card">
        <h2>10 อันดับสินค้าขายดีที่สุด (Top 10)</h2>
        <div class="card-sub" id="top10Sub">จัดอันดับตามยอดขายรวมและจำนวนชิ้น</div>
        <div id="top10List"></div>
      </div>
    </div>

    <div class="card">
      <h2>สรุปยอดซื้อ ลูกค้าคนสำคัญ 10 ราย (รายเดือน · เงินสด · ค้างชำระ)</h2>
      <div class="card-sub">อมรรัตน์ · เจ๊ฮั้ว · เกียง · นริส · LINE ราคาเขียว · LINE ราคาฟ้า · ตี๋แกรนไชน่า · ก้วงเฮงฮวด · ไค้กี่ · สามารถ</div>
      <div class="table-wrap"><table id="key10Table"></table></div>
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
        <div>
          <h2 style="margin:0;">ตารางสรุปยอดซื้อลูกค้าทั้งหมด (แยก 12 เดือน + เงินสด / ค้างชำระ)</h2>
          <div class="card-sub" style="margin:2px 0 0;">แสดงครบทุกรายชื่อลูกค้าและยอดซื้อสะสม</div>
        </div>
        <input type="text" id="custSearch" class="no-print" placeholder="ค้นหาชื่อลูกค้า..." />
      </div>
      <div class="table-wrap"><table id="allCustTable"></table></div>
    </div>
  </div>

  <script>
    const DATA = ${payload};
    const MONTHS_SHORT = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];
    const MONTHS_FULL = ['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน','กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'];
    const PASTEL_FILLS = ['#C9B6F2','#8AD4B7','#F4A9C1','#9CCDF3','#F6CA88','#F3B29B','#B5DEC9','#D8B7EA','#9CD9D4','#F2BDD5'];

    let state = {
      year: DATA.initialYearKey || '2026',
      month: DATA.initialMonth === 'all' ? 'all' : Number(DATA.initialMonth) || 'all',
      search: ''
    };

    const fmtTHB = (satang) => '฿' + Math.round((satang || 0) / 100).toLocaleString('th-TH');
    const fmtNum = (n) => (n || 0).toLocaleString('th-TH');

    const years = ['all', ...Array.from(new Set(DATA.ledgers.map(l => l.yearKey))).sort((a,b) => b.localeCompare(a))];
    const yearSel = document.getElementById('yearSelect');
    years.forEach(y => {
      const opt = document.createElement('option');
      opt.value = y;
      opt.textContent = y === 'all' ? 'ปี: ทั้งหมด' : 'ปี พ.ศ. ' + (Number(y) + 543) + ' (' + y + ')';
      yearSel.appendChild(opt);
    });
    yearSel.value = state.year;
    yearSel.onchange = (e) => { state.year = e.target.value; render(); };

    const monthSel = document.getElementById('monthSelect');
    const allOpt = document.createElement('option');
    allOpt.value = 'all';
    allOpt.textContent = 'เดือน: ทั้งหมด (ทั้งปี)';
    monthSel.appendChild(allOpt);
    MONTHS_FULL.forEach((m, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx + 1);
      opt.textContent = 'เดือน ' + (idx + 1) + ': ' + m;
      monthSel.appendChild(opt);
    });
    monthSel.value = String(state.month);
    monthSel.onchange = (e) => { state.month = e.target.value === 'all' ? 'all' : Number(e.target.value); render(); };

    document.getElementById('custSearch').oninput = (e) => { state.search = e.target.value.trim().toLowerCase(); renderTablesOnly(); };

    let lastCustomerRows = [];

    function compute() {
      const yearLedgers = state.year === 'all' ? DATA.ledgers : DATA.ledgers.filter(l => l.yearKey === state.year);
      const periodLedgers = state.month === 'all' ? yearLedgers : yearLedgers.filter(l => l.month === state.month);

      let total = 0, cash = 0, credit = 0, bills = 0, units = 0;
      periodLedgers.forEach(l => {
        total += l.totalSalesSatang; cash += l.cashSalesSatang; credit += l.creditSalesSatang;
        bills += l.billsCount; units += l.totalUnits;
      });

      const monthly = MONTHS_SHORT.map((lbl, idx) => {
        const m = idx + 1;
        const ms = yearLedgers.filter(l => l.month === m);
        return {
          month: m,
          label: lbl,
          total: ms.reduce((s,l) => s + l.totalSalesSatang, 0),
          cash: ms.reduce((s,l) => s + l.cashSalesSatang, 0),
          credit: ms.reduce((s,l) => s + l.creditSalesSatang, 0),
        };
      });

      const key10Idx = new Map(DATA.key10.map((n,i) => [n, i]));
      const custMap = new Map();
      DATA.key10.forEach((name, idx) => {
        custMap.set(name, { name, isKey10: true, keyOrder: idx, m: new Array(12).fill(0), total: 0, cash: 0, credit: 0, bills: 0, units: 0 });
      });

      yearLedgers.forEach(l => {
        const mIdx = l.month - 1;
        const inPeriod = state.month === 'all' || l.month === state.month;
        l.customerStats.forEach(c => {
          let row = custMap.get(c.customerName);
          if (!row) {
            const ko = key10Idx.has(c.customerName) ? key10Idx.get(c.customerName) : 999;
            row = { name: c.customerName, isKey10: ko < 999, keyOrder: ko, m: new Array(12).fill(0), total: 0, cash: 0, credit: 0, bills: 0, units: 0 };
            custMap.set(c.customerName, row);
          }
          row.m[mIdx] += c.totalSatang;
          if (inPeriod) {
            row.total += c.totalSatang; row.cash += c.cashSatang; row.credit += c.creditSatang;
            row.bills += c.billsCount; row.units += c.units;
          }
        });
      });

      const customerRows = Array.from(custMap.values()).sort((a,b) => b.total - a.total || a.keyOrder - b.keyOrder);

      const prodMap = new Map();
      periodLedgers.forEach(l => {
        l.productStats.forEach(p => {
          let row = prodMap.get(p.productName);
          if (!row) { row = { name: p.productName, unit: p.unit, units: 0, total: 0 }; prodMap.set(p.productName, row); }
          row.units += p.units; row.total += p.totalSatang;
        });
      });
      const top10 = Array.from(prodMap.values()).sort((a,b) => b.total - a.total).slice(0, 10);

      return { total, cash, credit, bills, units, monthly, customerRows, top10 };
    }

    function renderCustomerTable(elId, rows, totalSales) {
      const denom = Math.max(1, totalSales);
      const thead = '<thead><tr><th>#</th><th>ชื่อลูกค้า</th>' + MONTHS_SHORT.map(m => '<th>' + m + '</th>').join('') + '<th>ยอดซื้อรวม</th><th>เงินสด</th><th>ค้างชำระ (เครดิต)</th><th>บิล / ชิ้น</th><th>สัดส่วน</th></tr></thead>';
      const tbody = '<tbody>' + rows.map((r, i) => {
        const mCells = r.m.map((v, idx) => {
          const dim = state.month !== 'all' && state.month !== (idx + 1) ? 'opacity:0.4;' : '';
          return '<td style="' + dim + '">' + (v > 0 ? Math.round(v/100).toLocaleString('th-TH') : '–') + '</td>';
        }).join('');
        const pct = ((r.total / denom) * 100).toFixed(1) + '%';
        return '<tr><td>' + (i+1) + '</td><td style="font-weight:600">' + r.name + '</td>' + mCells +
          '<td style="font-weight:700">' + fmtTHB(r.total) + '</td>' +
          '<td class="num-cash">' + fmtTHB(r.cash) + '</td>' +
          '<td class="num-credit">' + fmtTHB(r.credit) + '</td>' +
          '<td>' + fmtNum(r.bills) + ' / ' + fmtNum(r.units) + '</td>' +
          '<td>' + pct + '</td></tr>';
      }).join('') + '</tbody>';
      const sumM = MONTHS_SHORT.map((_, idx) => '<td>' + fmtTHB(rows.reduce((s,r) => s + r.m[idx], 0)) + '</td>').join('');
      const sumT = rows.reduce((s,r) => s + r.total, 0);
      const sumCash = rows.reduce((s,r) => s + r.cash, 0);
      const sumCredit = rows.reduce((s,r) => s + r.credit, 0);
      const tfoot = '<tfoot><tr><td colspan="2">รวมทั้งหมด (' + rows.length + ' ราย)</td>' + sumM +
        '<td>' + fmtTHB(sumT) + '</td><td class="num-cash">' + fmtTHB(sumCash) + '</td><td class="num-credit">' + fmtTHB(sumCredit) + '</td><td></td><td></td></tr></tfoot>';
      document.getElementById(elId).innerHTML = thead + tbody + tfoot;
    }

    function renderTablesOnly() {
      const view = compute();
      const k10 = lastCustomerRows.filter(r => r.isKey10).sort((a,b) => a.keyOrder - b.keyOrder);
      renderCustomerTable('key10Table', k10, view.total);
      const filtered = state.search ? lastCustomerRows.filter(r => r.name.toLowerCase().includes(state.search)) : lastCustomerRows;
      renderCustomerTable('allCustTable', filtered, view.total);
    }

    function render() {
      yearSel.value = state.year;
      monthSel.value = String(state.month);
      const view = compute();
      lastCustomerRows = view.customerRows;

      const yrText = state.year === 'all' ? 'ทุกปี' : 'พ.ศ. ' + (Number(state.year) + 543);
      const moText = state.month === 'all' ? 'ทั้งหมด (12 เดือน)' : 'เดือน ' + MONTHS_FULL[state.month - 1];
      document.getElementById('periodSubtitle').textContent = 'ช่วงข้อมูลที่เลือก: ' + yrText + ' · ' + moText + ' · อัปเดตจากฐานข้อมูลจริง';

      // Month Tabs
      const tabsEl = document.getElementById('monthTabs');
      tabsEl.innerHTML = '';
      const addTab = (val, label) => {
        const b = document.createElement('button');
        b.className = 'month-btn' + (state.month === val ? ' active' : '');
        b.textContent = label;
        b.onclick = () => { state.month = val; render(); };
        tabsEl.appendChild(b);
      };
      addTab('all', 'ทั้งหมด (ทั้งปี)');
      MONTHS_SHORT.forEach((m, i) => addTab(i + 1, m));

      // KPIs
      const activeCusts = view.customerRows.filter(c => c.total > 0).length;
      const kpiCards = [
        { bg: 'var(--lav-bg)', fg: 'var(--lav-ink)', label: 'ยอดขายรวมสุทธิ', val: fmtTHB(view.total), sub: fmtNum(view.bills) + ' บิล · ' + fmtNum(view.units) + ' ชิ้น' },
        { bg: 'var(--mint-bg)', fg: 'var(--mint-ink)', label: 'ยอดเงินสดรับชำระแล้ว', val: fmtTHB(view.cash), sub: (view.total ? ((view.cash/view.total)*100).toFixed(1) : '0.0') + '% ของยอดขาย' },
        { bg: 'var(--rose-bg)', fg: 'var(--rose-ink)', label: 'ยอดเครดิต / ค้างชำระ', val: fmtTHB(view.credit), sub: (view.total ? ((view.credit/view.total)*100).toFixed(1) : '0.0') + '% ของยอดขาย' },
        { bg: 'var(--butter-bg)', fg: 'var(--butter-ink)', label: 'จำนวนสินค้าขายออก', val: fmtNum(view.units) + ' ชิ้น', sub: 'จากสินค้า ' + view.top10.length + '+ รุ่น' },
        { bg: 'var(--sky-bg)', fg: 'var(--sky-ink)', label: 'ลูกค้าที่มีการซื้อ', val: activeCusts + ' ราย', sub: 'ลูกค้าสำคัญ 10 ราย + รายอื่น' }
      ];
      document.getElementById('kpiGrid').innerHTML = kpiCards.map(k =>
        '<div class="kpi" style="background:' + k.bg + ';color:' + k.fg + '">' +
          '<div class="kpi-label">' + k.label + '</div>' +
          '<div class="kpi-val">' + k.val + '</div>' +
          '<div class="kpi-sub">' + k.sub + '</div>' +
        '</div>'
      ).join('');

      // Monthly Bar Chart
      const maxBar = Math.max(1, ...view.monthly.map(m => m.total));
      document.getElementById('monthlyChart').innerHTML = view.monthly.map(m => {
        const hPct = Math.round((m.total / maxBar) * 150);
        const cashPct = m.total > 0 ? Math.round((m.cash / m.total) * 100) : 0;
        const creditPct = 100 - cashPct;
        const activeStyle = state.month === m.month ? 'outline:2px solid #5A459E;outline-offset:2px;' : '';
        return '<div class="bar-col" onclick="window.__selectMonth(' + m.month + ')">' +
          '<div class="bar-val">' + (m.total > 0 ? Math.round(m.total / 100000) + 'k' : '0') + '</div>' +
          '<div class="bar-stack" style="height:' + Math.max(4, hPct) + 'px;' + activeStyle + '">' +
            '<div class="bar-cash" style="height:' + cashPct + '%"></div>' +
            '<div class="bar-credit" style="height:' + creditPct + '%"></div>' +
          '</div>' +
          '<div class="bar-lbl">' + m.label + '</div>' +
        '</div>';
      }).join('');
      window.__selectMonth = (m) => { state.month = state.month === m ? 'all' : m; render(); };

      // Top 10 Products
      const maxProd = Math.max(1, ...view.top10.map(p => p.total));
      document.getElementById('top10List').innerHTML = view.top10.length === 0
        ? '<div style="text-align:center;color:var(--muted);padding:32px 0;">ไม่มีรายการขายในเดือนที่เลือก</div>'
        : view.top10.map((p, idx) => {
            const w = Math.max(4, Math.round((p.total / maxProd) * 76));
            return '<div class="prod-row">' +
              '<div class="prod-head"><span><strong>' + String(idx+1).padStart(2,'0') + '.</strong> ' + p.productName + '</span><strong>' + fmtTHB(p.total) + '</strong></div>' +
              '<div class="prod-track"><div class="prod-fill" style="width:' + w + '%;background:' + PASTEL_FILLS[idx % PASTEL_FILLS.length] + '"></div><span class="prod-bar-qty">' + fmtNum(p.units) + ' ' + p.unit + '</span></div>' +
            '</div>';
          }).join('');

      renderTablesOnly();
    }

    render();
  </script>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const yearLabel = initialYearKey === 'all' ? 'AllYears' : String(Number(initialYearKey) + 543);
  const monthLabel = initialMonth === 'all' ? 'FullYear' : `M${String(initialMonth).padStart(2, '0')}`;
  a.href = url;
  a.download = `LuxuryWatch_Pastel_Dashboard_${yearLabel}_${monthLabel}.html`;
  a.click();
  URL.revokeObjectURL(url);
}
