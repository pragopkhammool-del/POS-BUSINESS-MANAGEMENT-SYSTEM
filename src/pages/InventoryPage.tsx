import React, { useEffect, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, History, Plus } from 'lucide-react';
import { useStoreData } from '../contexts/StoreDataContext';
import { useAuth } from '../contexts/AuthContext';
import {
  listStockMovements,
  receiveStock,
  recordStockAdjustmentOrOut,
  type ReceiveStockLineInput,
  type StockOutOrAdjustInput,
} from '../services/inventoryService';
import type { StockMovement } from '../types/domain';
import { formatNumber, formatTHB, formatThaiDate, getBangkokDateParts } from '../utils/formatters';

interface InventoryPageProps {
  initialTab: 'balances' | 'stock_in' | 'stock_out';
}

export function InventoryPage({ initialTab }: InventoryPageProps) {
  const { products, stockBalances, suppliers, productCosts, settings, refreshAll } = useStoreData();
  const { firebaseUser, canViewCosts, canManageInventory } = useAuth();

  const [tab, setTab] = useState<'balances' | 'stock_in' | 'stock_out' | 'stock_card'>(initialTab);
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Stock In (GRN) State
  const [supplierId, setSupplierId] = useState('');
  const [shippingCost, setShippingCost] = useState(0);
  const [extraCost, setExtraCost] = useState(0);
  const [grnNote, setGrnNote] = useState('');
  const [grnLines, setGrnLines] = useState<ReceiveStockLineInput[]>([]);

  // Stock Out / Adjust State
  const [adjProdId, setAdjProdId] = useState('');
  const [adjType, setAdjType] = useState<StockOutOrAdjustInput['movementType']>('adjustment_in');
  const [adjQty, setAdjQty] = useState(1);
  const [adjNote, setAdjNote] = useState('');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (firebaseUser) {
      void listStockMovements(selectedProductId || undefined, 100).then(setMovements).catch(() => {});
    }
  }, [firebaseUser, selectedProductId]);

  const handleReceiveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || grnLines.length === 0) return;
    setBusy(true);
    setFeedback(null);
    try {
      const sup = suppliers.find((s) => s.id === supplierId);
      const docNum = await receiveStock(firebaseUser.uid, {
        supplierId: sup?.id || 'general-supplier',
        supplierName: sup?.name || 'ผู้จำหน่ายทั่วไป',
        shippingCostBaht: shippingCost,
        extraCostBaht: extraCost,
        note: grnNote,
        lines: grnLines,
      });
      setFeedback(`บันทึกใบรับสินค้า ${docNum} และอัปเดตต้นทุนถัวเฉลี่ยเคลื่อนที่เรียบร้อย`);
      setGrnLines([]);
      await refreshAll();
      setMovements(await listStockMovements(undefined, 100));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'รับสินค้าเข้าคลังไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !adjProdId) return;
    const prod = products.find((p) => p.id === adjProdId);
    if (!prod) return;
    setBusy(true);
    setFeedback(null);
    try {
      await recordStockAdjustmentOrOut(
        firebaseUser.uid,
        {
          productId: prod.id,
          productName: prod.name,
          movementType: adjType,
          quantity: adjQty,
          note: adjNote || 'ปรับปรุงยอดสต๊อก',
          dateKey: getBangkokDateParts().dateKey,
        },
        prod.minStock || 5
      );
      setFeedback(`บันทึกเคลื่อนไหวสต๊อก (${prod.name}) เรียบร้อย`);
      setAdjNote('');
      await refreshAll();
      setMovements(await listStockMovements(undefined, 100));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'ปรับสต๊อกไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ['balances', 'สินค้าคงเหลือ (Real-time)'],
            ['stock_in', 'รับเข้าสินค้า (GRN)'],
            ['stock_out', 'ส่งออก / เบิก / ปรับสต๊อก'],
            ['stock_card', 'Stock Card รายสินค้า'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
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

      {feedback && (
        <div className="p-3.5 rounded-xl bg-white dark:bg-[#18191E] border border-[#C9A45C]/50 text-xs">
          {feedback}
        </div>
      )}

      {tab === 'balances' && (
        <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#101014]/10 dark:border-white/10 text-left text-[#24262C]/60 dark:text-[#F5F3EE]/60">
                <th className="py-2.5 pr-3 font-medium">สินค้า</th>
                <th className="py-2.5 pr-3 font-medium text-right">ยกมา</th>
                <th className="py-2.5 pr-3 font-medium text-right">รับเข้า</th>
                <th className="py-2.5 pr-3 font-medium text-right">ขาย/เบิกออก</th>
                <th className="py-2.5 pr-3 font-medium text-right">รับคืน</th>
                <th className="py-2.5 pr-3 font-medium text-right">คงเหลือ</th>
                <th className="py-2.5 pr-3 font-medium text-right">จอง</th>
                <th className="py-2.5 pr-3 font-medium text-right">พร้อมขาย</th>
                {canViewCosts && <th className="py-2.5 pr-3 font-medium text-right">มูลค่าสต๊อก</th>}
                <th className="py-2.5 font-medium text-right">สถานะ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
              {products.map((p) => {
                const b = stockBalances.find((x) => x.productId === p.id);
                const onHand = b?.quantityOnHand || 0;
                const reserved = b?.reservedQuantity || 0;
                const avail = b?.availableQuantity || 0;
                const minS = p.minStock ?? 5;
                const avgCost = productCosts[p.id]?.weightedAvgCostSatang || 0;
                const valSatang = onHand * avgCost;

                const statusLabel = !p.isActive
                  ? { text: 'ปิดการขาย', cls: 'text-[#24262C]/50 dark:text-[#F5F3EE]/50' }
                  : avail <= 0
                  ? { text: 'สินค้าหมด', cls: 'text-[#DC2626] font-semibold' }
                  : avail <= minS
                  ? { text: 'ใกล้หมด', cls: 'text-[#F59E0B] font-semibold' }
                  : reserved > 0
                  ? { text: 'ปกติ (มีจอง)', cls: 'text-[#8B5CF6]' }
                  : { text: 'ปกติ', cls: 'text-[#16866D]' };

                return (
                  <tr key={p.id}>
                    <td className="py-2.5 pr-3">
                      <button
                        onClick={() => {
                          setSelectedProductId(p.id);
                          setTab('stock_card');
                        }}
                        className="font-medium hover:text-[#C9A45C] text-left cursor-pointer"
                      >
                        {p.name}
                      </button>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">{formatNumber(b?.openingBalance || 0)}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">{formatNumber(b?.totalIn || 0)}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">{formatNumber(b?.totalOut || 0)}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">{formatNumber(b?.totalReturned || 0)}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold">{formatNumber(onHand)}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">{formatNumber(reserved)}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold">{formatNumber(avail)}</td>
                    {canViewCosts && (
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums">{formatTHB(valSatang)}</td>
                    )}
                    <td className={`py-2.5 text-right ${statusLabel.cls}`}>{statusLabel.text}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'stock_in' && canManageInventory && (
        <form
          onSubmit={handleReceiveSubmit}
          className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <ArrowDownToLine className="w-5 h-5 text-[#16866D]" />
            <h3 className="text-base font-semibold">รับเข้าสินค้าเข้าคลัง (Goods Receipt Note)</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <select
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
              className="px-3 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E]"
            >
              <option value="">ผู้จำหน่ายทั่วไป</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
            <input
              type="number"
              min={0}
              value={shippingCost}
              onChange={(e) => setShippingCost(Number(e.target.value))}
              placeholder="ค่าขนส่งรวม (บาท)"
              className="px-3 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono"
            />
            <input
              type="number"
              min={0}
              value={extraCost}
              onChange={(e) => setExtraCost(Number(e.target.value))}
              placeholder="ต้นทุนเพิ่มเติมรวม (บาท)"
              className="px-3 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono"
            />
          </div>

          <div className="flex items-center gap-2">
            <select
              onChange={(e) => {
                const p = products.find((x) => x.id === e.target.value);
                if (p) {
                  setGrnLines((prev) => [
                    ...prev,
                    { productId: p.id, productName: p.name, quantity: 10, unitCostBaht: 0 },
                  ]);
                }
                e.target.value = '';
              }}
              className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E] text-xs"
            >
              <option value="">+ เพิ่มสินค้าที่รับเข้า...</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>
              ))}
            </select>
          </div>

          {grnLines.map((line, idx) => (
            <div key={idx} className="grid grid-cols-12 gap-2 items-center text-xs">
              <div className="col-span-5 font-medium truncate">{line.productName}</div>
              <div className="col-span-3">
                <input
                  type="number"
                  min={1}
                  value={line.quantity}
                  onChange={(e) =>
                    setGrnLines((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, quantity: Number(e.target.value) } : x))
                    )
                  }
                  placeholder="จำนวน"
                  className="w-full px-2.5 py-1.5 rounded border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono"
                />
              </div>
              <div className="col-span-3">
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={line.unitCostBaht}
                  onChange={(e) =>
                    setGrnLines((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, unitCostBaht: Number(e.target.value) } : x))
                    )
                  }
                  placeholder="ราคาซื้อ/หน่วย (฿)"
                  className="w-full px-2.5 py-1.5 rounded border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono"
                />
              </div>
              <button
                type="button"
                onClick={() => setGrnLines((prev) => prev.filter((_, i) => i !== idx))}
                className="col-span-1 text-[#DC2626] cursor-pointer"
              >
                ลบ
              </button>
            </div>
          ))}

          <input
            type="text"
            value={grnNote}
            onChange={(e) => setGrnNote(e.target.value)}
            placeholder="หมายเหตุ / เลขใบสั่งซื้ออ้างอิง"
            className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs"
          />

          <button
            type="submit"
            disabled={busy || grnLines.length === 0}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#16866D] text-white text-xs font-semibold cursor-pointer disabled:opacity-45"
          >
            <Plus className="w-4 h-4" />
            <span>{busy ? 'กำลังบันทึก...' : 'ยืนยันรับเข้าคลัง'}</span>
          </button>
        </form>
      )}

      {tab === 'stock_out' && canManageInventory && (
        <form
          onSubmit={handleAdjustSubmit}
          className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-6 space-y-4 max-w-2xl"
        >
          <div className="flex items-center gap-2">
            <ArrowUpFromLine className="w-5 h-5 text-[#C9A45C]" />
            <h3 className="text-base font-semibold">เบิกออก ส่งซ่อม เสียหาย หรือปรับยอดตรวจนับ</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <select
              required
              value={adjProdId}
              onChange={(e) => setAdjProdId(e.target.value)}
              className="px-3 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E]"
            >
              <option value="">เลือกสินค้า...</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <select
              value={adjType}
              onChange={(e) => setAdjType(e.target.value as StockOutOrAdjustInput['movementType'])}
              className="px-3 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E]"
            >
              <option value="opening">ยอดยกมาต้นงวด (+)</option>
              <option value="adjustment_in">ตรวจนับเพิ่ม (+)</option>
              <option value="adjustment_out">ตรวจนับลด (-)</option>
              <option value="internal_out">เบิกใช้งานภายใน (-)</option>
              <option value="repair_out">ส่งซ่อม (-)</option>
              <option value="damaged_out">สินค้าเสียหาย (-)</option>
              <option value="supplier_return_out">คืนผู้จำหน่าย (-)</option>
            </select>
            <input
              type="number"
              min={1}
              required
              value={adjQty}
              onChange={(e) => setAdjQty(Math.max(1, Number(e.target.value)))}
              placeholder="จำนวน"
              className="px-3 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono"
            />
            <input
              type="text"
              required
              value={adjNote}
              onChange={(e) => setAdjNote(e.target.value)}
              placeholder="สาเหตุ / เลขเอกสารอ้างอิง"
              className="px-3 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="px-5 py-2.5 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-semibold cursor-pointer"
          >
            {busy ? 'กำลังบันทึก...' : 'บันทึกรายการเคลื่อนไหวสต๊อก'}
          </button>
        </form>
      )}

      {tab === 'stock_card' && (
        <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-[#C9A45C]" />
              <h3 className="text-base font-semibold">Stock Card ประวัติเคลื่อนไหวสินค้า</h3>
            </div>
            <select
              value={selectedProductId}
              onChange={(e) => setSelectedProductId(e.target.value)}
              className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E] text-xs"
            >
              <option value="">ทุกสินค้า (100 รายการล่าสุด)</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#101014]/10 dark:border-white/10 text-left text-[#24262C]/60 dark:text-[#F5F3EE]/60">
                  <th className="py-2 pr-3 font-medium">วันที่</th>
                  <th className="py-2 pr-3 font-medium">เลขเอกสาร</th>
                  <th className="py-2 pr-3 font-medium">สินค้า</th>
                  <th className="py-2 pr-3 font-medium">ประเภท</th>
                  <th className="py-2 pr-3 font-medium text-right">เปลี่ยนแปลง</th>
                  <th className="py-2 font-medium">หมายเหตุ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
                {movements.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[#24262C]/55 dark:text-[#F5F3EE]/55">
                      ยังไม่มีประวัติเคลื่อนไหวสินค้า
                    </td>
                  </tr>
                ) : (
                  movements.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2 pr-3 font-mono">{formatThaiDate(m.dateKey, settings.yearFormat)}</td>
                      <td className="py-2 pr-3 font-mono">{m.documentNumber || '—'}</td>
                      <td className="py-2 pr-3 font-medium">{m.productNameSnapshot || m.productId}</td>
                      <td className="py-2 pr-3">{m.movementType}</td>
                      <td className={`py-2 pr-3 text-right font-mono tabular-nums font-semibold ${m.quantityChange >= 0 ? 'text-[#16866D]' : 'text-[#DC2626]'}`}>
                        {m.quantityChange >= 0 ? `+${m.quantityChange}` : m.quantityChange}
                      </td>
                      <td className="py-2 text-[#24262C]/70 dark:text-[#F5F3EE]/65">{m.note}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
