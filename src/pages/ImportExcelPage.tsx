import React, { useEffect, useState } from 'react';
import { Upload, FileSpreadsheet, AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useStoreData } from '../contexts/StoreDataContext';
import {
  classifyExcelSheet,
  commitExcelImportToFirestore,
  extractSheetPreview,
  listImportBatches,
  parseCustomerPriceMatrixSheet,
  parseExcelFile,
  parseTransactionsSheet,
  type ParsedCustomerPriceEntry,
  type ParsedTransactionRow,
  type ParsedWorkbookInfo,
  type ValidationIssue,
} from '../services/excelImportService';
import type { ImportBatch } from '../types/domain';
import { formatNumber, formatTHB } from '../utils/formatters';

export function ImportExcelPage() {
  const { firebaseUser, canManage } = useAuth();
  const { refreshAll } = useStoreData();

  const [workbookInfo, setWorkbookInfo] = useState<ParsedWorkbookInfo | null>(null);
  const [selectedSheet, setSelectedSheet] = useState('');
  const [txRows, setTxRows] = useState<ParsedTransactionRow[]>([]);
  const [priceEntries, setPriceEntries] = useState<ParsedCustomerPriceEntry[]>([]);
  const [issues, setIssues] = useState<ValidationIssue[]>([]);
  const [progress, setProgress] = useState(0);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<{
    batchId: string;
    importedRows: number;
    skippedRows: number;
    totalAmountSatang: number;
  } | null>(null);
  const [batches, setBatches] = useState<ImportBatch[]>([]);

  useEffect(() => {
    if (canManage) {
      void listImportBatches().then(setBatches).catch(() => {});
    }
  }, [canManage]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setResult(null);
    const info = await parseExcelFile(file);
    setWorkbookInfo(info);
    setSelectedSheet(info.sheetNames[0] || '');

    const txSheet = info.sheetNames.find((s) => classifyExcelSheet(s) === 'transactions');
    const priceSheet = info.sheetNames.find((s) => classifyExcelSheet(s) === 'customer_prices');

    const txParsed = txSheet ? parseTransactionsSheet(info.workbook, txSheet) : { rows: [], issues: [] };
    const priceParsed = priceSheet
      ? parseCustomerPriceMatrixSheet(info.workbook, priceSheet)
      : { entries: [], issues: [] };

    setTxRows(txParsed.rows);
    setPriceEntries(priceParsed.entries);
    setIssues([...txParsed.issues, ...priceParsed.issues]);
  };

  const handleCommit = async () => {
    if (!firebaseUser || !workbookInfo) return;
    setImporting(true);
    setProgress(5);
    try {
      const res = await commitExcelImportToFirestore(
        firebaseUser.uid,
        workbookInfo.fileName,
        txRows,
        priceEntries,
        issues,
        setProgress
      );
      setResult(res);
      await refreshAll();
      setBatches(await listImportBatches());
    } finally {
      setImporting(false);
    }
  };

  if (!canManage) {
    return (
      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-10 text-center text-sm text-[#DC2626]">
        เฉพาะผู้จัดการ ผู้ดูแลระบบ หรือเจ้าของกิจการเท่านั้นที่สามารถนำเข้าไฟล์ Excel ได้
      </div>
    );
  }

  const previewRows =
    workbookInfo && selectedSheet
      ? extractSheetPreview(workbookInfo.workbook, selectedSheet, 10)
      : [];

  const totalParsedAmountSatang = txRows.reduce((s, r) => s + r.totalSatang, 0);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-semibold">
          Excel Import Wizard — นำเข้าไฟล์ สำคัญรายงานจัดการงบปี 2569.xlsx
        </h2>
        <p className="text-xs text-[#24262C]/65 dark:text-[#F5F3EE]/60">
          แยกชีตข้อมูลต้นทาง (ไว้คีย์Transaction, ราคาส่งลูกค้า) ออกจากชีตรายงานสรุปอัตโนมัติ ป้องกันนำเข้าซ้ำ และตรวจสอบสูตรผิดพลาด
        </p>
      </div>

      {/* Step 1: Upload */}
      <div className="bg-white dark:bg-[#18191E] border border-dashed border-[#C9A45C]/60 rounded-xl p-8 text-center space-y-3">
        <FileSpreadsheet className="w-10 h-10 text-[#C9A45C] mx-auto" />
        <div className="text-sm font-medium">
          {workbookInfo ? `ไฟล์ที่เลือก: ${workbookInfo.fileName}` : 'อัปโหลดไฟล์ .xlsx หรือ .xls จากเครื่องของคุณ'}
        </div>
        <label className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-medium cursor-pointer">
          <Upload className="w-4 h-4" />
          <span>เลือกไฟล์ Excel</span>
          <input type="file" accept=".xlsx,.xls" className="hidden" onChange={handleFileUpload} />
        </label>
      </div>

      {/* Step 2: Sheet Classification & Preview */}
      {workbookInfo && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-semibold">ชีตที่ตรวจพบ ({workbookInfo.sheetNames.length})</h3>
            <div className="max-h-80 overflow-y-auto space-y-1.5 text-xs">
              {workbookInfo.sheetNames.map((s) => {
                const kind = classifyExcelSheet(s);
                return (
                  <button
                    key={s}
                    onClick={() => setSelectedSheet(s)}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-left cursor-pointer ${
                      selectedSheet === s
                        ? 'bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014]'
                        : 'hover:bg-[#101014]/5 dark:hover:bg-white/5'
                    }`}
                  >
                    <span className="truncate pr-2">{s}</span>
                    <span className="text-[10px] opacity-75 shrink-0">
                      {kind === 'transactions'
                        ? 'ธุรกรรมต้นทาง'
                        : kind === 'customer_prices'
                        ? 'ตารางราคา'
                        : kind === 'income_expense'
                        ? 'รายรับ-จ่าย'
                        : 'สรุป (ไม่อิมพอร์ตซ้ำ)'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-2 bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 space-y-4 overflow-x-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">ตัวอย่างข้อมูลชีต: {selectedSheet}</h3>
              <span className="text-xs text-[#24262C]/60 dark:text-[#F5F3EE]/60">แสดง 10 แถวแรก</span>
            </div>
            <table className="w-full text-[11px]">
              <tbody className="divide-y divide-[#101014]/10 dark:divide-white/10">
                {previewRows.map((row, rIdx) => (
                  <tr key={rIdx} className={rIdx === 0 ? 'font-semibold bg-[#F5F3EE] dark:bg-white/5' : ''}>
                    {row.slice(0, 12).map((cell, cIdx) => (
                      <td key={cIdx} className="py-1.5 px-2 whitespace-nowrap">
                        {cell instanceof Date ? cell.toLocaleDateString('th-TH') : String(cell ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Step 3: Validation & Commit */}
      {workbookInfo && (
        <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-6 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <div>
              <div className="text-[#24262C]/60 dark:text-[#F5F3EE]/60">ธุรกรรมพร้อมนำเข้า</div>
              <div className="text-lg font-mono font-semibold">{formatNumber(txRows.length)} แถว</div>
            </div>
            <div>
              <div className="text-[#24262C]/60 dark:text-[#F5F3EE]/60">ราคาเฉพาะลูกค้า</div>
              <div className="text-lg font-mono font-semibold">{formatNumber(priceEntries.length)} ช่อง</div>
            </div>
            <div>
              <div className="text-[#24262C]/60 dark:text-[#F5F3EE]/60">ยอดเงินรวมในธุรกรรม</div>
              <div className="text-lg font-mono font-semibold text-[#C9A45C]">{formatTHB(totalParsedAmountSatang)}</div>
            </div>
            <div>
              <div className="text-[#24262C]/60 dark:text-[#F5F3EE]/60">พบข้อผิดพลาด / คำเตือน</div>
              <div className={`text-lg font-mono font-semibold ${issues.length > 0 ? 'text-[#DC2626]' : 'text-[#16866D]'}`}>
                {formatNumber(issues.length)} รายการ
              </div>
            </div>
          </div>

          {issues.length > 0 && (
            <div className="max-h-48 overflow-y-auto rounded-lg border border-[#DC2626]/30 bg-[#DC2626]/5 p-3 space-y-1.5 text-xs">
              {issues.map((iss, idx) => (
                <div key={idx} className="flex items-start gap-2 text-[#DC2626]">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    [{iss.sheetName} แถว {iss.rowNumber}] {iss.message} · {iss.rawPreview}
                  </span>
                </div>
              ))}
            </div>
          )}

          {importing && (
            <div className="w-full h-2.5 rounded-full bg-[#101014]/10 dark:bg-white/10 overflow-hidden">
              <div className="h-full bg-[#C9A45C] transition-all" style={{ width: `${progress}%` }} />
            </div>
          )}

          {result && (
            <div className="p-4 rounded-lg bg-[#16866D]/10 text-[#16866D] text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                นำเข้าสำเร็จ {formatNumber(result.importedRows)} รายการ · ข้ามรายการซ้ำ {formatNumber(result.skippedRows)} รายการ · ยอดเงินรวม {formatTHB(result.totalAmountSatang)} (รหัส Batch: {result.batchId})
              </span>
            </div>
          )}

          <button
            onClick={handleCommit}
            disabled={importing || (txRows.length === 0 && priceEntries.length === 0)}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-[#101014] dark:bg-[#C9A45C] text-white dark:text-[#101014] text-xs font-semibold cursor-pointer disabled:opacity-45"
          >
            <RefreshCw className={`w-4 h-4 ${importing ? 'animate-spin' : ''}`} />
            <span>{importing ? `กำลังบันทึกเข้า Firestore (${progress}%)...` : 'ยืนยันนำเข้าข้อมูลเข้า Firebase Firestore'}</span>
          </button>
        </div>
      )}

      {/* Import History */}
      <div className="bg-white dark:bg-[#18191E] border border-[#101014]/10 dark:border-white/10 rounded-xl p-5 overflow-x-auto space-y-3">
        <h3 className="text-base font-semibold">ประวัติการนำเข้าและ Reconciliation Report</h3>
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-[#101014]/10 dark:border-white/10 text-left text-[#24262C]/60 dark:text-[#F5F3EE]/60">
              <th className="py-2 pr-3">ไฟล์</th>
              <th className="py-2 pr-3 text-right">นำเข้า</th>
              <th className="py-2 pr-3 text-right">ข้ามซ้ำ</th>
              <th className="py-2 pr-3 text-right">ผิดพลาด</th>
              <th className="py-2 pr-3 text-right">ยอดเงินรวม</th>
              <th className="py-2 text-right">สถานะ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#101014]/5 dark:divide-white/5">
            {batches.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-[#24262C]/55 dark:text-[#F5F3EE]/55">
                  ยังไม่มีประวัติการนำเข้าไฟล์ Excel
                </td>
              </tr>
            ) : (
              batches.map((b) => (
                <tr key={b.id}>
                  <td className="py-2.5 pr-3 font-medium">{b.fileName}</td>
                  <td className="py-2.5 pr-3 text-right font-mono">{formatNumber(b.importedRows)}</td>
                  <td className="py-2.5 pr-3 text-right font-mono">{formatNumber(b.skippedRows)}</td>
                  <td className="py-2.5 pr-3 text-right font-mono text-[#DC2626]">{formatNumber(b.errorRows)}</td>
                  <td className="py-2.5 pr-3 text-right font-mono">{formatTHB(b.totalAmountSatang)}</td>
                  <td className="py-2.5 text-right">{b.status}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
