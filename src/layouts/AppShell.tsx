import React, { useMemo, useState } from 'react';
import {
  LayoutDashboard,
  Bell,
  ShoppingBag,
  Package,
  Boxes,
  Users,
  Grid3X3,
  Wallet,
  FileText,
  BarChart3,
  FileSpreadsheet,
  Settings,
  Search,
  Sun,
  Moon,
  ChevronLeft,
  ChevronRight,
  Menu,
  X,
  Watch,
  Truck,
  ArrowDownToLine,
  ArrowUpFromLine,
  CreditCard,
  TrendingUp,
  RefreshCw,
  CalendarClock,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useStoreData } from '../contexts/StoreDataContext';
import { formatTHB, formatThaiDate } from '../utils/formatters';
import { markNotificationRead } from '../services/systemService';

export type NavRoute =
  | 'annual_report'
  | 'notifications'
  | 'pos'
  | 'wholesale'
  | 'backdated_bill'
  | 'sales_list'
  | 'products'
  | 'stock_in'
  | 'stock_out'
  | 'inventory'
  | 'customers'
  | 'suppliers'
  | 'price_matrix'
  | 'customer_pricing'
  | 'product_pricing'
  | 'price_groups'
  | 'price_history'
  | 'price_comparison'
  | 'receivables'
  | 'finance'
  | 'reports'
  | 'import_excel'
  | 'settings';

interface NavGroup {
  label: string;
  items: { id: NavRoute; label: string; icon: React.ComponentType<{ className?: string }> }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      { id: 'annual_report', label: 'สรุปยอดขายประจำปี', icon: TrendingUp },
    ],
  },
  {
    label: 'Sales Management',
    items: [
      { id: 'pos', label: 'ขายหน้าร้าน POS', icon: ShoppingBag },
      { id: 'wholesale', label: 'ขายส่งและส่งบางส่วน', icon: Truck },
      { id: 'backdated_bill', label: 'คีย์บิลย้อนหลัง', icon: CalendarClock },
      { id: 'sales_list', label: 'รายการขายทั้งหมด', icon: FileText },
    ],
  },
  {
    label: 'Inventory Management',
    items: [
      { id: 'products', label: 'จัดการสินค้า', icon: Watch },
      { id: 'stock_in', label: 'รับเข้าสินค้า (GRN)', icon: ArrowDownToLine },
      { id: 'stock_out', label: 'ส่งออก / ปรับสต๊อก', icon: ArrowUpFromLine },
      { id: 'inventory', label: 'สินค้าคงเหลือ & Stock Card', icon: Boxes },
    ],
  },
  {
    label: 'Customer & Pricing (จัดการราคาลูกค้า)',
    items: [
      { id: 'customers', label: 'ลูกค้า & ประวัติซื้อ', icon: Users },
      { id: 'suppliers', label: 'ผู้จำหน่าย (Suppliers)', icon: Package },
      { id: 'price_matrix', label: 'ตารางราคา Matrix ทั้งหมด', icon: Grid3X3 },
      { id: 'customer_pricing', label: 'กำหนดราคารายลูกค้า', icon: Users },
      { id: 'product_pricing', label: 'กำหนดราคารายสินค้า', icon: Watch },
      { id: 'price_groups', label: 'กลุ่มราคาลูกค้า', icon: Grid3X3 },
      { id: 'price_history', label: 'ประวัติการปรับราคา', icon: FileText },
      { id: 'price_comparison', label: 'รายงานเปรียบเทียบราคา', icon: TrendingUp },
      { id: 'receivables', label: 'ลูกหนี้และเครดิต', icon: CreditCard },
    ],
  },
  {
    label: 'Financial',
    items: [
      { id: 'finance', label: 'รายรับ-รายจ่าย & กำไร', icon: Wallet },
    ],
  },
  {
    label: 'Reports & Settings',
    items: [
      { id: 'reports', label: 'ศูนย์รายงาน (31×12)', icon: BarChart3 },
      { id: 'import_excel', label: 'Import / Export Excel', icon: FileSpreadsheet },
      { id: 'settings', label: 'ตั้งค่า & สิทธิ์ผู้ใช้', icon: Settings },
    ],
  },
];

interface AppShellProps {
  activeRoute: NavRoute;
  onNavigate: (route: NavRoute) => void;
  children: React.ReactNode;
}

export function AppShell({ activeRoute, onNavigate, children }: AppShellProps) {
  const { profile } = useAuth();
  const { products, customers, sales, notifications, settings, refreshAll, loading } = useStoreData();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(() => document.documentElement.classList.contains('dark'));
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [notifOpen, setNotifOpen] = useState(false);

  const unreadCount = useMemo(() => notifications.filter((n) => !n.isRead).length, [notifications]);

  const toggleTheme = () => {
    const next = !darkMode;
    setDarkMode(next);
    document.documentElement.classList.toggle('dark', next);
  };

  const activeTitle = useMemo(() => {
    for (const g of NAV_GROUPS) {
      const found = g.items.find((i) => i.id === activeRoute);
      if (found) return found.label;
    }
    return 'Dashboard';
  }, [activeRoute]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return { prods: [], custs: [], docs: [] };
    return {
      prods: products
        .filter((p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || (p.barcode || '').toLowerCase().includes(q))
        .slice(0, 5),
      custs: customers
        .filter((c) => c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q) || (c.phone || '').includes(q))
        .slice(0, 5),
      docs: sales
        .filter((s) => s.documentNumber.toLowerCase().includes(q) || s.customerNameSnapshot.toLowerCase().includes(q) || (s.trackingNumber || '').toLowerCase().includes(q))
        .slice(0, 5),
    };
  }, [searchQuery, products, customers, sales]);

  const handleNav = (route: NavRoute) => {
    onNavigate(route);
    setMobileDrawerOpen(false);
  };

  return (
    <div className="min-h-screen flex bg-[#F5F3EE] dark:bg-[#101014] text-[#101014] dark:text-[#F5F3EE]">
      {/* Desktop Sidebar */}
      <aside
        className={`no-print hidden lg:flex flex-col border-r border-[#101014]/10 dark:border-white/10 bg-white dark:bg-[#15161B] transition-all duration-200 shrink-0 ${
          collapsed ? 'w-[76px]' : 'w-[264px]'
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-[#101014]/10 dark:border-white/10">
          {!collapsed && (
            <button
              onClick={() => handleNav('annual_report')}
              className="flex items-center gap-2.5 text-left cursor-pointer"
            >
              <div className="w-8 h-8 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-[#C9A45C] dark:text-[#101014] flex items-center justify-center shrink-0">
                <Watch className="w-4 h-4" />
              </div>
              <span className="font-display text-lg font-semibold tracking-wide whitespace-nowrap">
                LUXURY WATCH
              </span>
            </button>
          )}
          <button
            onClick={() => setCollapsed(!collapsed)}
            aria-label={collapsed ? 'ขยายเมนู' : 'ย่อเมนู'}
            className="p-2 rounded-lg hover:bg-[#101014]/5 dark:hover:bg-white/5 text-[#24262C]/70 dark:text-[#F5F3EE]/70 cursor-pointer ml-auto"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto py-4 px-2.5 space-y-5">
          {NAV_GROUPS.map((group) => (
            <div key={group.label} className="space-y-1">
              {!collapsed && (
                <div className="px-3 text-[11px] font-medium text-[#24262C]/50 dark:text-[#F5F3EE]/45">
                  {group.label}
                </div>
              )}
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeRoute === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => handleNav(item.id)}
                    title={collapsed ? item.label : undefined}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#101014] dark:bg-[#C9A45C] text-[#F5F3EE] dark:text-[#101014] font-medium'
                        : 'text-[#24262C]/80 dark:text-[#F5F3EE]/75 hover:bg-[#101014]/5 dark:hover:bg-white/5'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                    {!collapsed && item.id === 'notifications' && unreadCount > 0 && (
                      <span className="ml-auto text-xs font-mono tabular-nums text-[#C9A45C]">
                        {unreadCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-[#101014]/10 dark:border-white/10">
          {!collapsed && (
            <div className="px-2 py-1.5 text-xs text-[#24262C]/70 dark:text-[#F5F3EE]/65 truncate">
              {profile?.displayName || 'เปิดใช้งานทันที'}
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 pb-16 lg:pb-0">
        {/* Top Navigation Bar (Clean 3-Zone Contract) */}
        <header className="no-print h-16 px-4 lg:px-8 border-b border-[#101014]/10 dark:border-white/10 bg-white/85 dark:bg-[#15161B]/90 backdrop-blur-sm sticky top-0 z-30 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="เปิดเมนู"
              className="lg:hidden p-2 rounded-lg hover:bg-[#101014]/5 dark:hover:bg-white/5 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="font-display text-xl sm:text-2xl font-semibold truncate">
              {activeTitle}
            </h1>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              onClick={() => setSearchOpen(true)}
              className="flex items-center gap-2 px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 text-xs text-[#24262C]/75 dark:text-[#F5F3EE]/75 hover:border-[#C9A45C] cursor-pointer whitespace-nowrap"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">ค้นหา SKU, ลูกค้า, เอกสาร</span>
            </button>

            <button
              onClick={() => void refreshAll()}
              aria-label="ซิงค์ข้อมูล"
              title="รีเฟรชข้อมูลล่าสุดจาก Firestore"
              className="p-2 rounded-lg border border-[#101014]/15 dark:border-white/15 hover:border-[#C9A45C] cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-[#C9A45C]' : ''}`} />
            </button>

            <button
              onClick={toggleTheme}
              aria-label="สลับโหมดสี"
              className="p-2 rounded-lg border border-[#101014]/15 dark:border-white/15 hover:border-[#C9A45C] cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4 text-[#C9A45C]" /> : <Moon className="w-4 h-4" />}
            </button>

            <div className="relative">
              <button
                onClick={() => setNotifOpen(!notifOpen)}
                aria-label="การแจ้งเตือน"
                className="relative p-2 rounded-lg border border-[#101014]/15 dark:border-white/15 hover:border-[#C9A45C] cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#DC2626] text-white text-[10px] font-mono flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white dark:bg-[#18191E] border border-[#101014]/15 dark:border-white/15 rounded-xl shadow-lg p-3 z-50 space-y-2">
                  <div className="flex items-center justify-between pb-2 border-b border-[#101014]/10 dark:border-white/10">
                    <span className="text-xs font-semibold">การแจ้งเตือนล่าสุด</span>
                    <button
                      onClick={() => {
                        setNotifOpen(false);
                        handleNav('notifications');
                      }}
                      className="text-xs text-[#C9A45C] hover:underline cursor-pointer"
                    >
                      ดูทั้งหมด
                    </button>
                  </div>
                  {notifications.length === 0 ? (
                    <p className="text-xs text-[#24262C]/60 dark:text-[#F5F3EE]/60 py-4 text-center">
                      ยังไม่มีการแจ้งเตือน
                    </p>
                  ) : (
                    <div className="max-h-72 overflow-y-auto divide-y divide-[#101014]/5 dark:divide-white/5">
                      {notifications.slice(0, 6).map((n) => (
                        <button
                          key={n.id}
                          onClick={() => {
                            void markNotificationRead(n.id);
                            setNotifOpen(false);
                          }}
                          className={`w-full text-left py-2.5 px-2 hover:bg-[#101014]/5 dark:hover:bg-white/5 rounded cursor-pointer ${
                            n.isRead ? 'opacity-60' : ''
                          }`}
                        >
                          <div className="text-xs font-medium">{n.title}</div>
                          <div className="text-[11px] text-[#24262C]/70 dark:text-[#F5F3EE]/65 mt-0.5">
                            {n.message}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              onClick={() => handleNav('pos')}
              className="hidden sm:inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-[#F5F3EE] dark:text-[#101014] text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer hover:opacity-90"
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>เปิดขาย POS</span>
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 lg:p-8 max-w-[1600px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMobileDrawerOpen(false)} />
          <div className="relative w-72 max-w-[85vw] bg-white dark:bg-[#15161B] h-full flex flex-col p-4 overflow-y-auto z-10">
            <div className="flex items-center justify-between pb-4 border-b border-[#101014]/10 dark:border-white/10">
              <span className="font-display text-xl font-semibold">LUXURY WATCH</span>
              <button onClick={() => setMobileDrawerOpen(false)} className="p-2 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="py-4 space-y-5 flex-1">
              {NAV_GROUPS.map((g) => (
                <div key={g.label} className="space-y-1">
                  <div className="px-2 text-[11px] font-medium text-[#24262C]/50 dark:text-[#F5F3EE]/45">
                    {g.label}
                  </div>
                  {g.items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        onClick={() => handleNav(item.id)}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm cursor-pointer ${
                          activeRoute === item.id
                            ? 'bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] font-medium'
                            : 'hover:bg-[#101014]/5 dark:hover:bg-white/5'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="px-3 py-3 text-xs text-[#24262C]/65 dark:text-[#F5F3EE]/60 border-t border-[#101014]/10 dark:border-white/10">
              {profile?.displayName || 'เปิดใช้งานทันที (ไม่ต้องล็อกอิน)'}
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar (<= 15% viewport height) */}
      <nav className="no-print lg:hidden fixed bottom-0 inset-x-0 h-16 bg-white/95 dark:bg-[#15161B]/95 backdrop-blur border-t border-[#101014]/10 dark:border-white/10 z-30 grid grid-cols-5">
        {[
          { id: 'dashboard' as NavRoute, label: 'หน้าหลัก', icon: LayoutDashboard },
          { id: 'annual_report' as NavRoute, label: 'สรุปทั้งปี', icon: TrendingUp },
          { id: 'pos' as NavRoute, label: 'ขายสินค้า', icon: ShoppingBag },
          { id: 'inventory' as NavRoute, label: 'คลังสินค้า', icon: Boxes },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeRoute === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => handleNav(tab.id)}
              className={`flex flex-col items-center justify-center gap-1 text-[11px] cursor-pointer ${
                active ? 'text-[#C9A45C] font-semibold' : 'text-[#24262C]/70 dark:text-[#F5F3EE]/65'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
        <button
          onClick={() => setMobileDrawerOpen(true)}
          className="flex flex-col items-center justify-center gap-1 text-[11px] text-[#24262C]/70 dark:text-[#F5F3EE]/65 cursor-pointer"
        >
          <Menu className="w-4 h-4" />
          <span>เพิ่มเติม</span>
        </button>
      </nav>

      {/* Global Search Modal */}
      {searchOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center pt-16 p-4 bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-2xl bg-white dark:bg-[#18191E] border border-[#101014]/15 dark:border-white/15 rounded-xl shadow-xl overflow-hidden">
            <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[#101014]/10 dark:border-white/10">
              <Search className="w-4 h-4 text-[#C9A45C]" />
              <input
                autoFocus
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหา SKU, Barcode, รุ่นนาฬิกา, ชื่อลูกค้า, เลขที่เอกสาร หรือ Tracking..."
                className="flex-1 bg-transparent text-sm focus:outline-none"
              />
              <button onClick={() => setSearchOpen(false)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-[60vh] overflow-y-auto p-4 space-y-4">
              {!searchQuery.trim() ? (
                <p className="text-xs text-center py-6 text-[#24262C]/60 dark:text-[#F5F3EE]/55">
                  พิมพ์คำค้นภาษาไทยหรือรหัสสินค้าเพื่อค้นหาข้อมูลทั้งระบบ
                </p>
              ) : (
                <>
                  {searchResults.prods.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-[#C9A45C]">สินค้าและอะไหล่</div>
                      {searchResults.prods.map((p) => (
                        <button
                          key={p.id}
                          onClick={() => {
                            setSearchOpen(false);
                            handleNav('products');
                          }}
                          className="w-full flex items-center justify-between px-3 py-2 rounded-lg hover:bg-[#101014]/5 dark:hover:bg-white/5 text-xs cursor-pointer"
                        >
                          <span className="font-medium">{p.name} · {p.sku}</span>
                          <span className="font-mono tabular-nums">{formatTHB(p.wholesalePriceSatang || p.retailPriceSatang)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {searchResults.custs.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-[#C9A45C]">ลูกค้าและร้านค้า</div>
                      {searchResults.custs.map((c) => (
                        <button
                          key={c.id}
                          onClick={() => {
                            setSearchOpen(false);
                            handleNav('customers');
                          }}
                          className="w-full flex items-center justify-between px-3 py-2 rounded-lg hover:bg-[#101014]/5 dark:hover:bg-white/5 text-xs cursor-pointer"
                        >
                          <span className="font-medium">{c.name} · {c.code}</span>
                          <span className="font-mono tabular-nums">ค้างชำระ {formatTHB(c.outstandingBalanceSatang)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {searchResults.docs.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-[#C9A45C]">เอกสารขาย</div>
                      {searchResults.docs.map((s) => (
                        <button
                          key={s.id}
                          onClick={() => {
                            setSearchOpen(false);
                            handleNav('sales_list');
                          }}
                          className="w-full flex items-center justify-between px-3 py-2 rounded-lg hover:bg-[#101014]/5 dark:hover:bg-white/5 text-xs cursor-pointer"
                        >
                          <span className="font-medium">{s.documentNumber} · {s.customerNameSnapshot}</span>
                          <span className="font-mono tabular-nums">{formatThaiDate(s.dateKey, settings.yearFormat)} · {formatTHB(s.grandTotalSatang)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {searchResults.prods.length === 0 && searchResults.custs.length === 0 && searchResults.docs.length === 0 && (
                    <p className="text-xs text-center py-6 text-[#24262C]/60 dark:text-[#F5F3EE]/55">
                      ไม่พบข้อมูลที่ตรงกับ "{searchQuery}"
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
