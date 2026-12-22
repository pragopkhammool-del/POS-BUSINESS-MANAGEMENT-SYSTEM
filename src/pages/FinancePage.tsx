import React, { useEffect, useMemo, useState } from 'react';
import {
  Lock,
  Unlock,
  Plus,
  Ban,
  Trash2,
  ListPlus,
  X,
  Search,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { useStoreData } from '../contexts/StoreDataContext';
import { useAuth } from '../contexts/AuthContext';
import {
  createFinancialTransactionsBatch,
  getCustomFinanceCategories,
  listBudgets,
  saveBudget,
  saveCustomFinanceCategories,
  setPeriodClosedState,
  voidFinancialTransaction,
} from '../services/financeService';
import {
  bahtToSatang,
  formatNumber,
  formatTHB,
  formatThaiDate,
  getBangkokDateParts,
  satangToBaht,
} from '../utils/formatters';
import type { BudgetItem } from '../types/domain';

const DEFAULT_EXPENSE_CATEGORIES = [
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

const DEFAULT_INCOME_CATEGORIES = ['ค่าบริการ', 'รายรับอื่นๆ'];

type PaymentMethodShort = 'transfer' | 'cash' | 'qr' | 'card' | 'credit';

interface TxDraftRow {
  rowId: string;
  txType: 'expense' | 'income';
  category: string;
  title: string;
  amountBaht: string;
  paymentMethod: PaymentMethodShort;
  note: string;
}

interface BudgetDraftRow {
  rowId: string;
  txType: 'expense' | 'income';
  category: string;
  amountBaht: string;
}

function makeTxRow(txType: 'expense' | 'income', defaultCategory: string): TxDraftRow {
  return {
    rowId: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    txType,
    category: defaultCategory,
    title: '',
    amountBaht: '',
    paymentMethod: 'transfer',
    note: '',
  };
}

function makeBudgetRow(txType: 'expense' | 'income', defaultCategory: string): BudgetDraftRow {
  return {
    rowId: `bg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    txType,
    category: defaultCategory,
    amountBaht: '',
  };
}

function getOffsetBangkokDate(daysOffset: number): string {
  const { dateKey } = getBangkokDateParts();
  const d = new Date(`${dateKey}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + daysOffset);
  return d.toISOString().slice(0, 10);
}

export function FinancePage() {
  const { financialTransactions, sales, financialPeriods, settings, refreshAll } = useStoreData();
  const { firebaseUser, canViewCosts, isAdmin } = useAuth();
  const { dateKey: todayKey, monthKey: currentMonthKey } = getBangkokDateParts();

  const [tab, setTab] = useState<'ledger' | 'pnl' | 'budgets' | 'periods'>('ledger');
  const [dateKey, setDateKey] = useState(todayKey);

  // Custom user-defined categories for "รายรับอื่น ๆ" and "รายจ่ายอื่น ๆ"
  const [customIncomeCats, setCustomIncomeCats] = useState<string[]>([]);
  const [customExpenseCats, setCustomExpenseCats] = useState<string[]>([]);
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [catModalTab, setCatModalTab] = useState<'income' | 'expense'>('expense');
  const [newCatInput, setNewCatInput] = useState('');
  const [savingCat, setSavingCat] = useState(false);

  // Multi-row draft entries (starts with 2 ready rows for fast entry, unlimited rows supported)
  const [txRows, setTxRows] = useState<TxDraftRow[]>([
    makeTxRow('expense', DEFAULT_EXPENSE_CATEGORIES[0]),
    makeTxRow('expense', DEFAULT_EXPENSE_CATEGORIES[0]),
  ]);

  // History filters
  const [histSearch, setHistSearch] = useState('');
  const [histTypeFilter, setHistTypeFilter] = useState<'all' | 'income' | 'expense'>('all');
  const [histCategoryFilter, setHistCategoryFilter] = useState('all');

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Budgets (supports multiple rows + both income and expense)
  const [budgetMonth, setBudgetMonth] = useState(currentMonthKey);
  const [budgets, setBudgets] = useState<BudgetItem[]>([]);
  const [budgetRows, setBudgetRows] = useState<BudgetDraftRow[]>([
    makeBudgetRow('expense', DEFAULT_EXPENSE_CATEGORIES[0]),
  ]);
  const [savingBudgets, setSavingBudgets] = useState(false);

  // Period lock (supports single or batch month locking)
  const [periodMonth, setPeriodMonth] = useState(currentMonthKey);
  const [periodNote, setPeriodNote] = useState('');
  const [selectedPeriodMonths, setSelectedPeriodMonths] = useState<string[]>([currentMonthKey]);

  useEffect(() => {
    let active = true;
    void getCustomFinanceCategories()
      .then((res) => {
        if (!active) return;
        setCustomIncomeCats(res.customIncomeCategories);
        setCustomExpenseCats(res.customExpenseCategories);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const allExpenseCategories = useMemo(
    () => Array.from(new Set([...DEFAULT_EXPENSE_CATEGORIES, ...customExpenseCats])),
    [customExpenseCats]
  );

  const allIncomeCategories = useMemo(
    () => Array.from(new Set([...DEFAULT_INCOME_CATEGORIES, ...customIncomeCats])),
    [customIncomeCats]
  );

  const getCategoriesForType = (t: 'income' | 'expense') =>
    t === 'income' ? allIncomeCategories : allExpenseCategories;

  // Draft totals
  const draftSummary = useMemo(() => {
    let validCount = 0;
    let totalIncomeSatang = 0;
    let totalExpenseSatang = 0;
    for (const r of txRows) {
      const sat = bahtToSatang(r.amountBaht);
      if (r.title.trim() && sat > 0) {
        validCount += 1;
        if (r.txType === 'income') totalIncomeSatang += sat;
        else totalExpenseSatang += sat;
      }
    }
    return {
      validCount,
      totalIncomeSatang,
      totalExpenseSatang,
      netSatang: totalIncomeSatang - totalExpenseSatang,
    };
  }, [txRows]);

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

    const incomeByCat = new Map<string, number>();
    const expenseByCat = new Map<string, number>();
    activeFin.forEach((t) => {
      if (t.txType === 'income') {
        incomeByCat.set(t.category, (incomeByCat.get(t.category) || 0) + t.amountSatang);
      } else {
        expenseByCat.set(t.category, (expenseByCat.get(t.category) || 0) + t.amountSatang);
      }
    });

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
      incomeBreakdown: Array.from(incomeByCat.entries()).sort((a, b) => b[1] - a[1]),
      expenseBreakdown: Array.from(expenseByCat.entries()).sort((a, b) => b[1] - a[1]),
    };
  }, [sales, financialTransactions]);

  const filteredHistory = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    return financialTransactions.filter((t) => {
      if (histTypeFilter !== 'all' && t.txType !== histTypeFilter) return false;
      if (histCategoryFilter !== 'all' && t.category !== histCategoryFilter) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        (t.note || '').toLowerCase().includes(q) ||
        t.dateKey.includes(q)
      );
    });
  }, [financialTransactions, histSearch, histTypeFilter, histCategoryFilter]);

  const yearMonthsList = useMemo(() => {
    const y = Number(currentMonthKey.slice(0, 4));
    return Array.from({ length: 12 }, (_, idx) => `${y}-${String(idx + 1).padStart(2, '0')}`);
  }, [currentMonthKey]);

  if (!canViewCosts) {
    return (
      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-10 text-center text-sm text-[#DC2626]">
        สิทธิ์ผู้ใช้งานของคุณไม่สามารถเข้าถึงข้อมูลการเงินและกำไรขาดทุนได้
      </div>
    );
  }

  const updateTxRow = (rowId: string, patch: Partial<TxDraftRow>) => {
    setTxRows((prev) => prev.map((r) => (r.rowId === rowId ? { ...r, ...patch } : r)));
  };

  const addTxRow = (type: 'expense' | 'income' = 'expense') => {
    const cats = getCategoriesForType(type);
    setTxRows((prev) => [...prev, makeTxRow(type, cats[0])]);
  };

  const removeTxRow = (rowId: string) => {
    setTxRows((prev) =>
      prev.length <= 1
        ? [makeTxRow('expense', allExpenseCategories[0])]
        : prev.filter((r) => r.rowId !== rowId)
    );
  };

  const applyTypeToAllRows = (type: 'expense' | 'income') => {
    const defaultCat = getCategoriesForType(type)[0];
    setTxRows((prev) => prev.map((r) => ({ ...r, txType: type, category: defaultCat })));
  };

  const handleSaveBatchTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || busy) return;
    setFeedback(null);

    const validRows = txRows.filter((r) => r.title.trim() || r.amountBaht.trim());
    if (validRows.length === 0) {
      setFeedback({ type: 'err', msg: 'กรุณากรอกชื่อรายการและจำนวนเงินอย่างน้อย 1 รายการ' });
      return;
    }

    setBusy(true);
    try {
      const payload = validRows.map((r) => ({
        txType: r.txType,
        category: r.category,
        title: r.title,
        amountBaht: Number(r.amountBaht),
        paymentMethod: r.paymentMethod,
        dateKey,
        note: r.note,
      }));
      const ids = await createFinancialTransactionsBatch(firebaseUser.uid, payload);
      setTxRows([
        makeTxRow('expense', allExpenseCategories[0]),
        makeTxRow('expense', allExpenseCategories[0]),
      ]);
      setFeedback({
        type: 'ok',
        msg: `บันทึกรายรับ-รายจ่ายเรียบร้อยทั้งหมด ${ids.length} รายการ`,
      });
      await refreshAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ' });
    } finally {
      setBusy(false);
    }
  };

  const openCategoryManager = (type: 'income' | 'expense') => {
    setCatModalTab(type);
    setNewCatInput('');
    setCatModalOpen(true);
  };

  const handleAddCustomCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newCatInput.trim();
    if (!firebaseUser || !cleaned || savingCat) return;

    const targetDefault = catModalTab === 'income' ? DEFAULT_INCOME_CATEGORIES : DEFAULT_EXPENSE_CATEGORIES;
    const targetCustom = catModalTab === 'income' ? customIncomeCats : customExpenseCats;
    if (targetDefault.includes(cleaned) || targetCustom.includes(cleaned)) {
      setFeedback({ type: 'err', msg: `มีรายการ "${cleaned}" อยู่ใน List แล้ว` });
      return;
    }

    const nextIncome = catModalTab === 'income' ? [...customIncomeCats, cleaned] : customIncomeCats;
    const nextExpense = catModalTab === 'expense' ? [...customExpenseCats, cleaned] : customExpenseCats;

    setSavingCat(true);
    try {
      await saveCustomFinanceCategories(firebaseUser.uid, {
        customIncomeCategories: nextIncome,
        customExpenseCategories: nextExpense,
      });
      setCustomIncomeCats(nextIncome);
      setCustomExpenseCats(nextExpense);
      setNewCatInput('');
      setFeedback({
        type: 'ok',
        msg: `เพิ่ม "${cleaned}" เข้าใน List ${catModalTab === 'income' ? 'รายรับอื่น ๆ' : 'รายจ่ายอื่น ๆ'} เรียบร้อยแล้ว`,
      });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'เพิ่มหมวดหมู่ไม่สำเร็จ' });
    } finally {
      setSavingCat(false);
    }
  };

  const handleRemoveCustomCategory = async (type: 'income' | 'expense', name: string) => {
    if (!firebaseUser || savingCat) return;
    const nextIncome = type === 'income' ? customIncomeCats.filter((x) => x !== name) : customIncomeCats;
    const nextExpense = type === 'expense' ? customExpenseCats.filter((x) => x !== name) : customExpenseCats;
    setSavingCat(true);
    try {
      await saveCustomFinanceCategories(firebaseUser.uid, {
        customIncomeCategories: nextIncome,
        customExpenseCategories: nextExpense,
      });
      setCustomIncomeCats(nextIncome);
      setCustomExpenseCats(nextExpense);
    } finally {
      setSavingCat(false);
    }
  };

  const handleSaveBudgetsBatch = async () => {
    if (!firebaseUser || savingBudgets) return;
    const valid = budgetRows.filter((r) => Number(r.amountBaht) > 0 && r.category.trim());
    if (valid.length === 0) {
      setFeedback({ type: 'err', msg: 'กรุณาระบุจำนวนเงินงบประมาณอย่างน้อย 1 รายการ' });
      return;
    }
    setSavingBudgets(true);
    setFeedback(null);
    try {
      for (const r of valid) {
        await saveBudget(firebaseUser.uid, budgetMonth, r.category, r.txType, Number(r.amountBaht));
      }
      setBudgets(await listBudgets(budgetMonth));
      setBudgetRows([makeBudgetRow('expense', allExpenseCategories[0])]);
      setFeedback({ type: 'ok', msg: `บันทึกแผนงบประมาณเดือน ${budgetMonth} จำนวน ${valid.length} รายการเรียบร้อย` });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'บันทึกงบประมาณไม่สำเร็จ' });
    } finally {
      setSavingBudgets(false);
    }
  };

  const handleBatchPeriodState = async (isClosed: boolean, months: string[]) => {
    if (!firebaseUser || months.length === 0) return;
    setFeedback(null);
    try {
      for (const m of months) {
        await setPeriodClosedState(firebaseUser.uid, m, isClosed, periodNote);
      }
      await refreshAll();
      setFeedback({
        type: 'ok',
        msg: `${isClosed ? 'ปิดงวดบัญชี' : 'เปิดงวดบัญชี'} จำนวน ${months.length} เดือนเรียบร้อยแล้ว`,
      });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'ดำเนินการไม่สำเร็จ' });
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Tabs + Manage Custom List Button */}
      <div className="flex flex-wrap items-center justify-between gap-3">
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
              className={`px-4 py-2 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                tab === id
                  ? 'bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014]'
                  : 'bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 hover:border-[#C9A45C]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => openCategoryManager('expense')}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#C9A45C] text-[#9A742B] dark:text-[#E2C27D] text-xs font-medium hover:bg-[#C9A45C]/10 cursor-pointer whitespace-nowrap"
        >
          <ListPlus className="w-4 h-4" />
          <span>สร้าง List รายรับอื่น ๆ / รายจ่ายอื่น ๆ</span>
        </button>
      </div>

      {feedback && (
        <div
          className={`flex items-start gap-2.5 p-3.5 rounded-xl border text-xs ${
            feedback.type === 'ok'
              ? 'bg-[#ECFDF5] dark:bg-[#064E3B]/25 border-[#10B981]/35 text-[#065F46] dark:text-[#6EE7B7]'
              : 'bg-[#FEF2F2] dark:bg-[#7F1D1D]/25 border-[#EF4444]/35 text-[#991B1B] dark:text-[#FCA5A5]'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span className="flex-1">{feedback.msg}</span>
          <button onClick={() => setFeedback(null)} className="cursor-pointer opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TAB 1: MULTI-ROW INCOME / EXPENSE LEDGER */}
      {tab === 'ledger' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveBatchTx}
            className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-2xl p-5 sm:p-6 space-y-4"
          >
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold">บันทึกรายรับ / รายจ่าย (เพิ่มได้หลายรายการพร้อมกัน)</h3>
                <p className="text-[11px] text-[#24262C]/60 dark:text-[#F5F3EE]/60">
                  กดเพิ่มแถวได้ไม่จำกัด และสามารถสร้าง List รายการใหม่เพิ่มใต้ "รายรับอื่น ๆ" หรือ "รายจ่ายอื่น ๆ" ได้ตลอดเวลา
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-[#24262C]/65 dark:text-[#F5F3EE]/65">วันที่:</span>
                <input
                  type="date"
                  value={dateKey}
                  onChange={(e) => setDateKey(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#121318] font-mono"
                />
                <button
                  type="button"
                  onClick={() => setDateKey(todayKey)}
                  className={`px-2 py-1 rounded border cursor-pointer ${dateKey === todayKey ? 'bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] border-transparent' : 'border-[#101014]/15 dark:border-white/15'}`}
                >
                  วันนี้
                </button>
                <button
                  type="button"
                  onClick={() => setDateKey(getOffsetBangkokDate(-1))}
                  className={`px-2 py-1 rounded border cursor-pointer ${dateKey === getOffsetBangkokDate(-1) ? 'bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] border-transparent' : 'border-[#101014]/15 dark:border-white/15'}`}
                >
                  เมื่อวาน
                </button>
              </div>
            </div>

            {/* Quick row helper buttons */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => addTxRow('expense')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FEF2F2] dark:bg-[#DC2626]/15 text-[#DC2626] dark:text-[#FCA5A5] border border-[#DC2626]/25 font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>เพิ่มแถวรายจ่าย</span>
              </button>
              <button
                type="button"
                onClick={() => addTxRow('income')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#ECFDF5] dark:bg-[#16866D]/20 text-[#16866D] dark:text-[#6EE7B7] border border-[#16866D]/25 font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>เพิ่มแถวรายรับอื่น ๆ</span>
              </button>
              <span className="text-[#24262C]/35 dark:text-white/20">|</span>
              <button
                type="button"
                onClick={() => applyTypeToAllRows('expense')}
                className="px-2.5 py-1.5 rounded-lg border border-[#101014]/15 dark:border-white/15 hover:border-[#DC2626] cursor-pointer text-[11px]"
              >
                ตั้งทุกแถวเป็นรายจ่าย
              </button>
              <button
                type="button"
                onClick={() => applyTypeToAllRows('income')}
                className="px-2.5 py-1.5 rounded-lg border border-[#101014]/15 dark:border-white/15 hover:border-[#16866D] cursor-pointer text-[11px]"
              >
                ตั้งทุกแถวเป็นรายรับอื่น
              </button>
            </div>

            {/* Multi-row table */}
            <div className="overflow-x-auto rounded-xl border border-[#101014]/10 dark:border-white/10">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-[#F5F3EE] dark:bg-white/5 border-b border-[#101014]/10 dark:border-white/10 text-left text-[#24262C]/70 dark:text-[#F5F3EE]/65">
                    <th className="py-2.5 px-2.5 w-9 text-center">#</th>
                    <th className="py-2.5 px-2.5 w-28">ประเภท</th>
                    <th className="py-2.5 px-2.5 min-w-[200px]">หมวดหมู่ (List)</th>
                    <th className="py-2.5 px-2.5 min-w-[180px]">ชื่อรายการ</th>
                    <th className="py-2.5 px-2.5 w-32 text-right">จำนวนเงิน (฿)</th>
                    <th className="py-2.5 px-2.5 w-32">ช่องทางชำระ</th>
                    <th className="py-2.5 px-2.5 min-w-[140px]">หมายเหตุ</th>
                    <th className="py-2.5 px-2 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
                  {txRows.map((row, idx) => {
                    const catOptions = getCategoriesForType(row.txType);
                    return (
                      <tr key={row.rowId} className="hover:bg-[#101014]/[0.015] dark:hover:bg-white/[0.02]">
                        <td className="py-2 px-2.5 text-center font-mono text-[#24262C]/50 dark:text-[#F5F3EE]/45">
                          {idx + 1}
                        </td>
                        <td className="py-2 px-2.5">
                          <select
                            value={row.txType}
                            onChange={(e) => {
                              const nextType = e.target.value as 'expense' | 'income';
                              const nextCats = getCategoriesForType(nextType);
                              updateTxRow(row.rowId, { txType: nextType, category: nextCats[0] });
                            }}
                            className={`w-full px-2 py-2 rounded-lg border text-xs font-medium bg-white dark:bg-[#121318] ${
                              row.txType === 'income'
                                ? 'border-[#16866D]/50 text-[#16866D] dark:text-[#6EE7B7]'
                                : 'border-[#DC2626]/40 text-[#DC2626] dark:text-[#FCA5A5]'
                            }`}
                          >
                            <option value="expense">รายจ่าย</option>
                            <option value="income">รายรับอื่น</option>
                          </select>
                        </td>
                        <td className="py-2 px-2.5">
                          <div className="flex items-center gap-1.5">
                            <select
                              value={row.category}
                              onChange={(e) => updateTxRow(row.rowId, { category: e.target.value })}
                              className="flex-1 min-w-0 px-2.5 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#121318]"
                            >
                              {catOptions.map((c) => (
                                <option key={c} value={c}>{c}</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => openCategoryManager(row.txType)}
                              title={`เพิ่ม List ${row.txType === 'income' ? 'รายรับอื่น ๆ' : 'รายจ่ายอื่น ๆ'}`}
                              className="p-2 rounded-lg border border-[#101014]/15 dark:border-white/15 hover:border-[#C9A45C] text-[#C9A45C] cursor-pointer shrink-0"
                            >
                              <ListPlus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                        <td className="py-2 px-2.5">
                          <input
                            type="text"
                            value={row.title}
                            onChange={(e) => updateTxRow(row.rowId, { title: e.target.value })}
                            placeholder="ระบุชื่อรายการ..."
                            className="w-full px-2.5 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent focus:outline-none focus:border-[#C9A45C]"
                          />
                        </td>
                        <td className="py-2 px-2.5">
                          <input
                            type="number"
                            step="0.01"
                            min={0}
                            value={row.amountBaht}
                            onChange={(e) => updateTxRow(row.rowId, { amountBaht: e.target.value })}
                            placeholder="0.00"
                            className="w-full px-2.5 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-right font-mono tabular-nums focus:outline-none focus:border-[#C9A45C]"
                          />
                        </td>
                        <td className="py-2 px-2.5">
                          <select
                            value={row.paymentMethod}
                            onChange={(e) => updateTxRow(row.rowId, { paymentMethod: e.target.value as PaymentMethodShort })}
                            className="w-full px-2 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#121318]"
                          >
                            <option value="transfer">เงินโอน</option>
                            <option value="cash">เงินสด</option>
                            <option value="qr">QR Payment</option>
                            <option value="card">บัตรเครดิต</option>
                          </select>
                        </td>
                        <td className="py-2 px-2.5">
                          <input
                            type="text"
                            value={row.note}
                            onChange={(e) => updateTxRow(row.rowId, { note: e.target.value })}
                            placeholder="หมายเหตุ..."
                            className="w-full px-2.5 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent"
                          />
                        </td>
                        <td className="py-2 px-2 text-center">
                          <button
                            type="button"
                            onClick={() => removeTxRow(row.rowId)}
                            title="ลบแถว"
                            className="p-1.5 rounded text-[#DC2626]/70 hover:text-[#DC2626] hover:bg-[#DC2626]/10 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Footer totals & submit */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2 border-t border-[#101014]/10 dark:border-white/10">
              <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
                <span className="text-[#24262C]/70 dark:text-[#F5F3EE]/65 font-sans">
                  พร้อมบันทึก <strong>{draftSummary.validCount}</strong> รายการ
                </span>
                <span className="text-[#16866D] dark:text-[#6EE7B7]">
                  รายรับ +{formatTHB(draftSummary.totalIncomeSatang)}
                </span>
                <span className="text-[#DC2626] dark:text-[#FCA5A5]">
                  รายจ่าย -{formatTHB(draftSummary.totalExpenseSatang)}
                </span>
              </div>

              <button
                type="submit"
                disabled={busy || draftSummary.validCount === 0}
                className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-semibold cursor-pointer disabled:opacity-45 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>{busy ? 'กำลังบันทึก...' : `บันทึกทั้งหมด (${draftSummary.validCount} รายการ)`}</span>
              </button>
            </div>
          </form>

          {/* Transaction History */}
          <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-base font-semibold">รายการรายรับ-รายจ่ายที่บันทึกไว้ ({filteredHistory.length})</h3>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[#24262C]/45" />
                  <input
                    type="text"
                    value={histSearch}
                    onChange={(e) => setHistSearch(e.target.value)}
                    placeholder="ค้นหารายการ/หมวดหมู่..."
                    className="pl-8 pr-3 py-1.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent"
                  />
                </div>
                <select
                  value={histTypeFilter}
                  onChange={(e) => setHistTypeFilter(e.target.value as 'all' | 'income' | 'expense')}
                  className="px-2.5 py-1.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#121318]"
                >
                  <option value="all">ทั้งหมด</option>
                  <option value="income">รายรับอื่น</option>
                  <option value="expense">รายจ่าย</option>
                </select>
                <select
                  value={histCategoryFilter}
                  onChange={(e) => setHistCategoryFilter(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#121318]"
                >
                  <option value="all">ทุกหมวดหมู่</option>
                  {Array.from(new Set([...allIncomeCategories, ...allExpenseCategories])).map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#101014]/10 dark:border-white/10 text-left text-[#24262C]/60 dark:text-[#F5F3EE]/60">
                    <th className="py-2 pr-3 font-medium">วันที่</th>
                    <th className="py-2 pr-3 font-medium">ประเภท</th>
                    <th className="py-2 pr-3 font-medium">หมวดหมู่</th>
                    <th className="py-2 pr-3 font-medium">รายการ</th>
                    <th className="py-2 pr-3 font-medium text-right">จำนวนเงิน</th>
                    <th className="py-2 font-medium text-right">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
                  {filteredHistory.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-[#24262C]/55 dark:text-[#F5F3EE]/55">
                        ยังไม่มีรายการรายรับ-รายจ่าย
                      </td>
                    </tr>
                  ) : (
                    filteredHistory.map((tx) => (
                      <tr key={tx.id} className={tx.status === 'voided' ? 'opacity-45 line-through' : ''}>
                        <td className="py-2.5 pr-3 font-mono whitespace-nowrap">{formatThaiDate(tx.dateKey, settings.yearFormat)}</td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <span className={tx.txType === 'income' ? 'text-[#16866D]' : 'text-[#DC2626]'}>
                            {tx.txType === 'income' ? 'รายรับอื่น' : 'รายจ่าย'}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3">{tx.category}</td>
                        <td className="py-2.5 pr-3 font-medium">
                          {tx.title}
                          {tx.note && <span className="ml-1.5 font-normal text-[#24262C]/55 dark:text-[#F5F3EE]/50">({tx.note})</span>}
                        </td>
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
        </div>
      )}

      {/* TAB 2: P&L & CASH FLOW */}
      {tab === 'pnl' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-2xl p-6 max-w-4xl space-y-4">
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

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 max-w-4xl">
            <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-[#16866D]">สรุปรายรับอื่น ๆ แยกตามหมวดหมู่</h4>
                <button
                  type="button"
                  onClick={() => openCategoryManager('income')}
                  className="text-[11px] text-[#C9A45C] hover:underline cursor-pointer"
                >
                  + จัดการ List
                </button>
              </div>
              {pnl.incomeBreakdown.length === 0 ? (
                <p className="text-xs text-[#24262C]/55 py-4">ยังไม่มีรายการรายรับอื่น ๆ</p>
              ) : (
                <div className="divide-y divide-[#101014]/5 dark:divide-white/5 text-xs">
                  {pnl.incomeBreakdown.map(([cat, amt]) => (
                    <div key={cat} className="py-2 flex items-center justify-between">
                      <span>{cat}</span>
                      <span className="font-mono font-semibold text-[#16866D]">+{formatTHB(amt)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-[#DC2626]">สรุปรายจ่ายแยกตามหมวดหมู่</h4>
                <button
                  type="button"
                  onClick={() => openCategoryManager('expense')}
                  className="text-[11px] text-[#C9A45C] hover:underline cursor-pointer"
                >
                  + จัดการ List
                </button>
              </div>
              {pnl.expenseBreakdown.length === 0 ? (
                <p className="text-xs text-[#24262C]/55 py-4">ยังไม่มีรายการรายจ่าย</p>
              ) : (
                <div className="divide-y divide-[#101014]/5 dark:divide-white/5 text-xs">
                  {pnl.expenseBreakdown.map(([cat, amt]) => (
                    <div key={cat} className="py-2 flex items-center justify-between">
                      <span>{cat}</span>
                      <span className="font-mono font-semibold text-[#DC2626]">-{formatTHB(amt)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: BUDGET PLANNING (MULTI-ROW + INCOME & EXPENSE) */}
      {tab === 'budgets' && (
        <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold">วางแผนงบประมาณรายเดือนเทียบยอดจริง</h3>
              <p className="text-[11px] text-[#24262C]/60 dark:text-[#F5F3EE]/60">
                สามารถเพิ่มงบประมาณได้หลายรายการพร้อมกัน ทั้งหมวดรายจ่ายอื่น ๆ และรายรับอื่น ๆ
              </p>
            </div>
            <input
              type="month"
              value={budgetMonth}
              onChange={async (e) => {
                setBudgetMonth(e.target.value);
                setBudgets(await listBudgets(e.target.value));
              }}
              className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs font-mono"
            />
          </div>

          <div className="space-y-2">
            {budgetRows.map((br, idx) => (
              <div key={br.rowId} className="grid grid-cols-12 gap-2 items-center text-xs">
                <div className="col-span-1 text-center font-mono text-[#24262C]/50">{idx + 1}</div>
                <div className="col-span-3 sm:col-span-2">
                  <select
                    value={br.txType}
                    onChange={(e) => {
                      const nextType = e.target.value as 'expense' | 'income';
                      const nextCat = getCategoriesForType(nextType)[0];
                      setBudgetRows((prev) =>
                        prev.map((x) => (x.rowId === br.rowId ? { ...x, txType: nextType, category: nextCat } : x))
                      );
                    }}
                    className="w-full px-2 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#121318]"
                  >
                    <option value="expense">รายจ่าย</option>
                    <option value="income">รายรับอื่น</option>
                  </select>
                </div>
                <div className="col-span-4 sm:col-span-5">
                  <select
                    value={br.category}
                    onChange={(e) =>
                      setBudgetRows((prev) =>
                        prev.map((x) => (x.rowId === br.rowId ? { ...x, category: e.target.value } : x))
                      )
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#121318]"
                  >
                    {getCategoriesForType(br.txType).map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div className="col-span-3">
                  <input
                    type="number"
                    min={0}
                    value={br.amountBaht}
                    onChange={(e) =>
                      setBudgetRows((prev) =>
                        prev.map((x) => (x.rowId === br.rowId ? { ...x, amountBaht: e.target.value } : x))
                      )
                    }
                    placeholder="งบ (บาท)"
                    className="w-full px-2.5 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono text-right"
                  />
                </div>
                <div className="col-span-1 text-center">
                  <button
                    type="button"
                    onClick={() =>
                      setBudgetRows((prev) =>
                        prev.length <= 1 ? [makeBudgetRow('expense', allExpenseCategories[0])] : prev.filter((x) => x.rowId !== br.rowId)
                      )
                    }
                    className="p-1.5 text-[#DC2626]/70 hover:text-[#DC2626] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBudgetRows((prev) => [...prev, makeBudgetRow('expense', allExpenseCategories[0])])}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#C9A45C] text-[#9A742B] dark:text-[#E2C27D] text-xs cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>เพิ่มแถวงบประมาณ</span>
              </button>
              <button
                type="button"
                disabled={savingBudgets}
                onClick={() => void handleSaveBudgetsBatch()}
                className="px-5 py-2 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-semibold cursor-pointer disabled:opacity-45"
              >
                {savingBudgets ? 'กำลังบันทึก...' : `บันทึกงบประมาณ (${budgetRows.length} แถว)`}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto pt-2 border-t border-[#101014]/10 dark:border-white/10">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#101014]/10 dark:border-white/10 text-left">
                  <th className="py-2 pr-3">ประเภท</th>
                  <th className="py-2 pr-3">หมวดหมู่</th>
                  <th className="py-2 pr-3 text-right">งบ/เป้าที่ตั้งไว้</th>
                  <th className="py-2 pr-3 text-right">ยอดจริงเดือน {budgetMonth}</th>
                  <th className="py-2 text-right">คงเหลือ / ส่วนต่าง</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
                {budgets.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[#24262C]/55">
                      ยังไม่ได้ตั้งงบประมาณสำหรับเดือน {budgetMonth}
                    </td>
                  </tr>
                ) : (
                  budgets.map((b) => {
                    const actualSatang = financialTransactions
                      .filter((t) => t.status !== 'voided' && t.monthKey === budgetMonth && t.txType === b.txType && t.category === b.category)
                      .reduce((s, t) => s + t.amountSatang, 0);
                    const diff = b.plannedAmountSatang - actualSatang;
                    return (
                      <tr key={b.id}>
                        <td className={`py-2.5 pr-3 ${b.txType === 'income' ? 'text-[#16866D]' : 'text-[#DC2626]'}`}>
                          {b.txType === 'income' ? 'รายรับอื่น' : 'รายจ่าย'}
                        </td>
                        <td className="py-2.5 pr-3 font-medium">{b.category}</td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums">{formatTHB(b.plannedAmountSatang)}</td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums">{formatTHB(actualSatang)}</td>
                        <td className={`py-2.5 text-right font-mono tabular-nums ${b.txType === 'expense' ? (diff < 0 ? 'text-[#DC2626]' : 'text-[#16866D]') : (actualSatang >= b.plannedAmountSatang ? 'text-[#16866D]' : 'text-[#F59E0B]')}`}>
                          {formatTHB(b.txType === 'expense' ? diff : actualSatang - b.plannedAmountSatang)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: PERIOD LOCK (SINGLE & MULTI-MONTH) */}
      {tab === 'periods' && (
        <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-2xl p-6 space-y-5 max-w-3xl">
          <div>
            <h3 className="text-base font-semibold">ปิดงวดบัญชี (ป้องกันการแก้ไขธุรกรรมย้อนหลัง)</h3>
            <p className="text-[11px] text-[#24262C]/60 dark:text-[#F5F3EE]/60">
              สามารถเลือกปิด/เปิดทีละเดือน หรือติ๊กเลือกหลายเดือนพร้อมกันได้
            </p>
          </div>

          {isAdmin && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <input
                  type="month"
                  value={periodMonth}
                  onChange={(e) => setPeriodMonth(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono"
                />
                <input
                  type="text"
                  value={periodNote}
                  onChange={(e) => setPeriodNote(e.target.value)}
                  placeholder="หมายเหตุการปิดงวด"
                  className="flex-1 min-w-[180px] px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent"
                />
                <button
                  onClick={() => void handleBatchPeriodState(true, [periodMonth])}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#DC2626] text-white font-medium cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>ปิดงวด</span>
                </button>
                <button
                  onClick={() => void handleBatchPeriodState(false, [periodMonth])}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 font-medium cursor-pointer"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  <span>เปิดงวด</span>
                </button>
              </div>

              <div className="p-4 rounded-xl bg-[#F5F3EE]/70 dark:bg-white/5 border border-[#101014]/10 dark:border-white/10 space-y-3 text-xs">
                <div className="font-medium">เลือกหลายเดือนเพื่อปิด/เปิดพร้อมกัน</div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                  {yearMonthsList.map((mk) => {
                    const checked = selectedPeriodMonths.includes(mk);
                    const locked = financialPeriods.find((fp) => fp.monthKey === mk)?.isClosed;
                    return (
                      <label
                        key={mk}
                        className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer font-mono text-[11px] ${
                          checked ? 'border-[#C9A45C] bg-[#C9A45C]/15' : 'border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#121318]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedPeriodMonths((prev) =>
                              prev.includes(mk) ? prev.filter((x) => x !== mk) : [...prev, mk]
                            )
                          }
                          className="accent-[#C9A45C]"
                        />
                        <span>{mk.slice(5)}</span>
                        {locked && <Lock className="w-2.5 h-2.5 text-[#DC2626] ml-auto" />}
                      </label>
                    );
                  })}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={selectedPeriodMonths.length === 0}
                    onClick={() => void handleBatchPeriodState(true, selectedPeriodMonths)}
                    className="px-3 py-1.5 rounded-lg bg-[#DC2626] text-white font-medium cursor-pointer disabled:opacity-45"
                  >
                    ปิดงวดที่เลือก ({selectedPeriodMonths.length} เดือน)
                  </button>
                  <button
                    type="button"
                    disabled={selectedPeriodMonths.length === 0}
                    onClick={() => void handleBatchPeriodState(false, selectedPeriodMonths)}
                    className="px-3 py-1.5 rounded-lg border border-[#101014]/15 dark:border-white/15 font-medium cursor-pointer disabled:opacity-45"
                  >
                    เปิดงวดที่เลือก ({selectedPeriodMonths.length} เดือน)
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="divide-y divide-[#101014]/10 dark:divide-white/10 text-xs">
            {financialPeriods.map((fp) => {
              const count = financialTransactions.filter((t) => t.monthKey === fp.monthKey && t.status !== 'voided').length;
              return (
                <div key={fp.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <span className="font-mono font-medium">{fp.monthKey}</span>
                    <span className="ml-2 text-[#24262C]/60 dark:text-[#F5F3EE]/60">
                      · {formatNumber(count)} รายการ · {fp.note || '—'}
                    </span>
                  </div>
                  <span className={fp.isClosed ? 'text-[#DC2626] font-semibold' : 'text-[#16866D]'}>
                    {fp.isClosed ? 'ปิดงวดแล้ว (Locked)' : 'เปิดอยู่'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* CUSTOM LIST MANAGER MODAL (รายรับอื่น ๆ / รายจ่ายอื่น ๆ) */}
      {catModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="w-full max-w-md bg-white dark:bg-[#18191E] border border-[#101014]/15 dark:border-white/15 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">สร้าง / จัดการ List รายรับอื่น ๆ &amp; รายจ่ายอื่น ๆ</h3>
              <button onClick={() => setCatModalOpen(false)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <button
                type="button"
                onClick={() => setCatModalTab('expense')}
                className={`py-2 rounded-lg font-medium cursor-pointer ${catModalTab === 'expense' ? 'bg-[#DC2626] text-white' : 'bg-[#F5F3EE] dark:bg-white/5'}`}
              >
                รายจ่ายอื่น ๆ ({customExpenseCats.length})
              </button>
              <button
                type="button"
                onClick={() => setCatModalTab('income')}
                className={`py-2 rounded-lg font-medium cursor-pointer ${catModalTab === 'income' ? 'bg-[#16866D] text-white' : 'bg-[#F5F3EE] dark:bg-white/5'}`}
              >
                รายรับอื่น ๆ ({customIncomeCats.length})
              </button>
            </div>

            <form onSubmit={handleAddCustomCategory} className="flex gap-2">
              <input
                autoFocus
                type="text"
                value={newCatInput}
                onChange={(e) => setNewCatInput(e.target.value)}
                placeholder={
                  catModalTab === 'income'
                    ? 'เช่น ค่าซ่อมพิเศษ, ดอกเบี้ย, ขายอะไหล่เก่า...'
                    : 'เช่น ค่าโฆษณา, ค่าแพ็กกิ้ง, ค่าเดินทาง...'
                }
                className="flex-1 px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs focus:outline-none focus:border-[#C9A45C]"
              />
              <button
                type="submit"
                disabled={savingCat || !newCatInput.trim()}
                className="px-4 py-2 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-semibold cursor-pointer disabled:opacity-45"
              >
                เพิ่ม
              </button>
            </form>

            <div className="max-h-56 overflow-y-auto divide-y divide-[#101014]/5 dark:divide-white/5 text-xs">
              {(catModalTab === 'income' ? customIncomeCats : customExpenseCats).length === 0 ? (
                <p className="py-6 text-center text-[#24262C]/55">
                  ยังไม่มีรายการ List ที่สร้างเพิ่มเอง — พิมพ์ชื่อด้านบนแล้วกด "เพิ่ม" ได้เลย
                </p>
              ) : (
                (catModalTab === 'income' ? customIncomeCats : customExpenseCats).map((name) => (
                  <div key={name} className="py-2 flex items-center justify-between gap-2">
                    <span className="font-medium">{name}</span>
                    <button
                      type="button"
                      onClick={() => void handleRemoveCustomCategory(catModalTab, name)}
                      className="text-[#DC2626] hover:underline text-[11px] cursor-pointer"
                    >
                      ลบออก
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
