import React, { useEffect, useState } from 'react';
import { ShieldCheck, Download, RefreshCw, Database, ExternalLink } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useStoreData } from '../contexts/StoreDataContext';
import { auth, firebaseProjectInfo } from '../lib/firebase';
import {
  listAuditLogs,
  listUsers,
  rebuildSummariesFromSource,
  saveStoreSettings,
  updateUserRoleOrStatus,
} from '../services/systemService';
import { exportFullBackupJson } from '../services/excelImportService';
import type { AppUser, UserRole } from '../types/domain';

export function SettingsPage() {
  const { firebaseUser, isAdmin, connection, refreshConnection } = useAuth();
  const { settings, products, customers, sales, financialTransactions, refreshAll } = useStoreData();

  const [shopName, setShopName] = useState(settings.shopName);
  const [phone, setPhone] = useState(settings.phone || '');
  const [taxId, setTaxId] = useState(settings.taxId || '');
  const [address, setAddress] = useState(settings.address || '');
  const [bankInfo, setBankInfo] = useState(settings.bankInfo || '');
  const [yearFormat, setYearFormat] = useState<'BE' | 'CE'>(settings.yearFormat || 'BE');

  const [users, setUsers] = useState<AppUser[]>([]);
  const [auditLogs, setAuditLogs] = useState<Record<string, unknown>[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [rebuilding, setRebuilding] = useState(false);

  useEffect(() => {
    setShopName(settings.shopName);
    setPhone(settings.phone || '');
    setTaxId(settings.taxId || '');
    setAddress(settings.address || '');
    setBankInfo(settings.bankInfo || '');
    setYearFormat(settings.yearFormat || 'BE');
  }, [settings]);

  useEffect(() => {
    if (isAdmin) {
      if (auth.currentUser) {
        void listUsers().then(setUsers).catch(() => {});
      }
      void listAuditLogs().then(setAuditLogs).catch(() => {});
    }
  }, [isAdmin]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !isAdmin) return;
    await saveStoreSettings(firebaseUser.uid, {
      storeId: settings.storeId,
      shopName,
      phone,
      taxId,
      address,
      bankInfo,
      currency: 'THB',
      yearFormat,
      vatEnabled: settings.vatEnabled,
      vatRatePercent: settings.vatRatePercent,
      defaultWarehouseId: settings.defaultWarehouseId,
    });
    await refreshAll();
    setMsg('บันทึกการตั้งค่าร้านค้าเรียบร้อย');
  };

  const handleRebuildSummaries = async () => {
    setRebuilding(true);
    setMsg(null);
    try {
      const res = await rebuildSummariesFromSource(sales, financialTransactions);
      await refreshAll();
      setMsg(`กระทบยอดและสร้าง Summary ใหม่สำเร็จ (รายวัน ${res.dailyCount} · รายเดือน ${res.monthlyCount} · รายปี ${res.yearlyCount})`);
    } finally {
      setRebuilding(false);
    }
  };

  return (
    <div className="space-y-6">
      {msg && (
        <div className="p-3.5 rounded-xl bg-white dark:bg-[#18191E] border border-[#16866D]/50 text-xs text-[#16866D]">
          {msg}
        </div>
      )}

      {/* Firebase Connection Status (Real Server Probe) */}
      <section className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Database className="w-5 h-5 text-[#C9A45C]" />
            <h3 className="text-base font-semibold">สถานะการเชื่อมต่อ Firebase จริง (Connection Status)</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={`https://console.firebase.google.com/project/${firebaseProjectInfo.projectId}/firestore/databases/${firebaseProjectInfo.databaseId}/data`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-medium hover:opacity-90"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>เปิดฐานข้อมูล Firestore Console</span>
            </a>
            <button
              onClick={() => void refreshConnection()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#101014]/15 dark:border-white/15 text-xs cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>ทดสอบเชื่อมต่อ</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div className="p-3 rounded-lg bg-[#F5F3EE] dark:bg-white/5">
            <div className="text-[#24262C]/60 dark:text-[#F5F3EE]/60">Firebase Project ID</div>
            <div className="font-mono font-medium mt-0.5">{firebaseProjectInfo.projectId}</div>
          </div>
          <div className="p-3 rounded-lg bg-[#F5F3EE] dark:bg-white/5">
            <div className="text-[#24262C]/60 dark:text-[#F5F3EE]/60">Firestore Database ID</div>
            <div className="font-mono font-medium mt-0.5 truncate">{firebaseProjectInfo.databaseId}</div>
          </div>
          <div className="p-3 rounded-lg bg-[#F5F3EE] dark:bg-white/5">
            <div className="text-[#24262C]/60 dark:text-[#F5F3EE]/60">Firestore Server Round-Trip</div>
            <div className={`font-semibold mt-0.5 ${connection?.firestoreReachable ? 'text-[#16866D]' : 'text-[#DC2626]'}`}>
              {connection?.firestoreReachable ? 'Connected (Live)' : connection?.error || 'Disconnected'}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[#F5F3EE] dark:bg-white/5">
            <div className="text-[#24262C]/60 dark:text-[#F5F3EE]/60">โหมดการเข้าใช้งาน</div>
            <div className="font-medium mt-0.5 truncate text-[#16866D]">
              เปิดใช้งานทันที (ไม่ต้องล็อกอิน)
            </div>
          </div>
        </div>
      </section>

      {/* Store Profile Form */}
      <form
        onSubmit={handleSaveSettings}
        className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-6 space-y-4"
      >
        <h3 className="text-base font-semibold">ข้อมูลกิจการและรูปแบบเอกสาร</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block mb-1 font-medium">ชื่อร้านค้า / บริษัท</label>
            <input value={shopName} onChange={(e) => setShopName(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent" />
          </div>
          <div>
            <label className="block mb-1 font-medium">เบอร์โทรศัพท์</label>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent" />
          </div>
          <div>
            <label className="block mb-1 font-medium">เลขประจำตัวผู้เสียภาษี</label>
            <input value={taxId} onChange={(e) => setTaxId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono" />
          </div>
          <div>
            <label className="block mb-1 font-medium">รูปแบบปีแสดงผล</label>
            <select value={yearFormat} onChange={(e) => setYearFormat(e.target.value as 'BE' | 'CE')} className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E]">
              <option value="BE">ปี พ.ศ. (2569)</option>
              <option value="CE">ปี ค.ศ. (2026)</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block mb-1 font-medium">ที่อยู่บนหัวบิล</label>
            <input value={address} onChange={(e) => setAddress(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent" />
          </div>
          <div className="sm:col-span-2">
            <label className="block mb-1 font-medium">ข้อมูลบัญชีธนาคารสำหรับโอนชำระ</label>
            <input value={bankInfo} onChange={(e) => setBankInfo(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent" />
          </div>
        </div>
        {isAdmin && (
          <button type="submit" className="px-5 py-2.5 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-semibold cursor-pointer">
            บันทึกการตั้งค่า
          </button>
        )}
      </form>

      {/* Backup & Summary Reconciliation */}
      <section className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold">สำรองข้อมูลและกระทบยอด Summary</h3>
          <p className="text-xs text-[#24262C]/65 dark:text-[#F5F3EE]/60">
            ส่งออก JSON Snapshot หรือคำนวณ Summary Collections ใหม่จากเอกสารขายและการเงินต้นทาง
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() =>
              exportFullBackupJson({
                exportedAt: new Date().toISOString(),
                projectId: firebaseProjectInfo.projectId,
                products,
                customers,
                sales,
                financialTransactions,
              })
            }
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#101014]/20 dark:border-white/20 text-xs font-medium cursor-pointer"
          >
            <Download className="w-4 h-4 text-[#C9A45C]" />
            <span>Export JSON Backup</span>
          </button>
          {isAdmin && (
            <button
              onClick={handleRebuildSummaries}
              disabled={rebuilding}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-medium cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${rebuilding ? 'animate-spin' : ''}`} />
              <span>Rebuild Summaries</span>
            </button>
          )}
        </div>
      </section>

      {/* User Management & RBAC */}
      {isAdmin && users.length > 0 && (
        <section className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-6 space-y-4 overflow-x-auto">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#C9A45C]" />
            <h3 className="text-base font-semibold">จัดการผู้ใช้งานและสิทธิ์ RBAC ({users.length})</h3>
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#101014]/10 dark:border-white/10 text-left">
                <th className="py-2 pr-3">ชื่อผู้ใช้</th>
                <th className="py-2 pr-3">อีเมล</th>
                <th className="py-2 pr-3">บทบาท (Role)</th>
                <th className="py-2 text-right">สถานะ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
              {users.map((u) => (
                <tr key={u.uid}>
                  <td className="py-2.5 pr-3 font-medium">{u.displayName}</td>
                  <td className="py-2.5 pr-3 font-mono">{u.email}</td>
                  <td className="py-2.5 pr-3">
                    <select
                      value={u.role}
                      disabled={u.uid === firebaseUser?.uid}
                      onChange={async (e) => {
                        if (!firebaseUser) return;
                        await updateUserRoleOrStatus(firebaseUser.uid, u.uid, {
                          role: e.target.value as UserRole,
                        });
                        setUsers(await listUsers());
                      }}
                      className="px-2.5 py-1.5 rounded border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E]"
                    >
                      {(['owner', 'admin', 'manager', 'cashier', 'sales', 'warehouse', 'accountant', 'viewer'] as UserRole[]).map((r) => (
                        <option key={r} value={r}>{r}</option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2.5 text-right">
                    <button
                      disabled={u.uid === firebaseUser?.uid}
                      onClick={async () => {
                        if (!firebaseUser) return;
                        await updateUserRoleOrStatus(firebaseUser.uid, u.uid, { isActive: !u.isActive });
                        setUsers(await listUsers());
                      }}
                      className={`px-2.5 py-1 rounded border cursor-pointer ${u.isActive ? 'text-[#16866D] border-[#16866D]/30' : 'text-[#DC2626] border-[#DC2626]/30'}`}
                    >
                      {u.isActive ? 'เปิดใช้งาน' : 'ระงับสิทธิ์'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {/* Audit Logs */}
      {isAdmin && auditLogs.length > 0 && (
        <section className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-6 space-y-3">
          <h3 className="text-base font-semibold">Audit Logs การเปลี่ยนแปลงข้อมูลสำคัญ</h3>
          <div className="max-h-60 overflow-y-auto divide-y divide-[#101014]/5 dark:divide-white/5 text-xs">
            {auditLogs.map((l) => (
              <div key={String(l.id)} className="py-2 flex items-center justify-between gap-3">
                <span>
                  <span className="font-mono text-[#C9A45C] mr-2">{String(l.action)}</span>
                  {String(l.details)}
                </span>
                <span className="font-mono text-[11px] text-[#24262C]/55 dark:text-[#F5F3EE]/55">
                  {String(l.entityType)}/{String(l.entityId).slice(0, 10)}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
