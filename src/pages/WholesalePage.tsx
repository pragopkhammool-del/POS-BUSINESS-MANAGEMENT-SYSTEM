import React, { useMemo, useState } from 'react';
import { Plus, Truck, XCircle, RotateCcw, PackageCheck, FileSpreadsheet } from 'lucide-react';
import { useStoreData } from '../contexts/StoreDataContext';
import { useAuth } from '../contexts/AuthContext';
import { resolveCustomerProductPrice } from '../services/customerService';
import {
  cancelOrReturnSale,
  createSaleTransaction,
  getSaleItems,
  shipWholesaleOrder,
} from '../services/salesService';
import { exportSalesListExcel } from '../services/annualExportService';
import type { PaymentMethod, Sale, SaleItem } from '../types/domain';
import { bahtToSatang, formatNumber, formatTHB, formatThaiDate, satangToBaht } from '../utils/formatters';

interface WholesalePageProps {
  mode: 'wholesale' | 'all';
}

export function WholesalePage({ mode }: WholesalePageProps) {
  const { sales, customers, products, customerPrices, stockBalances, settings, refreshAll } = useStoreData();
  const { firebaseUser, canSell } = useAuth();

  const [creating, setCreating] = useState(false);
  const [customerId, setCustomerId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('credit');
  const [dueDate, setDueDate] = useState('');
  const [shippingBaht, setShippingBaht] = useState(0);
  const [carrier, setCarrier] = useState('Flash Express');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<{ productId: string; quantity: number; unitPriceSatang: number }[]>([]);
  const [busy, setBusy] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  // Partial Shipment Modal State
  const [shipModalSale, setShipModalSale] = useState<Sale | null>(null);
  const [shipItems, setShipItems] = useState<{ item: SaleItem; shipQty: number }[]>([]);
  const [shipCarrier, setShipCarrier] = useState('Flash Express');
  const [shipTracking, setShipTracking] = useState('');

  const filteredSales = useMemo(() => {
    if (mode === 'wholesale') return sales.filter((s) => s.saleType === 'wholesale');
    return sales;
  }, [sales, mode]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === customerId) || null,
    [customers, customerId]
  );

  const addWholesaleLine = (productId: string) => {
    const prod = products.find((p) => p.id === productId);
    if (!prod) return;
    const res = resolveCustomerProductPrice(selectedCustomer, prod, 10, customerPrices, 'wholesale');
    setLines((prev) => [
      ...prev,
      { productId: prod.id, quantity: 10, unitPriceSatang: res.unitPriceSatang ?? 0 },
    ]);
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !selectedCustomer || lines.length === 0) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await createSaleTransaction(firebaseUser.uid, {
        saleChannel: 'wholesale',
        saleType: 'wholesale',
        customerId: selectedCustomer.id,
        customerName: selectedCustomer.name,
        discountBaht: 0,
        shippingBaht,
        serviceFeeBaht: 0,
        taxBaht: 0,
        paidAmountBaht: paymentMethod === 'credit' ? 0 : satangToBaht(lines.reduce((s, l) => s + l.quantity * l.unitPriceSatang, 0)) + shippingBaht,
        paymentMethod,
        dueDate,
        shippingAddress: selectedCustomer.shippingAddress || selectedCustomer.address || '',
        carrier,
        note,
        idempotencyKey: `ws_${firebaseUser.uid}_${Date.now()}`,
        deliverImmediately: false, // Reserves stock; deducted cleanly on actual shipment!
        lines: lines.map((l) => {
          const p = products.find((x) => x.id === l.productId)!;
          return {
            productId: p.id,
            sku: p.sku,
            productName: p.name,
            unit: p.unit,
            quantity: l.quantity,
            unitPriceSatang: l.unitPriceSatang,
            discountSatang: 0,
          };
        }),
      });
      setMsg(`สร้างใบสั่งขายส่ง ${res.documentNumber} และจองสต๊อกสำเร็จ`);
      setCreating(false);
      setLines([]);
      await refreshAll();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'สร้างใบสั่งขายไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const openPartialShipment = async (sale: Sale) => {
    const items = await getSaleItems(sale.id);
    setShipModalSale(sale);
    setShipCarrier(sale.carrier || 'Flash Express');
    setShipTracking(sale.trackingNumber || '');
    setShipItems(
      items.map((it) => ({
        item: it,
        shipQty: Math.max(0, it.quantity - it.shippedQuantity),
      }))
    );
  };

  const handleConfirmShipment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !shipModalSale) return;
    setBusy(true);
    setMsg(null);
    try {
      const doNum = await shipWholesaleOrder(firebaseUser.uid, shipModalSale, shipItems, shipCarrier, shipTracking);
      setMsg(`สร้างใบส่งสินค้า ${doNum} และตัดสต๊อกตามจำนวนที่ส่งจริงสำเร็จ`);
      setShipModalSale(null);
      await refreshAll();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'ส่งมอบสินค้าไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleExportSalesExcel = async () => {
    if (exportingExcel) return;
    setExportingExcel(true);
    setMsg(null);
    try {
      await exportSalesListExcel(filteredSales, {
        modeLabel: mode === 'wholesale' ? 'ขายส่งและส่งบางส่วน' : 'รายการขายทั้งหมด',
      });
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'ส่งออก Excel ไม่สำเร็จ');
    } finally {
      setExportingExcel(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold">
            {mode === 'wholesale' ? 'ระบบขายส่ง & ส่งมอบสินค้าบางส่วน' : 'รายการขายทั้งหมด'}
          </h2>
          <p className="text-xs text-[#24262C]/65 dark:text-[#F5F3EE]/60">
            จองสต๊อกเมื่อยืนยันใบสั่งขาย และตัดสต๊อกจริงตามจำนวนที่จัดส่ง (ป้องกันตัดสต๊อกซ้ำ)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => void handleExportSalesExcel()}
            disabled={exportingExcel}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#2B7A62] hover:bg-[#236651] text-white text-xs font-medium cursor-pointer disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>{exportingExcel ? 'กำลังสร้างไฟล์ Excel...' : 'Export Excel (.xlsx) พร้อมแดชบอร์ด & สูตร'}</span>
          </button>
          {canSell && (
            <button
              onClick={() => setCreating(!creating)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>สร้างใบสั่งขายส่งใหม่</span>
            </button>
          )}
        </div>
      </div>

      {msg && (
        <div className="p-3.5 rounded-xl bg-white dark:bg-[#18191E] border border-[#C9A45C]/50 text-xs">
          {msg}
        </div>
      )}

      {creating && (
        <form
          onSubmit={handleCreateOrder}
          className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-6 space-y-4"
        >
          <h3 className="text-base font-semibold">ใบสั่งขายส่งสินค้า (Wholesale Sales Order)</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <select
              required
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              className="px-3 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E] text-xs"
            >
              <option value="">เลือกลูกค้าขายส่ง...</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.customerGroup})
                </option>
              ))}
            </select>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
              className="px-3 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E] text-xs"
            >
              <option value="credit">เครดิตร้านค้า</option>
              <option value="transfer">โอนเงินเต็มจำนวน</option>
              <option value="cash">เงินสด</option>
            </select>
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="px-3 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs"
            />
            <input
              type="text"
              value={carrier}
              onChange={(e) => setCarrier(e.target.value)}
              placeholder="บริษัทขนส่ง (เช่น Flash, EMS)"
              className="px-3 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              onChange={(e) => {
                if (e.target.value) {
                  addWholesaleLine(e.target.value);
                  e.target.value = '';
                }
              }}
              className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E] text-xs"
            >
              <option value="">+ เพิ่มสินค้าลงในใบสั่งขาย...</option>
              {products.map((p) => {
                const avail = stockBalances.find((b) => b.productId === p.id)?.availableQuantity || 0;
                return (
                  <option key={p.id} value={p.id}>
                    {p.name} (พร้อมขาย {avail})
                  </option>
                );
              })}
            </select>
          </div>

          {lines.length > 0 && (
            <div className="space-y-2 border-t border-[#101014]/10 dark:border-white/10 pt-3">
              {lines.map((l, idx) => {
                const p = products.find((x) => x.id === l.productId);
                return (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center text-xs">
                    <div className="col-span-5 font-medium truncate">{p?.name}</div>
                    <div className="col-span-2">
                      <input
                        type="number"
                        min={1}
                        value={l.quantity}
                        onChange={(e) => {
                          const qty = Math.max(1, Number(e.target.value));
                          setLines((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, quantity: qty } : x))
                          );
                        }}
                        className="w-full px-2 py-1.5 rounded border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono"
                      />
                    </div>
                    <div className="col-span-2">
                      <input
                        type="number"
                        min={0}
                        value={satangToBaht(l.unitPriceSatang)}
                        onChange={(e) => {
                          const sat = bahtToSatang(e.target.value);
                          setLines((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, unitPriceSatang: sat } : x))
                          );
                        }}
                        className="w-full px-2 py-1.5 rounded border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono"
                      />
                    </div>
                    <div className="col-span-2 text-right font-mono tabular-nums">
                      {formatTHB(l.quantity * l.unitPriceSatang)}
                    </div>
                    <button
                      type="button"
                      onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 text-[#DC2626] text-right cursor-pointer"
                    >
                      ลบ
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-[#101014]/10 dark:border-white/10">
            <div className="flex items-center gap-3">
              <label className="text-xs">ค่าจัดส่ง (฿):</label>
              <input
                type="number"
                min={0}
                value={shippingBaht}
                onChange={(e) => setShippingBaht(Math.max(0, Number(e.target.value)))}
                className="w-28 px-2.5 py-1.5 rounded border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono text-xs"
              />
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="หมายเหตุ"
                className="px-3 py-1.5 rounded border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={busy || lines.length === 0}
              className="px-5 py-2.5 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-semibold cursor-pointer disabled:opacity-45"
            >
              {busy ? 'กำลังบันทึก...' : 'ยืนยันใบสั่งขายส่ง'}
            </button>
          </div>
        </form>
      )}

      {/* Sales Table */}
      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-[#101014]/10 dark:border-white/10 text-left text-[#24262C]/60 dark:text-[#F5F3EE]/60">
              <th className="py-2.5 pr-3 font-medium">เลขที่เอกสาร</th>
              <th className="py-2.5 pr-3 font-medium">วันที่</th>
              <th className="py-2.5 pr-3 font-medium">ลูกค้า</th>
              <th className="py-2.5 pr-3 font-medium">สถานะ</th>
              <th className="py-2.5 pr-3 font-medium text-right">ยอดรวม</th>
              <th className="py-2.5 pr-3 font-medium text-right">ค้างชำระ</th>
              <th className="py-2.5 font-medium text-right">จัดการ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
            {filteredSales.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-10 text-center text-[#24262C]/55 dark:text-[#F5F3EE]/55">
                  ยังไม่มีรายการขายในหมวดนี้
                </td>
              </tr>
            ) : (
              filteredSales.map((s) => (
                <tr key={s.id} className="hover:bg-[#101014]/[0.02] dark:hover:bg-white/[0.02]">
                  <td className="py-3 pr-3 font-mono font-medium">{s.documentNumber}</td>
                  <td className="py-3 pr-3 font-mono">{formatThaiDate(s.dateKey, settings.yearFormat)}</td>
                  <td className="py-3 pr-3">{s.customerNameSnapshot}</td>
                  <td className="py-3 pr-3">
                    {s.status} · {s.paymentStatus}
                  </td>
                  <td className="py-3 pr-3 text-right font-mono tabular-nums">{formatTHB(s.grandTotalSatang)}</td>
                  <td className={`py-3 pr-3 text-right font-mono tabular-nums ${s.outstandingSatang > 0 ? 'text-[#DC2626]' : ''}`}>
                    {formatTHB(s.outstandingSatang)}
                  </td>
                  <td className="py-3 text-right space-x-2 whitespace-nowrap">
                    {s.saleType === 'wholesale' &&
                      (s.status === 'confirmed' || s.status === 'preparing' || s.status === 'partial_shipment') && (
                        <button
                          onClick={() => void openPartialShipment(s)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#C9A45C] text-[#C9A45C] cursor-pointer"
                        >
                          <Truck className="w-3 h-3" />
                          <span>ส่งสินค้า</span>
                        </button>
                      )}
                    {s.status !== 'cancelled' && s.status !== 'returned' && (
                      <>
                        <button
                          onClick={async () => {
                            if (!firebaseUser) return;
                            await cancelOrReturnSale(firebaseUser.uid, s, 'returned');
                            setMsg(`รับคืนสินค้า ${s.documentNumber} และคืนสต๊อกเรียบร้อย`);
                            await refreshAll();
                          }}
                          title="รับคืนสินค้า"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#101014]/15 dark:border-white/15 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>คืนสินค้า</span>
                        </button>
                        <button
                          onClick={async () => {
                            if (!firebaseUser) return;
                            await cancelOrReturnSale(firebaseUser.uid, s, 'cancelled');
                            setMsg(`ยกเลิกบิล ${s.documentNumber} และคืนสต๊อกเรียบร้อย`);
                            await refreshAll();
                          }}
                          title="ยกเลิกบิล"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#DC2626]/30 text-[#DC2626] cursor-pointer"
                        >
                          <XCircle className="w-3 h-3" />
                          <span>ยกเลิก</span>
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Partial Shipment Modal */}
      {shipModalSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <form
            onSubmit={handleConfirmShipment}
            className="w-full max-w-xl bg-white dark:bg-[#18191E] border border-[#101014]/15 dark:border-white/15 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <PackageCheck className="w-5 h-5 text-[#C9A45C]" />
              <h3 className="text-lg font-semibold">จัดส่งสินค้า (Partial / Full) · {shipModalSale.documentNumber}</h3>
            </div>
            <div className="space-y-2 max-h-60 overflow-y-auto divide-y divide-[#101014]/10 dark:divide-white/10">
              {shipItems.map((si, idx) => {
                const remaining = si.item.quantity - si.item.shippedQuantity;
                return (
                  <div key={si.item.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-medium">{si.item.productNameSnapshot}</div>
                      <div className="text-[#24262C]/60 dark:text-[#F5F3EE]/60">
                        สั่ง {formatNumber(si.item.quantity)} · ส่งแล้ว {formatNumber(si.item.shippedQuantity)} · ค้างส่ง {formatNumber(remaining)}
                      </div>
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={remaining}
                      value={si.shipQty}
                      onChange={(e) => {
                        const v = Math.min(remaining, Math.max(0, Number(e.target.value)));
                        setShipItems((prev) => prev.map((x, i) => (i === idx ? { ...x, shipQty: v } : x)));
                      }}
                      className="w-24 px-2.5 py-1.5 rounded border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono text-right"
                    />
                  </div>
                );
              })}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={shipCarrier}
                onChange={(e) => setShipCarrier(e.target.value)}
                placeholder="บริษัทขนส่ง"
                className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs"
              />
              <input
                type="text"
                value={shipTracking}
                onChange={(e) => setShipTracking(e.target.value)}
                placeholder="Tracking Number"
                className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShipModalSale(null)}
                className="px-4 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 text-xs cursor-pointer"
              >
                ปิด
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-medium cursor-pointer"
              >
                ยืนยันส่งสินค้า &amp; ออกใบส่งของ
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
