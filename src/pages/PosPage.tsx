import React, { useMemo, useState, useEffect } from 'react';
import QRCode from 'qrcode';
import {
  Search,
  Plus,
  Minus,
  Trash2,
  UserPlus,
  PauseCircle,
  PlayCircle,
  Printer,
  CheckCircle2,
  AlertTriangle,
  ScanBarcode,
  Wallet,
  CalendarClock,
} from 'lucide-react';
import { useStoreData } from '../contexts/StoreDataContext';
import { useAuth } from '../contexts/AuthContext';
import type { Customer, PaymentMethod, Product } from '../types/domain';
import { resolveCustomerProductPrice, saveCustomer } from '../services/customerService';
import {
  createSaleTransaction,
  createBackdatedSaleTransaction,
  getOpenCashSession,
  openCashRegisterSession,
  closeCashRegisterSession,
} from '../services/salesService';
import {
  bahtToSatang,
  formatNumber,
  formatTHB,
  formatThaiDate,
  getBangkokDateParts,
  hashThaiOrAsciiId,
  satangToBaht,
} from '../utils/formatters';

function getOffsetBangkokDate(daysOffset: number): string {
  const { dateKey } = getBangkokDateParts();
  const d = new Date(`${dateKey}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + daysOffset);
  return d.toISOString().slice(0, 10);
}

interface CartLine {
  product: Product;
  quantity: number;
  unitPriceSatang: number;
  priceSourceLabel: string;
  lineDiscountBaht: number;
}

interface HeldBill {
  id: string;
  customerId: string;
  customerName: string;
  lines: CartLine[];
  billDiscountBaht: number;
  createdAt: string;
}

export function PosPage() {
  const { products, customers, stockBalances, customerPrices, productCosts, refreshAll } = useStoreData();
  const { firebaseUser, profile, canManage, canViewCosts, canSell } = useAuth();

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [billDiscountBaht, setBillDiscountBaht] = useState(0);
  const [shippingBaht, setShippingBaht] = useState(0);
  const [serviceFeeBaht, setServiceFeeBaht] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [paidBahtInput, setPaidBahtInput] = useState<string>('');
  const [note, setNote] = useState('');
  const todayKey = useMemo(() => getBangkokDateParts().dateKey, []);
  const [saleDateKey, setSaleDateKey] = useState<string>(todayKey);
  const [deductStockOnBackdate, setDeductStockOnBackdate] = useState<boolean>(false);
  const isBackdatedSale = saleDateKey !== todayKey;
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err' | 'warn'; msg: string } | null>(null);

  const [heldBills, setHeldBills] = useState<HeldBill[]>([]);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [receiptDoc, setReceiptDoc] = useState<{
    documentNumber: string;
    dateKey: string;
    customerName: string;
    lines: CartLine[];
    grandTotalSatang: number;
    paidSatang: number;
    paymentMethod: PaymentMethod;
  } | null>(null);

  // Quick Add Customer Modal
  const [quickCustOpen, setQuickCustOpen] = useState(false);
  const [qcName, setQcName] = useState('');
  const [qcPhone, setQcPhone] = useState('');

  // Cashier Shift
  const [cashSession, setCashSession] = useState<Awaited<ReturnType<typeof getOpenCashSession>>>(null);
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [shiftAmountBaht, setShiftAmountBaht] = useState('2000');

  useEffect(() => {
    if (firebaseUser) {
      void getOpenCashSession().then(setCashSession).catch(() => {});
    }
  }, [firebaseUser]);

  const selectedCustomer: Customer | null = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  const categories = useMemo(() => {
    const s = new Set<string>();
    products.forEach((p) => {
      if (p.category) s.add(p.category);
    });
    return ['all', ...Array.from(s)];
  }, [products]);

  const activeProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (!p.isActive) return false;
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q)
      );
    });
  }, [products, search, categoryFilter]);

  const getAvailableQty = (productId: string) => {
    const b = stockBalances.find((x) => x.productId === productId);
    return b ? b.availableQuantity : 0;
  };

  // Re-evaluate customer prices whenever selectedCustomer changes
  const handleSelectCustomer = (custId: string) => {
    setSelectedCustomerId(custId);
    const cust = customers.find((c) => c.id === custId) || null;
    setCart((prev) =>
      prev.map((line) => {
        const res = resolveCustomerProductPrice(cust, line.product, line.quantity, customerPrices, 'retail');
        return {
          ...line,
          unitPriceSatang: res.unitPriceSatang ?? line.unitPriceSatang,
          priceSourceLabel: res.sourceLabel,
        };
      })
    );
  };

  const addToCart = (product: Product) => {
    setFeedback(null);
    const avail = getAvailableQty(product.id);
    const existing = cart.find((l) => l.product.id === product.id);
    const nextQty = (existing?.quantity || 0) + 1;
    const enforceStock = !isBackdatedSale || deductStockOnBackdate;
    if (enforceStock && nextQty > avail) {
      setFeedback({ type: 'warn', msg: `สินค้า ${product.name} มีพร้อมขาย ${avail} ${product.unit}` });
      return;
    }

    const res = resolveCustomerProductPrice(selectedCustomer, product, nextQty, customerPrices, 'retail');
    if (res.unitPriceSatang === null) {
      setFeedback({
        type: 'warn',
        msg: `สินค้า ${product.name} ยังไม่ได้กำหนดราคาขาย — กรุณากำหนดราคาในหน้าจัดการสินค้าหรือตารางราคาเฉพาะลูกค้า`,
      });
      if (!canManage) return;
    }

    const priceSatang = res.unitPriceSatang ?? 0;

    setCart((prev) => {
      if (existing) {
        return prev.map((l) =>
          l.product.id === product.id
            ? { ...l, quantity: nextQty, unitPriceSatang: priceSatang || l.unitPriceSatang, priceSourceLabel: res.sourceLabel }
            : l
        );
      }
      return [
        ...prev,
        {
          product,
          quantity: 1,
          unitPriceSatang: priceSatang,
          priceSourceLabel: res.sourceLabel,
          lineDiscountBaht: 0,
        },
      ];
    });
  };

  // Barcode Enter-key instant add
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && search.trim()) {
      const exact = products.find(
        (p) =>
          p.isActive &&
          (p.barcode?.toLowerCase() === search.trim().toLowerCase() ||
            p.sku.toLowerCase() === search.trim().toLowerCase())
      );
      if (exact) {
        addToCart(exact);
        setSearch('');
      }
    }
  };

  const subtotalSatang = useMemo(
    () =>
      cart.reduce(
        (sum, l) => sum + Math.max(0, l.quantity * l.unitPriceSatang - bahtToSatang(l.lineDiscountBaht)),
        0
      ),
    [cart]
  );

  const grandTotalSatang = Math.max(
    0,
    subtotalSatang - bahtToSatang(billDiscountBaht) + bahtToSatang(shippingBaht) + bahtToSatang(serviceFeeBaht)
  );

  // Generate QR code when payment method is QR
  useEffect(() => {
    if (paymentMethod === 'qr' && grandTotalSatang > 0) {
      const payload = `LUXURYWATCH-POS|AMOUNT=${satangToBaht(grandTotalSatang).toFixed(2)}|THB`;
      void QRCode.toDataURL(payload, { width: 180, margin: 1 }).then(setQrDataUrl).catch(() => {});
    } else {
      setQrDataUrl('');
    }
  }, [paymentMethod, grandTotalSatang]);

  const handleCheckout = async () => {
    if (!firebaseUser || !canSell) {
      setFeedback({ type: 'err', msg: 'สิทธิ์ผู้ใช้ของคุณไม่สามารถทำรายการขายได้' });
      return;
    }
    if (cart.length === 0) {
      setFeedback({ type: 'err', msg: 'กรุณาเลือกสินค้าลงตะกร้าก่อนชำระเงิน' });
      return;
    }
    if (cart.some((l) => l.unitPriceSatang <= 0)) {
      setFeedback({ type: 'err', msg: 'มีสินค้าที่ราคาขายเป็น 0 บาท กรุณากำหนดราคาขายที่ถูกต้อง' });
      return;
    }

    const custId =
      selectedCustomer?.id ||
      customers[0]?.id ||
      (isBackdatedSale ? hashThaiOrAsciiId('cust', 'ขายหน้าร้าน') : '');
    const custName = selectedCustomer?.name || customers[0]?.name || 'ลูกค้าหน้าร้าน';
    if (!custId) {
      setFeedback({ type: 'err', msg: 'กรุณาสร้างลูกค้าอย่างน้อย 1 ราย (เช่น ลูกค้าหน้าร้าน) ก่อนเปิดบิล' });
      return;
    }

    const paidBaht =
      paymentMethod === 'credit'
        ? Number(paidBahtInput || 0)
        : paidBahtInput !== ''
        ? Number(paidBahtInput)
        : satangToBaht(grandTotalSatang);

    setSubmitting(true);
    setFeedback(null);

    try {
      const idempotencyKey = `${isBackdatedSale ? 'posbd' : 'pos'}_${firebaseUser.uid}_${saleDateKey}_${Date.now()}_${cart.length}`;
      const saleType = selectedCustomer?.customerGroup === 'wholesale' ? 'wholesale' : 'retail';

      if (isBackdatedSale) {
        const res = await createBackdatedSaleTransaction(firebaseUser.uid, {
          dateKey: saleDateKey,
          saleChannel: 'pos',
          saleType,
          customerId: custId,
          customerName: custName,
          paymentMethod,
          paidAmountBaht: paidBaht,
          billDiscountBaht,
          shippingBaht,
          serviceFeeBaht,
          note,
          deductStock: deductStockOnBackdate,
          idempotencyKey,
          lines: cart.map((l) => ({
            productId: l.product.id,
            sku: l.product.sku,
            productName: l.product.name,
            unit: l.product.unit,
            quantity: l.quantity,
            unitPriceSatang: l.unitPriceSatang,
            discountSatang: bahtToSatang(l.lineDiscountBaht),
          })),
        });

        setReceiptDoc({
          documentNumber: res.documentNumber,
          dateKey: saleDateKey,
          customerName: custName,
          lines: [...cart],
          grandTotalSatang,
          paidSatang: bahtToSatang(paidBaht),
          paymentMethod,
        });

        setCart([]);
        setBillDiscountBaht(0);
        setShippingBaht(0);
        setServiceFeeBaht(0);
        setPaidBahtInput('');
        setNote('');

        setFeedback({
          type: 'ok',
          msg: `บันทึกขายย้อนหลัง ${res.documentNumber} วันที่ ${formatThaiDate(saleDateKey, 'BE')}${
            deductStockOnBackdate ? ' และตัดสต๊อก' : ' (ไม่ตัดสต๊อก)'
          } เข้าสู่สรุปยอดขายเรียบร้อยแล้ว`,
        });
        await refreshAll();
        return;
      }

      const res = await createSaleTransaction(firebaseUser.uid, {
        saleChannel: 'pos',
        saleType,
        customerId: custId,
        customerName: custName,
        dateKey: saleDateKey,
        discountBaht: billDiscountBaht,
        shippingBaht,
        serviceFeeBaht,
        taxBaht: 0,
        paidAmountBaht: paidBaht,
        paymentMethod,
        note,
        idempotencyKey,
        deliverImmediately: true,
        lines: cart.map((l) => ({
          productId: l.product.id,
          sku: l.product.sku,
          productName: l.product.name,
          unit: l.product.unit,
          quantity: l.quantity,
          unitPriceSatang: l.unitPriceSatang,
          discountSatang: bahtToSatang(l.lineDiscountBaht),
        })),
      });

      setReceiptDoc({
        documentNumber: res.documentNumber,
        dateKey: saleDateKey,
        customerName: custName,
        lines: [...cart],
        grandTotalSatang,
        paidSatang: bahtToSatang(paidBaht),
        paymentMethod,
      });

      setCart([]);
      setBillDiscountBaht(0);
      setShippingBaht(0);
      setServiceFeeBaht(0);
      setPaidBahtInput('');
      setNote('');

      const warnText = res.belowCostAlerts.length
        ? ` (แจ้งเตือนขายต่ำกว่าทุน: ${res.belowCostAlerts.join(', ')})`
        : '';
      setFeedback({
        type: res.belowCostAlerts.length ? 'warn' : 'ok',
        msg: `บันทึกการขาย ${res.documentNumber} และตัดสต๊อกสำเร็จ${warnText}`,
      });
      await refreshAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'บันทึกบิลขายไม่สำเร็จ' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleHoldBill = () => {
    if (cart.length === 0) return;
    setHeldBills((prev) => [
      {
        id: `hold_${Date.now()}`,
        customerId: selectedCustomerId,
        customerName: selectedCustomer?.name || 'ลูกค้าหน้าร้าน',
        lines: cart,
        billDiscountBaht,
        createdAt: new Date().toLocaleTimeString('th-TH'),
      },
      ...prev,
    ]);
    setCart([]);
    setBillDiscountBaht(0);
    setFeedback({ type: 'ok', msg: 'พักบิลเรียบร้อย สามารถเรียกคืนได้ตลอดเวลา' });
  };

  const handleQuickCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !qcName.trim()) return;
    const newId = await saveCustomer(firebaseUser.uid, {
      code: `WALK-${Date.now().toString().slice(-5)}`,
      name: qcName.trim(),
      phone: qcPhone.trim(),
      customerGroup: 'retail',
      creditLimitBaht: 0,
      creditTermDays: 0,
    });
    await refreshAll();
    setSelectedCustomerId(newId);
    setQcName('');
    setQcPhone('');
    setQuickCustOpen(false);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Catalog Grid */}
      <div className="lg:col-span-7 xl:col-span-8 space-y-4">
        <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#24262C]/50 dark:text-[#F5F3EE]/50" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="ค้นหาชื่อรุ่น SKU หรือสแกน Barcode แล้วกด Enter..."
                className="w-full pl-9 pr-9 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-sm focus:outline-none focus:border-[#C9A45C]"
              />
              <ScanBarcode className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-[#C9A45C]" />
            </div>

            <button
              onClick={() => setShiftModalOpen(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 text-xs font-medium cursor-pointer hover:border-[#C9A45C]"
            >
              <Wallet className="w-4 h-4 text-[#C9A45C]" />
              <span>{cashSession ? `กะเปิดอยู่ (${cashSession.openedDateKey})` : 'เปิดกะแคชเชียร์'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {categories.map((cat) => (
              <button
                key={cat}
                onClick={() => setCategoryFilter(cat)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                  categoryFilter === cat
                    ? 'bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014]'
                    : 'bg-[#F5F3EE] dark:bg-white/5 text-[#24262C]/80 dark:text-[#F5F3EE]/75'
                }`}
              >
                {cat === 'all' ? 'ทั้งหมด' : cat}
              </button>
            ))}
          </div>
        </div>

        {/* Product Selection Cards */}
        {activeProducts.length === 0 ? (
          <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-10 text-center text-sm text-[#24262C]/60 dark:text-[#F5F3EE]/60">
            ยังไม่มีสินค้าพร้อมขายในคลัง กรุณาเพิ่มสินค้าหรือนำเข้าจาก Excel
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3.5">
            {activeProducts.map((p) => {
              const avail = getAvailableQty(p.id);
              const priceRes = resolveCustomerProductPrice(selectedCustomer, p, 1, customerPrices, 'retail');
              const fallbackImg = p.category?.includes('อะไหล่')
                ? '/src/assets/images/watch_movement_parts_1797326463873.jpg'
                : p.name.includes('ไม้')
                ? '/src/assets/images/watch_silver_walnut_1797326461809.jpg'
                : '/src/assets/images/watch_gold_mantel_1797326461112.jpg';

              return (
                <button
                  key={p.id}
                  onClick={() => addToCart(p)}
                  disabled={(!isBackdatedSale || deductStockOnBackdate) && avail <= 0}
                  className="text-left bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl overflow-hidden hover:border-[#C9A45C] transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed flex flex-col"
                >
                  <div className="aspect-[4/3] w-full bg-[#101014]/5 dark:bg-white/5 overflow-hidden">
                    <img
                      src={p.imageUrl || fallbackImg}
                      alt={p.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="p-3 space-y-1 flex-1 flex flex-col justify-between">
                    <div>
                      <div className="text-[11px] text-[#24262C]/55 dark:text-[#F5F3EE]/55 truncate">
                        {p.sku} · คงเหลือ {formatNumber(avail)} {p.unit}
                      </div>
                      <div className="text-sm font-semibold truncate mt-0.5">{p.name}</div>
                    </div>
                    <div className="pt-1 flex items-baseline justify-between">
                      <span className="font-mono tabular-nums text-sm font-semibold text-[#C9A45C]">
                        {priceRes.unitPriceSatang !== null ? formatTHB(priceRes.unitPriceSatang) : 'ยังไม่ตั้งราคา'}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Right: Cart & Checkout */}
      <div className="lg:col-span-5 xl:col-span-4 space-y-4 lg:sticky lg:top-20">
        <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-2xl font-semibold">ตะกร้าขายหน้าร้าน</h2>
            <div className="flex items-center gap-2">
              <button
                onClick={handleHoldBill}
                disabled={cart.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#101014]/15 dark:border-white/15 text-xs cursor-pointer disabled:opacity-40"
              >
                <PauseCircle className="w-3.5 h-3.5" />
                <span>พักบิล</span>
              </button>
            </div>
          </div>

          {heldBills.length > 0 && (
            <div className="p-2.5 rounded-lg bg-[#F5F3EE] dark:bg-white/5 space-y-1.5">
              <div className="text-[11px] font-medium text-[#C9A45C]">บิลที่พักไว้ ({heldBills.length})</div>
              {heldBills.map((hb) => (
                <div key={hb.id} className="flex items-center justify-between text-xs">
                  <span className="truncate">{hb.customerName} ({hb.lines.length} รายการ · {hb.createdAt})</span>
                  <button
                    onClick={() => {
                      setSelectedCustomerId(hb.customerId);
                      setCart(hb.lines);
                      setBillDiscountBaht(hb.billDiscountBaht);
                      setHeldBills((prev) => prev.filter((x) => x.id !== hb.id));
                    }}
                    className="inline-flex items-center gap-1 text-[#C9A45C] hover:underline cursor-pointer shrink-0"
                  >
                    <PlayCircle className="w-3.5 h-3.5" />
                    <span>เรียกคืน</span>
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Sale Date Picker (supports backdated entries) */}
          <div
            className={`p-3 rounded-xl border space-y-2 ${
              isBackdatedSale
                ? 'bg-[#FFF7ED] dark:bg-[#C9A45C]/10 border-[#C9A45C]/60'
                : 'bg-[#F5F3EE]/60 dark:bg-white/[0.03] border-[#101014]/10 dark:border-white/10'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#101014] dark:text-[#F5F3EE]">
                <CalendarClock className="w-3.5 h-3.5 text-[#C9A45C]" />
                <span>วันที่ขาย</span>
              </span>
              <span
                className={`text-[11px] font-medium ${
                  isBackdatedSale ? 'text-[#B45309] dark:text-[#F5C563]' : 'text-[#24262C]/60 dark:text-[#F5F3EE]/55'
                }`}
              >
                {isBackdatedSale ? `ย้อนหลัง · ${formatThaiDate(saleDateKey, 'BE')}` : `วันนี้ · ${formatThaiDate(saleDateKey, 'BE')}`}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="date"
                value={saleDateKey}
                onChange={(e) => {
                  if (e.target.value) setSaleDateKey(e.target.value);
                }}
                className="flex-1 px-2.5 py-1.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#121318] text-xs font-mono focus:outline-none focus:border-[#C9A45C]"
              />
              {[
                { label: 'วันนี้', offset: 0 },
                { label: 'เมื่อวาน', offset: -1 },
                { label: '2 วันก่อน', offset: -2 },
              ].map((q) => {
                const target = getOffsetBangkokDate(q.offset);
                const active = saleDateKey === target;
                return (
                  <button
                    key={q.label}
                    type="button"
                    onClick={() => setSaleDateKey(target)}
                    className={`px-2 py-1.5 rounded-lg text-[11px] border cursor-pointer whitespace-nowrap transition-colors ${
                      active
                        ? 'bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] border-transparent font-medium'
                        : 'border-[#101014]/15 dark:border-white/15 bg-white dark:bg-transparent text-[#24262C]/75 dark:text-[#F5F3EE]/70 hover:border-[#C9A45C]'
                    }`}
                  >
                    {q.label}
                  </button>
                );
              })}
            </div>

            {isBackdatedSale && (
              <label className="flex items-center gap-2 text-[11px] text-[#78350F] dark:text-[#FDE68A] cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={deductStockOnBackdate}
                  onChange={(e) => setDeductStockOnBackdate(e.target.checked)}
                  className="accent-[#C9A45C]"
                />
                <span>ตัดสต๊อกสินค้าอัตโนมัติ (ปิดไว้หากนับสต๊อกปัจจุบันแล้ว)</span>
              </label>
            )}
          </div>

          {/* Customer Selector */}
          <div className="flex items-center gap-2">
            <select
              value={selectedCustomerId}
              onChange={(e) => handleSelectCustomer(e.target.value)}
              className="flex-1 px-3 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E] text-xs"
            >
              <option value="">เลือกลูกค้า (ราคาตามสิทธิ์ลูกค้าอัตโนมัติ)</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.customerGroup})
                </option>
              ))}
            </select>
            <button
              onClick={() => setQuickCustOpen(true)}
              title="เพิ่มลูกค้าใหม่ด่วน"
              className="p-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 hover:border-[#C9A45C] cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
            </button>
          </div>

          {/* Cart Items */}
          <div className="max-h-64 overflow-y-auto divide-y divide-[#101014]/10 dark:divide-white/10">
            {cart.length === 0 ? (
              <p className="py-8 text-center text-xs text-[#24262C]/55 dark:text-[#F5F3EE]/55">
                คลิกที่สินค้าด้านซ้ายเพื่อเพิ่มลงในตะกร้า
              </p>
            ) : (
              cart.map((line) => {
                const costSatang = canViewCosts
                  ? productCosts[line.product.id]?.weightedAvgCostSatang || 0
                  : 0;
                const belowCost = canViewCosts && costSatang > 0 && line.unitPriceSatang < costSatang;
                return (
                  <div key={line.product.id} className="py-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-medium truncate">{line.product.name}</div>
                        <div className="text-[11px] text-[#24262C]/60 dark:text-[#F5F3EE]/60">
                          {line.priceSourceLabel}
                          {belowCost && (
                            <span className="text-[#DC2626] ml-1.5 font-medium">· ต่ำกว่าทุน!</span>
                          )}
                        </div>
                      </div>
                      <button
                        onClick={() => setCart((p) => p.filter((x) => x.product.id !== line.product.id))}
                        className="text-[#DC2626]/75 hover:text-[#DC2626] p-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() =>
                            setCart((p) =>
                              p
                                .map((x) =>
                                  x.product.id === line.product.id ? { ...x, quantity: x.quantity - 1 } : x
                                )
                                .filter((x) => x.quantity > 0)
                            )
                          }
                          className="w-7 h-7 rounded border border-[#101014]/15 dark:border-white/15 flex items-center justify-center cursor-pointer"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="w-8 text-center font-mono text-xs tabular-nums">{line.quantity}</span>
                        <button
                          onClick={() => addToCart(line.product)}
                          className="w-7 h-7 rounded border border-[#101014]/15 dark:border-white/15 flex items-center justify-center cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        {canManage ? (
                          <input
                            type="number"
                            value={satangToBaht(line.unitPriceSatang)}
                            onChange={(e) => {
                              const v = bahtToSatang(e.target.value);
                              setCart((p) =>
                                p.map((x) =>
                                  x.product.id === line.product.id
                                    ? { ...x, unitPriceSatang: v, priceSourceLabel: 'แก้ไขราคาโดยผู้จัดการ' }
                                    : x
                                )
                              );
                            }}
                            className="w-24 px-2 py-1 rounded border border-[#101014]/15 dark:border-white/15 bg-transparent text-right font-mono text-xs"
                          />
                        ) : (
                          <span className="font-mono text-xs tabular-nums">{formatTHB(line.unitPriceSatang)}</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Discounts & Fees */}
          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#101014]/10 dark:border-white/10">
            <div>
              <label className="block text-[11px] text-[#24262C]/60 dark:text-[#F5F3EE]/60 mb-1">ส่วนลดท้ายบิล</label>
              <input
                type="number"
                min={0}
                value={billDiscountBaht}
                onChange={(e) => setBillDiscountBaht(Math.max(0, Number(e.target.value)))}
                className="w-full px-2.5 py-1.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#24262C]/60 dark:text-[#F5F3EE]/60 mb-1">ค่าจัดส่ง</label>
              <input
                type="number"
                min={0}
                value={shippingBaht}
                onChange={(e) => setShippingBaht(Math.max(0, Number(e.target.value)))}
                className="w-full px-2.5 py-1.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#24262C]/60 dark:text-[#F5F3EE]/60 mb-1">ค่าบริการ</label>
              <input
                type="number"
                min={0}
                value={serviceFeeBaht}
                onChange={(e) => setServiceFeeBaht(Math.max(0, Number(e.target.value)))}
                className="w-full px-2.5 py-1.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono text-xs"
              />
            </div>
          </div>

          {/* Payment Method */}
          <div className="space-y-2">
            <label className="block text-xs font-medium">วิธีชำระเงิน</label>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['cash', 'เงินสด'],
                  ['transfer', 'เงินโอน'],
                  ['qr', 'QR Payment'],
                  ['card', 'บัตรเครดิต'],
                  ['credit', 'เครดิตร้านค้า'],
                  ['split', 'แบ่งชำระ'],
                ] as [PaymentMethod, string][]
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPaymentMethod(m)}
                  className={`px-2.5 py-2 rounded-lg text-xs font-medium cursor-pointer ${
                    paymentMethod === m
                      ? 'bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014]'
                      : 'bg-[#F5F3EE] dark:bg-white/5'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {qrDataUrl && (
              <div className="p-3 rounded-lg bg-[#F5F3EE] dark:bg-white/5 flex flex-col items-center gap-2">
                <img src={qrDataUrl} alt="QR Payment" className="w-36 h-36 rounded" />
                <span className="text-[11px] text-[#24262C]/70 dark:text-[#F5F3EE]/70">
                  QR สำหรับบันทึกชำระยอด {formatTHB(grandTotalSatang)} (โปรดตรวจสอบสลิปโอนจริง)
                </span>
              </div>
            )}

            {(paymentMethod === 'credit' || paymentMethod === 'split') && (
              <div>
                <label className="block text-[11px] text-[#24262C]/65 dark:text-[#F5F3EE]/65 mb-1">
                  ยอดรับชำระวันนี้ (บาท)
                </label>
                <input
                  type="number"
                  min={0}
                  value={paidBahtInput}
                  onChange={(e) => setPaidBahtInput(e.target.value)}
                  placeholder="0 หากเป็นเครดิตเต็มจำนวน"
                  className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono text-xs"
                />
              </div>
            )}
          </div>

          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="หมายเหตุท้ายบิล..."
            className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs"
          />

          {/* Totals & Submit */}
          <div className="pt-3 border-t border-[#101014]/10 dark:border-white/10 space-y-3">
            <div className="flex items-baseline justify-between">
              <span className="text-sm font-medium">ยอดสุทธิ</span>
              <span className="font-mono text-2xl font-semibold tabular-nums text-[#C9A45C]">
                {formatTHB(grandTotalSatang)}
              </span>
            </div>

            {feedback && (
              <div
                className={`p-3 rounded-lg text-xs flex items-start gap-2 ${
                  feedback.type === 'ok'
                    ? 'bg-[#16866D]/10 text-[#16866D]'
                    : feedback.type === 'warn'
                    ? 'bg-[#F59E0B]/15 text-[#F59E0B]'
                    : 'bg-[#DC2626]/10 text-[#DC2626]'
                }`}
              >
                {feedback.type === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{feedback.msg}</span>
              </div>
            )}

            <button
              onClick={handleCheckout}
              disabled={submitting || cart.length === 0}
              className={`w-full py-3.5 rounded-lg text-sm font-semibold cursor-pointer hover:opacity-90 disabled:opacity-45 ${
                isBackdatedSale
                  ? 'bg-[#2B7A62] text-white'
                  : 'bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014]'
              }`}
            >
              {submitting
                ? 'กำลังบันทึกธุรกรรม...'
                : isBackdatedSale
                ? `บันทึกขายย้อนหลัง (${formatThaiDate(saleDateKey, 'BE')})${deductStockOnBackdate ? ' & ตัดสต๊อก' : ''}`
                : 'ยืนยันการขายและตัดสต๊อก'}
            </button>
          </div>
        </div>

        {/* Instant Receipt Preview */}
        {receiptDoc && (
          <div className="bg-white dark:bg-[#18191E] border border-[#C9A45C]/40 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">ใบเสร็จ {receiptDoc.documentNumber}</span>
              <button
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>พิมพ์ใบเสร็จ</span>
              </button>
            </div>
            <div className="text-xs space-y-1 border-t border-b border-dashed border-[#101014]/20 dark:border-white/20 py-2">
              <div>วันที่ขาย: {formatThaiDate(receiptDoc.dateKey, 'BE')}</div>
              <div>ลูกค้า: {receiptDoc.customerName}</div>
              <div>ชำระโดย: {receiptDoc.paymentMethod}</div>
              {receiptDoc.lines.map((l) => (
                <div key={l.product.id} className="flex justify-between font-mono">
                  <span>{l.product.name} ×{l.quantity}</span>
                  <span>{formatTHB(l.quantity * l.unitPriceSatang)}</span>
                </div>
              ))}
            </div>
            <div className="flex justify-between font-mono text-sm font-semibold">
              <span>รวมสุทธิ</span>
              <span>{formatTHB(receiptDoc.grandTotalSatang)}</span>
            </div>
          </div>
        )}
      </div>

      {/* Quick Customer Modal */}
      {quickCustOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <form
            onSubmit={handleQuickCreateCustomer}
            className="w-full max-w-md bg-white dark:bg-[#18191E] border border-[#101014]/15 dark:border-white/15 rounded-xl p-6 space-y-4"
          >
            <h3 className="text-lg font-semibold">เพิ่มลูกค้าใหม่ด่วน</h3>
            <input
              required
              type="text"
              value={qcName}
              onChange={(e) => setQcName(e.target.value)}
              placeholder="ชื่อลูกค้า / ร้านค้า"
              className="w-full px-3.5 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-sm"
            />
            <input
              type="text"
              value={qcPhone}
              onChange={(e) => setQcPhone(e.target.value)}
              placeholder="เบอร์โทรศัพท์"
              className="w-full px-3.5 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setQuickCustOpen(false)}
                className="px-4 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 text-xs cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-medium cursor-pointer"
              >
                บันทึก
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Cashier Shift Modal */}
      {shiftModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="w-full max-w-md bg-white dark:bg-[#18191E] border border-[#101014]/15 dark:border-white/15 rounded-xl p-6 space-y-4">
            <h3 className="text-lg font-semibold">
              {cashSession ? 'ปิดกะแคชเชียร์' : 'เปิดกะแคชเชียร์'}
            </h3>
            <p className="text-xs text-[#24262C]/70 dark:text-[#F5F3EE]/65">
              {cashSession
                ? `เงินทอนตั้งต้น: ${formatTHB(cashSession.openingFloatSatang)} · วันที่ ${cashSession.openedDateKey}`
                : `วันที่ ${getBangkokDateParts().dateKey} · กรุณาระบุเงินสดตั้งต้นในลิ้นชัก`}
            </p>
            <input
              type="number"
              value={shiftAmountBaht}
              onChange={(e) => setShiftAmountBaht(e.target.value)}
              placeholder={cashSession ? 'จำนวนเงินสดที่นับได้จริง (บาท)' : 'เงินสดตั้งต้น (บาท)'}
              className="w-full px-3.5 py-2.5 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShiftModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 text-xs cursor-pointer"
              >
                ปิดหน้าต่าง
              </button>
              <button
                onClick={async () => {
                  if (!firebaseUser) return;
                  if (cashSession) {
                    await closeCashRegisterSession(cashSession, Number(shiftAmountBaht || 0));
                    setCashSession(null);
                  } else {
                    await openCashRegisterSession(
                      firebaseUser.uid,
                      profile?.displayName || 'Cashier',
                      Number(shiftAmountBaht || 0)
                    );
                    setCashSession(await getOpenCashSession());
                  }
                  setShiftModalOpen(false);
                }}
                className="px-4 py-2 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-medium cursor-pointer"
              >
                {cashSession ? 'ยืนยันปิดกะ' : 'ยืนยันเปิดกะ'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
