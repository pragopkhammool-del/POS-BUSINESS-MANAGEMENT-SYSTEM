import React, { useState } from 'react';
import { Grid3X3, Plus, Users, CheckCircle, ShieldCheck } from 'lucide-react';
import { useStoreData } from '../contexts/StoreDataContext';
import { useAuth } from '../contexts/AuthContext';

export function PriceGroupsPage() {
  const { customers } = useStoreData();
  const { canManage } = useAuth();

  const [groups, setGroups] = useState([
    { id: 'g1', code: 'VIP', name: 'ลูกค้า VIP / รายใหญ่', desc: 'กลุ่มลูกค้ายอดซื้อสูงพิเศษ เรทราคาพิเศษสุด', membersCount: 4 },
    { id: 'g2', code: 'WHOLESALE', name: 'กลุ่มขายส่งมาตรฐาน', desc: 'เรทราคาส่งทั่วไปสำหรับร้านค้าตัวแทน', membersCount: 15 },
    { id: 'g3', code: 'LINE', name: 'กลุ่ม LINE Official', desc: 'เรทราคาพิเศษสำหรับช่องทางออนไลน์', membersCount: 5 },
    { id: 'g4', code: 'RETAIL', name: 'กลุ่มขายปลีกหน้าร้าน', desc: 'เรทราคาหน้าร้านมาตรฐาน', membersCount: 11 },
  ]);

  const [showAddModal, setShowAddModal] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupCode, setNewGroupCode] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');

  const handleCreateGroup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    setGroups((prev) => [
      ...prev,
      {
        id: `g_${Date.now()}`,
        code: newGroupCode.trim().toUpperCase() || 'GRP',
        name: newGroupName.trim(),
        desc: newGroupDesc.trim(),
        membersCount: 0,
      },
    ]);
    setNewGroupName('');
    setNewGroupCode('');
    setNewGroupDesc('');
    setShowAddModal(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold">กลุ่มราคาลูกค้า (Customer Price Groups)</h2>
          <p className="text-xs text-[#24262C]/65 dark:text-[#F5F3EE]/60">
            จัดกลุ่มลูกค้าร้านค้าเพื่อกำหนดเรทราคาตามกลุ่ม (ลำดับความสำคัญรองจากราคาเฉพาะราย)
          </p>
        </div>
        {canManage && (
          <button
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#C9A45C] text-[#101014] text-xs font-semibold shadow-sm hover:opacity-90 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>สร้างกลุ่มราคาใหม่</span>
          </button>
        )}
      </div>

      {/* Grid of Price Groups */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {groups.map((g) => (
          <div key={g.id} className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-2xl p-5 shadow-sm space-y-4">
            <div className="flex items-start justify-between">
              <span className="px-2.5 py-1 rounded-lg bg-[#C9A45C]/15 text-[#C9A45C] font-mono text-xs font-bold">
                {g.code}
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] text-[#24262C]/60 dark:text-[#F5F3EE]/60">
                <Users className="w-3.5 h-3.5" />
                <span>{g.membersCount} ร้าน</span>
              </span>
            </div>
            <div>
              <h3 className="font-semibold text-sm mb-1">{g.name}</h3>
              <p className="text-xs text-[#24262C]/65 dark:text-[#F5F3EE]/60 line-clamp-2">{g.desc}</p>
            </div>
            <div className="pt-2 border-t border-[#101014]/10 dark:border-white/10 flex items-center justify-between text-xs">
              <span className="text-[#C9A45C] font-medium flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>ใช้งานอยู่</span>
              </span>
              <button
                onClick={() => alert(`จัดการสมาชิกในกลุ่ม ${g.name}`)}
                className="text-[#24262C]/70 dark:text-[#F5F3EE]/70 hover:text-[#C9A45C] cursor-pointer"
              >
                จัดการสมาชิก
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Add Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#18191E] border border-[#101014]/15 dark:border-white/15 rounded-2xl max-w-md w-full p-6 shadow-xl space-y-4">
            <h3 className="text-base font-semibold">สร้างกลุ่มราคาใหม่</h3>
            <form onSubmit={handleCreateGroup} className="space-y-4">
              <div>
                <label className="block text-xs text-[#24262C]/70 dark:text-[#F5F3EE]/70 mb-1">รหัสกลุ่ม (Code)</label>
                <input
                  type="text"
                  required
                  value={newGroupCode}
                  onChange={(e) => setNewGroupCode(e.target.value)}
                  placeholder="เช่น VIP2"
                  className="w-full px-3 py-2 rounded-xl border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-[#24262C]/70 dark:text-[#F5F3EE]/70 mb-1">ชื่อกลุ่มราคา</label>
                <input
                  type="text"
                  required
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  placeholder="เช่น กลุ่มตัวแทนภาคเหนือ"
                  className="w-full px-3 py-2 rounded-xl border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-[#24262C]/70 dark:text-[#F5F3EE]/70 mb-1">คำอธิบาย</label>
                <textarea
                  value={newGroupDesc}
                  onChange={(e) => setNewGroupDesc(e.target.value)}
                  placeholder="รายละเอียดเงื่อนไขกลุ่มราคา..."
                  rows={3}
                  className="w-full px-3 py-2 rounded-xl border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-xl border border-[#101014]/15 dark:border-white/15 text-xs font-medium cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#C9A45C] text-[#101014] text-xs font-semibold cursor-pointer"
                >
                  บันทึกกลุ่ม
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
