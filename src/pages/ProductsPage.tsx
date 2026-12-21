import React, { useMemo, useState } from 'react';
import ExcelJS from 'exceljs';
import {
  Grid,
  List,
  Plus,
  Search,
  Upload,
  Power,
  QrCode,
  X,
  ArrowUpDown,
  Pencil,
  FileSpreadsheet,
  PackagePlus,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useStoreData } from '../contexts/StoreDataContext';
import { useAuth } from '../contexts/AuthContext';
import {
  downloadExcelWorkbook,
  drawHeroBanner,
  drawKpiCardsRow,
  drawSectionHeader,
  embedChartPng,
  renderHorizontalBarChartBase64,
  styleDataCell,
  styleTableHeaderRow,
  styleTotalRow,
} from '../services/excelDashboardBuilder';
import {
  archiveProduct,
  restockAllProductsAboveMin,
  saveProduct,
  uploadProductImage,
} from '../services/productService';
import { recordStockAdjustmentOrOut } from '../services/inventoryService';
import {
  fetchAndParseAttachedSalesLedger,
  syncSalesLedgerToFirestore,
} from '../services/ledgerSyncService';
import type { Product } from '../types/domain';
import { formatNumber, formatTHB, satangToBaht } from '../utils/formatters';

type SortField = 'name' | 'stock' | 'retail' | 'wholesale' | 'cost';
type SortDir = 'asc' | 'desc';
type StatusFilter = 'all' | 'ready_stock' | 'low_stock' | 'active' | 'inactive';

export function ProductsPage() {
  const { products, productCosts, stockBalances, refreshAll } = useStoreData();
  const { firebaseUser, canManage, canViewCosts } = useAuth();

  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [qrPreview, setQrPreview] = useState<{ title: string; url: string } | null>(null);
  const [restockTarget, setRestockTarget] = useState<Product | null>(null);
  const [restockQty, setRestockQty] = useState('25');
  const [extraAboveMin, setExtraAboveMin] = useState('20');
  const [restocking, setRestocking] = useState(false);
  const [restockMsg, setRestockMsg] = useState<string | null>(null);

  // Form states
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('นาฬิกา');
  const [color, setColor] = useState('');
  const [unit, setUnit] = useState('เรือน');
  const [retailBaht, setRetailBaht] = useState('0');
  const [wholesaleBaht, setWholesaleBaht] = useState('0');
  const [minSellBaht, setMinSellBaht] = useState('0');
  const [minStock, setMinStock] = useState('5');
  const [initialStock, setInitialStock] = useState('25');
  const [location, setLocation] = useState('คลังหลัก');
  const [imageUrl, setImageUrl] = useState('');
  const [description, setDescription] = useState('');
  // BOM / Cost states
  const [purchaseCost, setPurchaseCost] = useState('0');
  const [caseCost, setCaseCost] = useState('0');
  const [boxCost, setBoxCost] = useState('0');
  const [movementCost, setMovementCost] = useState('0');
  const [handsCost, setHandsCost] = useState('0');
  const [screwCost, setScrewCost] = useState('0');
  const [glassCost, setGlassCost] = useState('0');
  const [laborCost, setLaborCost] = useState('0');
  const [shippingInCost, setShippingInCost] = useState('0');
  const [extraCost, setExtraCost] = useState('0');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  const stockMap = useMemo(() => {
    const map = new Map<string, { onHand: number; avail: number; totalOut: number }>();
    for (const b of stockBalances) {
      const prev = map.get(b.productId) || { onHand: 0, avail: 0, totalOut: 0 };
      map.set(b.productId, {
        onHand: prev.onHand + (b.quantityOnHand || 0),
        avail: prev.avail + (b.availableQuantity || 0),
        totalOut: prev.totalOut + (b.totalOut || 0),
      });
    }
    return map;
  }, [stockBalances]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set).sort();
  }, [products]);

  const stats = useMemo(() => {
    let activeCount = 0;
    let readyStockCount = 0;
    let lowStockCount = 0;
    let totalOnHand = 0;
    let totalOut = 0;
    for (const p of products) {
      if (p.isActive) activeCount++;
      const s = stockMap.get(p.id);
      const onHand = s?.onHand || 0;
      const avail = s?.avail || 0;
      const minQty = p.minStock ?? 5;
      totalOnHand += onHand;
      totalOut += s?.totalOut || 0;
      if (p.isActive) {
        if (avail > minQty) readyStockCount++;
        else lowStockCount++;
      }
    }
    return {
      totalCount: products.length,
      activeCount,
      readyStockCount,
      lowStockCount,
      totalOnHand,
      totalOut,
    };
  }, [products, stockMap]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter((p) => {
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.sku.toLowerCase().includes(q) &&
        !(p.barcode || '').toLowerCase().includes(q) &&
        !(p.category || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      if (categoryFilter !== 'all' && (p.category || 'อื่นๆ') !== categoryFilter) {
        return false;
      }
      const avail = stockMap.get(p.id)?.avail || 0;
      const minQty = p.minStock ?? 5;
      if (statusFilter === 'active' && !p.isActive) return false;
      if (statusFilter === 'inactive' && p.isActive) return false;
      if (statusFilter === 'ready_stock' && (!p.isActive || avail <= minQty)) return false;
      if (statusFilter === 'low_stock' && (!p.isActive || avail > minQty)) return false;
      return true;
    });

    return [...list].sort((a, b) => {
      const dir = sortDir === 'asc' ? 1 : -1;
      switch (sortField) {
        case 'stock':
          return ((stockMap.get(a.id)?.onHand || 0) - (stockMap.get(b.id)?.onHand || 0)) * dir;
        case 'retail':
          return ((a.retailPriceSatang || 0) - (b.retailPriceSatang || 0)) * dir;
        case 'wholesale':
          return ((a.wholesalePriceSatang || 0) - (b.wholesalePriceSatang || 0)) * dir;
        case 'cost':
          return (
            ((productCosts[a.id]?.weightedAvgCostSatang || 0) -
              (productCosts[b.id]?.weightedAvgCostSatang || 0)) *
            dir
          );
        case 'name':
        default:
          return a.name.localeCompare(b.name, 'th') * dir;
      }
    });
  }, [products, search, categoryFilter, statusFilter, sortField, sortDir, stockMap, productCosts]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'name' ? 'asc' : 'desc');
    }
  };

  const openEditor = (p?: Product) => {
    setEditing(p || null);
    setSku(p?.sku || '');
    setBarcode(p?.barcode || '');
    setName(p?.name || '');
    setCategory(p?.category || 'นาฬิกา');
    setColor(p?.color || '');
    setUnit(p?.unit || 'เรือน');
    setRetailBaht(String(satangToBaht(p?.retailPriceSatang || 0)));
    setWholesaleBaht(String(satangToBaht(p?.wholesalePriceSatang || 0)));
    setMinSellBaht(String(satangToBaht(p?.minSellPriceSatang || 0)));
    setMinStock(String(p?.minStock ?? 5));
    setInitialStock(p ? String(stockMap.get(p.id)?.onHand ?? 0) : '25');
    setLocation(p?.location || 'คลังหลัก');
    setImageUrl(p?.imageUrl || '');
    setDescription(p?.description || '');

    const c = p ? productCosts[p.id] : undefined;
    setPurchaseCost(String(satangToBaht(c?.purchasePriceSatang || 0)));
    setCaseCost(String(satangToBaht(c?.caseCostSatang || 0)));
    setBoxCost(String(satangToBaht(c?.boxCostSatang || 0)));
    setMovementCost(String(satangToBaht(c?.movementCostSatang || 0)));
    setHandsCost(String(satangToBaht(c?.handsCostSatang || 0)));
    setScrewCost(String(satangToBaht(c?.screwCostSatang || 0)));
    setGlassCost(String(satangToBaht(c?.glassCostSatang || 0)));
    setLaborCost(String(satangToBaht(c?.assemblyLaborSatang || 0)));
    setShippingInCost(String(satangToBaht(c?.shippingInCostSatang || 0)));
    setExtraCost(String(satangToBaht(c?.extraCostSatang || 0)));

    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setSaving(true);
    try {
      await saveProduct(
        firebaseUser.uid,
        {
          id: editing?.id,
          sku: sku || name,
          barcode: barcode || sku || name,
          name,
          category,
          color,
          unit,
          retailPriceBaht: Number(retailBaht || 0),
          wholesalePriceBaht: Number(wholesaleBaht || 0),
          minSellPriceBaht: Number(minSellBaht || 0),
          minStock: Number(minStock || 0),
          initialStock: editing ? undefined : Math.max(0, Math.round(Number(initialStock || 0))),
          location,
          imageUrl,
          description,
          costComponents: canViewCosts
            ? {
                purchasePriceBaht: Number(purchaseCost || 0),
                caseCostBaht: Number(caseCost || 0),
                boxCostBaht: Number(boxCost || 0),
                movementCostBaht: Number(movementCost || 0),
                handsCostBaht: Number(handsCost || 0),
                screwCostBaht: Number(screwCost || 0),
                glassCostBaht: Number(glassCost || 0),
                assemblyLaborBaht: Number(laborCost || 0),
                shippingInCostBaht: Number(shippingInCost || 0),
                extraCostBaht: Number(extraCost || 0),
              }
            : undefined,
        },
        canViewCosts
      );
      setModalOpen(false);
      await refreshAll();
    } finally {
      setSaving(false);
    }
  };

  const handleBulkRestockAboveMin = async () => {
    if (!firebaseUser || products.length === 0) return;
    setRestocking(true);
    setRestockMsg(null);
    try {
      const buffer = Math.max(1, Math.round(Number(extraAboveMin) || 20));
      const res = await restockAllProductsAboveMin(
        firebaseUser.uid,
        products,
        stockBalances,
        buffer
      );
      await refreshAll();
      setRestockMsg(
        res.updatedCount > 0
          ? `เติมสต๊อกพร้อมขาย (> Min) สำเร็จ ${formatNumber(res.updatedCount)} รุ่น (+${formatNumber(res.addedUnits)} ชิ้น) ลง Firebase แล้ว`
          : 'สินค้าทุกรุ่นมีสต๊อกพร้อมขายมากกว่า Min ขั้นต่ำครบแล้ว'
      );
    } finally {
      setRestocking(false);
    }
  };

  const handleBootstrapProductsFromLedger = async () => {
    if (!firebaseUser) return;
    setRestocking(true);
    setRestockMsg(null);
    try {
      const parsed = await fetchAndParseAttachedSalesLedger();
      await syncSalesLedgerToFirestore(firebaseUser.uid, parsed);
      await refreshAll();
      setRestockMsg(
        `นำเข้าสินค้า ${formatNumber(parsed.products.length)} รุ่น พร้อมตั้งสต๊อกเริ่มต้น 25 ชิ้น (> Min 5) ลง Firebase เรียบร้อยแล้ว`
      );
    } finally {
      setRestocking(false);
    }
  };

  const openQuickRestock = (p: Product) => {
    const avail = stockMap.get(p.id)?.avail || 0;
    const minQty = p.minStock ?? 5;
    const suggestedAdd = Math.max(10, minQty + 20 - avail);
    setRestockTarget(p);
    setRestockQty(String(suggestedAdd));
  };

  const handleQuickRestockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !restockTarget) return;
    const qty = Math.max(1, Math.round(Number(restockQty || 0)));
    setRestocking(true);
    try {
      await recordStockAdjustmentOrOut(
        firebaseUser.uid,
        {
          productId: restockTarget.id,
          productName: restockTarget.name,
          movementType: 'adjustment_in',
          quantity: qty,
          note: 'เติมสต๊อกพร้อมขายจากหน้าจัดการสินค้า',
        },
        restockTarget.minStock ?? 5
      );
      setRestockMsg(`เติมสต๊อก ${restockTarget.name} +${formatNumber(qty)} ${restockTarget.unit} เรียบร้อยแล้ว`);
      setRestockTarget(null);
      await refreshAll();
    } finally {
      setRestocking(false);
    }
  };

  const showQr = async (p: Product) => {
    const url = await QRCode.toDataURL(p.barcode || p.sku, { width: 220, margin: 1 });
    setQrPreview({ title: `${p.name} (${p.sku})`, url });
  };

  const handleExportProductsExcel = async () => {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'LUXURY WATCH POS';
    wb.created = new Date();

    let totalUnits = 0;
    let readyCount = 0;
    let lowCount = 0;
    let totalStockValueBaht = 0;

    const enriched = filtered.map((p) => {
      const s = stockMap.get(p.id);
      const onHand = s?.onHand || 0;
      const minStock = p.minStock ?? 5;
      const costBaht = satangToBaht(productCosts[p.id]?.weightedAvgCostSatang || productCosts[p.id]?.purchasePriceSatang || 0);
      totalUnits += onHand;
      if (onHand > minStock) readyCount++;
      else lowCount++;
      totalStockValueBaht += onHand * costBaht;
      return {
        p,
        onHand,
        totalOut: s?.totalOut || 0,
        minStock,
        retailBaht: satangToBaht(p.retailPriceSatang || 0),
        wholesaleBaht: satangToBaht(p.wholesalePriceSatang || 0),
        minSellBaht: satangToBaht(p.minSellPriceSatang || 0),
        costBaht,
      };
    });

    // Sheet 1: Dashboard สรุปสินค้า & สต๊อก
    const dash = wb.addWorksheet('Dashboard_สรุปสินค้า', {
      properties: { tabColor: { argb: 'FFC7B9FA' } },
    });
    dash.columns = Array.from({ length: 8 }, () => ({ width: 17 }));

    drawHeroBanner(
      dash,
      'LUXURY WATCH — แดชบอร์ดสรุปสินค้าและสถานะสต๊อกคงเหลือ',
      `สรุปจำนวนรุ่นสินค้า สินค้าพร้อมขาย (> Min) มูลค่าสต๊อก และอันดับยอดขาย · ส่งออกเมื่อ ${new Date().toLocaleString('th-TH')}`,
      8
    );

    const kpiEndRow = drawKpiCardsRow(
      dash,
      4,
      [
        {
          label: 'รายการสินค้าทั้งหมด',
          value: enriched.length,
          numFmt: '#,##0" รุ่น"',
          sub: 'ตามตัวกรองปัจจุบัน',
          palette: 'lavender',
        },
        {
          label: 'พร้อมขาย (> Min ขั้นต่ำ)',
          value: readyCount,
          numFmt: '#,##0" รุ่น"',
          sub: `${enriched.length > 0 ? ((readyCount / enriched.length) * 100).toFixed(1) : '0.0'}% ของสินค้าทั้งหมด`,
          palette: 'mint',
        },
        {
          label: 'ใกล้หมด / ต่ำกว่า Min',
          value: lowCount,
          numFmt: '#,##0" รุ่น"',
          sub: lowCount > 0 ? 'ควรเติมสต๊อกเพิ่ม' : 'สต๊อกพร้อมขายทุกรุ่น',
          palette: lowCount > 0 ? 'rose' : 'sky',
        },
        {
          label: canViewCosts ? 'มูลค่าสต๊อกคงเหลือ' : 'จำนวนคงเหลือรวม',
          value: canViewCosts ? Math.round(totalStockValueBaht) : totalUnits,
          numFmt: canViewCosts ? '"฿"#,##0' : '#,##0" ชิ้น"',
          sub: `คงเหลือรวม ${totalUnits.toLocaleString('th-TH')} หน่วย`,
          palette: 'butter',
        },
      ],
      2,
      0
    );

    dash.getRow(kpiEndRow).height = 10;
    const chRow = kpiEndRow + 1;
    drawSectionHeader(dash, chRow, 1, 8, '10 อันดับสินค้าที่มีสต๊อกคงเหลือสูงสุด', 'FFE3F6EE', 'FF1F6F56');

    const topStock = [...enriched].sort((a, b) => b.onHand - a.onHand).slice(0, 10);
    const stockChartImg = renderHorizontalBarChartBase64(
      'สินค้าคงเหลือสูงสุด 10 อันดับแรก (หน่วย)',
      topStock.map((item) => ({
        label: item.p.name,
        value: item.onHand,
        tipLabel: `${item.onHand.toLocaleString('th-TH')} ${item.p.unit} (Min: ${item.minStock})`,
      }))
    );

    const imgStart = chRow + 1;
    for (let r = imgStart; r < imgStart + 15; r++) dash.getRow(r).height = 20;
    embedChartPng(wb, dash, stockChartImg, 0.15, imgStart - 0.7, 760, 326);

    // Sheet 2: รายการสินค้า (Detail Sheet)
    const ws = wb.addWorksheet('รายการสินค้า', {
      properties: { tabColor: { argb: 'FFA5DFC7' } },
    });
    const totalCols = canViewCosts ? 13 : 12;
    ws.columns = [
      { width: 8 },
      { width: 15 },
      { width: 28 },
      { width: 18 },
      { width: 10 },
      { width: 12 },
      { width: 14 },
      { width: 12 },
      { width: 15 },
      { width: 17 },
      { width: 15 },
      { width: 14 },
      ...(canViewCosts ? [{ width: 16 }] : []),
    ];
    drawHeroBanner(ws, 'รายการสินค้า ราคา และสต๊อกคงเหลือทั้งหมด', `จำนวน ${enriched.length} รายการ · อ้างอิงฐานข้อมูลจริง`, totalCols);
    ws.views = [{ state: 'frozen', xSplit: 3, ySplit: 4, showGridLines: true }];

    const headers = [
      'ลำดับ',
      'SKU',
      'ชื่อสินค้า / รุ่น',
      'หมวดหมู่',
      'หน่วย',
      'คงเหลือ',
      'ขายออกสะสม',
      'Min Stock',
      'ราคาปลีก (฿)',
      'ราคาส่งมาตรฐาน (฿)',
      'ราคาขั้นต่ำ (฿)',
      'สถานะสต๊อก',
      ...(canViewCosts ? ['ต้นทุนเฉลี่ย (฿)'] : []),
    ];
    const hR = ws.getRow(4);
    headers.forEach((h, i) => {
      const cell = hR.getCell(i + 1);
      cell.value = h;
      cell.alignment = { vertical: 'middle', horizontal: i === 0 || i === 4 || i === 11 ? 'center' : i <= 3 ? 'left' : 'right' };
    });
    styleTableHeaderRow(hR, 1, totalCols);

    enriched.forEach((item, idx) => {
      const r = ws.getRow(5 + idx);
      r.height = 20;
      const zebra = idx % 2 === 1;
      const isReady = item.onHand > item.minStock;
      r.getCell(1).value = idx + 1;
      styleDataCell(r.getCell(1), { zebra, align: 'center' });
      r.getCell(2).value = item.p.sku;
      styleDataCell(r.getCell(2), { zebra, align: 'left' });
      r.getCell(3).value = item.p.name;
      styleDataCell(r.getCell(3), { zebra, align: 'left', bold: true });
      r.getCell(4).value = item.p.category || '-';
      styleDataCell(r.getCell(4), { zebra, align: 'left' });
      r.getCell(5).value = item.p.unit;
      styleDataCell(r.getCell(5), { zebra, align: 'center' });
      r.getCell(6).value = item.onHand;
      styleDataCell(r.getCell(6), {
        zebra,
        align: 'right',
        bold: true,
        colorArgb: isReady ? 'FF1F6F56' : 'FFA63C60',
        numFmt: '#,##0',
      });
      r.getCell(7).value = item.totalOut;
      styleDataCell(r.getCell(7), { zebra, align: 'right', numFmt: '#,##0' });
      r.getCell(8).value = item.minStock;
      styleDataCell(r.getCell(8), { zebra, align: 'right', numFmt: '#,##0' });
      r.getCell(9).value = item.retailBaht;
      styleDataCell(r.getCell(9), { zebra, align: 'right', numFmt: '#,##0' });
      r.getCell(10).value = item.wholesaleBaht;
      styleDataCell(r.getCell(10), { zebra, align: 'right', bold: true, numFmt: '#,##0' });
      r.getCell(11).value = item.minSellBaht;
      styleDataCell(r.getCell(11), { zebra, align: 'right', numFmt: '#,##0' });
      r.getCell(12).value = !item.p.isActive ? 'ปิดการขาย' : isReady ? 'พร้อมขาย (>Min)' : 'ต่ำกว่า Min';
      styleDataCell(r.getCell(12), {
        zebra,
        align: 'center',
        fillArgb: !item.p.isActive ? 'FFF1EFF5' : isReady ? 'FFE3F6EE' : 'FFFDE8EE',
        colorArgb: !item.p.isActive ? 'FF6E6771' : isReady ? 'FF1F6F56' : 'FFA63C60',
      });
      if (canViewCosts) {
        r.getCell(13).value = item.costBaht;
        styleDataCell(r.getCell(13), { zebra, align: 'right', numFmt: '#,##0' });
      }
    });

    if (enriched.length > 0) {
      const sumR = ws.getRow(5 + enriched.length);
      const lastR = 4 + enriched.length;
      sumR.getCell(1).value = '';
      sumR.getCell(2).value = '';
      sumR.getCell(3).value = `รวมทั้งหมด (${enriched.length} รายการ)`;
      sumR.getCell(6).value = { formula: `SUM(F5:F${lastR})` };
      sumR.getCell(6).numFmt = '#,##0';
      sumR.getCell(6).alignment = { vertical: 'middle', horizontal: 'right' };
      sumR.getCell(7).value = { formula: `SUM(G5:G${lastR})` };
      sumR.getCell(7).numFmt = '#,##0';
      sumR.getCell(7).alignment = { vertical: 'middle', horizontal: 'right' };
      styleTotalRow(sumR, 1, totalCols);
    }

    await downloadExcelWorkbook(wb, `LuxuryWatch_Products_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const getFallbackImage = (p: Product) => {
    if (p.imageUrl) return p.imageUrl;
    if (p.category?.includes('อะไหล่')) {
      return '/src/assets/images/watch_movement_parts_1797326463873.jpg';
    }
    if (p.name.includes('ไม้')) {
      return '/src/assets/images/watch_silver_walnut_1797326461809.jpg';
    }
    return '/src/assets/images/watch_chronograph_luxury_1797326463073.jpg';
  };

  return (
    <div className="space-y-6">
      {/* Compact Pastel KPI Strip */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="rounded-xl border border-[#C7EBDC] dark:border-white/10 bg-[#E8F8F1] dark:bg-[#192E27] p-4">
          <div className="text-xs text-[#1E7257] dark:text-[#9BE8CA]">สินค้าพร้อมขาย (&gt; Min)</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-[#16533F] dark:text-white mt-1">
            {formatNumber(stats.readyStockCount)}{' '}
            <span className="text-xs font-normal">/ {formatNumber(stats.activeCount)} รุ่น</span>
          </div>
          <div className="text-[11px] text-[#1E7257]/80 dark:text-[#9BE8CA]/75 mt-0.5">
            สต๊อกมากกว่า Min ขั้นต่ำ
          </div>
        </div>

        <div className="rounded-xl border border-[#DFD6EA] dark:border-white/10 bg-[#F4F0FC] dark:bg-[#231F33] p-4">
          <div className="text-xs text-[#5B478A] dark:text-[#CFC3F7]">สต๊อกคงเหลือรวม</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-[#36285A] dark:text-white mt-1">
            {formatNumber(stats.totalOnHand)} <span className="text-xs font-normal">ชิ้น</span>
          </div>
          <div className="text-[11px] text-[#5B478A]/80 dark:text-[#CFC3F7]/75 mt-0.5">
            ทั้งหมด {formatNumber(stats.totalCount)} รุ่นในระบบ
          </div>
        </div>

        <div className="rounded-xl border border-[#C9E3F7] dark:border-white/10 bg-[#EAF4FC] dark:bg-[#1A2B38] p-4">
          <div className="text-xs text-[#226191] dark:text-[#AED9FA]">ยอดขายออกสะสม</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-[#18466B] dark:text-white mt-1">
            {formatNumber(stats.totalOut)} <span className="text-xs font-normal">ชิ้น</span>
          </div>
          <div className="text-[11px] text-[#226191]/80 dark:text-[#AED9FA]/75 mt-0.5">
            บันทึกในฐานข้อมูล
          </div>
        </div>

        <div className="rounded-xl border border-[#F7CFDD] dark:border-white/10 bg-[#FDF0F4] dark:bg-[#331E27] p-4">
          <div className="text-xs text-[#A73A60] dark:text-[#FBBBD0]">ต่ำกว่า / เท่ากับ Min Stock</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-[#7C2744] dark:text-white mt-1">
            {formatNumber(stats.lowStockCount)} <span className="text-xs font-normal">รุ่น</span>
          </div>
          <div className="text-[11px] text-[#A73A60]/80 dark:text-[#FBBBD0]/75 mt-0.5">
            {stats.lowStockCount === 0 ? 'พร้อมขายทุกรุ่นเกิน Min แล้ว' : 'กดเติมสต๊อกด้านล่างได้ทันที'}
          </div>
        </div>
      </section>

      {/* Restock Status / Action Bar */}
      {(stats.lowStockCount > 0 || products.length === 0 || restockMsg) && (
        <section className="rounded-xl border border-[#C7EBDC] dark:border-white/10 bg-[#F4FBF8] dark:bg-[#182621] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs">
            <CheckCircle2 className="w-4 h-4 text-[#1E7257] dark:text-[#87D6B8] shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-semibold text-[#16533F] dark:text-[#D5F5E9]">
                {products.length === 0
                  ? 'ยังไม่มีรายการสินค้าในฐานข้อมูล'
                  : stats.lowStockCount > 0
                  ? `มีสินค้า ${formatNumber(stats.lowStockCount)} รุ่นที่คงเหลือต่ำกว่าหรือเท่ากับ Min ขั้นต่ำ`
                  : 'สินค้าทุกรุ่นมีจำนวนพร้อมขายมากกว่า Min ขั้นต่ำเรียบร้อยแล้ว'}
              </div>
              {restockMsg && (
                <div className="text-[#1E7257] dark:text-[#87D6B8] font-medium">{restockMsg}</div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {products.length === 0 ? (
              <button
                onClick={() => void handleBootstrapProductsFromLedger()}
                disabled={restocking}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1E7257] hover:bg-[#175B45] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${restocking ? 'animate-spin' : ''}`} />
                <span>{restocking ? 'กำลังนำเข้าสินค้า...' : 'สร้างรายการสินค้าพร้อมขาย (> Min) จากไฟล์ขาย'}</span>
              </button>
            ) : stats.lowStockCount > 0 ? (
              <>
                <label className="inline-flex items-center gap-1.5 text-xs text-[#16533F] dark:text-[#D5F5E9]">
                  <span>เติมเกิน Min อย่างน้อย</span>
                  <input
                    type="number"
                    min={1}
                    value={extraAboveMin}
                    onChange={(e) => setExtraAboveMin(e.target.value)}
                    className="w-16 px-2 py-1.5 rounded-lg border border-[#1E7257]/25 bg-white dark:bg-[#101A16] text-xs font-mono text-center"
                  />
                  <span>ชิ้น</span>
                </label>
                <button
                  onClick={() => void handleBulkRestockAboveMin()}
                  disabled={restocking}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1E7257] hover:bg-[#175B45] text-white text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <PackagePlus className="w-4 h-4" />
                  <span>{restocking ? 'กำลังเติมสต๊อก...' : 'เติมสต๊อกทุกรายการให้พร้อมขาย (> Min)'}</span>
                </button>
              </>
            ) : null}
          </div>
        </section>
      )}

      {/* Toolbar: Search, Category, Status, View Toggle & Actions */}
      <section className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#24262C]/50 dark:text-[#F5F3EE]/50" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหาชื่อรุ่น, SKU, Barcode เช่น N;61, เครื่องถ่าน..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent text-xs"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="กรองตามหมวดหมู่"
            className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E] text-xs"
          >
            <option value="all">หมวดหมู่: ทั้งหมด</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            aria-label="กรองตามสถานะ"
            className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E] text-xs"
          >
            <option value="all">สถานะ: ทั้งหมด</option>
            <option value="ready_stock">พร้อมขาย (&gt; Min Stock)</option>
            <option value="low_stock">ต่ำกว่า / เท่ากับ Min Stock</option>
            <option value="active">เปิดขายทั้งหมด</option>
            <option value="inactive">ปิดการขาย</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center border border-[#101014]/15 dark:border-white/15 rounded-lg overflow-hidden">
            <button
              onClick={() => setViewMode('table')}
              title="แสดงแบบตาราง"
              aria-label="แสดงแบบตาราง"
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs cursor-pointer ${
                viewMode === 'table'
                  ? 'bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] font-medium'
                  : 'text-[#24262C]/75 dark:text-[#F5F3EE]/75'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>ตาราง</span>
            </button>
            <button
              onClick={() => setViewMode('grid')}
              title="แสดงแบบการ์ดรูปภาพ"
              aria-label="แสดงแบบการ์ดรูปภาพ"
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] font-medium'
                  : 'text-[#24262C]/75 dark:text-[#F5F3EE]/75'
              }`}
            >
              <Grid className="w-3.5 h-3.5" />
              <span>การ์ด</span>
            </button>
          </div>

          <button
            onClick={handleExportProductsExcel}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 text-xs font-medium cursor-pointer disabled:opacity-45 hover:bg-[#101014]/5 dark:hover:bg-white/5"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#16866D]" />
            <span>Excel</span>
          </button>

          {canManage && (
            <button
              onClick={() => openEditor()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>เพิ่มสินค้าใหม่</span>
            </button>
          )}
        </div>
      </section>

      {filtered.length === 0 ? (
        <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-12 text-center space-y-2">
          <div className="text-sm font-medium text-[#24262C] dark:text-[#F5F3EE]">
            ไม่พบรายการสินค้าที่ตรงกับเงื่อนไข
          </div>
          <p className="text-xs text-[#24262C]/60 dark:text-[#F5F3EE]/60">
            ลองล้างคำค้นหา เพิ่มสินค้าใหม่ หรือซิงค์ข้อมูลรายการขายจากหน้าสรุปยอดขายประจำปีเพื่อสร้างรายการสินค้าอัตโนมัติ
          </p>
        </div>
      ) : viewMode === 'table' ? (
        <section className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#101014]/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 bg-[#FAF8F6] dark:bg-white/[0.02]">
            <div className="text-xs font-semibold text-[#24262C] dark:text-[#F5F3EE]">
              ตารางรายการสินค้าและอะไหล่ ({formatNumber(filtered.length)} รุ่น)
            </div>
            <div className="text-[11px] text-[#24262C]/60 dark:text-[#F5F3EE]/55">
              คลิกหัวตารางเพื่อเรียงลำดับ · ราคาและสต๊อกแสดงเป็นตัวเลขเรียงแนวตั้ง
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#101014]/10 dark:border-white/10 bg-[#F5F3EE]/70 dark:bg-white/5 text-[#24262C]/70 dark:text-[#F5F3EE]/65">
                  <th className="py-3 pl-5 pr-2 text-left font-medium w-10">#</th>
                  <th className="py-3 px-3 text-left font-medium min-w-[240px]">
                    <button
                      onClick={() => toggleSort('name')}
                      className="inline-flex items-center gap-1 hover:text-[#101014] dark:hover:text-white cursor-pointer"
                    >
                      <span>สินค้า / รหัส SKU</span>
                      <ArrowUpDown className="w-3 h-3 opacity-60" />
                    </button>
                  </th>
                  <th className="py-3 px-3 text-left font-medium">หมวดหมู่ · หน่วย</th>
                  <th className="py-3 px-3 text-right font-medium">
                    <button
                      onClick={() => toggleSort('stock')}
                      className="inline-flex items-center gap-1 hover:text-[#101014] dark:hover:text-white cursor-pointer"
                    >
                      <span>คงเหลือ</span>
                      <ArrowUpDown className="w-3 h-3 opacity-60" />
                    </button>
                  </th>
                  <th className="py-3 px-3 text-right font-medium">ขายออกสะสม</th>
                  <th className="py-3 px-3 text-right font-medium">
                    <button
                      onClick={() => toggleSort('retail')}
                      className="inline-flex items-center gap-1 hover:text-[#101014] dark:hover:text-white cursor-pointer"
                    >
                      <span>ราคาปลีก</span>
                      <ArrowUpDown className="w-3 h-3 opacity-60" />
                    </button>
                  </th>
                  <th className="py-3 px-3 text-right font-medium">
                    <button
                      onClick={() => toggleSort('wholesale')}
                      className="inline-flex items-center gap-1 hover:text-[#101014] dark:hover:text-white cursor-pointer"
                    >
                      <span>ราคาส่งมาตรฐาน</span>
                      <ArrowUpDown className="w-3 h-3 opacity-60" />
                    </button>
                  </th>
                  {canViewCosts && (
                    <th className="py-3 px-3 text-right font-medium">
                      <button
                        onClick={() => toggleSort('cost')}
                        className="inline-flex items-center gap-1 hover:text-[#101014] dark:hover:text-white cursor-pointer"
                      >
                        <span>ต้นทุนเฉลี่ย</span>
                        <ArrowUpDown className="w-3 h-3 opacity-60" />
                      </button>
                    </th>
                  )}
                  <th className="py-3 px-3 text-left font-medium">สถานะ</th>
                  <th className="py-3 pl-3 pr-5 text-right font-medium">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#101014]/6 dark:divide-white/6">
                {filtered.map((p, idx) => {
                  const s = stockMap.get(p.id);
                  const onHand = s?.onHand || 0;
                  const avail = s?.avail || 0;
                  const totalOut = s?.totalOut || 0;
                  const minQty = p.minStock ?? 5;
                  const isLow = p.isActive && avail <= minQty;
                  const cost = productCosts[p.id]?.weightedAvgCostSatang;

                  return (
                    <tr
                      key={p.id}
                      className="hover:bg-[#FAF7FB] dark:hover:bg-white/[0.03] transition-colors"
                    >
                      <td className="py-3 pl-5 pr-2 font-mono text-[#24262C]/50 dark:text-[#F5F3EE]/45 tabular-nums">
                        {String(idx + 1).padStart(2, '0')}
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-3">
                          <img
                            src={getFallbackImage(p)}
                            alt={p.name}
                            referrerPolicy="no-referrer"
                            className="w-10 h-10 rounded-lg object-cover border border-[#101014]/10 dark:border-white/10 shrink-0 bg-[#F5F3EE] dark:bg-white/5"
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-[#101014] dark:text-[#F5F3EE] truncate">
                              {p.name}
                            </div>
                            <div className="text-[11px] font-mono text-[#24262C]/60 dark:text-[#F5F3EE]/55 truncate">
                              {p.sku}
                              {p.location ? ` · ${p.location}` : ''}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-[#24262C]/80 dark:text-[#F5F3EE]/75 whitespace-nowrap">
                        <div>{p.category || 'นาฬิกา'}</div>
                        <div className="text-[11px] text-[#24262C]/55 dark:text-[#F5F3EE]/50">
                          หน่วย: {p.unit}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div
                          className={`font-semibold ${
                            onHand === 0
                              ? 'text-[#B83254] dark:text-[#FDA4BA]'
                              : isLow
                              ? 'text-[#B45309] dark:text-[#FCD34D]'
                              : 'text-[#16866D] dark:text-[#7CE0BA]'
                          }`}
                        >
                          {formatNumber(onHand)} {p.unit}
                        </div>
                        <div className="text-[10px] text-[#24262C]/55 dark:text-[#F5F3EE]/50">
                          Min {formatNumber(minQty)}{' '}
                          {avail > minQty
                            ? `· สูงกว่า Min +${formatNumber(avail - minQty)}`
                            : `· ต้องเติม +${formatNumber(minQty - avail + 1)}`}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#24262C]/80 dark:text-[#F5F3EE]/75 whitespace-nowrap">
                        {formatNumber(totalOut)} {p.unit}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {p.retailPriceSatang ? formatTHB(p.retailPriceSatang) : '—'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums font-medium whitespace-nowrap">
                        {p.wholesalePriceSatang ? formatTHB(p.wholesalePriceSatang) : '—'}
                      </td>
                      {canViewCosts && (
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-[#9A6E1C] dark:text-[#C9A45C] whitespace-nowrap">
                          {cost !== undefined && cost > 0 ? formatTHB(cost) : '—'}
                        </td>
                      )}
                      <td className="py-3 px-3 whitespace-nowrap">
                        {!p.isActive ? (
                          <span className="text-[#DC2626] font-medium">ปิดการขาย</span>
                        ) : onHand === 0 ? (
                          <span className="text-[#B83254] dark:text-[#FDA4BA] font-medium">
                            รอรับเข้าสต๊อก
                          </span>
                        ) : isLow ? (
                          <span className="text-[#B45309] dark:text-[#FCD34D] font-medium">
                            ใกล้หมด (≤ Min)
                          </span>
                        ) : (
                          <span className="text-[#16866D] dark:text-[#7CE0BA] font-medium">
                            พร้อมขาย (&gt; Min)
                          </span>
                        )}
                      </td>
                      <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => void showQr(p)}
                            title="พิมพ์ QR / Barcode"
                            aria-label={`QR ${p.name}`}
                            className="p-1.5 rounded-lg border border-[#101014]/12 dark:border-white/15 hover:border-[#C9A45C] cursor-pointer"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                          </button>
                          {canManage && (
                            <>
                              <button
                                onClick={() => openQuickRestock(p)}
                                title="เติมสต๊อก"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#1E7257]/30 text-[#1E7257] dark:text-[#7CE0BA] hover:bg-[#1E7257]/10 cursor-pointer font-medium"
                              >
                                <PackagePlus className="w-3 h-3" />
                                <span>เติมสต๊อก</span>
                              </button>
                              <button
                                onClick={() => openEditor(p)}
                                title="แก้ไขสินค้า"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#101014]/12 dark:border-white/15 hover:border-[#C9A45C] cursor-pointer font-medium"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>แก้ไข</span>
                              </button>
                              <button
                                onClick={async () => {
                                  if (!firebaseUser) return;
                                  await archiveProduct(firebaseUser.uid, p.id, !p.isActive);
                                  await refreshAll();
                                }}
                                title={p.isActive ? 'ปิดการขาย' : 'เปิดขาย'}
                                aria-label={p.isActive ? `ปิดการขาย ${p.name}` : `เปิดขาย ${p.name}`}
                                className="p-1.5 rounded-lg border border-[#101014]/12 dark:border-white/15 hover:border-[#C9A45C] cursor-pointer"
                              >
                                <Power
                                  className={`w-3.5 h-3.5 ${
                                    p.isActive ? 'text-[#16866D]' : 'text-[#DC2626]'
                                  }`}
                                />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filtered.map((p) => {
            const qty = stockMap.get(p.id)?.onHand || 0;
            const cost = canViewCosts ? productCosts[p.id]?.weightedAvgCostSatang : undefined;
            return (
              <div
                key={p.id}
                className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl overflow-hidden flex flex-col"
              >
                <div className="aspect-[4/3] bg-[#101014]/5 dark:bg-white/5 overflow-hidden">
                  <img
                    src={getFallbackImage(p)}
                    alt={p.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-4 space-y-2 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="text-[11px] text-[#24262C]/60 dark:text-[#F5F3EE]/60">
                      {p.sku} · {p.category} · {!p.isActive ? 'ปิดการขาย' : `คงเหลือ ${formatNumber(qty)} ${p.unit}`}
                    </div>
                    <h3 className="text-base font-semibold mt-0.5">{p.name}</h3>
                  </div>
                  <div className="pt-2 border-t border-[#101014]/10 dark:border-white/10 space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="text-[#24262C]/60 dark:text-[#F5F3EE]/60">ปลีก / ส่ง</span>
                      <span className="font-mono tabular-nums">
                        {formatTHB(p.retailPriceSatang)} / {formatTHB(p.wholesalePriceSatang)}
                      </span>
                    </div>
                    {canViewCosts && (
                      <div className="flex justify-between">
                        <span className="text-[#24262C]/60 dark:text-[#F5F3EE]/60">ต้นทุนเฉลี่ย</span>
                        <span className="font-mono tabular-nums text-[#C9A45C]">
                          {cost !== undefined ? formatTHB(cost) : '—'}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="pt-2 flex items-center justify-between gap-2">
                    <button
                      onClick={() => void showQr(p)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#101014]/15 dark:border-white/15 text-xs cursor-pointer"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      <span>QR / Barcode</span>
                    </button>
                    {canManage && (
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => openEditor(p)}
                          className="px-2.5 py-1.5 rounded border border-[#101014]/15 dark:border-white/15 text-xs cursor-pointer"
                        >
                          แก้ไข
                        </button>
                        <button
                          onClick={async () => {
                            if (!firebaseUser) return;
                            await archiveProduct(firebaseUser.uid, p.id, !p.isActive);
                            await refreshAll();
                          }}
                          title={p.isActive ? 'ปิดการขาย' : 'เปิดขาย'}
                          className="p-1.5 rounded border border-[#101014]/15 dark:border-white/15 cursor-pointer"
                        >
                          <Power className={`w-3.5 h-3.5 ${p.isActive ? 'text-[#16866D]' : 'text-[#DC2626]'}`} />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Product Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 overflow-y-auto">
          <form
            onSubmit={handleSave}
            className="w-full max-w-2xl bg-white dark:bg-[#18191E] border border-[#101014]/15 dark:border-white/15 rounded-xl p-6 space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">{editing ? `แก้ไขสินค้า ${editing.name}` : 'เพิ่มสินค้าใหม่'}</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block mb-1 font-medium">ชื่อสินค้า / รุ่น (ตาม Excel)</label>
                <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="เช่น N;01, N;55(ทอง)" className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent" />
              </div>
              <div>
                <label className="block mb-1 font-medium">SKU</label>
                <input required value={sku} onChange={(e) => setSku(e.target.value)} placeholder="N-01" className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono" />
              </div>
              <div>
                <label className="block mb-1 font-medium">Barcode</label>
                <input value={barcode} onChange={(e) => setBarcode(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono" />
              </div>
              <div>
                <label className="block mb-1 font-medium">หมวดหมู่</label>
                <input value={category} onChange={(e) => setCategory(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent" />
              </div>
              <div>
                <label className="block mb-1 font-medium">หน่วยนับ</label>
                <input value={unit} onChange={(e) => setUnit(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent" />
              </div>
              <div>
                <label className="block mb-1 font-medium">สี / รูปแบบ</label>
                <input value={color} onChange={(e) => setColor(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent" />
              </div>
              <div>
                <label className="block mb-1 font-medium">ราคาขายปลีก (฿)</label>
                <input type="number" step="0.01" value={retailBaht} onChange={(e) => setRetailBaht(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono" />
              </div>
              <div>
                <label className="block mb-1 font-medium">ราคาขายส่งมาตรฐาน (฿)</label>
                <input type="number" step="0.01" value={wholesaleBaht} onChange={(e) => setWholesaleBaht(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono" />
              </div>
              <div>
                <label className="block mb-1 font-medium">ราคาขายขั้นต่ำ (฿)</label>
                <input type="number" step="0.01" value={minSellBaht} onChange={(e) => setMinSellBaht(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono" />
              </div>
              <div>
                <label className="block mb-1 font-medium">Min Stock แจ้งเตือน</label>
                <input type="number" min={0} value={minStock} onChange={(e) => setMinStock(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono" />
              </div>
              {!editing && (
                <div>
                  <label className="block mb-1 font-medium">จำนวนสต๊อกเริ่มต้น (พร้อมขาย &gt; Min)</label>
                  <input
                    type="number"
                    min={0}
                    value={initialStock}
                    onChange={(e) => setInitialStock(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono"
                  />
                </div>
              )}
              <div className="sm:col-span-2">
                <label className="block mb-1 font-medium">รูปภาพสินค้า (Firebase Storage หรือ URL)</label>
                <div className="flex gap-2">
                  <input value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="URL รูปภาพ" className="flex-1 px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent" />
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploading ? 'กำลังอัปโหลด...' : 'อัปโหลดรูป'}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        setUploading(true);
                        try {
                          const url = await uploadProductImage(editing?.id || sku || 'temp', f);
                          setImageUrl(url);
                        } finally {
                          setUploading(false);
                        }
                      }}
                    />
                  </label>
                </div>
              </div>
            </div>

            {canViewCosts && (
              <div className="pt-3 border-t border-[#101014]/10 dark:border-white/10 space-y-2">
                <div className="text-xs font-semibold text-[#C9A45C]">โครงสร้างต้นทุน &amp; BOM (เฉพาะผู้มีสิทธิ์)</div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
                  {[
                    ['ราคาซื้อสำเร็จ', purchaseCost, setPurchaseCost],
                    ['ค่าตัวเรือน', caseCost, setCaseCost],
                    ['ค่ากล่อง', boxCost, setBoxCost],
                    ['ค่าเครื่อง', movementCost, setMovementCost],
                    ['ค่าเข็ม', handsCost, setHandsCost],
                    ['ค่าน็อต', screwCost, setScrewCost],
                    ['ค่ากระจก', glassCost, setGlassCost],
                    ['ค่าประกอบ', laborCost, setLaborCost],
                    ['ค่าขนส่งเข้า', shippingInCost, setShippingInCost],
                    ['ต้นทุนอื่นๆ', extraCost, setExtraCost],
                  ].map(([lbl, val, setter]) => (
                    <div key={String(lbl)}>
                      <label className="block mb-0.5 text-[#24262C]/65 dark:text-[#F5F3EE]/65">{String(lbl)}</label>
                      <input
                        type="number"
                        step="0.01"
                        value={String(val)}
                        onChange={(e) => (setter as (v: string) => void)(e.target.value)}
                        className="w-full px-2 py-1.5 rounded border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-[#101014]/10 dark:border-white/10">
              <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 text-xs cursor-pointer">
                ยกเลิก
              </button>
              <button type="submit" disabled={saving} className="px-5 py-2 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-semibold cursor-pointer">
                {saving ? 'กำลังบันทึก...' : 'บันทึกสินค้า'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quick Restock Modal */}
      {restockTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <form
            onSubmit={handleQuickRestockSubmit}
            className="bg-white dark:bg-[#18191E] border border-[#101014]/15 dark:border-white/15 rounded-xl p-6 space-y-4 max-w-sm w-full"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">เติมสต๊อกสินค้า</h3>
              <button type="button" onClick={() => setRestockTarget(null)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs space-y-1 bg-[#F5F3EE] dark:bg-white/5 p-3 rounded-lg">
              <div className="font-semibold text-sm">{restockTarget.name}</div>
              <div className="text-[#24262C]/70 dark:text-[#F5F3EE]/70 font-mono tabular-nums">
                คงเหลือปัจจุบัน: {formatNumber(stockMap.get(restockTarget.id)?.onHand || 0)} {restockTarget.unit} · Min:{' '}
                {formatNumber(restockTarget.minStock ?? 5)}
              </div>
            </div>
            <div className="text-xs">
              <label className="block mb-1 font-medium">จำนวนที่ต้องการเติมเพิ่ม ({restockTarget.unit})</label>
              <input
                type="number"
                min={1}
                required
                value={restockQty}
                onChange={(e) => setRestockQty(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-transparent font-mono"
              />
              <div className="text-[11px] text-[#16866D] dark:text-[#7CE0BA] mt-1 font-mono tabular-nums">
                หลังเติมจะมีคงเหลือ{' '}
                {formatNumber((stockMap.get(restockTarget.id)?.onHand || 0) + Math.max(0, Number(restockQty || 0)))}{' '}
                {restockTarget.unit}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRestockTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 text-xs cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={restocking}
                className="px-4 py-2 rounded-lg bg-[#1E7257] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {restocking ? 'กำลังบันทึก...' : 'ยืนยันเติมสต๊อก'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* QR / Barcode Print Modal */}
      {qrPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white dark:bg-[#18191E] border border-[#101014]/15 dark:border-white/15 rounded-xl p-6 text-center space-y-4 max-w-xs w-full">
            <h3 className="text-sm font-semibold">{qrPreview.title}</h3>
            <img src={qrPreview.url} alt={qrPreview.title} className="mx-auto w-44 h-44 rounded" />
            <div className="flex justify-center gap-2">
              <button onClick={() => window.print()} className="px-4 py-2 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs cursor-pointer">
                พิมพ์สติ๊กเกอร์
              </button>
              <button onClick={() => setQrPreview(null)} className="px-4 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 text-xs cursor-pointer">
                ปิด
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
