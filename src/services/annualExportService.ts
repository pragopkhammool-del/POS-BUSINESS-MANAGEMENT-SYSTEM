import * as XLSX from 'xlsx';
import { KEY_10_CUSTOMERS, type MonthlyLedger } from '../types/domain';
import { satangToBaht } from '../utils/formatters';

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

export function exportAnnualReportExcel(
  ledgers: MonthlyLedger[],
  yearKey: string,
  monthFilter: number | 'all'
): void {
  const view = aggregateLedgersForPeriod(ledgers, yearKey, monthFilter);
  const yearLabel = yearKey === 'all' ? 'ทุกปี' : `พ.ศ.${Number(yearKey) + 543}`;
  const periodLabel = monthFilter === 'all' ? 'ทั้งปี' : THAI_MONTHS_FULL[monthFilter - 1];

  // Sheet 1: Monthly Overview
  const monthlySheetRows = view.monthlyRows.map((m) => ({
    'เดือน': m.fullLabel,
    'ยอดขายรวม (บาท)': satangToBaht(m.totalSatang),
    'ยอดเงินสด (บาท)': satangToBaht(m.cashSatang),
    'ยอดเครดิต/ค้างชำระ (บาท)': satangToBaht(m.creditSatang),
    'จำนวนบิล': m.billsCount,
    'จำนวนชิ้นที่ขาย': m.units,
    'สัดส่วน (%)': Number(m.sharePct.toFixed(2)),
  }));
  monthlySheetRows.push({
    'เดือน': `รวม (${yearLabel} - ${periodLabel})`,
    'ยอดขายรวม (บาท)': satangToBaht(view.totalSalesSatang),
    'ยอดเงินสด (บาท)': satangToBaht(view.cashSalesSatang),
    'ยอดเครดิต/ค้างชำระ (บาท)': satangToBaht(view.creditSalesSatang),
    'จำนวนบิล': view.billsCount,
    'จำนวนชิ้นที่ขาย': view.totalUnits,
    'สัดส่วน (%)': 100,
  });

  const buildCustomerSheet = (rows: CustomerAnnualSummaryRow[]) =>
    rows.map((c, idx) => {
      const obj: Record<string, string | number> = {
        'อันดับ': idx + 1,
        'ชื่อลูกค้า': c.customerName,
        'กลุ่ม': c.isKey10 ? 'ลูกค้าสำคัญ (10 รายหลัก)' : 'ลูกค้าทั่วไป',
      };
      THAI_MONTHS_SHORT.forEach((mLabel, mIdx) => {
        obj[mLabel] = satangToBaht(c.monthlySatang[mIdx]);
      });
      obj['ยอดซื้อรวมช่วงที่เลือก (บาท)'] = satangToBaht(c.totalSatang);
      obj['เงินสด (บาท)'] = satangToBaht(c.cashSatang);
      obj['ค้างชำระ/เครดิต (บาท)'] = satangToBaht(c.creditSatang);
      obj['จำนวนบิล'] = c.billsCount;
      obj['จำนวนชิ้น'] = c.units;
      obj['สัดส่วน (%)'] = Number(c.sharePct.toFixed(2));
      return obj;
    });

  const key10Rows = view.customerRows
    .filter((c) => c.isKey10)
    .sort((a, b) => a.keyOrder - b.keyOrder);

  const productRows = view.top10Products.map((p) => ({
    'อันดับ': p.rank,
    'สินค้า': p.productName,
    'หน่วย': p.unit,
    'จำนวนที่ขาย': p.units,
    'ยอดขายรวม (บาท)': satangToBaht(p.totalSatang),
    'ราคาเฉลี่ย/หน่วย (บาท)': satangToBaht(p.avgPriceSatang),
    'สัดส่วนรายได้ (%)': Number(p.sharePct.toFixed(2)),
    'ลูกค้าที่ซื้อเด่น': p.topCustomer,
  }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(monthlySheetRows), 'สรุปรายเดือน');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(buildCustomerSheet(key10Rows)), 'ลูกค้าสำคัญ_10ราย');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(buildCustomerSheet(view.customerRows)), 'ลูกค้าทั้งหมด');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(productRows), 'Top10_สินค้าขายดี');

  XLSX.writeFile(wb, `LuxuryWatch_AnnualDashboard_${yearLabel}_${periodLabel}.xlsx`);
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
