import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { ArrowUpRight, ArrowDownRight, FileSpreadsheet, ShoppingBag, PackagePlus } from 'lucide-react';
import { useStoreData } from '../contexts/StoreDataContext';
import { useAuth } from '../contexts/AuthContext';
import {
  calcPctDelta,
  formatNumber,
  formatTHB,
  formatThaiDate,
  getBangkokDateParts,
  getMondayToSundayRange,
  satangToBaht,
} from '../utils/formatters';
import type { NavRoute } from '../layouts/AppShell';

type DatePreset =
  | 'today'
  | 'yesterday'
  | 'last7'
  | 'this_week'
  | 'last_week'
  | 'this_month'
  | 'last_month'
  | 'quarter'
  | 'this_year'
  | 'last_year'
  | 'custom';

interface DashboardPageProps {
  onNavigate: (route: NavRoute) => void;
}

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const {
    products,
    productCosts,
    customers,
    stockBalances,
    sales,
    financialTransactions,
    customerPayments,
    settings,
    lastSyncedAt,
  } = useStoreData();
  const { canViewCosts } = useAuth();

  const { dateKey: todayKey, monthKey: thisMonthKey, yearKey: thisYearKey } = getBangkokDateParts();
  const [preset, setPreset] = useState<DatePreset>('this_year');
  const [customStart, setCustomStart] = useState(thisMonthKey + '-01');
  const [customEnd, setCustomEnd] = useState(todayKey);
  const [customerFilter, setCustomerFilter] = useState('all');
  const [channelFilter, setChannelFilter] = useState('all');
  const [paymentFilter, setPaymentFilter] = useState('all');
  const [drillDate, setDrillDate] = useState<string | null>(null);

  const dateRange = useMemo(() => {
    const todayDate = new Date(`${todayKey}T12:00:00Z`);
    const shiftDays = (d: number) => new Date(todayDate.getTime() + d * 86400000).toISOString().slice(0, 10);
    const { startKey: thisWeekStart, endKey: thisWeekEnd } = getMondayToSundayRange(todayDate);

    switch (preset) {
      case 'today':
        return { start: todayKey, end: todayKey };
      case 'yesterday': {
        const y = shiftDays(-1);
        return { start: y, end: y };
      }
      case 'last7':
        return { start: shiftDays(-6), end: todayKey };
      case 'this_week':
        return { start: thisWeekStart, end: thisWeekEnd };
      case 'last_week': {
        const prev = new Date(new Date(`${thisWeekStart}T12:00:00Z`).getTime() - 7 * 86400000);
        const r = getMondayToSundayRange(prev);
        return { start: r.startKey, end: r.endKey };
      }
      case 'this_month':
        return { start: `${thisMonthKey}-01`, end: `${thisMonthKey}-31` };
      case 'last_month': {
        const [y, m] = thisMonthKey.split('-').map(Number);
        const pm = m === 1 ? 12 : m - 1;
        const py = m === 1 ? y - 1 : y;
        const mk = `${py}-${String(pm).padStart(2, '0')}`;
        return { start: `${mk}-01`, end: `${mk}-31` };
      }
      case 'quarter': {
        const m = Number(thisMonthKey.slice(5, 7));
        const qStartMonth = Math.floor((m - 1) / 3) * 3 + 1;
        const qEndMonth = qStartMonth + 2;
        return {
          start: `${thisYearKey}-${String(qStartMonth).padStart(2, '0')}-01`,
          end: `${thisYearKey}-${String(qEndMonth).padStart(2, '0')}-31`,
        };
      }
      case 'this_year':
        return { start: `${thisYearKey}-01-01`, end: `${thisYearKey}-12-31` };
      case 'last_year': {
        const ly = String(Number(thisYearKey) - 1);
        return { start: `${ly}-01-01`, end: `${ly}-12-31` };
      }
      case 'custom':
        return { start: customStart, end: customEnd };
    }
  }, [preset, todayKey, thisMonthKey, thisYearKey, customStart, customEnd]);

  const activeSales = useMemo(
    () => sales.filter((s) => s.status !== 'cancelled' && s.status !== 'returned'),
    [sales]
  );

  const filteredSales = useMemo(() => {
    return activeSales.filter((s) => {
      if (s.dateKey < dateRange.start || s.dateKey > dateRange.end) return false;
      if (customerFilter !== 'all' && s.customerId !== customerFilter) return false;
      if (channelFilter !== 'all' && s.saleChannel !== channelFilter) return false;
      if (paymentFilter !== 'all' && s.paymentMethod !== paymentFilter) return false;
      return true;
    });
  }, [activeSales, dateRange, customerFilter, channelFilter, paymentFilter]);

  const filteredFinTxs = useMemo(() => {
    return financialTransactions.filter((t) => {
      if (t.status === 'voided') return false;
      if (t.dateKey < dateRange.start || t.dateKey > dateRange.end) return false;
      return true;
    });
  }, [financialTransactions, dateRange]);

  // Core KPI Calculations (All derived strictly from real Firestore records)
  const kpis = useMemo(() => {
    const yesterdayKey = new Date(new Date(`${todayKey}T12:00:00Z`).getTime() - 86400000)
      .toISOString()
      .slice(0, 10);
    const { startKey: weekStart, endKey: weekEnd } = getMondayToSundayRange();
    const prevWeekStart = new Date(new Date(`${weekStart}T12:00:00Z`).getTime() - 7 * 86400000)
      .toISOString()
      .slice(0, 10);
    const prevWeekEnd = new Date(new Date(`${weekEnd}T12:00:00Z`).getTime() - 7 * 86400000)
      .toISOString()
      .slice(0, 10);
    const [y, m] = thisMonthKey.split('-').map(Number);
    const prevMonthKey = `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, '0')}`;
    const prevYearKey = String(Number(thisYearKey) - 1);

    const sumRange = (list: typeof activeSales, start: string, end: string) =>
      list
        .filter((s) => s.dateKey >= start && s.dateKey <= end)
        .reduce((acc, s) => acc + s.grandTotalSatang, 0);

    const todaySales = sumRange(activeSales, todayKey, todayKey);
    const yesterdaySales = sumRange(activeSales, yesterdayKey, yesterdayKey);
    const thisWeekSales = sumRange(activeSales, weekStart, weekEnd);
    const lastWeekSales = sumRange(activeSales, prevWeekStart, prevWeekEnd);
    const thisMonthSales = sumRange(activeSales, `${thisMonthKey}-01`, `${thisMonthKey}-31`);
    const lastMonthSales = sumRange(activeSales, `${prevMonthKey}-01`, `${prevMonthKey}-31`);
    const thisYearSales = sumRange(activeSales, `${thisYearKey}-01-01`, `${thisYearKey}-12-31`);
    const lastYearSales = sumRange(activeSales, `${prevYearKey}-01-01`, `${prevYearKey}-12-31`);
    const allTimeSales = activeSales.reduce((acc, s) => acc + s.grandTotalSatang, 0);

    const filteredGross = filteredSales.reduce((a, s) => a + s.grandTotalSatang, 0);
    const filteredPaid = filteredSales.reduce((a, s) => a + s.paidAmountSatang, 0);
    const filteredCredit = filteredSales.reduce((a, s) => a + s.outstandingSatang, 0);
    const filteredCash = filteredGross - filteredCredit;

    const arPaymentsInRange = customerPayments
      .filter((p) => p.dateKey >= dateRange.start && p.dateKey <= dateRange.end && !p.documentNumber.startsWith('REC-POS') && !p.documentNumber.startsWith('REC-SO'))
      .reduce((a, p) => a + p.amountSatang, 0);

    const actualCashReceived = filteredPaid + arPaymentsInRange;

    const totalReceivables = customers.reduce((a, c) => a + (c.outstandingBalanceSatang || 0), 0);
    const overdueReceivables = activeSales
      .filter((s) => s.outstandingSatang > 0 && s.dueDate && s.dueDate < todayKey)
      .reduce((a, s) => a + s.outstandingSatang, 0);

    const otherIncome = filteredFinTxs
      .filter((t) => t.txType === 'income')
      .reduce((a, t) => a + t.amountSatang, 0);
    const totalExpenses = filteredFinTxs
      .filter((t) => t.txType === 'expense')
      .reduce((a, t) => a + t.amountSatang, 0);

    const totalStockInUnits = stockBalances.reduce((a, b) => a + (b.totalIn || 0), 0);
    const totalStockOutUnits = stockBalances.reduce((a, b) => a + (b.totalOut || 0), 0);
    const totalStockOnHand = stockBalances.reduce((a, b) => a + (b.quantityOnHand || 0), 0);

    let inventoryValueSatang = 0;
    let lowStockCount = 0;
    for (const prod of products) {
      const bal = stockBalances.find((b) => b.productId === prod.id);
      const qty = bal?.quantityOnHand || 0;
      const avail = bal?.availableQuantity || 0;
      if (avail <= (prod.minStock || 5)) lowStockCount++;
      const cost = productCosts[prod.id]?.weightedAvgCostSatang || productCosts[prod.id]?.purchasePriceSatang || 0;
      inventoryValueSatang += qty * cost;
    }

    // Approximate COGS from current weighted average cost for recorded sales when itemCost isn't loaded
    const purchaseTotalSatang = filteredFinTxs
      .filter((t) => t.txType === 'expense' && (t.category.includes('ซื้อ') || t.category.includes('ตัวเรือน') || t.category.includes('เครื่อง')))
      .reduce((a, t) => a + t.amountSatang, 0);
    const operatingExpenseSatang = Math.max(0, totalExpenses - purchaseTotalSatang);

    const estimatedGrossProfit = filteredGross - purchaseTotalSatang;
    const netProfit = estimatedGrossProfit + otherIncome - operatingExpenseSatang;

    return {
      todaySales,
      yesterdaySales,
      todayDelta: calcPctDelta(todaySales, yesterdaySales),
      thisWeekSales,
      weekDelta: calcPctDelta(thisWeekSales, lastWeekSales),
      thisMonthSales,
      monthDelta: calcPctDelta(thisMonthSales, lastMonthSales),
      thisYearSales,
      yearDelta: calcPctDelta(thisYearSales, lastYearSales),
      allTimeSales,
      filteredGross,
      actualCashReceived,
      filteredCash,
      filteredCredit,
      totalReceivables,
      overdueReceivables,
      purchaseTotalSatang,
      estimatedGrossProfit,
      netProfit,
      totalExpenses,
      totalStockInUnits,
      totalStockOutUnits,
      totalStockOnHand,
      inventoryValueSatang,
      lowStockCount,
      customerCount: customers.length,
    };
  }, [
    activeSales,
    filteredSales,
    filteredFinTxs,
    customerPayments,
    customers,
    stockBalances,
    products,
    productCosts,
    todayKey,
    thisMonthKey,
    thisYearKey,
    dateRange,
  ]);

  // Monthly 12-Month Chart
  const monthlySeries = useMemo(() => {
    const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
    const targetYear = dateRange.start.slice(0, 4);
    return months.map((label, idx) => {
      const mk = `${targetYear}-${String(idx + 1).padStart(2, '0')}`;
      const salesSum = activeSales
        .filter((s) => s.monthKey === mk)
        .reduce((a, s) => a + s.grandTotalSatang, 0);
      const expenseSum = financialTransactions
        .filter((t) => t.status !== 'voided' && t.monthKey === mk && t.txType === 'expense')
        .reduce((a, t) => a + t.amountSatang, 0);
      const incomeSum = financialTransactions
        .filter((t) => t.status !== 'voided' && t.monthKey === mk && t.txType === 'income')
        .reduce((a, t) => a + t.amountSatang, 0);
      return {
        month: label,
        monthKey: mk,
        sales: satangToBaht(salesSum),
        expense: satangToBaht(expenseSum),
        income: satangToBaht(salesSum + incomeSum),
        profit: satangToBaht(salesSum + incomeSum - expenseSum),
      };
    });
  }, [activeSales, financialTransactions, dateRange.start]);

  // Daily trend (up to 31 days)
  const dailySeries = useMemo(() => {
    const map = new Map<string, number>();
    filteredSales.forEach((s) => {
      map.set(s.dateKey, (map.get(s.dateKey) || 0) + satangToBaht(s.grandTotalSatang));
    });
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-30)
      .map(([dateKey, total]) => ({ dateKey, label: dateKey.slice(5), total }));
  }, [filteredSales]);

  // Top 10 Customers
  const topCustomers = useMemo(() => {
    const map = new Map<string, number>();
    filteredSales.forEach((s) => {
      map.set(s.customerNameSnapshot, (map.get(s.customerNameSnapshot) || 0) + satangToBaht(s.grandTotalSatang));
    });
    return Array.from(map.entries())
      .map(([name, total]) => ({ name, total }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 10);
  }, [filteredSales]);

  // Cash vs Credit Pie
  const paymentMix = useMemo(() => {
    const cash = satangToBaht(kpis.filteredCash);
    const credit = satangToBaht(kpis.filteredCredit);
    return [
      { name: 'เงินสด / โอน / QR', value: cash },
      { name: 'ขายเครดิต', value: credit },
    ].filter((d) => d.value > 0);
  }, [kpis.filteredCash, kpis.filteredCredit]);

  // 31-day Heatmap for current selected month
  const heatmapDays = useMemo(() => {
    const mk = dateRange.end.slice(0, 7);
    const maxSale = Math.max(
      1,
      ...Array.from({ length: 31 }, (_, i) => {
        const dk = `${mk}-${String(i + 1).padStart(2, '0')}`;
        return filteredSales.filter((s) => s.dateKey === dk).reduce((a, s) => a + s.grandTotalSatang, 0);
      })
    );
    return Array.from({ length: 31 }, (_, i) => {
      const day = i + 1;
      const dk = `${mk}-${String(day).padStart(2, '0')}`;
      const sum = filteredSales.filter((s) => s.dateKey === dk).reduce((a, s) => a + s.grandTotalSatang, 0);
      return { day, dateKey: dk, sumSatang: sum, intensity: sum / maxSale };
    });
  }, [filteredSales, dateRange.end]);

  const drillTransactions = useMemo(() => {
    if (!drillDate) return filteredSales.slice(0, 12);
    return filteredSales.filter((s) => s.dateKey === drillDate);
  }, [filteredSales, drillDate]);

  const isEmpty = products.length === 0 && sales.length === 0 && customers.length === 0;

  return (
    <div className="space-y-6">
      {/* Quick Onboarding Banner only when database has no records yet */}
      {isEmpty && (
        <div className="bg-white dark:bg-[#18191E] border border-[#C9A45C]/40 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-1.5">
            <h2 className="font-display text-2xl font-semibold">เริ่มต้นใช้งานระบบฐานข้อมูลจริง</h2>
            <p className="text-sm text-[#24262C]/75 dark:text-[#F5F3EE]/70 max-w-2xl">
              เชื่อมต่อ Firebase Firestore เรียบร้อยแล้ว ขณะนี้ยังไม่มีรายการสินค้าหรือประวัติธุรกรรม คุณสามารถนำเข้าไฟล์ <span className="font-mono">สำคัญรายงานจัดการงบปี 2569.xlsx</span> หรือเพิ่มสินค้าและเปิดบิลขายแรกได้ทันที
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              onClick={() => onNavigate('import_excel')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-medium cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>นำเข้าไฟล์ Excel</span>
            </button>
            <button
              onClick={() => onNavigate('products')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[#101014]/20 dark:border-white/20 text-xs font-medium cursor-pointer"
            >
              <PackagePlus className="w-4 h-4" />
              <span>เพิ่มสินค้า</span>
            </button>
            <button
              onClick={() => onNavigate('pos')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[#101014]/20 dark:border-white/20 text-xs font-medium cursor-pointer"
            >
              <ShoppingBag className="w-4 h-4" />
              <span>เปิดหน้า POS</span>
            </button>
          </div>
        </div>
      )}

      {/* Pastel Annual Dashboard Quick Access */}
      <div className="rounded-xl border border-[#DFD6EA] dark:border-white/10 bg-gradient-to-r from-[#FFF5F8] via-[#F4FBF8] to-[#F2EEFC] dark:from-[#211B29] dark:via-[#182220] dark:to-[#1C1A29] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-0.5">
          <div className="text-sm font-semibold text-[#231F28] dark:text-[#F6F4FA]">
            แดชบอร์ดสรุปยอดขายประจำปี (โทนพาสเทล) · สรุปลูกค้า 10 รายหลัก &amp; Top 10 สินค้าขายดี
          </div>
          <p className="text-xs text-[#5E5768] dark:text-[#C8C2D4]">
            เลือกดูรายเดือนหรือทั้งปี แยกยอดซื้อ เงินสด/ค้างชำระ บันทึกรายการขาย 6,680 รายการลง Firebase และดาวน์โหลดเป็นไฟล์แดชบอร์ด HTML / Excel
          </p>
        </div>
        <button
          onClick={() => onNavigate('annual_report')}
          className="px-4 py-2 rounded-lg bg-[#5B478A] hover:bg-[#4C3A77] text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
        >
          เปิดแดชบอร์ดยอดขายประจำปี
        </button>
      </div>

      {/* Filter Bar */}
      <section className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['today', 'วันนี้'],
                ['yesterday', 'เมื่อวาน'],
                ['last7', '7 วัน'],
                ['this_week', 'สัปดาห์นี้'],
                ['last_week', 'สัปดาห์ก่อน'],
                ['this_month', 'เดือนนี้'],
                ['last_month', 'เดือนก่อน'],
                ['quarter', 'ไตรมาส'],
                ['this_year', 'ปีนี้'],
                ['last_year', 'ปีก่อน'],
                ['custom', 'กำหนดเอง'],
              ] as [DatePreset, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => {
                  setPreset(key);
                  setDrillDate(null);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  preset === key
                    ? 'bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014]'
                    : 'bg-[#F5F3EE] dark:bg-white/5 text-[#24262C]/80 dark:text-[#F5F3EE]/75 hover:bg-[#C9A45C]/20'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {lastSyncedAt && (
            <span className="text-[11px] text-[#24262C]/60 dark:text-[#F5F3EE]/55 font-mono">
              อัปเดตล่าสุด {lastSyncedAt.toLocaleTimeString('th-TH')}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {preset === 'custom' && (
            <>
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs"
              />
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs"
              />
            </>
          )}
          <select
            value={customerFilter}
            onChange={(e) => setCustomerFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E] text-xs"
          >
            <option value="all">ลูกค้า: ทั้งหมด ({customers.length})</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            value={channelFilter}
            onChange={(e) => setChannelFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E] text-xs"
          >
            <option value="all">ช่องทางขาย: ทั้งหมด</option>
            <option value="pos">ขายหน้าร้าน POS</option>
            <option value="wholesale">ขายส่งสินค้า</option>
            <option value="online">ออนไลน์</option>
          </select>
          <select
            value={paymentFilter}
            onChange={(e) => setPaymentFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E] text-xs"
          >
            <option value="all">วิธีชำระเงิน: ทั้งหมด</option>
            <option value="cash">เงินสด</option>
            <option value="transfer">เงินโอน</option>
            <option value="qr">QR Payment</option>
            <option value="card">บัตรเครดิต</option>
            <option value="credit">เครดิตร้านค้า</option>
          </select>
        </div>
      </section>

      {/* Executive KPI Grid (All 22 Real-Time Metrics) */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3.5">
        <KpiCard title="ยอดขายวันนี้" value={formatTHB(kpis.todaySales)} delta={kpis.todayDelta} />
        <KpiCard title="ยอดขายเมื่อวาน" value={formatTHB(kpis.yesterdaySales)} sub="เทียบวันก่อนหน้า" />
        <KpiCard title="ยอดขายสัปดาห์นี้" value={formatTHB(kpis.thisWeekSales)} delta={kpis.weekDelta} />
        <KpiCard title="ยอดขายเดือนนี้" value={formatTHB(kpis.thisMonthSales)} delta={kpis.monthDelta} />
        <KpiCard title="ยอดขายปีนี้" value={formatTHB(kpis.thisYearSales)} delta={kpis.yearDelta} />
        <KpiCard title="ยอดขายรวมทั้งหมด" value={formatTHB(kpis.allTimeSales)} sub={`${activeSales.length} บิล`} />

        <KpiCard title="ยอดขายช่วงที่กรอง" value={formatTHB(kpis.filteredGross)} sub={`${filteredSales.length} รายการ`} accent />
        <KpiCard title="รายรับที่ได้รับเงินจริง" value={formatTHB(kpis.actualCashReceived)} sub="เงินสด/โอน + รับชำระหนี้" />
        <KpiCard title="ยอดขายเงินสด/โอน" value={formatTHB(kpis.filteredCash)} />
        <KpiCard title="ยอดขายเครดิต" value={formatTHB(kpis.filteredCredit)} />
        <KpiCard title="ลูกหนี้ค้างชำระรวม" value={formatTHB(kpis.totalReceivables)} tone={kpis.totalReceivables > 0 ? 'warning' : undefined} />
        <KpiCard title="ลูกหนี้เกินกำหนด" value={formatTHB(kpis.overdueReceivables)} tone={kpis.overdueReceivables > 0 ? 'danger' : undefined} />

        {canViewCosts && (
          <>
            <KpiCard title="ยอดซื้อสินค้า/วัตถุดิบ" value={formatTHB(kpis.purchaseTotalSatang)} />
            <KpiCard title="ค่าใช้จ่ายทั้งหมด" value={formatTHB(kpis.totalExpenses)} />
            <KpiCard title="ส่วนต่างขาย-ซื้อ (ขั้นต้น)" value={formatTHB(kpis.estimatedGrossProfit)} tone={kpis.estimatedGrossProfit >= 0 ? 'success' : 'danger'} />
            <KpiCard title="กำไรสุทธิ (ข้อมูลที่บันทึก)" value={formatTHB(kpis.netProfit)} tone={kpis.netProfit >= 0 ? 'success' : 'danger'} />
            <KpiCard title="มูลค่าสินค้าคงเหลือ" value={formatTHB(kpis.inventoryValueSatang)} />
          </>
        )}

        <KpiCard title="สินค้ารับเข้าสะสม" value={`${formatNumber(kpis.totalStockInUnits)} หน่วย`} />
        <KpiCard title="สินค้าขายออกสะสม" value={`${formatNumber(kpis.totalStockOutUnits)} หน่วย`} />
        <KpiCard title="สินค้าคงเหลือรวม" value={`${formatNumber(kpis.totalStockOnHand)} หน่วย`} />
        <KpiCard title="สินค้าใกล้หมด / หมด" value={`${formatNumber(kpis.lowStockCount)} รุ่น`} tone={kpis.lowStockCount > 0 ? 'warning' : undefined} />
        <KpiCard title="จำนวนลูกค้าทั้งหมด" value={`${formatNumber(kpis.customerCount)} ราย`} />
      </section>

      {/* Primary Analytics Charts */}
      <section className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold">ยอดขาย รายรับ และค่าใช้จ่ายรายเดือน (12 เดือน)</h3>
              <p className="text-xs text-[#24262C]/60 dark:text-[#F5F3EE]/55">หน่วย: บาท (THB) · คำนวณจากธุรกรรมจริง</p>
            </div>
          </div>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlySeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.15)" />
                <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="sales" name="ยอดขาย" fill="#C9A45C" radius={[4, 4, 0, 0]} />
                {canViewCosts && <Bar dataKey="expense" name="รายจ่าย" fill="#24262C" radius={[4, 4, 0, 0]} />}
                {canViewCosts && <Bar dataKey="profit" name="กำไรสุทธิ" fill="#16866D" radius={[4, 4, 0, 0]} />}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 space-y-4">
          <div>
            <h3 className="text-base font-semibold">สัดส่วนเงินสดเทียบเครดิต</h3>
            <p className="text-xs text-[#24262C]/60 dark:text-[#F5F3EE]/55">ตามช่วงวันที่ที่เลือก</p>
          </div>
          <div className="h-72 flex items-center justify-center">
            {paymentMix.length === 0 ? (
              <p className="text-xs text-[#24262C]/55 dark:text-[#F5F3EE]/55">ยังไม่มีข้อมูลยอดขายในช่วงนี้</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={paymentMix} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={58} outerRadius={92}>
                    <Cell fill="#16866D" />
                    <Cell fill="#C9A45C" />
                  </Pie>
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </section>

      {/* Secondary Analytics: Daily Trend, Top 10 Customers, Daily Heatmap */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 space-y-4">
          <h3 className="text-base font-semibold">ยอดขายรายวัน (กดแท่งเพื่อ Drill Down)</h3>
          <div className="h-60">
            {dailySeries.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#24262C]/55 dark:text-[#F5F3EE]/55">
                ไม่มีรายการขายในช่วงวันที่ที่เลือก
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={dailySeries}
                  onClick={(e) => {
                    if (e && e.activeLabel) {
                      const found = dailySeries.find((d) => d.label === e.activeLabel);
                      if (found) setDrillDate(found.dateKey);
                    }
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.15)" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Area type="monotone" dataKey="total" name="ยอดขาย (฿)" stroke="#C9A45C" fill="#C9A45C" fillOpacity={0.22} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 space-y-4">
          <h3 className="text-base font-semibold">ลูกค้ายอดซื้อสูงสุด Top 10</h3>
          <div className="space-y-2.5 max-h-60 overflow-y-auto">
            {topCustomers.length === 0 ? (
              <p className="text-xs text-[#24262C]/55 dark:text-[#F5F3EE]/55 py-12 text-center">ยังไม่มีข้อมูล</p>
            ) : (
              topCustomers.map((c, idx) => (
                <div key={c.name} className="flex items-center justify-between text-xs py-1.5 border-b border-[#101014]/5 dark:border-white/5">
                  <span className="truncate pr-3">
                    <span className="font-mono text-[#C9A45C] mr-2">{String(idx + 1).padStart(2, '0')}</span>
                    {c.name}
                  </span>
                  <span className="font-mono tabular-nums font-medium shrink-0">
                    ฿{formatNumber(Math.round(c.total))}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold">ปฏิทิน Heatmap ยอดขายรายวัน</h3>
            {drillDate && (
              <button
                onClick={() => setDrillDate(null)}
                className="text-xs text-[#C9A45C] hover:underline cursor-pointer"
              >
                ล้างตัวกรองวัน
              </button>
            )}
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {heatmapDays.map((d) => (
              <button
                key={d.dateKey}
                onClick={() => setDrillDate(d.dateKey === drillDate ? null : d.dateKey)}
                title={`${d.dateKey}: ${formatTHB(d.sumSatang)}`}
                style={{
                  backgroundColor:
                    d.sumSatang > 0
                      ? `rgba(201, 164, 92, ${Math.max(0.2, d.intensity)})`
                      : undefined,
                }}
                className={`h-9 rounded-md border text-[11px] font-mono tabular-nums cursor-pointer transition-transform hover:scale-105 ${
                  drillDate === d.dateKey
                    ? 'border-[#101014] dark:border-white font-bold'
                    : 'border-[#101014]/10 dark:border-white/10'
                }`}
              >
                {d.day}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Recent Transactions (Drill Down Table) */}
      <section className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold">
              รายการธุรกรรมล่าสุด {drillDate ? `· วันที่ ${formatThaiDate(drillDate, settings.yearFormat)}` : ''}
            </h3>
            <p className="text-xs text-[#24262C]/60 dark:text-[#F5F3EE]/55">
              แสดงข้อมูลจริงจากคอลเลกชัน sales ({drillTransactions.length} รายการ)
            </p>
          </div>
          <button
            onClick={() => onNavigate('sales_list')}
            className="text-xs text-[#C9A45C] hover:underline cursor-pointer"
          >
            ดูรายการขายทั้งหมด
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#101014]/10 dark:border-white/10 text-left text-[#24262C]/60 dark:text-[#F5F3EE]/60">
                <th className="py-2.5 pr-4 font-medium">เลขที่เอกสาร</th>
                <th className="py-2.5 pr-4 font-medium">วันที่</th>
                <th className="py-2.5 pr-4 font-medium">ลูกค้า</th>
                <th className="py-2.5 pr-4 font-medium">ช่องทาง / ชำระ</th>
                <th className="py-2.5 pr-4 font-medium text-right">ยอดสุทธิ</th>
                <th className="py-2.5 font-medium text-right">ค้างชำระ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
              {drillTransactions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#24262C]/55 dark:text-[#F5F3EE]/55">
                    ไม่พบธุรกรรมในช่วงที่เลือก
                  </td>
                </tr>
              ) : (
                drillTransactions.slice(0, 12).map((s) => (
                  <tr key={s.id} className="hover:bg-[#101014]/[0.02] dark:hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-4 font-mono">{s.documentNumber}</td>
                    <td className="py-2.5 pr-4 font-mono">{formatThaiDate(s.dateKey, settings.yearFormat)}</td>
                    <td className="py-2.5 pr-4 font-medium">{s.customerNameSnapshot}</td>
                    <td className="py-2.5 pr-4 text-[#24262C]/75 dark:text-[#F5F3EE]/70">
                      {s.saleChannel} · {s.paymentMethod}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular-nums font-medium">
                      {formatTHB(s.grandTotalSatang)}
                    </td>
                    <td className={`py-2.5 text-right font-mono tabular-nums ${s.outstandingSatang > 0 ? 'text-[#DC2626]' : ''}`}>
                      {formatTHB(s.outstandingSatang)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function KpiCard({
  title,
  value,
  sub,
  delta,
  tone,
  accent,
}: {
  title: string;
  value: string;
  sub?: string;
  delta?: { label: string; direction: 'up' | 'down' | 'none' };
  tone?: 'success' | 'warning' | 'danger';
  accent?: boolean;
}) {
  const valueColor =
    tone === 'success'
      ? 'text-[#16866D]'
      : tone === 'warning'
      ? 'text-[#F59E0B]'
      : tone === 'danger'
      ? 'text-[#DC2626]'
      : accent
      ? 'text-[#C9A45C]'
      : '';

  return (
    <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-4 flex flex-col justify-between gap-2">
      <div className="text-[11px] font-medium text-[#24262C]/65 dark:text-[#F5F3EE]/60 truncate">
        {title}
      </div>
      <div className={`text-lg sm:text-xl font-mono font-semibold tabular-nums truncate ${valueColor}`}>
        {value}
      </div>
      {delta ? (
        <div className="flex items-center gap-1 text-[11px]">
          {delta.direction === 'up' && <ArrowUpRight className="w-3.5 h-3.5 text-[#16866D]" />}
          {delta.direction === 'down' && <ArrowDownRight className="w-3.5 h-3.5 text-[#DC2626]" />}
          <span
            className={
              delta.direction === 'up'
                ? 'text-[#16866D]'
                : delta.direction === 'down'
                ? 'text-[#DC2626]'
                : 'text-[#24262C]/55 dark:text-[#F5F3EE]/55'
            }
          >
            {delta.label}
          </span>
        </div>
      ) : (
        <div className="text-[11px] text-[#24262C]/55 dark:text-[#F5F3EE]/50 truncate">
          {sub || 'ข้อมูลจริง Firestore'}
        </div>
      )}
    </div>
  );
}
