import React, { useMemo, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip } from 'recharts';
import { useStoreData } from '../contexts/StoreDataContext';
import { useAuth } from '../contexts/AuthContext';
import { saveCustomer, saveSupplier } from '../services/customerService';
import type { Customer, CustomerGroup } from '../types/domain';
import { formatTHB, formatThaiDate, satangToBaht } from '../utils/formatters';

interface CustomersPageProps {
  mode: 'customers' | 'suppliers';
}

export function CustomersPage({ mode }: CustomersPageProps) {
  const { customers, suppliers, sales, customerPrices, products, settings, refreshAll } = useStoreData();
  const { firebaseUser, canSell, canManageInventory } = useAuth();

  const [search, setSearch] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  // Customer / Supplier form
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [lineId, setLineId] = useState('');
  const [address, setAddress] = useState('');
  const [taxId, setTaxId] = useState('');
  const [group, setGroup] = useState<CustomerGroup>('wholesale');
  const [creditLimitBaht, setCreditLimitBaht] = useState('50000');
  const [creditTermDays, setCreditTermDays] = useState('30');
  const [busy, setBusy] = useState(false);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter(
      (c) =>
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        (c.phone || '').includes(q)
    );
  }, [customers, search]);

  const filteredSuppliers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers.filter(
      (s) => !q || s.name.toLowerCase().includes(q) || s.code.toLowerCase().includes(q)
    );
  }, [suppliers, search]);

  const profileSales = useMemo(() => {
    if (!selectedCustomer) return [];
    return sales.filter((s) => s.customerId === selectedCustomer.id && s.status !== 'cancelled');
  }, [selectedCustomer, sales]);

  const profileMonthlyChart = useMemo(() => {
    const map = new Map<string, number>();
    profileSales.forEach((s) => {
      map.set(s.monthKey, (map.get(s.monthKey) || 0) + satangToBaht(s.grandTotalSatang));
    });
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([monthKey, total]) => ({ month: monthKey, total }));
  }, [profileSales]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setBusy(true);
    try {
      if (mode === 'customers') {
        await saveCustomer(firebaseUser.uid, {
          code: code || `CUST-${Date.now().toString().slice(-5)}`,
          name,
          phone,
          lineId,
          address,
          taxId,
          customerGroup: group,
          creditLimitBaht: Number(creditLimitBaht || 0),
          creditTermDays: Number(creditTermDays || 30),
        });
      } else {
        await saveSupplier(firebaseUser.uid, {
          code: code || `SUP-${Date.now().toString().slice(-5)}`,
          name,
          phone,
          address,
          taxId,
          creditTermDays: Number(creditTermDays || 30),
        });
      }
      setModalOpen(false);
      setCode('');
      setName('');
      setPhone('');
      await refreshAll();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#24262C]/50 dark:text-[#F5F3EE]/50" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={mode === 'customers' ? 'ค้นหาชื่อลูกค้า ร้านค้า หรือเบอร์โทร...' : 'ค้นหาชื่อผู้จำหน่าย...'}
            className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E] text-xs"
          />
        </div>
        {(mode === 'customers' ? canSell : canManageInventory) && (
          <button
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-medium cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{mode === 'customers' ? 'เพิ่มลูกค้าใหม่' : 'เพิ่มผู้จำหน่าย'}</span>
          </button>
        )}
      </div>

      {mode === 'customers' ? (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
          <div className="xl:col-span-2 bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#101014]/10 dark:border-white/10 text-left text-[#24262C]/60 dark:text-[#F5F3EE]/60">
                  <th className="py-2.5 pr-3 font-medium">รหัส</th>
                  <th className="py-2.5 pr-3 font-medium">ชื่อลูกค้า / ร้านค้า</th>
                  <th className="py-2.5 pr-3 font-medium">กลุ่ม</th>
                  <th className="py-2.5 pr-3 font-medium text-right">ยอดซื้อสะสม</th>
                  <th className="py-2.5 font-medium text-right">ยอดค้างชำระ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
                {filteredCustomers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-[#24262C]/55 dark:text-[#F5F3EE]/55">
                      ยังไม่มีรายชื่อลูกค้า
                    </td>
                  </tr>
                ) : (
                  filteredCustomers.map((c) => (
                    <tr
                      key={c.id}
                      onClick={() => setSelectedCustomer(c)}
                      className={`cursor-pointer hover:bg-[#101014]/[0.03] dark:hover:bg-white/[0.03] ${
                        selectedCustomer?.id === c.id ? 'bg-[#C9A45C]/10' : ''
                      }`}
                    >
                      <td className="py-2.5 pr-3 font-mono">{c.code}</td>
                      <td className="py-2.5 pr-3 font-medium">{c.name}</td>
                      <td className="py-2.5 pr-3">{c.customerGroup}</td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums">{formatTHB(c.totalPurchasedSatang)}</td>
                      <td className={`py-2.5 text-right font-mono tabular-nums ${c.outstandingBalanceSatang > 0 ? 'text-[#DC2626]' : ''}`}>
                        {formatTHB(c.outstandingBalanceSatang)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Customer Profile Side Panel */}
          <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 space-y-4">
            {!selectedCustomer ? (
              <p className="text-xs text-center py-12 text-[#24262C]/55 dark:text-[#F5F3EE]/55">
                คลิกที่รายชื่อลูกค้าเพื่อดูโปรไฟล์ ประวัติซื้อ และราคาขายเฉพาะราย
              </p>
            ) : (
              <>
                <div>
                  <div className="text-[11px] font-mono text-[#C9A45C]">{selectedCustomer.code} · {selectedCustomer.customerGroup}</div>
                  <h3 className="font-display text-2xl font-semibold mt-0.5">{selectedCustomer.name}</h3>
                  <p className="text-xs text-[#24262C]/65 dark:text-[#F5F3EE]/60 mt-1">
                    โทร: {selectedCustomer.phone || '—'} · LINE: {selectedCustomer.lineId || '—'}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#101014]/10 dark:border-white/10 text-xs">
                  <div>
                    <div className="text-[#24262C]/60 dark:text-[#F5F3EE]/60">ยอดซื้อสะสม</div>
                    <div className="font-mono font-semibold text-sm">{formatTHB(selectedCustomer.totalPurchasedSatang)}</div>
                  </div>
                  <div>
                    <div className="text-[#24262C]/60 dark:text-[#F5F3EE]/60">ยอดค้างชำระ</div>
                    <div className="font-mono font-semibold text-sm text-[#DC2626]">{formatTHB(selectedCustomer.outstandingBalanceSatang)}</div>
                  </div>
                </div>

                {profileMonthlyChart.length > 0 && (
                  <div className="h-40 pt-2">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={profileMonthlyChart}>
                        <XAxis dataKey="month" tick={{ fontSize: 10 }} />
                        <YAxis tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Bar dataKey="total" name="ยอดซื้อ (฿)" fill="#C9A45C" radius={[3, 3, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}

                <div className="pt-2 border-t border-[#101014]/10 dark:border-white/10 space-y-1.5">
                  <div className="text-xs font-semibold">ราคาเฉพาะลูกค้า</div>
                  <div className="max-h-32 overflow-y-auto space-y-1 text-xs">
                    {customerPrices
                      .filter((cp) => cp.customerId === selectedCustomer.id && cp.isActive)
                      .map((cp) => {
                        const prod = products.find((p) => p.id === cp.productId);
                        return (
                          <div key={cp.id} className="flex justify-between">
                            <span>{prod?.name || cp.productId}</span>
                            <span className="font-mono tabular-nums">{formatTHB(cp.unitPriceSatang)}</span>
                          </div>
                        );
                      })}
                  </div>
                </div>

                <div className="pt-2 border-t border-[#101014]/10 dark:border-white/10 space-y-1.5">
                  <div className="text-xs font-semibold">ประวัติการซื้อ ({profileSales.length})</div>
                  <div className="max-h-40 overflow-y-auto space-y-1.5 text-xs">
                    {profileSales.slice(0, 10).map((s) => (
                      <div key={s.id} className="flex justify-between">
                        <span>{s.documentNumber} · {formatThaiDate(s.dateKey, settings.yearFormat)}</span>
                        <span className="font-mono tabular-nums">{formatTHB(s.grandTotalSatang)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#101014]/10 dark:border-white/10 text-left text-[#24262C]/60 dark:text-[#F5F3EE]/60">
                <th className="py-2.5 pr-3 font-medium">รหัส</th>
                <th className="py-2.5 pr-3 font-medium">ชื่อผู้จำหน่าย</th>
                <th className="py-2.5 pr-3 font-medium">โทรศัพท์</th>
                <th className="py-2.5 pr-3 font-medium text-right">เครดิต (วัน)</th>
                <th className="py-2.5 font-medium text-right">ยอดเจ้าหนี้คงค้าง</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
              {filteredSuppliers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-[#24262C]/55 dark:text-[#F5F3EE]/55">
                    ยังไม่มีรายชื่อผู้จำหน่าย
                  </td>
                </tr>
              ) : (
                filteredSuppliers.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2.5 pr-3 font-mono">{s.code}</td>
                    <td className="py-2.5 pr-3 font-medium">{s.name}</td>
                    <td className="py-2.5 pr-3">{s.phone || '—'}</td>
                    <td className="py-2.5 pr-3 text-right font-mono">{s.creditTermDays || 30}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{formatTHB(s.payableBalanceSatang)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <form
            onSubmit={handleCreate}
            className="w-full max-w-lg bg-white dark:bg-[#18191E] border border-[#101014]/15 dark:border-white/15 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">{mode === 'customers' ? 'เพิ่มลูกค้าใหม่' : 'เพิ่มผู้จำหน่ายใหม่'}</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="รหัส (สร้างอัตโนมัติได้)" className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono" />
              <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="ชื่อลูกค้า / ร้านค้า" className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent" />
              <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="เบอร์โทรศัพท์" className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent" />
              <input value={taxId} onChange={(e) => setTaxId(e.target.value)} placeholder="เลขประจำตัวผู้เสียภาษี" className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono" />
              {mode === 'customers' && (
                <>
                  <select value={group} onChange={(e) => setGroup(e.target.value as CustomerGroup)} className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E]">
                    <option value="wholesale">ลูกค้าขายส่ง</option>
                    <option value="dealer">ตัวแทนจำหน่าย</option>
                    <option value="retail">ลูกค้าขายปลีก</option>
                    <option value="walkin">ลูกค้าหน้าร้าน</option>
                    <option value="online">ลูกค้าออนไลน์</option>
                    <option value="vip">ลูกค้า VIP</option>
                  </select>
                  <input type="number" value={creditLimitBaht} onChange={(e) => setCreditLimitBaht(e.target.value)} placeholder="วงเงินเครดิต (฿)" className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono" />
                </>
              )}
              <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="ที่อยู่" className="sm:col-span-2 px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 text-xs cursor-pointer">ยกเลิก</button>
              <button type="submit" disabled={busy} className="px-5 py-2 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-semibold cursor-pointer">บันทึก</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
