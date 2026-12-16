import React, { useMemo, useState } from 'react';
import { TrendingUp, Search, BarChart3 } from 'lucide-react';
import { useStoreData } from '../contexts/StoreDataContext';
import { formatTHB, satangToBaht } from '../utils/formatters';

export function PriceComparisonPage() {
  const { products, customers, customerPrices } = useStoreData();
  const [selectedProductId, setSelectedProductId] = useState<string>(products[0]?.id || '');

  const selectedProduct = useMemo(() => products.find((p) => p.id === selectedProductId), [products, selectedProductId]);

  const customerPriceMap = useMemo(() => {
    const map = new Map<string, number>();
    customerPrices.forEach((cp) => {
      if (cp.productId === selectedProductId && cp.isActive) {
        map.set(cp.customerId, cp.unitPriceSatang);
      }
    });
    return map;
  }, [customerPrices, selectedProductId]);

  const rankedCustomers = useMemo(() => {
    const standardBaht = satangToBaht(selectedProduct?.wholesalePriceSatang || 0);
    return customers.map((c) => {
      const priceSatang = customerPriceMap.get(c.id);
      const price = priceSatang !== undefined ? satangToBaht(priceSatang) : standardBaht;
      return { ...c, price };
    }).sort((a, b) => b.price - a.price);
  }, [customers, customerPriceMap, selectedProduct]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold">รายงานเปรียบเทียบราคา (Price Comparison Report)</h2>
          <p className="text-xs text-[#24262C]/65 dark:text-[#F5F3EE]/60">
            เปรียบเทียบเรทราคาขายสินค้าแต่ละรายการระหว่างลูกค้าทุกร้านค้าในรูปแบบกราฟและตาราง
          </p>
        </div>
      </div>

      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-2xl p-4 flex items-center gap-4 shadow-sm">
        <label className="text-xs font-semibold whitespace-nowrap">เลือกสินค้าที่ต้องการเปรียบเทียบ:</label>
        <select
          value={selectedProductId}
          onChange={(e) => setSelectedProductId(e.target.value)}
          className="flex-1 max-w-md px-3 py-2 rounded-xl border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs font-medium"
        >
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              [{p.sku}] {p.name}
            </option>
          ))}
        </select>
      </div>

      {/* Comparison Chart / Bars */}
      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-2xl p-6 shadow-sm space-y-6">
        <h3 className="font-semibold text-sm">การกระจายตัวของราคาขายต่อร้านค้า (สูงสุดไปต่ำสุด)</h3>

        <div className="space-y-3 max-h-[400px] overflow-y-auto pr-2">
          {rankedCustomers.map((c) => {
            const maxPrice = Math.max(...rankedCustomers.map((rc) => rc.price), 1);
            const pct = Math.round((c.price / maxPrice) * 100);
            return (
              <div key={c.id} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium">{c.name}</span>
                  <span className="font-mono font-bold text-[#C9A45C]">{formatTHB(c.price)}</span>
                </div>
                <div className="w-full bg-[#F5F3EE] dark:bg-white/5 rounded-full h-2.5 overflow-hidden">
                  <div
                    className="bg-[#C9A45C] h-full rounded-full transition-all duration-500"
                    style={{ width: `${Math.max(pct, 5)}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
