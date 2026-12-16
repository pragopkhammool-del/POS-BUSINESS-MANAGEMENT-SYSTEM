import React, { useMemo, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { useStoreData } from '../contexts/StoreDataContext';
import { exportSalesMatrix31x12Excel } from '../services/excelImportService';
import { formatTHB, getBangkokDateParts } from '../utils/formatters';

const THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

export function ReportsPage() {
  const { sales, customers, settings } = useStoreData();
  const { yearKey } = getBangkokDateParts();
  const [selectedYearCE, setSelectedYearCE] = useState(Number(yearKey));
  const [yearMode, setYearMode] = useState<'BE' | 'CE'>(settings.yearFormat || 'BE');
  const [customerId, setCustomerId] = useState('all');
  const [paymentMethod, setPaymentMethod] = useState('all');

  const filteredSales = useMemo(() => {
    return sales.filter((s) => {
      if (s.status === 'cancelled' || s.status === 'returned') return false;
      if (Number(s.yearKey) !== selectedYearCE) return false;
      if (customerId !== 'all' && s.customerId !== customerId) return false;
      if (paymentMethod !== 'all' && s.paymentMethod !== paymentMethod) return false;
      return true;
    });
  }, [sales, selectedYearCE, customerId, paymentMethod]);

  const matrix = useMemo(() => {
    const monthlyTotals = new Array(12).fill(0);
    const rows = Array.from({ length: 31 }, (_, idx) => {
      const day = idx + 1;
      let rowTotal = 0;
      const cells = Array.from({ length: 12 }, (_, mIdx) => {
        const month = mIdx + 1;
        const maxDays = new Date(selectedYearCE, month, 0).getDate();
        if (day > maxDays) return null; // Invalid calendar date (e.g. Feb 30)
        const key = `${selectedYearCE}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const sum = filteredSales
          .filter((s) => s.dateKey === key)
          .reduce((acc, s) => acc + s.grandTotalSatang, 0);
        monthlyTotals[mIdx] += sum;
        rowTotal += sum;
        return sum;
      });
      return { day, cells, rowTotal };
    });
    const grandTotal = monthlyTotals.reduce((a, b) => a + b, 0);
    return { rows, monthlyTotals, grandTotal };
  }, [filteredSales, selectedYearCE]);

  const displayYear = yearMode === 'BE' ? selectedYearCE + 543 : selectedYearCE;

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold">
            รายงาน Matrix ยอดขายรายวัน × 12 เดือน (ปี {yearMode === 'BE' ? `พ.ศ. ${displayYear}` : `ค.ศ. ${displayYear}`})
          </h2>
          <p className="text-xs text-[#24262C]/65 dark:text-[#F5F3EE]/60">
            รูปแบบตาราง 31 วัน × 12 เดือนตามโครงสร้าง Excel เดิม (Asia/Bangkok)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={selectedYearCE}
            onChange={(e) => setSelectedYearCE(Number(e.target.value))}
            className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E]"
          >
            {[2024, 2025, 2026, 2027].map((y) => (
              <option key={y} value={y}>
                {yearMode === 'BE' ? `พ.ศ. ${y + 543}` : `ค.ศ. ${y}`}
              </option>
            ))}
          </select>

          <button
            onClick={() => setYearMode(yearMode === 'BE' ? 'CE' : 'BE')}
            className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 cursor-pointer"
          >
            สลับ {yearMode === 'BE' ? 'พ.ศ. → ค.ศ.' : 'ค.ศ. → พ.ศ.'}
          </button>

          <select
            value={customerId}
            onChange={(e) => setCustomerId(e.target.value)}
            className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E]"
          >
            <option value="all">ลูกค้า: ทั้งหมด</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>

          <select
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value)}
            className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E]"
          >
            <option value="all">วิธีชำระ: ทั้งหมด</option>
            <option value="cash">เงินสด</option>
            <option value="transfer">เงินโอน</option>
            <option value="credit">เครดิต</option>
          </select>

          <button
            onClick={() => exportSalesMatrix31x12Excel(filteredSales, selectedYearCE)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] font-medium cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Excel</span>
          </button>
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>PDF</span>
          </button>
        </div>
      </div>

      {/* 31 x 12 Matrix Table */}
      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl overflow-x-auto">
        <table className="w-full text-[11px] border-collapse">
          <thead>
            <tr className="border-b border-[#101014]/15 dark:border-white/15 bg-[#F5F3EE] dark:bg-white/5">
              <th className="py-2.5 px-3 text-center font-semibold sticky left-0 bg-[#F5F3EE] dark:bg-[#1E2028]">วันที่</th>
              {THAI_MONTHS.map((m) => (
                <th key={m} className="py-2.5 px-2 text-right font-semibold min-w-[78px]">{m}</th>
              ))}
              <th className="py-2.5 px-3 text-right font-semibold text-[#C9A45C] min-w-[95px]">รวมทั้งปี</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
            {matrix.rows.map((r) => (
              <tr key={r.day} className="hover:bg-[#101014]/[0.02] dark:hover:bg-white/[0.02]">
                <td className="py-1.5 px-3 text-center font-mono font-semibold sticky left-0 bg-white dark:bg-[#18191E] border-r border-[#101014]/10 dark:border-white/10">
                  {r.day}
                </td>
                {r.cells.map((val, idx) => (
                  <td key={idx} className="py-1.5 px-2 text-right font-mono tabular-nums">
                    {val === null ? (
                      <span className="text-[#24262C]/25 dark:text-[#F5F3EE]/25">—</span>
                    ) : val === 0 ? (
                      <span className="text-[#24262C]/35 dark:text-[#F5F3EE]/35">0</span>
                    ) : (
                      formatTHB(val)
                    )}
                  </td>
                ))}
                <td className="py-1.5 px-3 text-right font-mono tabular-nums font-semibold text-[#C9A45C]">
                  {formatTHB(r.rowTotal)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-[#101014]/20 dark:border-white/20 bg-[#F5F3EE] dark:bg-white/5 font-semibold">
              <td className="py-2.5 px-3 text-center sticky left-0 bg-[#F5F3EE] dark:bg-[#1E2028]">รวม</td>
              {matrix.monthlyTotals.map((t, i) => (
                <td key={i} className="py-2.5 px-2 text-right font-mono tabular-nums">{formatTHB(t)}</td>
              ))}
              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#C9A45C]">{formatTHB(matrix.grandTotal)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
