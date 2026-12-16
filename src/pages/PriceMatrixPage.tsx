import React, { useMemo, useState } from 'react';
import { Copy, Download, Search, AlertTriangle } from 'lucide-react';
import { useStoreData } from '../contexts/StoreDataContext';
import { useAuth } from '../contexts/AuthContext';
import { copyCustomerPrices, upsertCustomerPrice } from '../services/customerService';
import { exportPriceMatrixExcel } from '../services/excelImportService';
import { bahtToSatang, formatNumber, formatTHB, satangToBaht } from '../utils/formatters';

export function PriceMatrixPage() {
  const { products, customers, customerPrices, productCosts, refreshAll } = useStoreData();
  const { firebaseUser, canManage, canViewCosts } = useAuth();

  const [search, setSearch] = useState('');
  const [editingCell, setEditingCell] = useState<{ customerId: string; productId: string } | null>(null);
  const [cellValue, setCellValue] = useState('');
  const [copyFromId, setCopyFromId] = useState('');
  const [copyToId, setCopyToId] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const priceLookup = useMemo(() => {
    const map = new Map<string, number>();
    customerPrices.forEach((cp) => {
      if (cp.isActive) {
        map.set(`${cp.customerId}__${cp.productId}`, cp.unitPriceSatang);
      }
    });
    return map;
  }, [customerPrices]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q));
  }, [products, search]);

  const handleSaveCell = async (customerId: string, productId: string) => {
    if (!firebaseUser || !canManage) return;
    const val = Number(cellValue);
    if (!Number.isFinite(val) || val <= 0) {
      setEditingCell(null);
      return;
    }
    try {
      await upsertCustomerPrice(firebaseUser.uid, customerId, productId, val);
      setEditingCell(null);
      await refreshAll();
      setFeedback('บันทึกราคาเฉพาะลูกค้าและประวัติการปรับราคาแล้ว (ไม่กระทบยอดขายย้อนหลัง)');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'บันทึกราคาไม่สำเร็จ');
    }
  };

  const handleCopyPrices = async () => {
    if (!firebaseUser || !copyFromId || !copyToId || copyFromId === copyToId) return;
    const count = await copyCustomerPrices(firebaseUser.uid, copyFromId, copyToId, customerPrices);
    await refreshAll();
    setFeedback(`คัดลอกราคาขายจำนวน ${count} รายการสำเร็จ`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold">ตารางราคาขายเฉพาะลูกค้า (Customer Price Matrix)</h2>
          <p className="text-xs text-[#24262C]/65 dark:text-[#F5F3EE]/60">
            อ้างอิงโครงสร้างชีต ราคาส่งลูกค้า · คลิกที่ช่องราคาเพื่อปรับราคาเฉพาะเจ้า (เฉพาะผู้จัดการ/ผู้ดูแล)
          </p>
        </div>
        <button
          onClick={() => exportPriceMatrixExcel(products, customers, customerPrices)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#101014]/20 dark:border-white/20 text-xs font-medium cursor-pointer"
        >
          <Download className="w-4 h-4 text-[#C9A45C]" />
          <span>Export Excel ราคาส่งลูกค้า</span>
        </button>
      </div>

      {/* Controls */}
      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#24262C]/50 dark:text-[#F5F3EE]/50" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="กรองชื่อสินค้า / รุ่น..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs"
          />
        </div>

        {canManage && customers.length >= 2 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={copyFromId}
              onChange={(e) => setCopyFromId(e.target.value)}
              className="px-2.5 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E]"
            >
              <option value="">คัดลอกราคาจากลูกค้า...</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <span>ไปที่</span>
            <select
              value={copyToId}
              onChange={(e) => setCopyToId(e.target.value)}
              className="px-2.5 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E]"
            >
              <option value="">ลูกค้าปลายทาง...</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <button
              onClick={handleCopyPrices}
              disabled={!copyFromId || !copyToId}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] font-medium cursor-pointer disabled:opacity-45"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>คัดลอกราคา</span>
            </button>
          </div>
        )}
      </div>

      {feedback && (
        <div className="p-3 rounded-xl bg-white dark:bg-[#18191E] border border-[#C9A45C]/50 text-xs">
          {feedback}
        </div>
      )}

      {/* Matrix Spreadsheet */}
      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl overflow-x-auto">
        {filteredProducts.length === 0 || customers.length === 0 ? (
          <div className="p-12 text-center text-sm text-[#24262C]/60 dark:text-[#F5F3EE]/60">
            ต้องมีข้อมูลสินค้าและลูกค้าในระบบก่อนจึงจะแสดงตาราง Matrix ได้ (สามารถนำเข้าจากชีต ราคาส่งลูกค้า ในหน้า Import Excel)
          </div>
        ) : (
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#101014]/15 dark:border-white/15 bg-[#F5F3EE] dark:bg-white/5">
                <th className="py-3 px-4 text-left font-semibold sticky left-0 bg-[#F5F3EE] dark:bg-[#1E2028] z-10 min-w-[180px]">
                  รุ่นสินค้า
                </th>
                {canViewCosts && (
                  <th className="py-3 px-3 text-right font-semibold text-[#C9A45C] min-w-[95px]">
                    ต้นทุน
                  </th>
                )}
                {customers.map((c) => (
                  <th key={c.id} className="py-3 px-3 text-right font-semibold min-w-[115px] whitespace-nowrap">
                    {c.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#101014]/10 dark:divide-white/10">
              {filteredProducts.map((p) => {
                const costSatang = canViewCosts
                  ? productCosts[p.id]?.weightedAvgCostSatang || productCosts[p.id]?.purchasePriceSatang || 0
                  : 0;
                return (
                  <tr key={p.id} className="hover:bg-[#101014]/[0.02] dark:hover:bg-white/[0.02]">
                    <td className="py-2.5 px-4 font-medium sticky left-0 bg-white dark:bg-[#18191E] z-10 border-r border-[#101014]/10 dark:border-white/10">
                      <div>{p.name}</div>
                      <div className="text-[10px] text-[#24262C]/55 dark:text-[#F5F3EE]/55">{p.unit}</div>
                    </td>
                    {canViewCosts && (
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#C9A45C]">
                        {costSatang > 0 ? formatTHB(costSatang) : '—'}
                      </td>
                    )}
                    {customers.map((c) => {
                      const satang = priceLookup.get(`${c.id}__${p.id}`);
                      const isEditing =
                        editingCell?.customerId === c.id && editingCell?.productId === p.id;
                      const belowCost = canViewCosts && costSatang > 0 && satang !== undefined && satang < costSatang;
                      const marginSatang = canViewCosts && costSatang > 0 && satang !== undefined ? satang - costSatang : null;

                      return (
                        <td
                          key={c.id}
                          onClick={() => {
                            if (!canManage) return;
                            setEditingCell({ customerId: c.id, productId: p.id });
                            setCellValue(satang ? String(satangToBaht(satang)) : '');
                          }}
                          className={`py-2 px-3 text-right font-mono tabular-nums ${
                            canManage ? 'cursor-pointer hover:bg-[#C9A45C]/10' : ''
                          } ${belowCost ? 'bg-[#DC2626]/10 text-[#DC2626]' : ''}`}
                        >
                          {isEditing ? (
                            <input
                              autoFocus
                              type="number"
                              step="0.01"
                              value={cellValue}
                              onChange={(e) => setCellValue(e.target.value)}
                              onBlur={() => void handleSaveCell(c.id, p.id)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void handleSaveCell(c.id, p.id);
                                if (e.key === 'Escape') setEditingCell(null);
                              }}
                              className="w-24 px-2 py-1 rounded border border-[#C9A45C] bg-white dark:bg-[#101014] text-right font-mono text-xs"
                            />
                          ) : (
                            <div>
                              <div className="flex items-center justify-end gap-1">
                                {belowCost && <AlertTriangle className="w-3 h-3 text-[#DC2626]" />}
                                <span>{satang !== undefined ? formatTHB(satang) : '—'}</span>
                              </div>
                              {marginSatang !== null && (
                                <div className="text-[10px] text-[#16866D]">
                                  +{formatNumber(Math.round(satangToBaht(marginSatang)))}
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
