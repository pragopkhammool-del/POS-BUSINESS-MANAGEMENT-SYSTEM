import React, { useMemo, useState } from 'react';
import { Search, Watch, Save, AlertTriangle } from 'lucide-react';
import { useStoreData } from '../contexts/StoreDataContext';
import { useAuth } from '../contexts/AuthContext';
import { upsertCustomerPrice } from '../services/customerService';
import { formatTHB, satangToBaht, bahtToSatang } from '../utils/formatters';

export function ProductPricingPage() {
  const { products, customers, customerPrices, productCosts, refreshAll } = useStoreData();
  const { firebaseUser, canManage, canViewCosts } = useAuth();

  const [selectedProductId, setSelectedProductId] = useState<string>(products[0]?.id || '');
  const [search, setSearch] = useState('');
  const [editedPrices, setEditedPrices] = useState<Record<string, number>>({});
  const [feedback, setFeedback] = useState<string | null>(null);

  const selectedProduct = useMemo(() => products.find((p) => p.id === selectedProductId), [products, selectedProductId]);
  const productCostSatang = useMemo(() => {
    const pc = productCosts[selectedProductId];
    return pc ? (pc.weightedAvgCostSatang || pc.purchasePriceSatang || 0) : 0;
  }, [productCosts, selectedProductId]);
  const productCostBaht = satangToBaht(productCostSatang);

  const customerPriceMap = useMemo(() => {
    const map = new Map<string, number>();
    customerPrices.forEach((cp) => {
      if (cp.productId === selectedProductId && cp.isActive) {
        map.set(cp.customerId, cp.unitPriceSatang);
      }
    });
    return map;
  }, [customerPrices, selectedProductId]);

  const handlePriceChange = (customerId: string, valStr: string) => {
    const num = Number(valStr);
    setEditedPrices((prev) => ({ ...prev, [customerId]: num }));
  };

  const handleSaveAll = async () => {
    if (!firebaseUser || !canManage || !selectedProductId) return;
    try {
      let count = 0;
      for (const [customerId, priceBaht] of Object.entries(editedPrices)) {
        if (Number.isFinite(priceBaht) && priceBaht >= 0) {
          const priceSatang = bahtToSatang(priceBaht);
          await upsertCustomerPrice(firebaseUser.uid, customerId, selectedProductId, priceSatang);
          count++;
        }
      }
      await refreshAll();
      setEditedPrices({});
      setFeedback(`บันทึกราคาสำหรับสินค้า "${selectedProduct?.name || ''}" กับลูกค้า ${count} รายสำเร็จ`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการบันทึก');
    }
  };

  const standardWholesaleBaht = satangToBaht(selectedProduct?.wholesalePriceSatang || 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold">กำหนดราคารายสินค้า (Product-Centric Pricing)</h2>
          <p className="text-xs text-[#24262C]/65 dark:text-[#F5F3EE]/60">
            เลือกสินค้า 1 รายการเพื่อดูและกำหนดเรทราคาขายให้ลูกค้ารายต่างๆ ทุกคนได้ทันที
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

      {/* Product Selector & Search */}
      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-3 flex-1 min-w-[300px]">
          <Watch className="w-5 h-5 text-[#C9A45C]" />
          <div className="flex-1">
            <label className="block text-[10px] text-[#24262C]/50 dark:text-[#F5F3EE]/50 uppercase tracking-wider mb-1">
              เลือกสินค้า
            </label>
            <select
              value={selectedProductId}
              onChange={(e) => {
                setSelectedProductId(e.target.value);
                setEditedPrices({});
              }}
              className="w-full px-3 py-2 rounded-xl border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs font-medium"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  [{p.sku}] {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {selectedProduct && (
          <div className="flex items-center gap-6 text-xs px-4 py-2 bg-[#F5F3EE] dark:bg-white/5 rounded-xl border border-[#101014]/10 dark:border-white/10">
            {canViewCosts && (
              <div>
                <span className="text-[#24262C]/60 dark:text-[#F5F3EE]/60 block text-[10px]">ต้นทุน</span>
                <span className="font-mono font-bold text-[#C9A45C]">{productCostBaht > 0 ? formatTHB(productCostBaht) : '—'}</span>
              </div>
            )}
            <div>
              <span className="text-[#24262C]/60 dark:text-[#F5F3EE]/60 block text-[10px]">ราคามาตรฐาน</span>
              <span className="font-mono font-bold">{formatTHB(standardWholesaleBaht)}</span>
            </div>
          </div>
        )}
      </div>

      {/* Customers List for Selected Product */}
      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-2xl overflow-hidden shadow-sm">
        <div className="p-4 border-b border-[#101014]/10 dark:border-white/10 flex items-center justify-between">
          <div className="text-xs font-semibold">
            เรทราคาสำหรับสินค้า: <span className="text-[#C9A45C]">{selectedProduct?.sku} - {selectedProduct?.name}</span>
          </div>
          <div className="text-[11px] text-[#24262C]/60 dark:text-[#F5F3EE]/60">
            ลูกค้ารวม {customers.length} ร้าน
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#101014]/10 dark:border-white/10 bg-[#F5F3EE]/50 dark:bg-white/5 text-[#24262C]/70 dark:text-[#F5F3EE]/70">
                <th className="py-3 px-4 text-left font-semibold">ชื่อร้านค้า / ลูกค้า</th>
                <th className="py-3 px-4 text-left font-semibold">เบอร์โทรศัพท์</th>
                <th className="py-3 px-4 text-right font-semibold">ราคาขายเฉพาะ (บาท)</th>
                <th className="py-3 px-4 text-center font-semibold">สถานะราคา</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
              {customers.map((c) => {
                const currentPriceSatang = customerPriceMap.get(c.id);
                const editedVal = editedPrices[c.id];
                const displayBaht = editedVal !== undefined ? editedVal : (currentPriceSatang !== undefined ? satangToBaht(currentPriceSatang) : standardWholesaleBaht);
                
                const isSet = currentPriceSatang !== undefined || editedVal !== undefined;
                const isBelowCost = productCostBaht > 0 && displayBaht > 0 && displayBaht < productCostBaht;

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
                  <tr key={c.id} className="hover:bg-[#F5F3EE]/30 dark:hover:bg-white/5 transition-colors">
                    <td className="py-3 px-4 font-medium">{c.name}</td>
                    <td className="py-3 px-4 text-[#24262C]/60 dark:text-[#F5F3EE]/60">{c.phone || '-'}</td>
                    <td className="py-3 px-4 text-right">
                      <input
                        type="number"
                        value={editedVal !== undefined ? editedVal : (currentPriceSatang !== undefined ? satangToBaht(currentPriceSatang) : '')}
                        placeholder={standardWholesaleBaht.toString()}
                        onChange={(e) => handlePriceChange(c.id, e.target.value)}
                        disabled={!canManage}
                        className="w-32 px-2.5 py-1.5 rounded-lg border border-[#101014]/20 dark:border-white/20 bg-transparent text-right font-mono font-semibold text-xs focus:ring-2 focus:ring-[#C9A45C]"
                      />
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
