import React, { useMemo, useState } from 'react';
import { CreditCard, CheckCircle2 } from 'lucide-react';
import { useStoreData } from '../contexts/StoreDataContext';
import { useAuth } from '../contexts/AuthContext';
import { recordCustomerPayment } from '../services/financeService';
import type { Sale } from '../types/domain';
import { formatTHB, formatThaiDate, getBangkokDateParts, satangToBaht } from '../utils/formatters';

export function ReceivablesPage() {
  const { sales, customers, customerPayments, settings, refreshAll } = useStoreData();
  const { firebaseUser, canSell } = useAuth();
  const { dateKey: todayKey } = getBangkokDateParts();

  const [payingSale, setPayingSale] = useState<Sale | null>(null);
  const [amountBaht, setAmountBaht] = useState('');
  const [method, setMethod] = useState<'transfer' | 'cash' | 'qr' | 'card'>('transfer');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const openReceivables = useMemo(
    () => sales.filter((s) => s.status !== 'cancelled' && s.status !== 'returned' && s.outstandingSatang > 0),
    [sales]
  );

  // Aging Buckets
  const aging = useMemo(() => {
    const buckets = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 };
    const todayMs = new Date(`${todayKey}T12:00:00Z`).getTime();

    openReceivables.forEach((s) => {
      const dueStr = s.dueDate || s.dateKey;
      const dueMs = new Date(`${dueStr}T12:00:00Z`).getTime();
      const diffDays = Math.floor((todayMs - dueMs) / 86400000);
      if (diffDays <= 0) buckets.current += s.outstandingSatang;
      else if (diffDays <= 30) buckets.d1_30 += s.outstandingSatang;
      else if (diffDays <= 60) buckets.d31_60 += s.outstandingSatang;
      else if (diffDays <= 90) buckets.d61_90 += s.outstandingSatang;
      else buckets.d90plus += s.outstandingSatang;
    });
    return buckets;
  }, [openReceivables, todayKey]);

  const handlePaySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !payingSale) return;
    setBusy(true);
    setMsg(null);
    try {
      const recNum = await recordCustomerPayment(firebaseUser.uid, {
        customerId: payingSale.customerId,
        customerName: payingSale.customerNameSnapshot,
        saleId: payingSale.id,
        amountBaht: Number(amountBaht || 0),
        paymentMethod: method,
        dateKey: todayKey,
        note: note || `รับชำระหนี้ตามบิล ${payingSale.documentNumber}`,
      });
      setMsg(`ออกใบเสร็จรับชำระหนี้ ${recNum} เรียบร้อย (ไม่นับยอดขายซ้ำ)`);
      setPayingSale(null);
      setAmountBaht('');
      setNote('');
      await refreshAll();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'รับชำระหนี้ไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-semibold">ลูกหนี้การค้าและรายงานอายุหนี้ (Aging Report)</h2>
        <p className="text-xs text-[#24262C]/65 dark:text-[#F5F3EE]/60">
          รับชำระเงินเต็มจำนวนหรือบางส่วนโดยแยกยอดรับเงินจริงออกจากยอดขายเครดิต (ไม่สร้างยอดขายซ้ำ)
        </p>
      </div>

      {/* Aging Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3.5">
        {[
          ['ยังไม่ครบกำหนด', aging.current, ''],
          ['เกิน 1–30 วัน', aging.d1_30, 'text-[#F59E0B]'],
          ['เกิน 31–60 วัน', aging.d31_60, 'text-[#F59E0B]'],
          ['เกิน 61–90 วัน', aging.d61_90, 'text-[#DC2626]'],
          ['เกินมากกว่า 90 วัน', aging.d90plus, 'text-[#DC2626]'],
        ].map(([label, val, cls]) => (
          <div key={String(label)} className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-4 space-y-1">
            <div className="text-[11px] text-[#24262C]/65 dark:text-[#F5F3EE]/60">{String(label)}</div>
            <div className={`text-lg font-mono font-semibold tabular-nums ${String(cls)}`}>{formatTHB(Number(val))}</div>
          </div>
        ))}
      </div>

      {msg && (
        <div className="p-3.5 rounded-xl bg-white dark:bg-[#18191E] border border-[#16866D]/50 text-xs flex items-center gap-2 text-[#16866D]">
          <CheckCircle2 className="w-4 h-4" />
          <span>{msg}</span>
        </div>
      )}

      {/* Open Receivables Table */}
      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 overflow-x-auto space-y-3">
        <h3 className="text-base font-semibold">บิลค้างชำระ ({openReceivables.length})</h3>
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-[#101014]/10 dark:border-white/10 text-left text-[#24262C]/60 dark:text-[#F5F3EE]/60">
              <th className="py-2 pr-3 font-medium">เลขที่บิล</th>
              <th className="py-2 pr-3 font-medium">ลูกค้า</th>
              <th className="py-2 pr-3 font-medium">วันที่ขาย / ครบกำหนด</th>
              <th className="py-2 pr-3 font-medium text-right">ยอดบิล</th>
              <th className="py-2 pr-3 font-medium text-right">ชำระแล้ว</th>
              <th className="py-2 pr-3 font-medium text-right">คงค้าง</th>
              <th className="py-2 font-medium text-right">รับชำระ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
            {openReceivables.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-10 text-center text-[#24262C]/55 dark:text-[#F5F3EE]/55">
                  ไม่มีรายการลูกหนี้ค้างชำระ
                </td>
              </tr>
            ) : (
              openReceivables.map((s) => {
                const cust = customers.find((c) => c.id === s.customerId);
                const overCredit = cust && cust.creditLimitSatang > 0 && cust.outstandingBalanceSatang > cust.creditLimitSatang;
                return (
                  <tr key={s.id}>
                    <td className="py-2.5 pr-3 font-mono">{s.documentNumber}</td>
                    <td className="py-2.5 pr-3">
                      <span className="font-medium">{s.customerNameSnapshot}</span>
                      {overCredit && <span className="ml-1.5 text-[10px] text-[#DC2626]">(เกินวงเงิน!)</span>}
                    </td>
                    <td className="py-2.5 pr-3 font-mono">
                      {formatThaiDate(s.dateKey, settings.yearFormat)}
                      {s.dueDate ? ` · ครบ ${formatThaiDate(s.dueDate, settings.yearFormat)}` : ''}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">{formatTHB(s.grandTotalSatang)}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#16866D]">{formatTHB(s.paidAmountSatang)}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold text-[#DC2626]">{formatTHB(s.outstandingSatang)}</td>
                    <td className="py-2.5 text-right">
                      {canSell && (
                        <button
                          onClick={() => {
                            setPayingSale(s);
                            setAmountBaht(String(satangToBaht(s.outstandingSatang)));
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] cursor-pointer"
                        >
                          <CreditCard className="w-3.5 h-3.5" />
                          <span>รับชำระ</span>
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

      {/* Payment History */}
      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 overflow-x-auto space-y-3">
        <h3 className="text-base font-semibold">ประวัติการรับชำระเงิน ({customerPayments.length})</h3>
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-[#101014]/10 dark:border-white/10 text-left text-[#24262C]/60 dark:text-[#F5F3EE]/60">
              <th className="py-2 pr-3 font-medium">เลขที่ใบเสร็จ</th>
              <th className="py-2 pr-3 font-medium">วันที่</th>
              <th className="py-2 pr-3 font-medium">ลูกค้า</th>
              <th className="py-2 pr-3 font-medium">ช่องทาง</th>
              <th className="py-2 text-right font-medium">จำนวนเงิน</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
            {customerPayments.slice(0, 30).map((p) => (
              <tr key={p.id}>
                <td className="py-2 pr-3 font-mono">{p.documentNumber}</td>
                <td className="py-2 pr-3 font-mono">{formatThaiDate(p.dateKey, settings.yearFormat)}</td>
                <td className="py-2 pr-3 font-medium">{p.customerNameSnapshot}</td>
                <td className="py-2 pr-3">{p.paymentMethod}</td>
                <td className="py-2 text-right font-mono tabular-nums text-[#16866D]">{formatTHB(p.amountSatang)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {payingSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <form onSubmit={handlePaySubmit} className="w-full max-w-md bg-white dark:bg-[#18191E] border border-[#101014]/15 dark:border-white/15 rounded-xl p-6 space-y-4">
            <h3 className="text-lg font-semibold">รับชำระหนี้ · {payingSale.documentNumber}</h3>
            <p className="text-xs text-[#24262C]/70 dark:text-[#F5F3EE]/65">
              ลูกค้า: {payingSale.customerNameSnapshot} · ค้างชำระ {formatTHB(payingSale.outstandingSatang)}
            </p>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block mb-1 font-medium">ยอดรับชำระ (บาท)</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  max={satangToBaht(payingSale.outstandingSatang)}
                  min={0.01}
                  value={amountBaht}
                  onChange={(e) => setAmountBaht(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">ช่องทางรับเงิน</label>
                <select
                  value={method}
                  onChange={(e) => setMethod(e.target.value as 'transfer' | 'cash' | 'qr' | 'card')}
                  className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E]"
                >
                  <option value="transfer">เงินโอน</option>
                  <option value="cash">เงินสด</option>
                  <option value="qr">QR Payment</option>
                  <option value="card">บัตรเครดิต</option>
                </select>
              </div>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="หมายเหตุ / เลขอ้างอิงสลิป"
                className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPayingSale(null)} className="px-4 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 text-xs cursor-pointer">
                ยกเลิก
              </button>
              <button type="submit" disabled={busy} className="px-5 py-2 rounded-lg bg-[#16866D] text-white text-xs font-semibold cursor-pointer">
                ยืนยันรับชำระเงิน
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
