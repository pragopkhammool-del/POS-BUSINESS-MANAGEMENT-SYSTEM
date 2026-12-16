import React, { useEffect, useState } from 'react';
import { Printer } from 'lucide-react';
import { useStoreData } from '../contexts/StoreDataContext';
import { getSaleItems } from '../services/salesService';
import type { Sale, SaleItem } from '../types/domain';
import { formatTHB, formatThaiDate } from '../utils/formatters';

type DocKind = 'invoice' | 'receipt' | 'quotation' | 'delivery_note' | 'statement';

export function DocumentsPage() {
  const { sales, customers, settings } = useStoreData();
  const [selectedSaleId, setSelectedSaleId] = useState('');
  const [docKind, setDocKind] = useState<DocKind>('invoice');
  const [paperSize, setPaperSize] = useState<'a4' | '80mm' | '58mm'>('a4');
  const [items, setItems] = useState<SaleItem[]>([]);

  const selectedSale: Sale | null = sales.find((s) => s.id === selectedSaleId) || sales[0] || null;
  const selectedCustomer = selectedSale ? customers.find((c) => c.id === selectedSale.customerId) : null;

  useEffect(() => {
    if (selectedSale) {
      void getSaleItems(selectedSale.id).then(setItems).catch(() => setItems([]));
    }
  }, [selectedSale?.id]);

  const docTitles: Record<DocKind, string> = {
    invoice: 'ใบแจ้งหนี้ / ใบกำกับรายการขาย',
    receipt: 'ใบเสร็จรับเงิน (RECEIPT)',
    quotation: 'ใบเสนอราคา (QUOTATION)',
    delivery_note: 'ใบส่งสินค้า (DELIVERY NOTE)',
    statement: 'ใบแจ้งยอดลูกหนี้ (CUSTOMER STATEMENT)',
  };

  return (
    <div className="space-y-6">
      <div className="no-print bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={selectedSale?.id || ''}
            onChange={(e) => setSelectedSaleId(e.target.value)}
            className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E]"
          >
            {sales.length === 0 ? (
              <option value="">ยังไม่มีเอกสารขาย</option>
            ) : (
              sales.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.documentNumber} · {s.customerNameSnapshot} ({formatTHB(s.grandTotalSatang)})
                </option>
              ))
            )}
          </select>

          <select
            value={docKind}
            onChange={(e) => setDocKind(e.target.value as DocKind)}
            className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E]"
          >
            <option value="invoice">ใบแจ้งหนี้ (INV)</option>
            <option value="receipt">ใบเสร็จรับเงิน (REC)</option>
            <option value="delivery_note">ใบส่งสินค้า (DO)</option>
            <option value="quotation">ใบเสนอราคา (QT)</option>
            <option value="statement">ใบแจ้งยอดลูกค้า (Statement)</option>
          </select>

          <select
            value={paperSize}
            onChange={(e) => setPaperSize(e.target.value as 'a4' | '80mm' | '58mm')}
            className="px-3 py-2 rounded-lg border border-[#101014]/15 dark:border-white/15 bg-white dark:bg-[#18191E]"
          >
            <option value="a4">ขนาด A4</option>
            <option value="80mm">ใบเสร็จความร้อน 80mm</option>
            <option value="58mm">ใบเสร็จความร้อน 58mm</option>
          </select>
        </div>

        <button
          onClick={() => window.print()}
          disabled={!selectedSale}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-medium cursor-pointer disabled:opacity-45"
        >
          <Printer className="w-4 h-4" />
          <span>พิมพ์ / บันทึกเป็น PDF</span>
        </button>
      </div>

      {!selectedSale ? (
        <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-12 text-center text-sm text-[#24262C]/60 dark:text-[#F5F3EE]/60">
          ยังไม่มีข้อมูลเอกสารในระบบ
        </div>
      ) : (
        <div
          className={`mx-auto bg-white text-[#101014] border border-[#101014]/15 rounded-xl shadow-sm p-8 space-y-6 ${
            paperSize === '58mm' ? 'max-w-[260px] p-4 text-[11px]' : paperSize === '80mm' ? 'max-w-[340px] p-5 text-xs' : 'max-w-[820px] text-xs'
          }`}
        >
          <div className="flex flex-wrap justify-between gap-4 border-b border-[#101014]/15 pb-4">
            <div>
              <h2 className="font-display text-2xl font-bold text-[#101014]">{settings.shopName}</h2>
              <p className="text-[#24262C]/75 mt-0.5">{settings.address || 'กรุงเทพมหานคร, ประเทศไทย'}</p>
              <p className="text-[#24262C]/75">
                {settings.phone ? `โทร ${settings.phone}` : ''} {settings.taxId ? `· เลขผู้เสียภาษี ${settings.taxId}` : ''}
              </p>
            </div>
            <div className="text-right">
              <div className="text-base font-bold text-[#C9A45C]">{docTitles[docKind]}</div>
              <div className="font-mono mt-1">เลขที่: {selectedSale.documentNumber}</div>
              <div className="font-mono">วันที่: {formatThaiDate(selectedSale.dateKey, settings.yearFormat)}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#F5F3EE] p-4 rounded-lg">
            <div>
              <div className="font-semibold">ลูกค้า: {selectedSale.customerNameSnapshot}</div>
              <div>ที่อยู่: {selectedCustomer?.address || selectedSale.shippingAddress || '—'}</div>
              <div>โทร: {selectedCustomer?.phone || '—'}</div>
            </div>
            <div className="sm:text-right">
              <div>ช่องทางขาย: {selectedSale.saleChannel}</div>
              <div>วิธีชำระ: {selectedSale.paymentMethod}</div>
              <div>สถานะ: {selectedSale.status}</div>
            </div>
          </div>

          <table className="w-full">
            <thead>
              <tr className="border-b border-[#101014]/20 text-left">
                <th className="py-2 pr-2">#</th>
                <th className="py-2 pr-2">รายการสินค้า</th>
                <th className="py-2 pr-2 text-right">จำนวน</th>
                <th className="py-2 pr-2 text-right">ราคา/หน่วย</th>
                <th className="py-2 text-right">รวม</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#101014]/10">
              {items.map((it, idx) => (
                <tr key={it.id}>
                  <td className="py-2 pr-2 font-mono">{idx + 1}</td>
                  <td className="py-2 pr-2">{it.productNameSnapshot}</td>
                  <td className="py-2 pr-2 text-right font-mono tabular-nums">{it.quantity}</td>
                  <td className="py-2 pr-2 text-right font-mono tabular-nums">{formatTHB(it.unitPriceSatang)}</td>
                  <td className="py-2 text-right font-mono tabular-nums font-medium">{formatTHB(it.lineTotalSatang)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="border-t border-[#101014]/20 pt-4 space-y-1.5 text-right font-mono">
            <div>รวมเป็นเงิน: {formatTHB(selectedSale.subtotalSatang)}</div>
            {selectedSale.discountSatang > 0 && <div>ส่วนลด: -{formatTHB(selectedSale.discountSatang)}</div>}
            {(selectedSale.shippingSatang || 0) > 0 && <div>ค่าจัดส่ง: {formatTHB(selectedSale.shippingSatang)}</div>}
            <div className="text-base font-bold text-[#101014]">
              ยอดสุทธิ: {formatTHB(selectedSale.grandTotalSatang)}
            </div>
            <div>ชำระแล้ว: {formatTHB(selectedSale.paidAmountSatang)} · ค้างชำระ: {formatTHB(selectedSale.outstandingSatang)}</div>
          </div>

          {settings.bankInfo && (
            <div className="pt-3 border-t border-dashed border-[#101014]/20 text-[11px] text-[#24262C]/75">
              ข้อมูลบัญชีธนาคาร: {settings.bankInfo}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
