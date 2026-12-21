import React, { useEffect, useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  PieChart,
  Pie,
  Cell,
  LabelList,
} from 'recharts';
import {
  Database,
  FileCode2,
  FileSpreadsheet,
  Printer,
  Search,
  CheckCircle2,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { firebaseProjectInfo } from '../lib/firebase';
import { useStoreData } from '../contexts/StoreDataContext';
import { KEY_10_CUSTOMERS, type MonthlyLedger } from '../types/domain';
import {
  fetchAndParseAttachedSalesLedger,
  getLedgerSyncStatus,
  syncSalesLedgerToFirestore,
  type ParsedLedgerDataset,
  type SyncLedgerProgress,
} from '../services/ledgerSyncService';
import {
  aggregateLedgersForPeriod,
  exportAnnualReportExcel,
  exportStandalonePastelDashboardHtml,
  THAI_MONTHS_FULL,
  THAI_MONTHS_SHORT,
  type CustomerAnnualSummaryRow,
} from '../services/annualExportService';
import { formatNumber, formatTHB, satangToBaht } from '../utils/formatters';

const PASTEL_BAR_COLORS = [
  '#B8A9F0',
  '#87D6B8',
  '#F2A7C0',
  '#96CAF2',
  '#F5CA86',
  '#F2B097',
  '#A8DEC6',
  '#D2B2EC',
  '#94D7D0',
  '#F2BCD4',
];

function formatCompactBahtLabel(baht: number): string {
  if (baht <= 0) return '';
  if (baht >= 1_000_000) {
    return `${(baht / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`;
  }
  if (baht >= 1_000) {
    return `${Math.round(baht / 1_000)}k`;
  }
  return String(Math.round(baht));
}

export function AnnualDashboardPage() {
  const { firebaseUser, canManage } = useAuth();
  const { monthlyLedgers: firestoreLedgers, sales, refreshAll } = useStoreData();
  const [exportingExcel, setExportingExcel] = useState(false);

  const [parsedDataset, setParsedDataset] = useState<ParsedLedgerDataset | null>(null);
  const [parseLoading, setParseLoading] = useState(true);
  const [parseError, setParseError] = useState<string | null>(null);

  const [syncStatus, setSyncStatus] = useState<{ synced: boolean; importedRows: number }>({
    synced: false,
    importedRows: 0,
  });
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<SyncLedgerProgress | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [selectedYear, setSelectedYear] = useState<string>('2026');
  const [selectedMonth, setSelectedMonth] = useState<number | 'all'>('all');
  const [customerGroupFilter, setCustomerGroupFilter] = useState<'all' | 'key10' | 'others'>('all');
  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedCustomerName, setSelectedCustomerName] = useState<string | null>('อมรรัตน์');
  const [showAllMonthsCols, setShowAllMonthsCols] = useState(true);

  useEffect(() => {
    let active = true;
    const init = async () => {
      setParseLoading(true);
      try {
        const [parsed, status] = await Promise.all([
          fetchAndParseAttachedSalesLedger(),
          getLedgerSyncStatus(),
        ]);
        if (!active) return;
        setParsedDataset(parsed);
        setSyncStatus(status);
      } catch (err) {
        if (!active) return;
        setParseError(err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลรายการขายได้');
      } finally {
        if (active) setParseLoading(false);
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, []);

  // Prefer live Firestore monthlyLedgers once synced; if initial dataset isn't synced yet,
  // overlay any Firestore backdated/live monthlyLedgers on top of parsedDataset so no months are hidden.
  const usingFirestoreData = syncStatus.synced || (firestoreLedgers.length > 0 && (!parsedDataset || firestoreLedgers.length >= parsedDataset.monthlyLedgers.length));
  const activeLedgers: MonthlyLedger[] = useMemo(() => {
    if (usingFirestoreData) return firestoreLedgers;
    const base = parsedDataset?.monthlyLedgers || [];
    if (firestoreLedgers.length === 0) return base;
    const merged = new Map<string, MonthlyLedger>();
    base.forEach((m) => merged.set(m.monthKey, { ...m, customerStats: m.customerStats.map((c) => ({ ...c })), productStats: m.productStats.map((p) => ({ ...p })) }));
    firestoreLedgers.forEach((fm) => {
      const existing = merged.get(fm.monthKey);
      if (!existing) {
        merged.set(fm.monthKey, fm);
        return;
      }
      const nextCusts = existing.customerStats.map((c) => ({ ...c }));
      fm.customerStats.forEach((fc) => {
        const idx = nextCusts.findIndex((x) => x.customerName === fc.customerName);
        if (idx >= 0) {
          nextCusts[idx] = {
            ...nextCusts[idx],
            totalSatang: nextCusts[idx].totalSatang + fc.totalSatang,
            cashSatang: nextCusts[idx].cashSatang + fc.cashSatang,
            creditSatang: nextCusts[idx].creditSatang + fc.creditSatang,
            billsCount: nextCusts[idx].billsCount + fc.billsCount,
            rowsCount: nextCusts[idx].rowsCount + fc.rowsCount,
            units: nextCusts[idx].units + fc.units,
          };
        } else {
          nextCusts.push({ ...fc });
        }
      });
      const nextProds = existing.productStats.map((p) => ({ ...p }));
      fm.productStats.forEach((fp) => {
        const idx = nextProds.findIndex((x) => x.productName === fp.productName);
        if (idx >= 0) {
          nextProds[idx] = {
            ...nextProds[idx],
            units: nextProds[idx].units + fp.units,
            totalSatang: nextProds[idx].totalSatang + fp.totalSatang,
            rowsCount: nextProds[idx].rowsCount + fp.rowsCount,
          };
        } else {
          nextProds.push({ ...fp });
        }
      });
      merged.set(fm.monthKey, {
        ...existing,
        totalSalesSatang: existing.totalSalesSatang + fm.totalSalesSatang,
        cashSalesSatang: existing.cashSalesSatang + fm.cashSalesSatang,
        creditSalesSatang: existing.creditSalesSatang + fm.creditSalesSatang,
        billsCount: existing.billsCount + fm.billsCount,
        rowsCount: existing.rowsCount + fm.rowsCount,
        totalUnits: existing.totalUnits + fm.totalUnits,
        customerStats: nextCusts.sort((a, b) => b.totalSatang - a.totalSatang),
        productStats: nextProds.sort((a, b) => b.totalSatang - a.totalSatang),
      });
    });
    return Array.from(merged.values()).sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  }, [usingFirestoreData, firestoreLedgers, parsedDataset]);

  const availableYears = useMemo(() => {
    const yrs = Array.from(new Set(activeLedgers.map((l) => l.yearKey))).sort((a, b) =>
      b.localeCompare(a)
    );
    return yrs.length > 0 ? yrs : ['2026'];
  }, [activeLedgers]);

  const view = useMemo(
    () => aggregateLedgersForPeriod(activeLedgers, selectedYear, selectedMonth),
    [activeLedgers, selectedYear, selectedMonth]
  );

  const key10Rows = useMemo(
    () =>
      view.customerRows
        .filter((c) => c.isKey10)
        .sort((a, b) => a.keyOrder - b.keyOrder),
    [view.customerRows]
  );

  const filteredCustomerRows = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    return view.customerRows.filter((c) => {
      if (customerGroupFilter === 'key10' && !c.isKey10) return false;
      if (customerGroupFilter === 'others' && c.isKey10) return false;
      if (q && !c.customerName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [view.customerRows, customerGroupFilter, customerSearch]);

  const focusedCustomer: CustomerAnnualSummaryRow | null = useMemo(() => {
    if (!selectedCustomerName) return null;
    return view.customerRows.find((c) => c.customerName === selectedCustomerName) || null;
  }, [view.customerRows, selectedCustomerName]);

  const focusedCustomerMonthlyData = useMemo(() => {
    if (!focusedCustomer) return [];
    return THAI_MONTHS_SHORT.map((label, idx) => ({
      month: label,
      amount: Math.round(satangToBaht(focusedCustomer.monthlySatang[idx])),
    }));
  }, [focusedCustomer]);

  const monthlyChartData = useMemo(
    () =>
      view.monthlyRows.map((m) => {
        const cash = Math.round(satangToBaht(m.cashSatang));
        const credit = Math.round(satangToBaht(m.creditSatang));
        const total = Math.round(satangToBaht(m.totalSatang));
        return {
          month: m.label,
          monthNum: m.month,
          cash,
          credit,
          total,
          cashLabel: formatCompactBahtLabel(cash),
          creditLabel: formatCompactBahtLabel(credit),
          totalLabel: formatCompactBahtLabel(total),
        };
      }),
    [view.monthlyRows]
  );

  const paymentDonutData = useMemo(() => {
    return [
      { name: 'เงินสดรับชำระแล้ว', value: Math.round(satangToBaht(view.cashSalesSatang)), fill: '#87D6B8' },
      { name: 'เครดิต / ค้างชำระ', value: Math.round(satangToBaht(view.creditSalesSatang)), fill: '#F2A7C0' },
    ].filter((d) => d.value > 0);
  }, [view.cashSalesSatang, view.creditSalesSatang]);

  const top10ChartData = useMemo(
    () =>
      view.top10Products.map((p, idx) => ({
        name: p.productName,
        revenue: Math.round(satangToBaht(p.totalSatang)),
        units: p.units,
        unit: p.unit || 'ชิ้น',
        unitLabel: `${formatNumber(p.units)} ${p.unit || 'ชิ้น'}`,
        fill: PASTEL_BAR_COLORS[idx % PASTEL_BAR_COLORS.length],
      })),
    [view.top10Products]
  );

  const handleSyncToFirebase = async () => {
    if (!firebaseUser || !parsedDataset) return;
    setSyncing(true);
    setSyncError(null);
    setSyncMessage(null);
    setSyncProgress({ pct: 2, stage: 'กำลังเตรียมข้อมูล...' });
    try {
      const res = await syncSalesLedgerToFirestore(firebaseUser.uid, parsedDataset, setSyncProgress);
      setSyncStatus({ synced: true, importedRows: parsedDataset.lines.length });
      setSyncMessage(
        `บันทึกรายการขายลงฐานข้อมูล Firebase สำเร็จ (${formatNumber(res.billsWritten)} บิลใหม่, ${formatNumber(
          res.itemsWritten
        )} รายการสินค้า${res.skippedBills > 0 ? `, ข้ามที่บันทึกแล้ว ${formatNumber(res.skippedBills)} บิล` : ''})`
      );
      await refreshAll();
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการบันทึกลง Firebase');
    } finally {
      setSyncing(false);
    }
  };

  const handleExportExcel = async () => {
    if (activeLedgers.length === 0 || exportingExcel) return;
    setExportingExcel(true);
    try {
      await exportAnnualReportExcel(activeLedgers, selectedYear, selectedMonth, {
        sales,
        datasetLines: parsedDataset?.lines,
        datasetBills: parsedDataset?.bills,
      });
    } finally {
      setExportingExcel(false);
    }
  };

  const yearLabel = selectedYear === 'all' ? 'ทุกปี' : `พ.ศ. ${Number(selectedYear) + 543}`;
  const monthLabel = selectedMonth === 'all' ? 'ทั้งหมด (12 เดือน)' : `เดือน${THAI_MONTHS_FULL[selectedMonth - 1]}`;
  const cashPct = view.totalSalesSatang > 0 ? (view.cashSalesSatang / view.totalSalesSatang) * 100 : 0;
  const creditPct = view.totalSalesSatang > 0 ? (view.creditSalesSatang / view.totalSalesSatang) * 100 : 0;

  return (
    <div className="space-y-6">
      {/* Pastel Hero Header + Action Exports */}
      <section className="rounded-2xl border border-[#E5DCEB] dark:border-white/10 bg-gradient-to-br from-[#FFF5F8] via-[#F4FBF8] to-[#F2EEFC] dark:from-[#211B29] dark:via-[#182220] dark:to-[#1C1A29] p-6 space-y-5">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-medium text-[#6B5A8E] dark:text-[#CFC3F7]">
              LUXURY WATCH · รายงานสรุปยอดขายประจำปีและรายเดือน
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#231F28] dark:text-[#F6F4FA] text-balance">
              แดชบอร์ดสรุปยอดขาย ลูกค้า และสินค้าขายดี ({yearLabel} · {monthLabel})
            </h2>
            <p className="text-xs text-[#5E5768] dark:text-[#C8C2D4]">
              แสดงข้อมูลยอดซื้อรายเดือน ยอดเงินสด ยอดค้างชำระ (เครดิต) และสินค้าขายดี 10 อันดับแรก ·{' '}
              {usingFirestoreData
                ? `เชื่อมต่อฐานข้อมูล Firebase Firestore (${firestoreLedgers.length} เดือน)`
                : 'กำลังแสดงตัวอย่างจากไฟล์ข้อมูลรายการขาย (พร้อมบันทึกลง Firebase)'}
            </p>
          </div>

          <div className="no-print flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              onClick={() => exportStandalonePastelDashboardHtml(activeLedgers, selectedYear, selectedMonth)}
              disabled={activeLedgers.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#5B478A] hover:bg-[#4C3A77] text-white text-xs font-medium cursor-pointer disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
            >
              <FileCode2 className="w-4 h-4" />
              <span>ดาวน์โหลดไฟล์แดชบอร์ด (.html)</span>
            </button>

            <button
              onClick={() => void handleExportExcel()}
              disabled={activeLedgers.length === 0 || exportingExcel}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#2B7A62] hover:bg-[#236651] text-white text-xs font-medium cursor-pointer disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>{exportingExcel ? 'กำลังสร้างไฟล์ Excel...' : 'Export Excel (.xlsx)'}</span>
            </button>

            <button
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-white/85 dark:bg-white/10 border border-[#D8CFE4] dark:border-white/15 text-xs font-medium text-[#2A2530] dark:text-[#F5F3EE] hover:bg-white cursor-pointer whitespace-nowrap shrink-0"
            >
              <Printer className="w-4 h-4" />
              <span>พิมพ์ / PDF</span>
            </button>
          </div>
        </div>

        {/* Firebase Sync Bar for the 6,680-Row Sales Dataset */}
        <div className="no-print rounded-xl border border-[#DFD6EA] dark:border-white/10 bg-white/80 dark:bg-[#16151E]/85 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#ECE7FA] dark:bg-[#312A4A] text-[#5B478A] dark:text-[#D1C4FA] flex items-center justify-center shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div className="space-y-0.5 text-xs">
              <div className="font-semibold text-[#242029] dark:text-[#F5F3EE] flex items-center gap-2 flex-wrap">
                <span>ฐานข้อมูลรายการขายจริงใน Firebase Firestore</span>
                {syncStatus.synced || usingFirestoreData ? (
                  <span className="inline-flex items-center gap-1 text-[#1E7257] dark:text-[#7CE0BA] font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    บันทึกข้อมูลครบ {formatNumber(syncStatus.importedRows || parsedDataset?.lines.length || 6680)} รายการแล้ว
                  </span>
                ) : null}
              </div>
              <p className="text-[#5E5768] dark:text-[#B9B3C7]">
                {parsedDataset
                  ? `ไฟล์แนบประกอบด้วย ${formatNumber(parsedDataset.lines.length)} รายการ (${formatNumber(
                      parsedDataset.bills.length
                    )} บิล · ${parsedDataset.customers.length} ลูกค้า · ${parsedDataset.products.length} สินค้า · ยอดรวม ${formatTHB(
                      parsedDataset.totalSalesSatang
                    )})`
                  : parseLoading
                  ? 'กำลังอ่านข้อมูลรายการขายจากไฟล์แนบ...'
                  : parseError || 'พร้อมซิงค์ข้อมูล'}
              </p>
              {syncProgress && syncing && (
                <div className="pt-1.5 space-y-1 max-w-xl">
                  <div className="flex items-center justify-between text-[11px] text-[#5B478A] dark:text-[#CFC3F7]">
                    <span>{syncProgress.stage}</span>
                    <span className="font-mono tabular-nums">{syncProgress.pct}%</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-[#ECE7FA] dark:bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-[#87D6B8] transition-all duration-200"
                      style={{ width: `${syncProgress.pct}%` }}
                    />
                  </div>
                </div>
              )}
              {syncMessage && (
                <div className="pt-1 text-[#1E7257] dark:text-[#7CE0BA] font-medium">{syncMessage}</div>
              )}
              {syncError && (
                <div className="pt-1 text-[#B83254] dark:text-[#FDA4BA] flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{syncError}</span>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <a
              href={`https://console.firebase.google.com/project/${firebaseProjectInfo.projectId}/firestore/databases/${firebaseProjectInfo.databaseId}/data`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-[#DFD6EA] dark:border-white/15 bg-white dark:bg-[#1E1D29] text-xs font-medium text-[#5B478A] dark:text-[#CFC3F7] hover:bg-[#F7F3FC] whitespace-nowrap shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>เปิดฐานข้อมูล Firebase</span>
            </a>

            {canManage ? (
              <button
                onClick={() => void handleSyncToFirebase()}
                disabled={syncing || !parsedDataset}
                className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors ${
                  syncStatus.synced && usingFirestoreData
                    ? 'bg-[#E3F5EE] hover:bg-[#D2EFE4] text-[#1E7257] dark:bg-[#1E3B33] dark:text-[#9BE8CA]'
                    : 'bg-[#A73A60] hover:bg-[#8E2F50] text-white'
                }`}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>
                  {syncing
                    ? `กำลังบันทึกเข้า Firebase (${syncProgress?.pct ?? 0}%)...`
                    : syncStatus.synced && usingFirestoreData
                    ? 'ซิงค์ / ตรวจสอบข้อมูลใน Firebase อีกครั้ง'
                    : 'บันทึกรายการขายทั้งหมดลง Firebase'}
                </span>
              </button>
            ) : (
              <span className="text-xs text-[#6B5A8E] dark:text-[#CFC3F7]">
                ต้องใช้สิทธิ์ผู้จัดการ/เจ้าของร้านเพื่อบันทึกรายการเข้า Firebase
              </span>
            )}
          </div>
        </div>

        {/* Year + Month Interactive Selector */}
        <div className="no-print flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              aria-label="เลือกปี"
              className="px-3.5 py-2 rounded-xl border border-[#DFD6EA] dark:border-white/15 bg-white dark:bg-[#181922] text-xs font-medium"
            >
              <option value="all">ปี: ทั้งหมด</option>
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  ปี พ.ศ. {Number(y) + 543} ({y})
                </option>
              ))}
            </select>

            <select
              value={String(selectedMonth)}
              onChange={(e) =>
                setSelectedMonth(e.target.value === 'all' ? 'all' : Number(e.target.value))
              }
              aria-label="เลือกเดือน"
              className="px-3.5 py-2 rounded-xl border border-[#DFD6EA] dark:border-white/15 bg-white dark:bg-[#181922] text-xs font-medium"
            >
              <option value="all">เดือน: ทั้งหมด (ทั้งปี)</option>
              {THAI_MONTHS_FULL.map((name, idx) => (
                <option key={name} value={idx + 1}>
                  เดือน {idx + 1}: {name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={() => setSelectedMonth('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                selectedMonth === 'all'
                  ? 'bg-[#5B478A] text-white'
                  : 'bg-white/80 dark:bg-white/10 text-[#4E4759] dark:text-[#DDD8EA] hover:bg-white'
              }`}
            >
              ทั้งหมด
            </button>
            {THAI_MONTHS_SHORT.map((mLabel, idx) => {
              const mNum = idx + 1;
              const active = selectedMonth === mNum;
              return (
                <button
                  key={mLabel}
                  onClick={() => setSelectedMonth(active ? 'all' : mNum)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#5B478A] text-white'
                      : 'bg-white/80 dark:bg-white/10 text-[#4E4759] dark:text-[#DDD8EA] hover:bg-white'
                  }`}
                >
                  {mLabel}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Pastel KPI Summary Grid */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <PastelKpiCard
          title="ยอดขายรวมสุทธิ"
          value={formatTHB(view.totalSalesSatang)}
          subtitle={`${formatNumber(view.billsCount)} บิล · ${formatNumber(view.rowsCount)} รายการ`}
          bgClass="bg-[#ECE8FB] dark:bg-[#27223B]"
          textClass="text-[#4F3B84] dark:text-[#DDD4FF]"
          borderClass="border-[#D8CFF6] dark:border-[#3E3561]"
        />
        <PastelKpiCard
          title="เงินสดรับชำระแล้ว"
          value={formatTHB(view.cashSalesSatang)}
          subtitle={`สัดส่วน ${cashPct.toFixed(1)}% ของยอดขาย`}
          bgClass="bg-[#E2F5ED] dark:bg-[#193029]"
          textClass="text-[#1C6B52] dark:text-[#A4EBD0]"
          borderClass="border-[#C7EBDC] dark:border-[#284D41]"
        />
        <PastelKpiCard
          title="เครดิต / ค้างชำระ"
          value={formatTHB(view.creditSalesSatang)}
          subtitle={`สัดส่วน ${creditPct.toFixed(1)}% ของยอดขาย`}
          bgClass="bg-[#FCE8EF] dark:bg-[#351F28]"
          textClass="text-[#9E3559] dark:text-[#FBBBD0]"
          borderClass="border-[#F7CFDD] dark:border-[#54303F]"
        />
        <PastelKpiCard
          title="จำนวนสินค้าที่ขายออก"
          value={`${formatNumber(view.totalUnits)} ชิ้น`}
          subtitle={`จากสินค้า ${formatNumber(view.allProducts.length)} รุ่น`}
          bgClass="bg-[#FDF2D8] dark:bg-[#332A19]"
          textClass="text-[#8E5C14] dark:text-[#F7D794]"
          borderClass="border-[#F5DFB0] dark:border-[#4F4126]"
        />
        <PastelKpiCard
          title="ลูกค้าที่มีการสั่งซื้อ"
          value={`${formatNumber(view.activeCustomersCount)} ราย`}
          subtitle={`รวมลูกค้าคนสำคัญ 10 ราย`}
          bgClass="bg-[#E3F1FB] dark:bg-[#1A2B38]"
          textClass="text-[#215B88] dark:text-[#AED9FA]"
          borderClass="border-[#C9E3F7] dark:border-[#2A455A]"
        />
      </section>

      {/* Charts Row 1: Monthly Stacked Cash vs Credit + Payment Split */}
      <section className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 bg-white dark:bg-[#181920] border border-[#E8E1E8] dark:border-white/10 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold">
                ยอดขายรายเดือน: เงินสด vs ค้างชำระ (เครดิต)
              </h3>
              <p className="text-xs text-[#6B6474] dark:text-[#A8A2B4]">
                หน่วย: บาท (THB) · คลิกแท่งเดือนในกราฟเพื่อกรองดูเฉพาะเดือนนั้น
              </p>
            </div>
            {selectedMonth !== 'all' && (
              <button
                onClick={() => setSelectedMonth('all')}
                className="text-xs text-[#5B478A] dark:text-[#C5B4FA] hover:underline cursor-pointer"
              >
                แสดงรวมทั้งปี
              </button>
            )}
          </div>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={monthlyChartData}
                margin={{ top: 24, right: 8, left: 0, bottom: 0 }}
                onClick={(state) => {
                  const idx = Number(state?.activeTooltipIndex);
                  if (Number.isInteger(idx) && idx >= 0 && idx < 12) {
                    const clickedMonth = idx + 1;
                    setSelectedMonth((prev) => (prev === clickedMonth ? 'all' : clickedMonth));
                  }
                }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(130,120,140,0.16)" />
                <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                <YAxis
                  tick={{ fontSize: 11 }}
                  tickFormatter={(v) => `${Math.round(v / 1000)}k`}
                  domain={[0, (dataMax: number) => Math.ceil((dataMax || 0) * 1.14)]}
                />
                <Tooltip
                  formatter={(value: unknown) => `฿${formatNumber(Number(value))}`}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="cash" stackId="sales" name="เงินสด" fill="#87D6B8" radius={[0, 0, 0, 0]}>
                  <LabelList
                    dataKey="cashLabel"
                    content={({ x, y, width, height, value }) => {
                      const h = Number(height || 0);
                      const w = Number(width || 0);
                      if (!value || h < 18 || w < 26) return null;
                      return (
                        <text
                          x={Number(x || 0) + w / 2}
                          y={Number(y || 0) + h / 2}
                          textAnchor="middle"
                          dominantBaseline="central"
                          className="fill-[#134E3C] text-[10px] font-mono font-semibold pointer-events-none"
                        >
                          {String(value)}
                        </text>
                      );
                    }}
                  />
                </Bar>
                <Bar dataKey="credit" stackId="sales" name="เครดิต / ค้างชำระ" fill="#F2A7C0" radius={[6, 6, 0, 0]}>
                  <LabelList
                    dataKey="creditLabel"
                    content={({ x, y, width, height, value }) => {
                      const h = Number(height || 0);
                      const w = Number(width || 0);
                      if (!value || h < 18 || w < 26) return null;
                      return (
                        <text
                          x={Number(x || 0) + w / 2}
                          y={Number(y || 0) + h / 2}
                          textAnchor="middle"
                          dominantBaseline="central"
                          className="fill-[#6E1F3A] text-[10px] font-mono font-semibold pointer-events-none"
                        >
                          {String(value)}
                        </text>
                      );
                    }}
                  />
                  <LabelList
                    dataKey="totalLabel"
                    position="top"
                    offset={6}
                    className="fill-[#3E3748] dark:fill-[#E5E0EE] text-[11px] font-mono font-semibold"
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white dark:bg-[#181920] border border-[#E8E1E8] dark:border-white/10 rounded-2xl p-5 space-y-4">
          <div>
            <h3 className="text-base font-semibold">สัดส่วนเงินสดเทียบค้างชำระ</h3>
            <p className="text-xs text-[#6B6474] dark:text-[#A8A2B4]">
              ช่วงเวลา: {yearLabel} · {monthLabel}
            </p>
          </div>
          <div className="h-56 flex items-center justify-center">
            {paymentDonutData.length === 0 ? (
              <p className="text-xs text-[#6B6474] dark:text-[#A8A2B4]">ไม่มีข้อมูลยอดขายในเดือนที่เลือก</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={paymentDonutData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={56}
                    outerRadius={86}
                    paddingAngle={2}
                  >
                    {paymentDonutData.map((entry) => (
                      <Cell key={entry.name} fill={entry.fill} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(value: unknown) => `฿${formatNumber(Number(value))}`} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#F0EAEF] dark:border-white/10 text-xs">
            <div>
              <div className="text-[#6B6474] dark:text-[#A8A2B4]">เงินสดรับแล้ว</div>
              <div className="font-mono tabular-nums font-semibold text-[#1C6B52] dark:text-[#87D6B8] mt-0.5">
                {formatTHB(view.cashSalesSatang)}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[#6B6474] dark:text-[#A8A2B4]">ค้างชำระ (เครดิต)</div>
              <div className="font-mono tabular-nums font-semibold text-[#9E3559] dark:text-[#F2A7C0] mt-0.5">
                {formatTHB(view.creditSalesSatang)}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Top 10 Best-Selling Products (Chart + Ranked Table) */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-[#181920] border border-[#E8E1E8] dark:border-white/10 rounded-2xl p-5 space-y-4">
          <div>
            <h3 className="text-base font-semibold">
              สินค้าขายดีที่สุด 10 อันดับแรก (Top 10 Products)
            </h3>
            <p className="text-xs text-[#6B6474] dark:text-[#A8A2B4]">
              จัดอันดับตามยอดขายรวม (฿) ในช่วง {yearLabel} · {monthLabel}
            </p>
          </div>
          <div className="h-80">
            {top10ChartData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#6B6474] dark:text-[#A8A2B4]">
                ไม่พบยอดขายสินค้าในช่วงที่เลือก
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={top10ChartData} layout="vertical" margin={{ left: 16, right: 84, top: 4, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(130,120,140,0.16)" />
                  <XAxis
                    type="number"
                    tick={{ fontSize: 11 }}
                    tickFormatter={(v) => `${Math.round(v / 1000)}k`}
                    domain={[0, (dataMax: number) => Math.ceil((dataMax || 0) * 1.12)]}
                  />
                  <YAxis type="category" dataKey="name" width={128} tick={{ fontSize: 11 }} />
                  <Tooltip
                    formatter={(value: unknown, _name: unknown, item: { payload?: { unitLabel?: string } }) => [
                      `฿${formatNumber(Number(value))}${item?.payload?.unitLabel ? ` · ${item.payload.unitLabel}` : ''}`,
                      'ยอดขายรวม',
                    ]}
                  />
                  <Bar dataKey="revenue" name="ยอดขายรวม (฿)" radius={[0, 6, 6, 0]}>
                    {top10ChartData.map((item) => (
                      <Cell key={item.name} fill={item.fill} />
                    ))}
                    <LabelList
                      dataKey="unitLabel"
                      position="right"
                      offset={8}
                      className="fill-[#3E3748] dark:fill-[#E5E0EE] text-[11px] font-mono font-medium"
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-[#181920] border border-[#E8E1E8] dark:border-white/10 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold">ตารางจัดอันดับสินค้าขายดี 10 อันดับแรก</h3>
              <p className="text-xs text-[#6B6474] dark:text-[#A8A2B4]">
                แสดงจำนวนชิ้น ราคาเฉลี่ย สัดส่วน และลูกค้าผู้ซื้อหลัก
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#EFE8EE] dark:border-white/10 text-[#6B6474] dark:text-[#A8A2B4]">
                  <th className="py-2.5 pr-2 text-left font-medium">#</th>
                  <th className="py-2.5 pr-3 text-left font-medium">สินค้า</th>
                  <th className="py-2.5 pr-3 text-right font-medium">จำนวน</th>
                  <th className="py-2.5 pr-3 text-right font-medium">เฉลี่ย/ชิ้น</th>
                  <th className="py-2.5 pr-3 text-right font-medium">ยอดขายรวม</th>
                  <th className="py-2.5 text-right font-medium">สัดส่วน</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F5EFF4] dark:divide-white/5">
                {view.top10Products.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-[#6B6474] dark:text-[#A8A2B4]">
                      ไม่มีข้อมูลสินค้าในช่วงที่เลือก
                    </td>
                  </tr>
                ) : (
                  view.top10Products.map((p, idx) => (
                    <tr key={p.productName} className="hover:bg-[#FAF6FA] dark:hover:bg-white/[0.03]">
                      <td className="py-2.5 pr-2 font-mono font-semibold text-[#5B478A] dark:text-[#CFC3F7]">
                        {String(p.rank).padStart(2, '0')}
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium flex items-center gap-2">
                          <span
                            className="inline-block w-2.5 h-2.5 rounded-sm shrink-0"
                            style={{ backgroundColor: PASTEL_BAR_COLORS[idx % PASTEL_BAR_COLORS.length] }}
                          />
                          <span>{p.productName}</span>
                        </div>
                        <div className="text-[11px] text-[#6B6474] dark:text-[#A8A2B4]">
                          ลูกค้าหลัก: {p.topCustomer}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                        {formatNumber(p.units)} {p.unit}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#6B6474] dark:text-[#A8A2B4]">
                        {formatTHB(p.avgPriceSatang)}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold">
                        {formatTHB(p.totalSatang)}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-[#5B478A] dark:text-[#CFC3F7]">
                        {p.sharePct.toFixed(1)}%
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Spotlight on Key 10 Named Customers */}
      <section className="bg-white dark:bg-[#181920] border border-[#E8E1E8] dark:border-white/10 rounded-2xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold">
              สรุปยอดซื้อ ลูกค้าคนสำคัญ 10 ราย (รายเดือน · เงินสด · ค้างชำระ)
            </h3>
            <p className="text-xs text-[#6B6474] dark:text-[#A8A2B4]">
              {KEY_10_CUSTOMERS.join(' · ')} — คลิกที่ชื่อลูกค้าเพื่อดูกราฟยอดซื้อ 12 เดือนของลูกค้ารายนั้น
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-[#5B478A] dark:text-[#CFC3F7]">
            ยอดรวม 10 รายหลัก: {formatTHB(key10Rows.reduce((s, r) => s + r.totalSatang, 0))}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
          {key10Rows.map((c, idx) => {
            const selected = selectedCustomerName === c.customerName;
            const pastelCardBg = [
              'bg-[#F9F6FE] dark:bg-[#231F33]',
              'bg-[#F3FBF8] dark:bg-[#192B25]',
              'bg-[#FDF5F8] dark:bg-[#2F1E26]',
              'bg-[#F4F9FE] dark:bg-[#1A2835]',
              'bg-[#FEFAF0] dark:bg-[#2D2618]',
            ][idx % 5];

            return (
              <button
                key={c.customerName}
                onClick={() =>
                  setSelectedCustomerName(selected ? null : c.customerName)
                }
                className={`text-left rounded-xl p-4 border transition-all cursor-pointer space-y-2 ${pastelCardBg} ${
                  selected
                    ? 'border-[#5B478A] dark:border-[#C5B4FA] ring-2 ring-[#5B478A]/20'
                    : 'border-[#EAE2EE] dark:border-white/10 hover:border-[#B8A9F0]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold truncate">{c.customerName}</span>
                  <span className="text-[11px] font-mono tabular-nums text-[#6B6474] dark:text-[#A8A2B4]">
                    {c.sharePct.toFixed(1)}%
                  </span>
                </div>
                <div className="text-lg font-mono font-bold tabular-nums">
                  {formatTHB(c.totalSatang)}
                </div>
                <div className="grid grid-cols-2 gap-1 text-[11px] pt-1 border-t border-black/5 dark:border-white/10">
                  <div>
                    <div className="text-[#6B6474] dark:text-[#A8A2B4]">เงินสด</div>
                    <div className="font-mono tabular-nums text-[#1C6B52] dark:text-[#87D6B8] font-medium">
                      {formatTHB(c.cashSatang)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[#6B6474] dark:text-[#A8A2B4]">ค้างชำระ</div>
                    <div className="font-mono tabular-nums text-[#9E3559] dark:text-[#F2A7C0] font-medium">
                      {formatTHB(c.creditSatang)}
                    </div>
                  </div>
                </div>
                <div className="text-[11px] text-[#6B6474] dark:text-[#A8A2B4] font-mono tabular-nums">
                  {formatNumber(c.billsCount)} บิล · {formatNumber(c.units)} ชิ้น
                </div>
              </button>
            );
          })}
        </div>

        {/* Selected Customer Monthly Drill-Down Chart */}
        {focusedCustomer && (
          <div className="rounded-xl border border-[#DFD6EA] dark:border-white/15 bg-[#FCF9FD] dark:bg-[#1E1D29] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-semibold">
                  รายละเอียดรายเดือนของลูกค้า: {focusedCustomer.customerName} ({yearLabel})
                </h4>
                <p className="text-xs text-[#6B6474] dark:text-[#A8A2B4] font-mono tabular-nums">
                  ยอดช่วงที่เลือก: {formatTHB(focusedCustomer.totalSatang)} · เงินสด{' '}
                  {formatTHB(focusedCustomer.cashSatang)} · ค้างชำระ{' '}
                  {formatTHB(focusedCustomer.creditSatang)} · {formatNumber(focusedCustomer.units)} ชิ้น
                </p>
              </div>
              <button
                onClick={() => setSelectedCustomerName(null)}
                className="text-xs text-[#5B478A] dark:text-[#CFC3F7] hover:underline cursor-pointer"
              >
                ปิดกราฟย่อย
              </button>
            </div>
            <div className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={focusedCustomerMonthlyData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(130,120,140,0.16)" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
                  <Tooltip formatter={(value: unknown) => `฿${formatNumber(Number(value))}`} />
                  <Bar dataKey="amount" name="ยอดซื้อ (฿)" fill="#B8A9F0" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </section>

      {/* Comprehensive Monthly & Annual Customer Summary Table */}
      <section className="bg-white dark:bg-[#181920] border border-[#E8E1E8] dark:border-white/10 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold">
              ตารางสรุปยอดซื้อลูกค้าทั้งหมด แยกรายเดือน (ม.ค.–ธ.ค.) + เงินสด / ค้างชำระ
            </h3>
            <p className="text-xs text-[#6B6474] dark:text-[#A8A2B4]">
              แสดงครบทั้ง {filteredCustomerRows.length} รายชื่อ · ตัวเลขช่องเดือนแสดงยอดรายเดือนของปี {yearLabel} ส่วนยอดรวม/เงินสด/ค้างชำระคำนวณตามช่วงที่เลือก ({monthLabel})
            </p>
          </div>

          <div className="no-print flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#6B6474] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                placeholder="ค้นหาชื่อลูกค้า..."
                className="pl-8 pr-3 py-1.5 rounded-xl border border-[#DFD6EA] dark:border-white/15 bg-white dark:bg-[#14151B] text-xs w-44"
              />
            </div>

            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F5F1F8] dark:bg-white/5 text-xs">
              {(
                [
                  ['all', 'ทั้งหมด'],
                  ['key10', 'ลูกค้า 10 รายหลัก'],
                  ['others', 'รายอื่น'],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  onClick={() => setCustomerGroupFilter(k)}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors whitespace-nowrap ${
                    customerGroupFilter === k
                      ? 'bg-white dark:bg-[#292638] text-[#4F3B84] dark:text-[#DDD4FF] font-semibold shadow-xs'
                      : 'text-[#6B6474] dark:text-[#A8A2B4]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <button
              onClick={() => setShowAllMonthsCols((v) => !v)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-[#DFD6EA] dark:border-white/15 text-xs cursor-pointer whitespace-nowrap"
            >
              {showAllMonthsCols ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              <span>{showAllMonthsCols ? 'ซ่อนช่อง 12 เดือน' : 'แสดงช่อง 12 เดือน'}</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-[11px] sm:text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#E8E1E8] dark:border-white/15 bg-[#FAF6FA] dark:bg-white/5 text-[#5E5768] dark:text-[#B9B3C7]">
                <th className="py-2.5 px-2 text-left font-medium">#</th>
                <th className="py-2.5 px-3 text-left font-medium sticky left-0 bg-[#FAF6FA] dark:bg-[#1E1E28] min-w-[140px]">
                  ชื่อลูกค้า
                </th>
                {showAllMonthsCols &&
                  THAI_MONTHS_SHORT.map((m, idx) => (
                    <th
                      key={m}
                      className={`py-2.5 px-2 text-right font-medium min-w-[72px] ${
                        selectedMonth === idx + 1 ? 'text-[#5B478A] dark:text-[#CFC3F7] font-bold' : ''
                      }`}
                    >
                      {m}
                    </th>
                  ))}
                <th className="py-2.5 px-3 text-right font-semibold min-w-[105px]">ยอดซื้อรวม</th>
                <th className="py-2.5 px-3 text-right font-semibold text-[#1C6B52] dark:text-[#87D6B8] min-w-[100px]">
                  เงินสด
                </th>
                <th className="py-2.5 px-3 text-right font-semibold text-[#9E3559] dark:text-[#F2A7C0] min-w-[105px]">
                  ค้างชำระ (เครดิต)
                </th>
                <th className="py-2.5 px-2 text-right font-medium">บิล / ชิ้น</th>
                <th className="py-2.5 px-2 text-right font-medium">สัดส่วน</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F3EDF3] dark:divide-white/5">
              {filteredCustomerRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={showAllMonthsCols ? 19 : 7}
                    className="py-10 text-center text-[#6B6474] dark:text-[#A8A2B4]"
                  >
                    ไม่พบรายชื่อลูกค้าที่ตรงกับเงื่อนไข
                  </td>
                </tr>
              ) : (
                filteredCustomerRows.map((c, idx) => (
                  <tr
                    key={c.customerName}
                    onClick={() => setSelectedCustomerName(c.customerName)}
                    className={`hover:bg-[#FAF6FC] dark:hover:bg-white/[0.03] cursor-pointer ${
                      selectedCustomerName === c.customerName ? 'bg-[#F5F0FC] dark:bg-[#242036]' : ''
                    }`}
                  >
                    <td className="py-2 px-2 font-mono text-[#6B6474] dark:text-[#A8A2B4]">
                      {idx + 1}
                    </td>
                    <td className="py-2 px-3 sticky left-0 bg-white dark:bg-[#181920] border-r border-[#F3EDF3] dark:border-white/10">
                      <div className="font-medium text-[#231F28] dark:text-[#F5F3EE]">
                        {c.customerName}
                      </div>
                      <div className="text-[10px] text-[#6B6474] dark:text-[#A8A2B4]">
                        {c.isKey10 ? 'ลูกค้าสำคัญ (10 รายหลัก)' : 'ลูกค้าทั่วไป'}
                      </div>
                    </td>
                    {showAllMonthsCols &&
                      c.monthlySatang.map((val, mIdx) => {
                        const dimmed = selectedMonth !== 'all' && selectedMonth !== mIdx + 1;
                        return (
                          <td
                            key={mIdx}
                            className={`py-2 px-2 text-right font-mono tabular-nums ${
                              dimmed
                                ? 'opacity-35'
                                : val === 0
                                ? 'text-[#B5AFBD] dark:text-white/25'
                                : ''
                            }`}
                          >
                            {val > 0 ? formatNumber(Math.round(satangToBaht(val))) : '–'}
                          </td>
                        );
                      })}
                    <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                      {formatTHB(c.totalSatang)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-[#1C6B52] dark:text-[#87D6B8] font-medium">
                      {formatTHB(c.cashSatang)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-[#9E3559] dark:text-[#F2A7C0] font-medium">
                      {formatTHB(c.creditSatang)}
                    </td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums text-[#6B6474] dark:text-[#A8A2B4] whitespace-nowrap">
                      {formatNumber(c.billsCount)} / {formatNumber(c.units)}
                    </td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums text-[#5B478A] dark:text-[#CFC3F7]">
                      {c.sharePct.toFixed(1)}%
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-[#E2D8E6] dark:border-white/20 bg-[#FAF6FA] dark:bg-white/5 font-semibold">
                <td className="py-2.5 px-2" />
                <td className="py-2.5 px-3 sticky left-0 bg-[#FAF6FA] dark:bg-[#1E1E28]">
                  รวม ({filteredCustomerRows.length} ราย)
                </td>
                {showAllMonthsCols &&
                  THAI_MONTHS_SHORT.map((_, mIdx) => (
                    <td key={mIdx} className="py-2.5 px-2 text-right font-mono tabular-nums">
                      {formatNumber(
                        Math.round(
                          satangToBaht(
                            filteredCustomerRows.reduce((s, r) => s + r.monthlySatang[mIdx], 0)
                          )
                        )
                      )}
                    </td>
                  ))}
                <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                  {formatTHB(filteredCustomerRows.reduce((s, r) => s + r.totalSatang, 0))}
                </td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#1C6B52] dark:text-[#87D6B8]">
                  {formatTHB(filteredCustomerRows.reduce((s, r) => s + r.cashSatang, 0))}
                </td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#9E3559] dark:text-[#F2A7C0]">
                  {formatTHB(filteredCustomerRows.reduce((s, r) => s + r.creditSatang, 0))}
                </td>
                <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                  {formatNumber(filteredCustomerRows.reduce((s, r) => s + r.billsCount, 0))} /{' '}
                  {formatNumber(filteredCustomerRows.reduce((s, r) => s + r.units, 0))}
                </td>
                <td className="py-2.5 px-2 text-right font-mono tabular-nums">100%</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    </div>
  );
}

function PastelKpiCard({
  title,
  value,
  subtitle,
  bgClass,
  textClass,
  borderClass,
}: {
  title: string;
  value: string;
  subtitle: string;
  bgClass: string;
  textClass: string;
  borderClass: string;
}) {
  return (
    <div className={`rounded-2xl border p-4 flex flex-col justify-between gap-2 ${bgClass} ${borderClass}`}>
      <div className={`text-xs font-medium opacity-85 ${textClass}`}>{title}</div>
      <div className={`text-xl sm:text-2xl font-mono font-bold tabular-nums truncate ${textClass}`}>
        {value}
      </div>
      <div className={`text-[11px] opacity-75 font-mono tabular-nums truncate ${textClass}`}>
        {subtitle}
      </div>
    </div>
  );
}
