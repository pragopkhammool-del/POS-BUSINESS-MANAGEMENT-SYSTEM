import React, { useMemo, useState } from 'react';
import { Lock, Unlock, Plus, Ban } from 'lucide-react';
import { useStoreData } from '../contexts/StoreDataContext';
import { useAuth } from '../contexts/AuthContext';
import {
  createFinancialTransaction,
  listBudgets,
  saveBudget,
  setPeriodClosedState,
  voidFinancialTransaction,
} from '../services/financeService';
import { formatTHB, formatThaiDate, getBangkokDateParts, satangToBaht } from '../utils/formatters';
import type { BudgetItem } from '../types/domain';

const EXPENSE_CATEGORIES = [
  'ค่าตัวเรือนนาฬิกา',
  'ค่ากล่อง',
  'ค่าเครื่องนาฬิกา',
  'ค่าเข็ม',
  'ค่าน็อต',
  'ค่ากระจก',
  'ค่าอุปกรณ์ประกอบ',
  'ค่าขนส่ง',
  'ค่า EMS',
  'ค่า Flash Express',
  'ค่าเช่า',
  'ค่าไฟฟ้า',
  'ค่าน้ำ',
  'เงินเดือนพนักงาน',
  'ค่าใช้จ่ายสำนักงาน',
  'ค่าใช้จ่ายหน้าร้าน',
  'ค่าใช้จ่ายอื่นๆ',
];

const INCOME_CATEGORIES = ['ค่าบริการ', 'รายรับอื่นๆ'];

export function FinancePage() {
  const { financialTransactions, sales, financialPeriods, settings, refreshAll } = useStoreData();
  const { firebaseUser, canViewCosts, isAdmin } = useAuth();
  const { dateKey: todayKey, monthKey: currentMonthKey } = getBangkokDateParts();

  const [tab, setTab] = useState<'ledger' | 'pnl' | 'budgets' | 'periods'>('ledger');
  const [txType, setTxType] = useState<'expense' | 'income'>('expense');
  const [category, setCategory] = useState(EXPENSE_CATEGORIES[0]);
  const [title, setTitle] = useState('');
  const [amountBaht, setAmountBaht] = useState('');
  const [method, setMethod] = useState<'transfer' | 'cash' | 'qr' | 'card' | 'credit'>('transfer');
  const [dateKey, setDateKey] = useState(todayKey);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Budgets
  const [budgetMonth, setBudgetMonth] = useState(currentMonthKey);
  const [budgets, setBudgets] = useState<BudgetItem[]>([]);
  const [budgetCat, setBudgetCat] = useState(EXPENSE_CATEGORIES[0]);
  const [budgetAmt, setBudgetAmt] = useState('');

  // Period lock
  const [periodMonth, setPeriodMonth] = useState(currentMonthKey);
  const [periodNote, setPeriodNote] = useState('');

  const pnl = useMemo(() => {
    const activeSales = sales.filter((s) => s.status !== 'cancelled' && s.status !== 'returned');
    const netSalesSatang = activeSales.reduce((a, s) => a + s.grandTotalSatang, 0);
    const cashCollectedSales = activeSales.reduce((a, s) => a + s.paidAmountSatang, 0);

    const activeFin = financialTransactions.filter((t) => t.status !== 'voided');
    const otherIncomeSatang = activeFin
      .filter((t) => t.txType === 'income')
      .reduce((a, t) => a + t.amountSatang, 0);
    const purchaseSatang = activeFin
      .filter(
        (t) =>
          t.txType === 'expense' &&
          (t.category.includes('ตัวเรือน') ||
            t.category.includes('กล่อง') ||
            t.category.includes('เครื่อง') ||
            t.category.includes('เข็ม') ||
            t.category.includes('น็อต') ||
            t.category.includes('กระจก') ||
            t.category.includes('อุปกรณ์') ||
            t.category.includes('ซื้อ'))
      )
      .reduce((a, t) => a + t.amountSatang, 0);
    const totalExpenseSatang = activeFin
      .filter((t) => t.txType === 'expense')
      .reduce((a, t) => a + t.amountSatang, 0);
    const operatingExpenseSatang = Math.max(0, totalExpenseSatang - purchaseSatang);

    const grossProfitSatang = netSalesSatang - purchaseSatang;
    const grossMarginPct = netSalesSatang > 0 ? (grossProfitSatang / netSalesSatang) * 100 : 0;
    const netOperatingProfitSatang = grossProfitSatang + otherIncomeSatang - operatingExpenseSatang;
    const netCashFlowSatang = cashCollectedSales + otherIncomeSatang - totalExpenseSatang;

    return {
      netSalesSatang,
      otherIncomeSatang,
      purchaseSatang,
      operatingExpenseSatang,
      totalExpenseSatang,
      grossProfitSatang,
      grossMarginPct,
      netOperatingProfitSatang,
      netCashFlowSatang,
      salesMinusPurchaseSpreadSatang: netSalesSatang - purchaseSatang,
    };
  }, [sales, financialTransactions]);

  if (!canViewCosts) {
    return (
      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-10 text-center text-sm text-[#DC2626]">
        สิทธิ์ผู้ใช้งานของคุณไม่สามารถเข้าถึงข้อมูลการเงินและกำไรขาดทุนได้
      </div>
    );
  }

  const handleAddTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setBusy(true);
    setMsg(null);
    try {
      await createFinancialTransaction(firebaseUser.uid, {
        txType,
        category,
        title,
        amountBaht: Number(amountBaht),
        paymentMethod: method,
        dateKey,
        note,
      });
      setTitle('');
      setAmountBaht('');
      setNote('');
      setMsg('บันทึกรายการทางการเงินเรียบร้อย');
      await refreshAll();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ['ledger', 'บันทึกรายรับ-รายจ่าย'],
            ['pnl', 'กำไรขาดทุน & กระแสเงินสด'],
            ['budgets', 'วางแผนงบประมาณ'],
            ['periods', 'ปิดงวดบัญชี (Period Lock)'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={async () => {
              setTab(id);
              if (id === 'budgets') {
                setBudgets(await listBudgets(budgetMonth));
              }
            }}
            className={`px-4 py-2 rounded-lg text-xs font-medium cursor-pointer ${
              tab === id
                ? 'bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014]'
                : 'bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {msg && (
        <div className="p-3.5 rounded-xl bg-white dark:bg-[#18191E] border border-[#C9A45C]/50 text-xs">
          {msg}
        </div>
      )}

      {tab === 'ledger' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <form onSubmit={handleAddTx} className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 space-y-3.5 text-xs">
            <h3 className="text-base font-semibold">บันทึกรายรับ / รายจ่าย</h3>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setTxType('expense');
                  setCategory(EXPENSE_CATEGORIES[0]);
                }}
                className={`py-2 rounded-lg font-medium cursor-pointer ${txType === 'expense' ? 'bg-[#DC2626] text-white' : 'bg-[#F5F3EE] dark:bg-white/5'}`}
              >
                รายจ่าย
              </button>
              <button
                type="button"
                onClick={() => {
                  setTxType('income');
                  setCategory(INCOME_CATEGORIES[0]);
                }}
                className={`py-2 rounded-lg font-medium cursor-pointer ${txType === 'income' ? 'bg-[#16866D] text-white' : 'bg-[#F5F3EE] dark:bg-white/5'}`}
              >
                รายรับอื่น
              </button>
            </div>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E]"
            >
              {(txType === 'expense' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES).map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="ชื่อรายการ" className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent" />
            <input required type="number" step="0.01" min={0.01} value={amountBaht} onChange={(e) => setAmountBaht(e.target.value)} placeholder="จำนวนเงิน (บาท)" className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono" />
            <div className="grid grid-cols-2 gap-2">
              <input type="date" value={dateKey} onChange={(e) => setDateKey(e.target.value)} className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent" />
              <select value={method} onChange={(e) => setMethod(e.target.value as 'transfer' | 'cash' | 'qr' | 'card' | 'credit')} className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E]">
                <option value="transfer">เงินโอน</option>
                <option value="cash">เงินสด</option>
                <option value="qr">QR Payment</option>
                <option value="card">บัตรเครดิต</option>
              </select>
            </div>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="หมายเหตุ / เอกสารอ้างอิง" className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent" />
            <button type="submit" disabled={busy} className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] font-semibold cursor-pointer">
              <Plus className="w-4 h-4" />
              <span>บันทึกรายการ</span>
            </button>
          </form>

          <div className="lg:col-span-2 bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#101014]/10 dark:border-white/10 text-left text-[#24262C]/60 dark:text-[#F5F3EE]/60">
                  <th className="py-2 pr-3 font-medium">วันที่</th>
                  <th className="py-2 pr-3 font-medium">หมวดหมู่</th>
                  <th className="py-2 pr-3 font-medium">รายการ</th>
                  <th className="py-2 pr-3 font-medium text-right">จำนวนเงิน</th>
                  <th className="py-2 font-medium text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
                {financialTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-[#24262C]/55 dark:text-[#F5F3EE]/55">
                      ยังไม่มีรายการรายรับ-รายจ่าย
                    </td>
                  </tr>
                ) : (
                  financialTransactions.map((tx) => (
                    <tr key={tx.id} className={tx.status === 'voided' ? 'opacity-45 line-through' : ''}>
                      <td className="py-2.5 pr-3 font-mono">{formatThaiDate(tx.dateKey, settings.yearFormat)}</td>
                      <td className="py-2.5 pr-3">{tx.category}</td>
                      <td className="py-2.5 pr-3 font-medium">{tx.title}</td>
                      <td className={`py-2.5 pr-3 text-right font-mono tabular-nums font-semibold ${tx.txType === 'income' ? 'text-[#16866D]' : 'text-[#DC2626]'}`}>
                        {tx.txType === 'income' ? '+' : '-'}{formatTHB(tx.amountSatang)}
                      </td>
                      <td className="py-2.5 text-right">
                        {tx.status === 'active' && (
                          <button
                            onClick={async () => {
                              await voidFinancialTransaction(tx);
                              await refreshAll();
                            }}
                            title="ยกเลิกรายการ"
                            className="inline-flex items-center gap-1 text-[#DC2626] hover:underline cursor-pointer"
                          >
                            <Ban className="w-3 h-3" />
                            <span>ยกเลิก</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'pnl' && (
        <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-6 max-w-3xl space-y-4">
          <h3 className="font-display text-2xl font-semibold">งบกำไรขาดทุนและกระแสเงินสด (P&amp;L &amp; Cash Flow)</h3>
          <div className="divide-y divide-[#101014]/10 dark:divide-white/10 text-sm">
            {[
              ['ยอดขายสุทธิ (Net Sales)', formatTHB(pnl.netSalesSatang), 'font-semibold'],
              ['หัก: ต้นทุนสินค้า/วัตถุดิบที่ซื้อ (COGS / Purchases)', formatTHB(pnl.purchaseSatang), 'text-[#DC2626]'],
              ['กำไรขั้นต้น (Gross Profit)', `${formatTHB(pnl.grossProfitSatang)} (${pnl.grossMarginPct.toFixed(1)}%)`, 'font-semibold text-[#16866D]'],
              ['บวก: รายได้อื่นๆ (Other Income)', formatTHB(pnl.otherIncomeSatang), 'text-[#16866D]'],
              ['หัก: ค่าใช้จ่ายดำเนินงาน (Operating Expenses)', formatTHB(pnl.operatingExpenseSatang), 'text-[#DC2626]'],
              ['กำไรสุทธิจากการดำเนินงาน (Net Operating Profit)', formatTHB(pnl.netOperatingProfitSatang), 'text-lg font-bold text-[#C9A45C]'],
              ['กระแสเงินสดสุทธิ (เงินรับจริง − เงินจ่ายจริง)', formatTHB(pnl.netCashFlowSatang), 'font-semibold'],
              ['ส่วนต่างยอดขายกับยอดซื้อ (แบบ Excel เดิม แยกต่างหาก)', formatTHB(pnl.salesMinusPurchaseSpreadSatang), 'text-[#24262C]/70 dark:text-[#F5F3EE]/70'],
            ].map(([label, val, cls]) => (
              <div key={String(label)} className="py-3 flex items-center justify-between gap-4">
                <span>{label}</span>
                <span className={`font-mono tabular-nums ${cls}`}>{val}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'budgets' && (
        <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-6 space-y-4">
          <h3 className="text-base font-semibold">วางแผนงบประมาณรายเดือนเทียบยอดจริง</h3>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="month"
              value={budgetMonth}
              onChange={async (e) => {
                setBudgetMonth(e.target.value);
                setBudgets(await listBudgets(e.target.value));
              }}
              className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent"
            />
            <select value={budgetCat} onChange={(e) => setBudgetCat(e.target.value)} className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E]">
              {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <input type="number" value={budgetAmt} onChange={(e) => setBudgetAmt(e.target.value)} placeholder="งบที่ตั้งไว้ (บาท)" className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono" />
            <button
              onClick={async () => {
                if (!firebaseUser || !budgetAmt) return;
                await saveBudget(firebaseUser.uid, budgetMonth, budgetCat, 'expense', Number(budgetAmt));
                setBudgets(await listBudgets(budgetMonth));
                setBudgetAmt('');
              }}
              className="px-4 py-2 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] font-medium cursor-pointer"
            >
              ตั้งงบประมาณ
            </button>
          </div>

          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#101014]/10 dark:border-white/10 text-left">
                <th className="py-2 pr-3">หมวดหมู่</th>
                <th className="py-2 pr-3 text-right">งบที่ตั้งไว้</th>
                <th className="py-2 pr-3 text-right">ใช้จริงเดือน {budgetMonth}</th>
                <th className="py-2 text-right">คงเหลือ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
              {budgets.map((b) => {
                const actualSatang = financialTransactions
                  .filter((t) => t.status !== 'voided' && t.monthKey === budgetMonth && t.category === b.category)
                  .reduce((s, t) => s + t.amountSatang, 0);
                const diff = b.plannedAmountSatang - actualSatang;
                return (
                  <tr key={b.id}>
                    <td className="py-2.5 pr-3 font-medium">{b.category}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">{formatTHB(b.plannedAmountSatang)}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">{formatTHB(actualSatang)}</td>
                    <td className={`py-2.5 text-right font-mono tabular-nums ${diff < 0 ? 'text-[#DC2626]' : 'text-[#16866D]'}`}>
                      {formatTHB(diff)} ({satangToBaht(actualSatang).toFixed(0)} / {satangToBaht(b.plannedAmountSatang).toFixed(0)})
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'periods' && (
        <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-6 space-y-4 max-w-2xl">
          <h3 className="text-base font-semibold">ปิดงวดบัญชี (ป้องกันการแก้ไขธุรกรรมย้อนหลัง)</h3>
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input type="month" value={periodMonth} onChange={(e) => setPeriodMonth(e.target.value)} className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent" />
              <input type="text" value={periodNote} onChange={(e) => setPeriodNote(e.target.value)} placeholder="หมายเหตุการปิดงวด" className="flex-1 px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent" />
              <button
                onClick={async () => {
                  if (!firebaseUser) return;
                  await setPeriodClosedState(firebaseUser.uid, periodMonth, true, periodNote);
                  await refreshAll();
                  setMsg(`ปิดงวดบัญชีเดือน ${periodMonth} เรียบร้อย`);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#DC2626] text-white font-medium cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>ปิดงวด</span>
              </button>
              <button
                onClick={async () => {
                  if (!firebaseUser) return;
                  await setPeriodClosedState(firebaseUser.uid, periodMonth, false, periodNote);
                  await refreshAll();
                  setMsg(`เปิดงวดบัญชีเดือน ${periodMonth} เรียบร้อย`);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 font-medium cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>เปิดงวด</span>
              </button>
            </div>
          )}
          <div className="divide-y divide-[#101014]/10 dark:divide-white/10 text-xs">
            {financialPeriods.map((fp) => (
              <div key={fp.id} className="py-2.5 flex items-center justify-between">
                <span className="font-mono font-medium">{fp.monthKey} · {fp.note || '—'}</span>
                <span className={fp.isClosed ? 'text-[#DC2626] font-semibold' : 'text-[#16866D]'}>
                  {fp.isClosed ? 'ปิดงวดแล้ว (Locked)' : 'เปิดอยู่'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
