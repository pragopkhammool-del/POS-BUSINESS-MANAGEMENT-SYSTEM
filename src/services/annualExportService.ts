import ExcelJS from 'exceljs';
import { KEY_10_CUSTOMERS, type MonthlyLedger } from '../types/domain';
import { satangToBaht } from '../utils/formatters';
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

export async function exportAnnualReportExcel(
  ledgers: MonthlyLedger[],
  yearKey: string,
  monthFilter: number | 'all'
): Promise<void> {
  const view = aggregateLedgersForPeriod(ledgers, yearKey, monthFilter);
  const yearLabel = yearKey === 'all' ? 'ทุกปี' : `พ.ศ.${Number(yearKey) + 543}`;
  const periodLabel = monthFilter === 'all' ? 'ทั้งปี' : THAI_MONTHS_FULL[monthFilter - 1];
  const generatedAt = new Date().toLocaleString('th-TH');

  const wb = new ExcelJS.Workbook();
  wb.creator = 'LUXURY WATCH POS';
  wb.created = new Date();

  const totalBaht = satangToBaht(view.totalSalesSatang);
  const cashBaht = satangToBaht(view.cashSalesSatang);
  const creditBaht = satangToBaht(view.creditSalesSatang);
  const cashPct = totalBaht > 0 ? (cashBaht / totalBaht) * 100 : 0;
  const creditPct = totalBaht > 0 ? (creditBaht / totalBaht) * 100 : 0;

  // =========================================================================
  // SHEET 1: DASHBOARD สรุปภาพรวม (Pastel Executive Dashboard + Embedded Charts)
  // =========================================================================
  const dash = wb.addWorksheet('Dashboard_สรุปภาพรวม', {
    properties: { tabColor: { argb: 'FFC7B9FA' } },
  });

  // Set 10 clean columns across the Dashboard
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
    `LUXURY WATCH — แดชบอร์ดสรุปยอดขาย ลูกค้า และสินค้าขายดี (${yearLabel} · ${periodLabel})`,
    `สรุปรายเดือน ยอดเงินสด ค้างชำระ (เครดิต) ลูกค้าสำคัญ 10 ราย และ Top 10 สินค้าขายดี · ส่งออกเมื่อ ${generatedAt}`,
    10
  );

  const afterKpiRow = drawKpiCardsRow(
    dash,
    4,
    [
      {
        label: 'ยอดขายรวมสุทธิ',
        value: totalBaht,
        numFmt: '"฿"#,##0',
        sub: `${view.billsCount.toLocaleString('th-TH')} บิล · ${view.totalUnits.toLocaleString('th-TH')} ชิ้น`,
        palette: 'lavender',
      },
      {
        label: 'ยอดเงินสดรับชำระแล้ว',
        value: cashBaht,
        numFmt: '"฿"#,##0',
        sub: `คิดเป็น ${cashPct.toFixed(1)}% ของยอดขาย`,
        palette: 'mint',
      },
      {
        label: 'ยอดเครดิต / ค้างชำระ',
        value: creditBaht,
        numFmt: '"฿"#,##0',
        sub: `คิดเป็น ${creditPct.toFixed(1)}% ของยอดขาย`,
        palette: 'rose',
      },
      {
        label: 'จำนวนสินค้าขายออก',
        value: view.totalUnits,
        numFmt: '#,##0" ชิ้น"',
        sub: `จากสินค้าที่มีการซื้อ ${view.allProducts.length} รุ่น`,
        palette: 'butter',
      },
      {
        label: 'ลูกค้าที่มียอดซื้อ',
        value: view.activeCustomersCount,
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

    r.getCell(3).value = cTotal;
    styleDataCell(r.getCell(3), { zebra, align: 'right', bold: true, numFmt: '#,##0' });

    r.getCell(4).value = cCash;
    styleDataCell(r.getCell(4), { zebra, align: 'right', colorArgb: 'FF1F6F56', numFmt: '#,##0' });

    r.getCell(5).value = cCredit;
    styleDataCell(r.getCell(5), {
      zebra,
      align: 'right',
      colorArgb: cCredit > 0 ? 'FFA63C60' : 'FF6E6771',
      fillArgb: cCredit > 0 ? 'FFFFF1F4' : undefined,
      bold: cCredit > 0,
      numFmt: '#,##0',
    });

    r.getCell(6).value = c.billsCount;
    styleDataCell(r.getCell(6), { zebra, align: 'right', numFmt: '#,##0' });

    r.getCell(7).value = c.units;
    styleDataCell(r.getCell(7), { zebra, align: 'right', numFmt: '#,##0' });

    r.getCell(8).value = c.sharePct / 100;
    styleDataCell(r.getCell(8), { zebra, align: 'right', numFmt: '0.0%' });

    r.getCell(9).value = cCredit > 0 ? 'มียอดค้างชำระ' : cTotal > 0 ? 'ชำระครบแล้ว' : 'ยังไม่มียอดช่วงนี้';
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

  // Monthly Quick Summary right below on Dashboard
  drawSectionHeader(
    dash,
    curRow,
    1,
    10,
    `ตารางสรุปยอดขาย 12 เดือน (${yearLabel})`,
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
  view.monthlyRows.forEach((m, idx) => {
    const r = dash.getRow(curRow);
    r.height = 20;
    const zebra = idx % 2 === 1;
    const tot = satangToBaht(m.totalSatang);
    const csh = satangToBaht(m.cashSatang);
    const crd = satangToBaht(m.creditSatang);
    const cashRatio = tot > 0 ? csh / tot : 0;
    const isSelected = monthFilter === m.month;

    r.getCell(1).value = m.month;
    styleDataCell(r.getCell(1), { zebra, align: 'center', fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    r.getCell(2).value = m.fullLabel;
    styleDataCell(r.getCell(2), { zebra, align: 'left', bold: isSelected || tot > 0, fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    r.getCell(3).value = tot;
    styleDataCell(r.getCell(3), { zebra, align: 'right', bold: true, numFmt: '#,##0', fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    r.getCell(4).value = csh;
    styleDataCell(r.getCell(4), { zebra, align: 'right', colorArgb: 'FF1F6F56', numFmt: '#,##0', fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    r.getCell(5).value = crd;
    styleDataCell(r.getCell(5), { zebra, align: 'right', colorArgb: crd > 0 ? 'FFA63C60' : 'FF6E6771', numFmt: '#,##0', fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    r.getCell(6).value = m.billsCount;
    styleDataCell(r.getCell(6), { zebra, align: 'right', numFmt: '#,##0', fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    r.getCell(7).value = m.units;
    styleDataCell(r.getCell(7), { zebra, align: 'right', numFmt: '#,##0', fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    r.getCell(8).value = m.sharePct / 100;
    styleDataCell(r.getCell(8), { zebra, align: 'right', numFmt: '0.0%', fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    r.getCell(9).value = cashRatio;
    styleDataCell(r.getCell(9), { zebra, align: 'right', numFmt: '0.0%', fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    r.getCell(10).value = isSelected ? 'เดือนที่เลือกดูรายงาน' : tot > 0 ? 'มีรายการขาย' : '-';
    styleDataCell(r.getCell(10), { zebra, align: 'center', colorArgb: isSelected ? 'FF4B368A' : 'FF6E6771', fillArgb: isSelected ? 'FFEDE9FE' : undefined });

    curRow++;
  });
  const mLast = curRow - 1;
  const mtRow = dash.getRow(curRow);
  mtRow.getCell(1).value = '';
  mtRow.getCell(2).value = `รวมทั้งปี (${yearLabel})`;
  mtRow.getCell(3).value = { formula: `SUM(C${mFirst}:C${mLast})` };
  mtRow.getCell(3).numFmt = '"฿"#,##0';
  mtRow.getCell(4).value = { formula: `SUM(D${mFirst}:D${mLast})` };
  mtRow.getCell(4).numFmt = '"฿"#,##0';
  mtRow.getCell(5).value = { formula: `SUM(E${mFirst}:E${mLast})` };
  mtRow.getCell(5).numFmt = '"฿"#,##0';
  mtRow.getCell(6).value = { formula: `SUM(F${mFirst}:F${mLast})` };
  mtRow.getCell(6).numFmt = '#,##0';
  mtRow.getCell(7).value = { formula: `SUM(G${mFirst}:G${mLast})` };
  mtRow.getCell(7).numFmt = '#,##0';
  mtRow.getCell(8).value = { formula: `SUM(H${mFirst}:H${mLast})` };
  mtRow.getCell(8).numFmt = '0.0%';
  mtRow.getCell(9).value = { formula: `IF(C${curRow}>0,D${curRow}/C${curRow},0)` };
  mtRow.getCell(9).numFmt = '0.0%';
  mtRow.getCell(10).value = '';
  styleTotalRow(mtRow, 1, 10);
  for (let c = 3; c <= 9; c++) {
    mtRow.getCell(c).alignment = { vertical: 'middle', horizontal: 'right' };
  }

  // =========================================================================
  // SHEET 2: สรุปรายเดือน (Detail Sheet with Freeze & AutoFilter)
  // =========================================================================
  const wsMonthly = wb.addWorksheet('สรุปรายเดือน', {
    properties: { tabColor: { argb: 'FFA5DFC7' } },
    views: [{ state: 'frozen', ySplit: 3 }],
  });
  wsMonthly.columns = [
    { width: 18 },
    { width: 20 },
    { width: 20 },
    { width: 22 },
    { width: 14 },
    { width: 18 },
    { width: 14 },
  ];
  drawHeroBanner(wsMonthly, `สรุปยอดขายรายเดือน — ${yearLabel}`, `ช่วงข้อมูล: ${periodLabel} · อัปเดต ${generatedAt}`, 7);
  wsMonthly.views = [{ state: 'frozen', ySplit: 4, showGridLines: true }];

  const mHead = wsMonthly.getRow(4);
  ['เดือน', 'ยอดขายรวม (บาท)', 'ยอดเงินสด (บาท)', 'ยอดเครดิต/ค้างชำระ (บาท)', 'จำนวนบิล', 'จำนวนชิ้นที่ขาย', 'สัดส่วน (%)'].forEach((h, i) => {
    const cell = mHead.getCell(i + 1);
    cell.value = h;
    cell.alignment = { vertical: 'middle', horizontal: i === 0 ? 'left' : 'right' };
  });
  styleTableHeaderRow(mHead, 1, 7, 'FFE3F6EE', 'FF1F6F56');

  view.monthlyRows.forEach((m, idx) => {
    const r = wsMonthly.getRow(5 + idx);
    r.height = 21;
    const zebra = idx % 2 === 1;
    r.getCell(1).value = m.fullLabel;
    styleDataCell(r.getCell(1), { zebra, align: 'left', bold: true });
    r.getCell(2).value = satangToBaht(m.totalSatang);
    styleDataCell(r.getCell(2), { zebra, align: 'right', bold: true, numFmt: '#,##0' });
    r.getCell(3).value = satangToBaht(m.cashSatang);
    styleDataCell(r.getCell(3), { zebra, align: 'right', colorArgb: 'FF1F6F56', numFmt: '#,##0' });
    r.getCell(4).value = satangToBaht(m.creditSatang);
    styleDataCell(r.getCell(4), { zebra, align: 'right', colorArgb: 'FFA63C60', numFmt: '#,##0' });
    r.getCell(5).value = m.billsCount;
    styleDataCell(r.getCell(5), { zebra, align: 'right', numFmt: '#,##0' });
    r.getCell(6).value = m.units;
    styleDataCell(r.getCell(6), { zebra, align: 'right', numFmt: '#,##0' });
    r.getCell(7).value = m.sharePct / 100;
    styleDataCell(r.getCell(7), { zebra, align: 'right', numFmt: '0.00%' });
  });

  const mSumRow = wsMonthly.getRow(17);
  mSumRow.getCell(1).value = `รวมทั้งปี (${yearLabel})`;
  mSumRow.getCell(2).value = { formula: 'SUM(B5:B16)' };
  mSumRow.getCell(2).numFmt = '"฿"#,##0';
  mSumRow.getCell(3).value = { formula: 'SUM(C5:C16)' };
  mSumRow.getCell(3).numFmt = '"฿"#,##0';
  mSumRow.getCell(4).value = { formula: 'SUM(D5:D16)' };
  mSumRow.getCell(4).numFmt = '"฿"#,##0';
  mSumRow.getCell(5).value = { formula: 'SUM(E5:E16)' };
  mSumRow.getCell(5).numFmt = '#,##0';
  mSumRow.getCell(6).value = { formula: 'SUM(F5:F16)' };
  mSumRow.getCell(6).numFmt = '#,##0';
  mSumRow.getCell(7).value = { formula: 'SUM(G5:G16)' };
  mSumRow.getCell(7).numFmt = '0.00%';
  styleTotalRow(mSumRow, 1, 7);
  for (let c = 2; c <= 7; c++) mSumRow.getCell(c).alignment = { vertical: 'middle', horizontal: 'right' };

  // =========================================================================
  // SHEETS 3 & 4: ลูกค้าสำคัญ 10 ราย & ลูกค้าทั้งหมด (12-month horizontal breakdown)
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
    drawHeroBanner(ws, `${sheetTitle} — ${yearLabel} (${periodLabel})`, `ตารางสรุปยอดซื้อรายเดือน แยกเงินสด / ค้างชำระ (เครดิต)`, totalCols);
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

    rows.forEach((c, idx) => {
      const r = ws.getRow(5 + idx);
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

      r.getCell(16).value = totB;
      styleDataCell(r.getCell(16), { zebra, align: 'right', bold: true, numFmt: '#,##0' });
      r.getCell(17).value = cashB;
      styleDataCell(r.getCell(17), { zebra, align: 'right', colorArgb: 'FF1F6F56', numFmt: '#,##0' });
      r.getCell(18).value = credB;
      styleDataCell(r.getCell(18), { zebra, align: 'right', colorArgb: credB > 0 ? 'FFA63C60' : 'FF6E6771', numFmt: '#,##0' });
      r.getCell(19).value = c.billsCount;
      styleDataCell(r.getCell(19), { zebra, align: 'right', numFmt: '#,##0' });
      r.getCell(20).value = c.units;
      styleDataCell(r.getCell(20), { zebra, align: 'right', numFmt: '#,##0' });
      r.getCell(21).value = c.sharePct / 100;
      styleDataCell(r.getCell(21), { zebra, align: 'right', numFmt: '0.00%' });
    });

    if (rows.length > 0) {
      const sumR = ws.getRow(5 + rows.length);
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
  // SHEET 5: Top 10 สินค้าขายดี
  // =========================================================================
  const wsProd = wb.addWorksheet('Top10_สินค้าขายดี', {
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
  drawHeroBanner(wsProd, `สินค้าขายดีที่สุด 10 อันดับแรก (${yearLabel} · ${periodLabel})`, `จัดอันดับตามยอดขายรวมและจำนวนชิ้น`, 8);
  wsProd.views = [{ state: 'frozen', ySplit: 4, showGridLines: true }];

  const pHead = wsProd.getRow(4);
  ['อันดับ', 'สินค้า', 'หน่วย', 'จำนวนที่ขาย', 'ยอดขายรวม (บาท)', 'ราคาเฉลี่ย/หน่วย (บาท)', 'สัดส่วนรายได้', 'ลูกค้าที่ซื้อเด่น'].forEach((h, i) => {
    const cell = pHead.getCell(i + 1);
    cell.value = h;
    cell.alignment = { vertical: 'middle', horizontal: i === 0 || i === 2 ? 'center' : i === 1 || i === 7 ? 'left' : 'right' };
  });
  styleTableHeaderRow(pHead, 1, 8, 'FFFDE8EE', 'FFA63C60');

  view.top10Products.forEach((p, idx) => {
    const r = wsProd.getRow(5 + idx);
    r.height = 21;
    const zebra = idx % 2 === 1;
    r.getCell(1).value = p.rank;
    styleDataCell(r.getCell(1), { zebra, align: 'center', bold: true });
    r.getCell(2).value = p.productName;
    styleDataCell(r.getCell(2), { zebra, align: 'left', bold: true });
    r.getCell(3).value = p.unit;
    styleDataCell(r.getCell(3), { zebra, align: 'center' });
    r.getCell(4).value = p.units;
    styleDataCell(r.getCell(4), { zebra, align: 'right', bold: true, colorArgb: 'FF4B368A', numFmt: '#,##0' });
    r.getCell(5).value = satangToBaht(p.totalSatang);
    styleDataCell(r.getCell(5), { zebra, align: 'right', bold: true, numFmt: '#,##0' });
    r.getCell(6).value = satangToBaht(p.avgPriceSatang);
    styleDataCell(r.getCell(6), { zebra, align: 'right', numFmt: '#,##0' });
    r.getCell(7).value = p.sharePct / 100;
    styleDataCell(r.getCell(7), { zebra, align: 'right', numFmt: '0.00%' });
    r.getCell(8).value = p.topCustomer;
    styleDataCell(r.getCell(8), { zebra, align: 'left', colorArgb: 'FF1F6F56' });
  });

  if (view.top10Products.length > 0) {
    const pSum = wsProd.getRow(5 + view.top10Products.length);
    const lastP = 4 + view.top10Products.length;
    pSum.getCell(1).value = '';
    pSum.getCell(2).value = `รวม Top ${view.top10Products.length} สินค้า`;
    pSum.getCell(3).value = '';
    pSum.getCell(4).value = { formula: `SUM(D5:D${lastP})` };
    pSum.getCell(4).numFmt = '#,##0';
    pSum.getCell(5).value = { formula: `SUM(E5:E${lastP})` };
    pSum.getCell(5).numFmt = '"฿"#,##0';
    pSum.getCell(6).value = '';
    pSum.getCell(7).value = { formula: `SUM(G5:G${lastP})` };
    pSum.getCell(7).numFmt = '0.00%';
    pSum.getCell(8).value = '';
    styleTotalRow(pSum, 1, 8);
    [4, 5, 7].forEach((c) => (pSum.getCell(c).alignment = { vertical: 'middle', horizontal: 'right' }));
  }

  await downloadExcelWorkbook(wb, `LuxuryWatch_AnnualDashboard_${yearLabel}_${periodLabel}.xlsx`);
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
