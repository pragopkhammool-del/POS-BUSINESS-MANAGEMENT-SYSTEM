import React, { useMemo, useState } from 'react';
import { Search, User, Save, AlertTriangle } from 'lucide-react';
import { useStoreData } from '../contexts/StoreDataContext';
import { useAuth } from '../contexts/AuthContext';
import { upsertCustomerPrice } from '../services/customerService';
import { formatTHB, satangToBaht, bahtToSatang } from '../utils/formatters';

export function CustomerPricingPage() {
  const { products, customers, customerPrices, productCosts, refreshAll } = useStoreData();
  const { firebaseUser, canManage, canViewCosts } = useAuth();

  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(customers[0]?.id || '');
  const [search, setSearch] = useState('');
  const [editedPrices, setEditedPrices] = useState<Record<string, number>>({});
  const [feedback, setFeedback] = useState<string | null>(null);

  const selectedCustomer = useMemo(() => customers.find((c) => c.id === selectedCustomerId), [customers, selectedCustomerId]);

  const customerPriceMap = useMemo(() => {
    const map = new Map<string, number>();
    customerPrices.forEach((cp) => {
      if (cp.customerId === selectedCustomerId && cp.isActive) {
        map.set(cp.productId, cp.unitPriceSatang);
      }
    });
    return map;
  }, [customerPrices, selectedCustomerId]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q));
  }, [products, search]);

  const handlePriceChange = (productId: string, valStr: string) => {
    const num = Number(valStr);
    setEditedPrices((prev) => ({ ...prev, [productId]: num }));
  };

  const handleSaveAll = async () => {
    if (!firebaseUser || !canManage || !selectedCustomerId) return;
    try {
      let count = 0;
      for (const [productId, priceBaht] of Object.entries(editedPrices)) {
        if (Number.isFinite(priceBaht) && priceBaht >= 0) {
          const priceSatang = bahtToSatang(priceBaht);
          await upsertCustomerPrice(firebaseUser.uid, selectedCustomerId, productId, priceSatang);
          count++;
        }
      }
      await refreshAll();
      setEditedPrices({});
      setFeedback(`บันทึกราคาสำหรับลูกค้า "${selectedCustomer?.name || ''}" จำนวน ${count} รายการสำเร็จ`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการบันทึก');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold">กำหนดราคารายลูกค้า (Customer Specific Pricing)</h2>
          <p className="text-xs text-[#24262C]/65 dark:text-[#F5F3EE]/60">
            เลือกลูกค้าเพื่อกำหนดหรือปรับเปลี่ยนเรทราคาขายเฉพาะสำหรับลูกค้ารายนั้นๆ
          </p>
        </div>
        {Object.keys(editedPrices).length > 0 && canManage && (
          <button
            onClick={handleSaveAll}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#C9A45C] text-[#101014] text-xs font-semibold shadow-sm hover:opacity-90 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>บันทึกการเปลี่ยนแปลง ({Object.keys(editedPrices).length} รายการ)</span>
          </button>
        )}
      </div>

      {feedback && (
        <div className="p-3 rounded-xl bg-[#C9A45C]/10 border border-[#C9A45C]/40 text-xs text-[#24262C] dark:text-[#F5F3EE]">
          {feedback}
        </div>
      )}

      {/* Customer Selector & Search */}
      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-3 flex-1 min-w-[280px]">
          <User className="w-5 h-5 text-[#C9A45C]" />
          <div className="flex-1">
            <label className="block text-[10px] text-[#24262C]/50 dark:text-[#F5F3EE]/50 uppercase tracking-wider mb-1">
              เลือกลูกค้า
            </label>
            <select
              value={selectedCustomerId}
              onChange={(e) => {
                setSelectedCustomerId(e.target.value);
                setEditedPrices({});
              }}
              className="w-full px-3 py-2 rounded-xl border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs font-medium"
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.phone ? `(${c.phone})` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="relative flex-1 min-w-[240px] max-w-sm">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#24262C]/50 dark:text-[#F5F3EE]/50" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ค้นหารุ่นสินค้า / ชื่อสินค้า..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs"
          />
        </div>
      </div>

      {/* Product Price List for Selected Customer */}
      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-2xl overflow-hidden shadow-sm">
        <div className="p-4 border-b border-[#101014]/10 dark:border-white/10 flex items-center justify-between">
          <div className="text-xs font-semibold">
            รายการสินค้าสำหรับลูกค้า: <span className="text-[#C9A45C]">{selectedCustomer?.name || 'ไม่ระบุ'}</span>
          </div>
          <div className="text-[11px] text-[#24262C]/60 dark:text-[#F5F3EE]/60">
            แสดง {filteredProducts.length} รายการ
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#101014]/10 dark:border-white/10 bg-[#F5F3EE]/50 dark:bg-white/5 text-[#24262C]/70 dark:text-[#F5F3EE]/70">
                <th className="py-3 px-4 text-left font-semibold">รหัส (SKU)</th>
                <th className="py-3 px-4 text-left font-semibold">ชื่อสินค้า</th>
                {canViewCosts && <th className="py-3 px-4 text-right font-semibold">ต้นทุน (บาท)</th>}
                <th className="py-3 px-4 text-right font-semibold">ราคามาตรฐาน (บาท)</th>
                <th className="py-3 px-4 text-right font-semibold">ราคาเฉพาะลูกค้านี้ (บาท)</th>
                <th className="py-3 px-4 text-center font-semibold">สถานะ / สีพาสเทล</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
              {filteredProducts.map((p) => {
                const costSatang = productCosts[p.id]?.weightedAvgCostSatang || productCosts[p.id]?.purchasePriceSatang || 0;
                const costBaht = satangToBaht(costSatang);
                const currentPriceSatang = customerPriceMap.get(p.id);
                const standardWholesaleBaht = satangToBaht(p.wholesalePriceSatang || 0);

                const editedVal = editedPrices[p.id];
                const displayBaht = editedVal !== undefined ? editedVal : (currentPriceSatang !== undefined ? satangToBaht(currentPriceSatang) : standardWholesaleBaht);
                
                const isSet = currentPriceSatang !== undefined || editedVal !== undefined;
                const isBelowCost = costBaht > 0 && displayBaht > 0 && displayBaht < costBaht;

                let badgeClass = 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300';
                let badgeText = 'กำหนดราคาแล้ว';
                if (!isSet) {
                  badgeClass = 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300';
                  badgeText = 'ยังไม่ได้กำหนด';
                }
                if (isBelowCost) {
                  badgeClass = 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300';
                  badgeText = 'ต่ำกว่าทุน!';
                }
                if (editedVal !== undefined) {
                  badgeClass = 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300';
                  badgeText = 'รอ ⇾ บันทึก';
                }

                return (
                  <tr key={p.id} className="hover:bg-[#F5F3EE]/30 dark:hover:bg-white/5 transition-colors">
                    <td className="py-3 px-4 font-mono font-medium">{p.sku}</td>
                    <td className="py-3 px-4 font-medium">{p.name}</td>
                    {canViewCosts && (
                      <td className="py-3 px-4 text-right font-mono text-[#24262C]/70 dark:text-[#F5F3EE]/70">
                        {costBaht > 0 ? formatTHB(costBaht) : '—'}
                      </td>
                    )}
                    <td className="py-3 px-4 text-right font-mono">{formatTHB(standardWholesaleBaht)}</td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <input
                          type="number"
                          value={editedVal !== undefined ? editedVal : (currentPriceSatang !== undefined ? satangToBaht(currentPriceSatang) : '')}
                          placeholder={standardWholesaleBaht.toString()}
                          onChange={(e) => handlePriceChange(p.id, e.target.value)}
                          disabled={!canManage}
                          className="w-28 px-2.5 py-1.5 rounded-lg border border-[#101014]/20 dark:border-white/20 bg-transparent text-right font-mono font-semibold text-xs focus:ring-2 focus:ring-[#C9A45C]"
                        />
                      </div>
                    </td>
                    <td className="py-3 px-4 text-center">
                      <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium ${badgeClass}`}>
                        {isBelowCost && <AlertTriangle className="w-3 h-3" />}
                        {badgeText}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
