import React, { useMemo, useState } from 'react';
import {
  CalendarClock,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  UserPlus,
  Search,
  Eye,
  XCircle,
  X,
  RotateCcw,
  ReceiptText,
} from 'lucide-react';
import { useStoreData } from '../contexts/StoreDataContext';
import { useAuth } from '../contexts/AuthContext';
import { resolveCustomerProductPrice, saveCustomer } from '../services/customerService';
import {
  cancelOrReturnSale,
  createBackdatedSaleTransaction,
  getSaleItems,
} from '../services/salesService';
import type { Customer, PaymentMethod, Product, Sale, SaleItem } from '../types/domain';
import {
  bahtToSatang,
  formatNumber,
  formatTHB,
  formatThaiDate,
  getBangkokDateParts,
  hashThaiOrAsciiId,
  satangToBaht,
} from '../utils/formatters';

interface BillRowDraft {
  rowId: string;
  productId: string;
  quantity: number;
  unitPriceBaht: string;
  extraFeeBaht: string;
  discountBaht: string;
  priceSourceLabel: string;
}

function getOffsetDateKey(daysOffset: number): string {
  const { dateKey } = getBangkokDateParts();
  const base = new Date(`${dateKey}T12:00:00Z`);
  base.setUTCDate(base.getUTCDate() + daysOffset);
  return base.toISOString().slice(0, 10);
}

function createEmptyRow(): BillRowDraft {
  return {
    rowId: `row_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    productId: '',
    quantity: 1,
    unitPriceBaht: '',
    extraFeeBaht: '',
    discountBaht: '',
    priceSourceLabel: '',
  };
}

const PAYMENT_LABELS: Record<string, string> = {
  cash: 'เงินสด',
  transfer: 'โอนเงิน',
  qr: 'QR Code',
  card: 'บัตร',
  credit: 'เครดิต (ค้างชำระ)',
};

export function BackdatedBillPage() {
  const { products, customers, customerPrices, sales, settings, refreshAll } = useStoreData();
  const { firebaseUser } = useAuth();

  // Form State (simple & fast like keying paper bills)
  const [dateKey, setDateKey] = useState<string>(() => getOffsetDateKey(-1));
  const [customerId, setCustomerId] = useState<string>('');
  const [saleChannel, setSaleChannel] = useState<'pos' | 'wholesale'>('wholesale');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [paidInputBaht, setPaidInputBaht] = useState<string>('');
  const [billDiscountBaht, setBillDiscountBaht] = useState<string>('');
  const [shippingBaht, setShippingBaht] = useState<string>('');
  const [refBillNo, setRefBillNo] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [deductStock, setDeductStock] = useState<boolean>(false);
  const [rows, setRows] = useState<BillRowDraft[]>([createEmptyRow()]);

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Quick Add Customer Modal
  const [newCustOpen, setNewCustOpen] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [savingCust, setSavingCust] = useState(false);

  // Recent Backdated Bills Filter & Detail Modal
  const [historySearch, setHistorySearch] = useState('');
  const [viewSale, setViewSale] = useState<Sale | null>(null);
  const [viewItems, setViewItems] = useState<SaleItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const activeProducts = useMemo(
    () => products.filter((p) => p.isActive).sort((a, b) => a.name.localeCompare(b.name, 'th')),
    [products]
  );

  const sortedCustomers = useMemo(
    () => [...customers].filter((c) => c.isActive).sort((a, b) => a.name.localeCompare(b.name, 'th')),
    [customers]
  );

  const selectedCustomer: Customer | null = useMemo(
    () => customers.find((c) => c.id === customerId) || null,
    [customers, customerId]
  );

  const effectiveCustomerName = selectedCustomer?.name || 'ขายหน้าร้าน';
  const effectiveCustomerId = selectedCustomer?.id || hashThaiOrAsciiId('cust', 'ขายหน้าร้าน');

  const resolvePriceForRow = (prod: Product, cust: Customer | null, qty: number, ch: 'pos' | 'wholesale') => {
    const res = resolveCustomerProductPrice(
      cust,
      prod,
      qty,
      customerPrices,
      ch === 'wholesale' ? 'wholesale' : 'retail'
    );
    return res;
  };

  const handleCustomerChange = (nextCustId: string) => {
    setCustomerId(nextCustId);
    const cust = customers.find((c) => c.id === nextCustId) || null;
    const nextChannel: 'pos' | 'wholesale' = !cust || cust.name === 'ขายหน้าร้าน' ? 'pos' : 'wholesale';
    setSaleChannel(nextChannel);

    // Refresh customer-specific prices on existing selected rows
    setRows((prev) =>
      prev.map((row) => {
        if (!row.productId) return row;
        const prod = products.find((p) => p.id === row.productId);
        if (!prod) return row;
        const res = resolvePriceForRow(prod, cust, row.quantity, nextChannel);
        return {
          ...row,
          unitPriceBaht: res.unitPriceSatang !== null ? String(satangToBaht(res.unitPriceSatang)) : row.unitPriceBaht,
          priceSourceLabel: res.sourceLabel,
        };
      })
    );
  };

  const handleProductPick = (rowId: string, productId: string) => {
    const prod = products.find((p) => p.id === productId);
    setRows((prev) =>
      prev.map((r) => {
        if (r.rowId !== rowId) return r;
        if (!prod) {
          return { ...r, productId: '', unitPriceBaht: '', priceSourceLabel: '' };
        }
        const res = resolvePriceForRow(prod, selectedCustomer, r.quantity, saleChannel);
        return {
          ...r,
          productId,
          unitPriceBaht: res.unitPriceSatang !== null ? String(satangToBaht(res.unitPriceSatang)) : '',
          priceSourceLabel: res.sourceLabel,
        };
      })
    );
  };

  const updateRowField = (rowId: string, patch: Partial<BillRowDraft>) => {
    setRows((prev) => prev.map((r) => (r.rowId === rowId ? { ...r, ...patch } : r)));
  };

  const addRow = () => {
    setRows((prev) => [...prev, createEmptyRow()]);
  };

  const removeRow = (rowId: string) => {
    setRows((prev) => (prev.length <= 1 ? [createEmptyRow()] : prev.filter((r) => r.rowId !== rowId)));
  };

  const rowTotals = useMemo(() => {
    return rows.map((r) => {
      const qty = Math.max(0, Math.round(Number(r.quantity) || 0));
      const unitSatang = bahtToSatang(r.unitPriceBaht);
      const extraSatang = bahtToSatang(r.extraFeeBaht);
      const discSatang = bahtToSatang(r.discountBaht);
      const totalSatang = Math.max(0, qty * unitSatang + extraSatang - discSatang);
      return { rowId: r.rowId, qty, unitSatang, extraSatang, discSatang, totalSatang };
    });
  }, [rows]);

  const subtotalSatang = useMemo(
    () => rowTotals.reduce((s, r) => s + r.totalSatang, 0),
    [rowTotals]
  );
  const billDiscountSatang = bahtToSatang(billDiscountBaht);
  const shippingSatang = bahtToSatang(shippingBaht);
  const grandTotalSatang = Math.max(0, subtotalSatang - billDiscountSatang + shippingSatang);

  const validLineCount = rows.filter((r) => r.productId && (Number(r.quantity) || 0) > 0).length;

  const estimatedPaidSatang = useMemo(() => {
    if (paymentMethod === 'credit') {
      return Math.min(grandTotalSatang, Math.max(0, bahtToSatang(paidInputBaht)));
    }
    if (paidInputBaht.trim() !== '') {
      return Math.min(grandTotalSatang, Math.max(0, bahtToSatang(paidInputBaht)));
    }
    return grandTotalSatang;
  }, [paymentMethod, paidInputBaht, grandTotalSatang]);

  const estimatedOutstandingSatang = Math.max(0, grandTotalSatang - estimatedPaidSatang);

  const resetForm = (keepDateAndPayment: boolean) => {
    if (!keepDateAndPayment) {
      setDateKey(getOffsetDateKey(-1));
      setPaymentMethod('cash');
    }
    setCustomerId('');
    setSaleChannel('wholesale');
    setPaidInputBaht('');
    setBillDiscountBaht('');
    setShippingBaht('');
    setRefBillNo('');
    setNote('');
    setRows([createEmptyRow()]);
  };

  const handleSubmit = async (keepDateAndPayment: boolean) => {
    if (!firebaseUser || submitting) return;
    setFeedback(null);

    const preparedLines = rows
      .map((r, idx) => {
        const prod = products.find((p) => p.id === r.productId);
        const calc = rowTotals[idx];
        if (!prod || calc.qty <= 0) return null;
        return {
          productId: prod.id,
          sku: prod.sku,
          productName: prod.name,
          unit: prod.unit || 'ชิ้น',
          quantity: calc.qty,
          unitPriceSatang: calc.unitSatang,
          extraFeeSatang: calc.extraSatang,
          discountSatang: calc.discSatang,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (preparedLines.length === 0) {
      setFeedback({ type: 'err', msg: 'กรุณาเลือกสินค้าและระบุจำนวนอย่างน้อย 1 รายการ' });
      return;
    }

    setSubmitting(true);
    try {
      const res = await createBackdatedSaleTransaction(firebaseUser.uid, {
        dateKey,
        saleChannel,
        saleType: saleChannel === 'wholesale' ? 'wholesale' : 'retail',
        customerId: effectiveCustomerId,
        customerName: effectiveCustomerName,
        paymentMethod,
        paidAmountBaht: paidInputBaht.trim() !== '' ? Number(paidInputBaht) || 0 : 0,
        billDiscountBaht: Number(billDiscountBaht) || 0,
        shippingBaht: Number(shippingBaht) || 0,
        refBillNo,
        note,
        deductStock,
        idempotencyKey: `bd_${firebaseUser.uid}_${dateKey}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        lines: preparedLines,
      });

      setFeedback({
        type: 'ok',
        msg: `บันทึกบิลย้อนหลัง ${res.documentNumber} วันที่ ${formatThaiDate(dateKey, settings.yearFormat)} (${effectiveCustomerName}) ยอดรวม ${formatTHB(res.grandTotalSatang)} เข้าสู่ยอดขายเรียบร้อยแล้ว`,
      });
      resetForm(keepDateAndPayment);
      await refreshAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'บันทึกบิลย้อนหลังไม่สำเร็จ',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !newCustName.trim()) return;
    setSavingCust(true);
    try {
      const id = await saveCustomer(firebaseUser.uid, {
        code: `CUST-${Date.now().toString().slice(-5)}`,
        name: newCustName.trim(),
        phone: newCustPhone.trim(),
        customerGroup: 'wholesale',
        creditLimitBaht: 0,
        creditTermDays: 30,
      });
      await refreshAll();
      setCustomerId(id);
      setSaleChannel('wholesale');
      setNewCustName('');
      setNewCustPhone('');
      setNewCustOpen(false);
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'เพิ่มลูกค้าไม่สำเร็จ',
      });
    } finally {
      setSavingCust(false);
    }
  };

  // Backdated bills list
  const backdatedBills = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return sales
      .filter((s) => s.documentNumber.startsWith('BD-'))
      .filter((s) => {
        if (!q) return true;
        return (
          s.documentNumber.toLowerCase().includes(q) ||
          s.customerNameSnapshot.toLowerCase().includes(q) ||
          s.dateKey.includes(q) ||
          (s.note || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.documentNumber.localeCompare(a.documentNumber));
  }, [sales, historySearch]);

  const activeBackdatedStats = useMemo(() => {
    const active = backdatedBills.filter((s) => s.status !== 'cancelled' && s.status !== 'returned');
    const total = active.reduce((acc, s) => acc + s.grandTotalSatang, 0);
    const paid = active.reduce((acc, s) => acc + s.paidAmountSatang, 0);
    const outstanding = active.reduce((acc, s) => acc + s.outstandingSatang, 0);
    return { count: active.length, total, paid, outstanding };
  }, [backdatedBills]);

  const handleOpenViewSale = async (sale: Sale) => {
    setViewSale(sale);
    setLoadingItems(true);
    try {
      const items = await getSaleItems(sale.id);
      setViewItems(items);
    } catch {
      setViewItems([]);
    } finally {
      setLoadingItems(false);
    }
  };

  const handleCancelBackdatedBill = async (sale: Sale) => {
    if (!firebaseUser || cancellingId) return;
    setCancellingId(sale.id);
    setFeedback(null);
    try {
      await cancelOrReturnSale(firebaseUser.uid, sale, 'cancelled');
      setFeedback({
        type: 'ok',
        msg: `ยกเลิกบิลย้อนหลัง ${sale.documentNumber} และหักยอดออกจากรายงานขายเรียบร้อยแล้ว`,
      });
      await refreshAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'ยกเลิกบิลไม่สำเร็จ',
      });
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-2xl border border-[#E5DCEB] dark:border-white/10 bg-gradient-to-br from-[#FFF9F2] via-[#FFFFFF] to-[#F3F8F6] dark:from-[#211E1A] dark:via-[#17181E] dark:to-[#16201E] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-[#101014] dark:bg-[#C9A45C] text-[#C9A45C] dark:text-[#101014] flex items-center justify-center shrink-0">
            <CalendarClock className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="font-display text-2xl font-semibold text-[#101014] dark:text-[#F5F3EE]">
              คีย์บิลย้อนหลัง
            </h2>
            <p className="text-xs text-[#24262C]/70 dark:text-[#F5F3EE]/65">
              บันทึกบิลขายเก่าได้ง่าย ๆ ยอดจะถูกนำไปสรุปรวมกับรายการขายทั้งหมด ลูกหนี้ และแดชบอร์ดสรุปยอดขายประจำปีทันที
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => resetForm(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white/80 dark:bg-white/5 text-xs hover:bg-white dark:hover:bg-white/10 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>ล้างฟอร์ม</span>
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`flex items-start gap-2.5 p-4 rounded-xl border text-xs ${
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

      {/* Entry Form */}
      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-2xl p-5 sm:p-6 space-y-5">
        {/* Step 1: Bill Info */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {/* Date Picker + Quick Dates */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#24262C] dark:text-[#F5F3EE] flex items-center justify-between">
              <span>วันที่ขายในบิล *</span>
              <span className="text-[11px] font-normal text-[#C9A45C]">
                {formatThaiDate(dateKey, settings.yearFormat)}
              </span>
            </label>
            <input
              type="date"
              value={dateKey}
              onChange={(e) => setDateKey(e.target.value)}
              className="w-full px-3 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#121318] text-sm font-mono focus:outline-none focus:border-[#C9A45C]"
            />
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {[
                { label: 'เมื่อวาน', offset: -1 },
                { label: '2 วันก่อน', offset: -2 },
                { label: '3 วันก่อน', offset: -3 },
                { label: 'วันนี้', offset: 0 },
              ].map((q) => {
                const target = getOffsetDateKey(q.offset);
                const active = dateKey === target;
                return (
                  <button
                    key={q.label}
                    type="button"
                    onClick={() => setDateKey(target)}
                    className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] border-transparent'
                        : 'border-[#101014]/15 dark:border-white/15 text-[#24262C]/70 dark:text-[#F5F3EE]/65 hover:border-[#C9A45C]'
                    }`}
                  >
                    {q.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Customer */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#24262C] dark:text-[#F5F3EE] flex items-center justify-between">
              <span>ลูกค้า / ร้านค้า</span>
              <button
                type="button"
                onClick={() => setNewCustOpen(true)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C9A45C] hover:underline cursor-pointer"
              >
                <UserPlus className="w-3 h-3" />
                <span>เพิ่มลูกค้าใหม่</span>
              </button>
            </label>
            <select
              value={customerId}
              onChange={(e) => handleCustomerChange(e.target.value)}
              className="w-full px-3 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#121318] text-sm focus:outline-none focus:border-[#C9A45C]"
            >
              <option value="">ขายหน้าร้าน (ลูกค้าทั่วไป)</option>
              {sortedCustomers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => setSaleChannel('wholesale')}
                className={`px-2.5 py-0.5 rounded text-[11px] border cursor-pointer ${
                  saleChannel === 'wholesale'
                    ? 'bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] border-transparent'
                    : 'border-[#101014]/15 dark:border-white/15 text-[#24262C]/70 dark:text-[#F5F3EE]/65'
                }`}
              >
                ขายส่ง
              </button>
              <button
                type="button"
                onClick={() => setSaleChannel('pos')}
                className={`px-2.5 py-0.5 rounded text-[11px] border cursor-pointer ${
                  saleChannel === 'pos'
                    ? 'bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] border-transparent'
                    : 'border-[#101014]/15 dark:border-white/15 text-[#24262C]/70 dark:text-[#F5F3EE]/65'
                }`}
              >
                หน้าร้าน POS
              </button>
            </div>
          </div>

          {/* Payment Method */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#24262C] dark:text-[#F5F3EE]">
              วิธีชำระเงิน *
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'cash', label: 'เงินสด' },
                  { id: 'transfer', label: 'โอนเงิน' },
                  { id: 'credit', label: 'เครดิต' },
                ] as { id: PaymentMethod; label: string }[]
              ).map((pm) => {
                const active = paymentMethod === pm.id;
                return (
                  <button
                    key={pm.id}
                    type="button"
                    onClick={() => {
                      setPaymentMethod(pm.id);
                      if (pm.id !== 'credit') setPaidInputBaht('');
                    }}
                    className={`py-2.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                      active
                        ? pm.id === 'credit'
                          ? 'bg-[#BE185D] text-white border-[#BE185D]'
                          : 'bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] border-transparent'
                        : 'border-[#101014]/15 dark:border-white/15 hover:border-[#C9A45C]'
                    }`}
                  >
                    {pm.label}
                  </button>
                );
              })}
            </div>
            <input
              type="number"
              min={0}
              step="any"
              value={paidInputBaht}
              onChange={(e) => setPaidInputBaht(e.target.value)}
              placeholder={
                paymentMethod === 'credit'
                  ? 'จ่ายมัดจำ/บางส่วน (เว้นว่าง = ค้างเต็มบิล)'
                  : `รับเงิน (เว้นว่าง = เต็มจำนวน ฿${formatNumber(satangToBaht(grandTotalSatang))})`
              }
              className="w-full px-3 py-1.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs font-mono focus:outline-none focus:border-[#C9A45C]"
            />
          </div>

          {/* Reference / Note */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#24262C] dark:text-[#F5F3EE]">
              เลขที่บิลเดิม / หมายเหตุ
            </label>
            <input
              type="text"
              value={refBillNo}
              onChange={(e) => setRefBillNo(e.target.value)}
              placeholder="เลขที่บิลกระดาษเดิม (ถ้ามี)"
              className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs focus:outline-none focus:border-[#C9A45C]"
            />
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="หมายเหตุเพิ่มเติม..."
              className="w-full px-3 py-1.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs focus:outline-none focus:border-[#C9A45C]"
            />
          </div>
        </div>

        {/* Step 2: Items Table */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-[#101014] dark:text-[#F5F3EE]">
              รายการสินค้าในบิล
              {selectedCustomer && (
                <span className="ml-2 text-xs font-normal text-[#2B7A62] dark:text-[#7CE0BA]">
                  (ดึงเรทราคาเฉพาะร้าน "{selectedCustomer.name}" ให้อัตโนมัติ)
                </span>
              )}
            </h3>
            <button
              type="button"
              onClick={addRow}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#C9A45C] text-[#9A742B] dark:text-[#E2C27D] text-xs font-medium hover:bg-[#C9A45C]/10 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>เพิ่มแถวสินค้า</span>
            </button>
          </div>

          <div className="overflow-x-auto rounded-xl border border-[#101014]/10 dark:border-white/10">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-[#F5F3EE] dark:bg-white/5 border-b border-[#101014]/10 dark:border-white/10 text-left text-[#24262C]/70 dark:text-[#F5F3EE]/65">
                  <th className="py-2.5 px-3 w-10 text-center">#</th>
                  <th className="py-2.5 px-3 min-w-[240px]">สินค้า</th>
                  <th className="py-2.5 px-3 w-28 text-right">จำนวน</th>
                  <th className="py-2.5 px-3 w-36 text-right">ราคา/หน่วย (฿)</th>
                  <th className="py-2.5 px-3 w-32 text-right">ค่าอื่น ๆ (฿)</th>
                  <th className="py-2.5 px-3 w-28 text-right">ส่วนลด (฿)</th>
                  <th className="py-2.5 px-3 w-36 text-right">รวมเป็นเงิน</th>
                  <th className="py-2.5 px-2 w-10 text-center"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
                {rows.map((row, idx) => {
                  const calc = rowTotals[idx];
                  const prod = products.find((p) => p.id === row.productId);
                  return (
                    <tr key={row.rowId} className="hover:bg-[#101014]/[0.015] dark:hover:bg-white/[0.02]">
                      <td className="py-2 px-3 text-center font-mono text-[#24262C]/50 dark:text-[#F5F3EE]/45">
                        {idx + 1}
                      </td>
                      <td className="py-2 px-3">
                        <select
                          value={row.productId}
                          onChange={(e) => handleProductPick(row.rowId, e.target.value)}
                          className="w-full px-2.5 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#121318] text-xs focus:outline-none focus:border-[#C9A45C]"
                        >
                          <option value="">-- เลือกสินค้า --</option>
                          {activeProducts.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} {p.unit ? `(${p.unit})` : ''}
                            </option>
                          ))}
                        </select>
                        {row.priceSourceLabel && (
                          <div className="text-[10px] text-[#24262C]/50 dark:text-[#F5F3EE]/50 mt-0.5 px-1">
                            {row.priceSourceLabel}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="number"
                          min={1}
                          value={row.quantity}
                          onChange={(e) =>
                            updateRowField(row.rowId, {
                              quantity: Math.max(1, Number(e.target.value) || 1),
                            })
                          }
                          className="w-full px-2.5 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-right font-mono tabular-nums focus:outline-none focus:border-[#C9A45C]"
                        />
                        {prod?.unit && (
                          <div className="text-[10px] text-right text-[#24262C]/45 dark:text-[#F5F3EE]/45 mt-0.5">
                            {prod.unit}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={row.unitPriceBaht}
                          onChange={(e) => updateRowField(row.rowId, { unitPriceBaht: e.target.value })}
                          placeholder="0"
                          className="w-full px-2.5 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-right font-mono tabular-nums focus:outline-none focus:border-[#C9A45C]"
                        />
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={row.extraFeeBaht}
                          onChange={(e) => updateRowField(row.rowId, { extraFeeBaht: e.target.value })}
                          placeholder="0"
                          className="w-full px-2.5 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-right font-mono tabular-nums focus:outline-none focus:border-[#C9A45C]"
                        />
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={row.discountBaht}
                          onChange={(e) => updateRowField(row.rowId, { discountBaht: e.target.value })}
                          placeholder="0"
                          className="w-full px-2.5 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-right font-mono tabular-nums focus:outline-none focus:border-[#C9A45C]"
                        />
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums text-sm">
                        {formatTHB(calc.totalSatang)}
                      </td>
                      <td className="py-2 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => removeRow(row.rowId)}
                          title="ลบแถวนี้"
                          className="p-1.5 rounded-lg text-[#DC2626]/70 hover:text-[#DC2626] hover:bg-[#DC2626]/10 cursor-pointer"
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
        </div>

        {/* Step 3: Footer Totals & Save Actions */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-2 border-t border-[#101014]/10 dark:border-white/10 items-end">
          <div className="lg:col-span-5 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#24262C]/70 dark:text-[#F5F3EE]/65 mb-1">
                  ส่วนลดท้ายบิล (฿)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={billDiscountBaht}
                  onChange={(e) => setBillDiscountBaht(e.target.value)}
                  placeholder="0"
                  className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs font-mono text-right"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#24262C]/70 dark:text-[#F5F3EE]/65 mb-1">
                  ค่าส่งรวมท้ายบิล (฿)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={shippingBaht}
                  onChange={(e) => setShippingBaht(e.target.value)}
                  placeholder="0"
                  className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs font-mono text-right"
                />
              </div>
            </div>

            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#F5F3EE]/70 dark:bg-white/5 border border-[#101014]/10 dark:border-white/10 cursor-pointer text-xs">
              <input
                type="checkbox"
                checked={deductStock}
                onChange={(e) => setDeductStock(e.target.checked)}
                className="mt-0.5 accent-[#C9A45C]"
              />
              <div>
                <div className="font-medium text-[#101014] dark:text-[#F5F3EE]">
                  ตัดสต๊อกสินค้าอัตโนมัติ
                </div>
                <div className="text-[11px] text-[#24262C]/60 dark:text-[#F5F3EE]/55">
                  ปิดไว้เป็นค่าเริ่มต้นสำหรับบิลย้อนหลังที่นับสต๊อกปัจจุบันไปแล้ว (เปิดเฉพาะกรณีต้องการหักยอดคงเหลือด้วย)
                </div>
              </div>
            </label>
          </div>

          <div className="lg:col-span-7 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1 text-xs">
              <div className="text-[#24262C]/65 dark:text-[#F5F3EE]/60">
                รวมเข้ายอดขายงวด: <strong className="text-[#101014] dark:text-[#F5F3EE]">{formatThaiDate(dateKey, settings.yearFormat)}</strong> ({validLineCount} รายการ)
              </div>
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <div>
                  <span className="text-[#24262C]/60 dark:text-[#F5F3EE]/60 mr-1.5">ยอดสุทธิ:</span>
                  <span className="font-mono text-2xl font-bold tabular-nums text-[#101014] dark:text-[#C9A45C]">
                    {formatTHB(grandTotalSatang)}
                  </span>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#2B7A62] dark:text-[#7CE0BA]">
                  รับเงิน {formatTHB(estimatedPaidSatang)}
                </div>
                {estimatedOutstandingSatang > 0 && (
                  <div className="text-[11px] font-mono tabular-nums text-[#DC2626]">
                    ค้างชำระ {formatTHB(estimatedOutstandingSatang)}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                disabled={submitting || validLineCount === 0}
                onClick={() => void handleSubmit(true)}
                className="px-4 py-3 rounded-xl border border-[#101014]/20 dark:border-white/20 text-xs font-semibold hover:bg-[#101014]/5 dark:hover:bg-white/5 cursor-pointer disabled:opacity-45 whitespace-nowrap"
              >
                บันทึก &amp; คีย์บิลถัดไป
              </button>
              <button
                type="button"
                disabled={submitting || validLineCount === 0}
                onClick={() => void handleSubmit(false)}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#2B7A62] hover:bg-[#236651] text-white text-xs font-semibold cursor-pointer disabled:opacity-45 whitespace-nowrap transition-colors"
              >
                <ReceiptText className="w-4 h-4" />
                <span>{submitting ? 'กำลังบันทึก...' : 'บันทึกบิลย้อนหลัง & รวมยอดขาย'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Summary KPIs of Backdated Bills */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 p-4">
          <div className="text-[11px] text-[#24262C]/60 dark:text-[#F5F3EE]/60">บิลย้อนหลังที่บันทึก (ใช้งาน)</div>
          <div className="font-mono text-2xl font-bold mt-1 tabular-nums">{formatNumber(activeBackdatedStats.count)} บิล</div>
        </div>
        <div className="rounded-xl bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 p-4">
          <div className="text-[11px] text-[#24262C]/60 dark:text-[#F5F3EE]/60">ยอดขายบิลย้อนหลังรวม</div>
          <div className="font-mono text-2xl font-bold mt-1 tabular-nums text-[#101014] dark:text-[#C9A45C]">
            {formatTHB(activeBackdatedStats.total)}
          </div>
        </div>
        <div className="rounded-xl bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 p-4">
          <div className="text-[11px] text-[#24262C]/60 dark:text-[#F5F3EE]/60">รับชำระแล้ว (เงินสด/โอน)</div>
          <div className="font-mono text-2xl font-bold mt-1 tabular-nums text-[#2B7A62] dark:text-[#7CE0BA]">
            {formatTHB(activeBackdatedStats.paid)}
          </div>
        </div>
        <div className="rounded-xl bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 p-4">
          <div className="text-[11px] text-[#24262C]/60 dark:text-[#F5F3EE]/60">ยอดเครดิต / ค้างชำระ</div>
          <div className="font-mono text-2xl font-bold mt-1 tabular-nums text-[#BE185D] dark:text-[#F9A8D4]">
            {formatTHB(activeBackdatedStats.outstanding)}
          </div>
        </div>
      </div>

      {/* History Table */}
      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold">รายการบิลย้อนหลังที่คีย์ล่าสุด</h3>
            <p className="text-[11px] text-[#24262C]/60 dark:text-[#F5F3EE]/60">
              แสดงเอกสารเลขที่ขึ้นต้นด้วย BD- ทั้งหมด (หากยกเลิกบิล ยอดจะถูกหักออกจากสรุปขายอัตโนมัติ)
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[#24262C]/45 dark:text-[#F5F3EE]/45" />
            <input
              type="text"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="ค้นหาเลขที่บิล, ชื่อร้าน, วันที่..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs focus:outline-none focus:border-[#C9A45C]"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#101014]/10 dark:border-white/10 text-left text-[#24262C]/60 dark:text-[#F5F3EE]/60">
                <th className="py-2.5 pr-3 font-medium">เลขที่เอกสาร</th>
                <th className="py-2.5 pr-3 font-medium">วันที่ในบิล</th>
                <th className="py-2.5 pr-3 font-medium">ลูกค้า / ร้านค้า</th>
                <th className="py-2.5 pr-3 font-medium">ชำระเงิน</th>
                <th className="py-2.5 pr-3 font-medium text-right">ยอดรวม</th>
                <th className="py-2.5 pr-3 font-medium text-right">ค้างชำระ</th>
                <th className="py-2.5 pr-3 font-medium">หมายเหตุ</th>
                <th className="py-2.5 font-medium text-right">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
              {backdatedBills.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[#24262C]/55 dark:text-[#F5F3EE]/55">
                    ยังไม่มีรายการบิลย้อนหลังที่คีย์จากหน้านี้
                  </td>
                </tr>
              ) : (
                backdatedBills.map((s) => {
                  const isCancelled = s.status === 'cancelled' || s.status === 'returned';
                  return (
                    <tr
                      key={s.id}
                      className={`hover:bg-[#101014]/[0.02] dark:hover:bg-white/[0.02] ${isCancelled ? 'opacity-50 line-through' : ''}`}
                    >
                      <td className="py-3 pr-3 font-mono font-medium whitespace-nowrap">{s.documentNumber}</td>
                      <td className="py-3 pr-3 whitespace-nowrap">{formatThaiDate(s.dateKey, settings.yearFormat)}</td>
                      <td className="py-3 pr-3 font-medium">{s.customerNameSnapshot}</td>
                      <td className="py-3 pr-3 whitespace-nowrap">{PAYMENT_LABELS[s.paymentMethod] || s.paymentMethod}</td>
                      <td className="py-3 pr-3 text-right font-mono tabular-nums font-semibold">
                        {formatTHB(s.grandTotalSatang)}
                      </td>
                      <td className={`py-3 pr-3 text-right font-mono tabular-nums ${s.outstandingSatang > 0 ? 'text-[#DC2626]' : ''}`}>
                        {formatTHB(s.outstandingSatang)}
                      </td>
                      <td className="py-3 pr-3 max-w-[200px] truncate text-[#24262C]/65 dark:text-[#F5F3EE]/60">
                        {s.note || '—'}
                      </td>
                      <td className="py-3 text-right space-x-2 whitespace-nowrap">
                        <button
                          onClick={() => void handleOpenViewSale(s)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#101014]/15 dark:border-white/15 hover:border-[#C9A45C] cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          <span>ดูรายการ</span>
                        </button>
                        {!isCancelled && (
                          <button
                            disabled={cancellingId === s.id}
                            onClick={() => void handleCancelBackdatedBill(s)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#DC2626]/30 text-[#DC2626] hover:bg-[#DC2626]/10 cursor-pointer disabled:opacity-45"
                          >
                            <XCircle className="w-3 h-3" />
                            <span>{cancellingId === s.id ? 'กำลังยกเลิก...' : 'ยกเลิก'}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Quick Add Customer Modal */}
      {newCustOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <form
            onSubmit={handleQuickCreateCustomer}
            className="w-full max-w-sm bg-white dark:bg-[#18191E] border border-[#101014]/15 dark:border-white/15 rounded-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">เพิ่มลูกค้า / ร้านค้าใหม่</h3>
              <button type="button" onClick={() => setNewCustOpen(false)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs mb-1 font-medium">ชื่อร้านค้า / ชื่อลูกค้า *</label>
                <input
                  autoFocus
                  type="text"
                  required
                  value={newCustName}
                  onChange={(e) => setNewCustName(e.target.value)}
                  placeholder="เช่น ร้านทองเจริญ"
                  className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-sm"
                />
              </div>
              <div>
                <label className="block text-xs mb-1 font-medium">เบอร์โทรศัพท์ (ไม่บังคับ)</label>
                <input
                  type="text"
                  value={newCustPhone}
                  onChange={(e) => setNewCustPhone(e.target.value)}
                  placeholder="08x-xxx-xxxx"
                  className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewCustOpen(false)}
                className="px-4 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 text-xs cursor-pointer"
              >
                ปิด
              </button>
              <button
                type="submit"
                disabled={savingCust || !newCustName.trim()}
                className="px-4 py-2 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-semibold cursor-pointer disabled:opacity-45"
              >
                {savingCust ? 'กำลังบันทึก...' : 'บันทึกลูกค้า'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* View Bill Items Modal */}
      {viewSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="w-full max-w-lg bg-white dark:bg-[#18191E] border border-[#101014]/15 dark:border-white/15 rounded-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold font-mono">{viewSale.documentNumber}</h3>
                <p className="text-xs text-[#24262C]/65 dark:text-[#F5F3EE]/60">
                  {formatThaiDate(viewSale.dateKey, settings.yearFormat)} · {viewSale.customerNameSnapshot} ·{' '}
                  {PAYMENT_LABELS[viewSale.paymentMethod] || viewSale.paymentMethod}
                </p>
              </div>
              <button onClick={() => setViewSale(null)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            {loadingItems ? (
              <div className="py-8 text-center text-xs text-[#24262C]/55">กำลังโหลดรายการสินค้า...</div>
            ) : (
              <div className="max-h-72 overflow-y-auto divide-y divide-[#101014]/10 dark:divide-white/10 text-xs">
                {viewItems.map((it) => (
                  <div key={it.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-medium">{it.productNameSnapshot}</div>
                      <div className="text-[#24262C]/60 dark:text-[#F5F3EE]/60 font-mono">
                        {formatNumber(it.quantity)} {it.unitSnapshot || 'ชิ้น'} × {formatTHB(it.unitPriceSatang)}
                      </div>
                    </div>
                    <div className="font-mono font-semibold tabular-nums">{formatTHB(it.lineTotalSatang)}</div>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-3 border-t border-[#101014]/10 dark:border-white/10 flex items-center justify-between text-sm">
              <span className="font-medium">ยอดรวมสุทธิ</span>
              <span className="font-mono font-bold text-[#101014] dark:text-[#C9A45C]">
                {formatTHB(viewSale.grandTotalSatang)}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
