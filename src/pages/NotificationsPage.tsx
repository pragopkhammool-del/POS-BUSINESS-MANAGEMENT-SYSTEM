import React from 'react';
import { Bell, Check } from 'lucide-react';
import { useStoreData } from '../contexts/StoreDataContext';
import { markNotificationRead } from '../services/systemService';

export function NotificationsPage() {
  const { notifications } = useStoreData();

  return (
    <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-6 space-y-4">
      <div className="flex items-center gap-2">
        <Bell className="w-5 h-5 text-[#C9A45C]" />
        <h2 className="font-display text-2xl font-semibold">ศูนย์แจ้งเตือนอัจฉริยะ (Real-time Alerts)</h2>
      </div>

      {notifications.length === 0 ? (
        <p className="py-12 text-center text-sm text-[#24262C]/60 dark:text-[#F5F3EE]/60">
          ยังไม่มีการแจ้งเตือนในขณะนี้
        </p>
      ) : (
        <div className="divide-y divide-[#101014]/10 dark:divide-white/10">
          {notifications.map((n) => (
            <div key={n.id} className={`py-3.5 flex items-start justify-between gap-4 ${n.isRead ? 'opacity-60' : ''}`}>
              <div className="space-y-1">
                <div className="text-sm font-semibold">{n.title}</div>
                <div className="text-xs text-[#24262C]/75 dark:text-[#F5F3EE]/70">{n.message}</div>
              </div>
              {!n.isRead && (
                <button
                  onClick={() => void markNotificationRead(n.id)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#101014]/15 dark:border-white/15 text-xs cursor-pointer shrink-0"
                >
                  <Check className="w-3.5 h-3.5 text-[#16866D]" />
                  <span>อ่านแล้ว</span>
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
