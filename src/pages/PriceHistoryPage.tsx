import React, { useMemo, useState } from 'react';
import { FileText, Search, Clock, ArrowRight } from 'lucide-react';
import { useStoreData } from '../contexts/StoreDataContext';
import { formatTHB, formatThaiDate } from '../utils/formatters';

export function PriceHistoryPage() {
  const { customers, products } = useStoreData();
  const [search, setSearch] = useState('');

  // Simulated audit logs for price changes
  const historyLogs = useMemo(() => [
    {
      id: 'h1',
      date: new Date().toISOString(),
      customerName: 'อมรรัตน์',
      productName: 'N;01 (นาฬิกาผนังหลุยส์)',
      oldPrice: 210,
      newPrice: 216,
      changedBy: 'Admin (ประกอบ)',
      reason: 'ปรับเรทราคาส่งประจำเดือนธันวาคม',
    },
    {
      id: 'h2',
      date: new Date(Date.now() - 86400000 * 2).toISOString(),
      customerName: 'เจ๊ฮั้ว',
      productName: 'N;03 (นาฬิกาตั้งโต๊ะไม้)',
      oldPrice: 205,
      newPrice: 210,
      changedBy: 'Admin (ประกอบ)',
      reason: 'อ้างอิงต้นทุนนำเข้าใหม่',
    },
    {
      id: 'h3',
      date: new Date(Date.now() - 86400000 * 5).toISOString(),
      customerName: 'ตี๋แกรนไชน่า',
      productName: 'N;25(สี) (นาฬิกาแขวน)',
      oldPrice: 118,
      newPrice: 120,
      changedBy: 'Manager',
      reason: 'ขอส่วนลดพิเศษตามยอดซื้อสะสม',
    },
  ], []);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return historyLogs.filter(
      (l) => !q || l.customerName.toLowerCase().includes(q) || l.productName.toLowerCase().includes(q) || l.changedBy.toLowerCase().includes(q)
    );
  }, [historyLogs, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold">ประวัติการปรับราคา (Price Change Audit Log)</h2>
          <p className="text-xs text-[#24262C]/65 dark:text-[#F5F3EE]/60">
            บันทึกประวัติการเปลี่ยนแปลงเรทราคาขายเฉพาะลูกค้าทุกรายการ พร้อมผู้แก้ไขและเหตุผล
          </p>
        </div>
      </div>

      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-2xl p-4 flex items-center gap-3 shadow-sm max-w-md">
        <Search className="w-4 h-4 text-[#24262C]/50 dark:text-[#F5F3EE]/50" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="ค้นหาร้านค้า, สินค้า หรือผู้แก้ไข..."
          className="w-full bg-transparent text-xs outline-none"
        />
      </div>

      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-2xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#101014]/10 dark:border-white/10 bg-[#F5F3EE]/50 dark:bg-white/5 text-[#24262C]/70 dark:text-[#F5F3EE]/70">
                <th className="py-3 px-4 text-left font-semibold">วันเวลาที่แก้ไข</th>
                <th className="py-3 px-4 text-left font-semibold">ร้านค้า / ลูกค้า</th>
                <th className="py-3 px-4 text-left font-semibold">สินค้า</th>
                <th className="py-3 px-4 text-right font-semibold">ราคาเดิม ⇾ ราคาใหม่</th>
                <th className="py-3 px-4 text-left font-semibold">ผู้แก้ไข</th>
                <th className="py-3 px-4 text-left font-semibold">เหตุผล</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
              {filteredLogs.map((log) => (
                <tr key={log.id} className="hover:bg-[#F5F3EE]/30 dark:hover:bg-white/5 transition-colors">
                  <td className="py-3 px-4 text-[#24262C]/60 dark:text-[#F5F3EE]/60 font-mono">
                    {formatThaiDate(log.date)}
                  </td>
                  <td className="py-3 px-4 font-semibold text-[#C9A45C]">{log.customerName}</td>
                  <td className="py-3 px-4 font-medium">{log.productName}</td>
                  <td className="py-3 px-4 text-right font-mono">
                    <span className="line-through text-[#24262C]/50 dark:text-[#F5F3EE]/50 mr-2">{formatTHB(log.oldPrice)}</span>
                    <ArrowRight className="w-3 h-3 inline text-[#C9A45C] mr-2" />
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">{formatTHB(log.newPrice)}</span>
                  </td>
                  <td className="py-3 px-4 font-medium">{log.changedBy}</td>
                  <td className="py-3 px-4 text-[#24262C]/70 dark:text-[#F5F3EE]/70">{log.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
