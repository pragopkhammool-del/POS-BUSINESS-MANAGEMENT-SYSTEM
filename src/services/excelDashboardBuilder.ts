import ExcelJS from 'exceljs';

export interface PastelCardSpec {
  label: string;
  value: ExcelJS.CellValue;
  sub: string;
  numFmt?: string;
  palette: 'lavender' | 'mint' | 'rose' | 'butter' | 'sky' | 'peach';
}

export const EXCEL_PASTEL_PALETTES = {
  lavender: { bg: 'FFEDE9FE', border: 'FFC7B9FA', fg: 'FF4B368A', sub: 'FF6B5A8E' },
  mint: { bg: 'FFE3F6EE', border: 'FFA5DFC7', fg: 'FF1F6F56', sub: 'FF35876D' },
  rose: { bg: 'FFFDE8EE', border: 'FFF7B9CC', fg: 'FFA63C60', sub: 'FFBD5578' },
  butter: { bg: 'FFFEF3DC', border: 'FFF8D58D', fg: 'FF946118', sub: 'FFA97428' },
  sky: { bg: 'FFE4F2FC', border: 'FFAAD5F5', fg: 'FF235D8A', sub: 'FF3A73A1' },
  peach: { bg: 'FFFDECE3', border: 'FFF7C4AA', fg: 'FFA14C2C', sub: 'FFB56244' },
} as const;

export const CHART_PASTEL_HEX = [
  '#C9B6F2',
  '#8AD4B7',
  '#F4A9C1',
  '#9CCDF3',
  '#F6CA88',
  '#F3B29B',
  '#B5DEC9',
  '#D8B7EA',
  '#9CD9D4',
  '#F2BDD5',
];

const THAI_FONT = 'Tahoma';

export async function downloadExcelWorkbook(wb: ExcelJS.Workbook, filename: string): Promise<void> {
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function embedChartPng(
  wb: ExcelJS.Workbook,
  ws: ExcelJS.Worksheet,
  base64: string | null,
  tlCol: number,
  tlRowZeroIndexed: number,
  width: number,
  height: number
): void {
  if (!base64) return;
  const imgId = wb.addImage({ base64, extension: 'png' });
  ws.addImage(imgId, {
    tl: { col: tlCol, row: tlRowZeroIndexed },
    ext: { width, height },
  });
}

export function drawHeroBanner(
  ws: ExcelJS.Worksheet,
  title: string,
  subtitle: string,
  lastColIdx: number
): void {
  ws.views = [{ showGridLines: false }];

  ws.mergeCells(1, 1, 1, lastColIdx);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = title;
  titleCell.font = { name: THAI_FONT, size: 15, bold: true, color: { argb: 'FF3D2E6B' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDE9FE' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 32;

  ws.mergeCells(2, 1, 2, lastColIdx);
  const subCell = ws.getCell(2, 1);
  subCell.value = subtitle;
  subCell.font = { name: THAI_FONT, size: 10, italic: false, color: { argb: 'FF5E5768' } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF9F5FC' } };
  subCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(2).height = 22;

  for (let c = 1; c <= lastColIdx; c++) {
    ws.getCell(1, c).border = {
      top: { style: 'medium', color: { argb: 'FFC7B9FA' } },
      left: c === 1 ? { style: 'medium', color: { argb: 'FFC7B9FA' } } : undefined,
      right: c === lastColIdx ? { style: 'medium', color: { argb: 'FFC7B9FA' } } : undefined,
    };
    ws.getCell(2, c).border = {
      bottom: { style: 'medium', color: { argb: 'FFC7B9FA' } },
      left: c === 1 ? { style: 'medium', color: { argb: 'FFC7B9FA' } } : undefined,
      right: c === lastColIdx ? { style: 'medium', color: { argb: 'FFC7B9FA' } } : undefined,
    };
  }
  ws.getRow(3).height = 10;
}

export function drawKpiCardsRow(
  ws: ExcelJS.Worksheet,
  startRow: number,
  cards: PastelCardSpec[],
  colsPerCard = 2,
  gapCols = 0
): number {
  const labelRow = startRow;
  const valRow = startRow + 1;
  const subRow = startRow + 2;

  ws.getRow(labelRow).height = 20;
  ws.getRow(valRow).height = 28;
  ws.getRow(subRow).height = 19;

  cards.forEach((card, idx) => {
    const startCol = 1 + idx * (colsPerCard + gapCols);
    const endCol = startCol + colsPerCard - 1;
    const pal = EXCEL_PASTEL_PALETTES[card.palette];

    if (colsPerCard > 1) {
      ws.mergeCells(labelRow, startCol, labelRow, endCol);
      ws.mergeCells(valRow, startCol, valRow, endCol);
      ws.mergeCells(subRow, startCol, subRow, endCol);
    }

    const cLabel = ws.getCell(labelRow, startCol);
    cLabel.value = card.label;
    cLabel.font = { name: THAI_FONT, size: 9.5, bold: true, color: { argb: pal.sub } };
    cLabel.alignment = { vertical: 'bottom', horizontal: 'left', indent: 1 };

    const cVal = ws.getCell(valRow, startCol);
    cVal.value = card.value;
    cVal.font = { name: THAI_FONT, size: 15, bold: true, color: { argb: pal.fg } };
    cVal.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    if (card.numFmt) cVal.numFmt = card.numFmt;

    const cSub = ws.getCell(subRow, startCol);
    cSub.value = card.sub;
    cSub.font = { name: THAI_FONT, size: 8.5, color: { argb: pal.sub } };
    cSub.alignment = { vertical: 'top', horizontal: 'left', indent: 1 };

    for (let r = labelRow; r <= subRow; r++) {
      for (let c = startCol; c <= endCol; c++) {
        const cell = ws.getCell(r, c);
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: pal.bg } };
        cell.border = {
          top: r === labelRow ? { style: 'thin', color: { argb: pal.border } } : undefined,
          bottom: r === subRow ? { style: 'thin', color: { argb: pal.border } } : undefined,
          left: c === startCol ? { style: 'thin', color: { argb: pal.border } } : undefined,
          right: c === endCol ? { style: 'thin', color: { argb: pal.border } } : undefined,
        };
      }
    }
  });

  return subRow + 1;
}

export function drawSectionHeader(
  ws: ExcelJS.Worksheet,
  row: number,
  startCol: number,
  endCol: number,
  text: string,
  accentHex = 'FFEDE9FE',
  textHex = 'FF4B368A'
): void {
  if (endCol > startCol) {
    ws.mergeCells(row, startCol, row, endCol);
  }
  const cell = ws.getCell(row, startCol);
  cell.value = text;
  cell.font = { name: THAI_FONT, size: 11, bold: true, color: { argb: textHex } };
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: accentHex } };
  cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(row).height = 24;
  for (let c = startCol; c <= endCol; c++) {
    ws.getCell(row, c).border = {
      top: { style: 'thin', color: { argb: 'FFD9CFE8' } },
      bottom: { style: 'thin', color: { argb: 'FFD9CFE8' } },
      left: c === startCol ? { style: 'thin', color: { argb: 'FFD9CFE8' } } : undefined,
      right: c === endCol ? { style: 'thin', color: { argb: 'FFD9CFE8' } } : undefined,
    };
  }
}

export function styleTableHeaderRow(
  row: ExcelJS.Row,
  startCol: number,
  endCol: number,
  fillArgb = 'FFF3EEF9',
  fontArgb = 'FF3D2E6B'
): void {
  row.height = 24;
  for (let c = startCol; c <= endCol; c++) {
    const cell = row.getCell(c);
    cell.font = { name: THAI_FONT, size: 9.5, bold: true, color: { argb: fontArgb } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFD8CEE5' } },
      bottom: { style: 'medium', color: { argb: 'FFC3B4DD' } },
      left: { style: 'thin', color: { argb: 'FFE8E0F0' } },
      right: { style: 'thin', color: { argb: 'FFE8E0F0' } },
    };
    if (!cell.alignment) {
      cell.alignment = { vertical: 'middle', horizontal: c <= 2 ? 'left' : 'right', wrapText: true };
    }
  }
}

export function styleDataCell(
  cell: ExcelJS.Cell,
  options: {
    zebra?: boolean;
    align?: 'left' | 'right' | 'center';
    bold?: boolean;
    colorArgb?: string;
    fillArgb?: string;
    numFmt?: string;
  } = {}
): void {
  cell.font = {
    name: THAI_FONT,
    size: 9.5,
    bold: options.bold ?? false,
    color: { argb: options.colorArgb ?? 'FF242126' },
  };
  const bg = options.fillArgb ?? (options.zebra ? 'FFFAF7FC' : 'FFFFFFFF');
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
  cell.alignment = { vertical: 'middle', horizontal: options.align ?? 'left' };
  cell.border = {
    bottom: { style: 'thin', color: { argb: 'FFEEE8F2' } },
    left: { style: 'thin', color: { argb: 'FFF3EFF6' } },
    right: { style: 'thin', color: { argb: 'FFF3EFF6' } },
  };
  if (options.numFmt) {
    cell.numFmt = options.numFmt;
  }
}

export function styleTotalRow(row: ExcelJS.Row, startCol: number, endCol: number): void {
  row.height = 24;
  for (let c = startCol; c <= endCol; c++) {
    const cell = row.getCell(c);
    cell.font = { name: THAI_FONT, size: 10, bold: true, color: { argb: 'FF2E2252' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDE9FE' } };
    cell.border = {
      top: { style: 'medium', color: { argb: 'FFB7A4E3' } },
      bottom: { style: 'double', color: { argb: 'FFB7A4E3' } },
      left: { style: 'thin', color: { argb: 'FFDCD2F2' } },
      right: { style: 'thin', color: { argb: 'FFDCD2F2' } },
    };
  }
}

function formatCompactBaht(val: number): string {
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1_000) return `${Math.round(val / 1_000).toLocaleString('th-TH')}k`;
  return Math.round(val).toLocaleString('th-TH');
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export function renderStackedMonthlyChartBase64(
  title: string,
  items: { label: string; primary: number; secondary: number }[],
  primaryLabel = 'เงินสด / รับชำระแล้ว',
  secondaryLabel = 'ค้างชำระ / เครดิต'
): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const W = 1120;
    const H = 480;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Background card
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#E5DCEB';
    ctx.lineWidth = 2;
    drawRoundedRect(ctx, 2, 2, W - 4, H - 4, 18);
    ctx.stroke();

    // Title
    ctx.fillStyle = '#2A223A';
    ctx.font = 'bold 24px Tahoma, sans-serif';
    ctx.fillText(title, 34, 46);

    // Legend
    const legY = 34;
    ctx.fillStyle = '#8AD4B7';
    drawRoundedRect(ctx, W - 380, legY - 12, 16, 16, 4);
    ctx.fill();
    ctx.fillStyle = '#3B3645';
    ctx.font = '16px Tahoma, sans-serif';
    ctx.fillText(primaryLabel, W - 356, legY + 2);

    ctx.fillStyle = '#F4A9C1';
    drawRoundedRect(ctx, W - 190, legY - 12, 16, 16, 4);
    ctx.fill();
    ctx.fillStyle = '#3B3645';
    ctx.fillText(secondaryLabel, W - 166, legY + 2);

    const padLeft = 84;
    const padRight = 32;
    const padTop = 88;
    const padBottom = 64;
    const chartW = W - padLeft - padRight;
    const chartH = H - padTop - padBottom;

    const maxVal = Math.max(1, ...items.map((i) => i.primary + i.secondary));
    const niceMax = maxVal * 1.15;

    // Grid lines
    ctx.strokeStyle = '#F0EAE6';
    ctx.lineWidth = 1.5;
    for (let t = 0; t <= 4; t++) {
      const y = padTop + chartH - (chartH * t) / 4;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(W - padRight, y);
      ctx.stroke();
      const tickVal = (niceMax * t) / 4;
      ctx.fillStyle = '#7A7284';
      ctx.font = '14px Tahoma, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(formatCompactBaht(tickVal), padLeft - 12, y + 5);
    }

    const slotW = chartW / Math.max(1, items.length);
    const barW = Math.min(48, slotW * 0.56);

    items.forEach((item, idx) => {
      const cx = padLeft + slotW * idx + slotW / 2;
      const x = cx - barW / 2;
      const total = item.primary + item.secondary;
      const pH = (item.primary / niceMax) * chartH;
      const sH = (item.secondary / niceMax) * chartH;
      const baseY = padTop + chartH;

      // Primary (bottom)
      if (pH > 0) {
        ctx.fillStyle = '#8AD4B7';
        ctx.fillRect(x, baseY - pH, barW, pH);
      }
      // Secondary (top)
      if (sH > 0) {
        ctx.fillStyle = '#F4A9C1';
        ctx.fillRect(x, baseY - pH - sH, barW, sH);
      }

      // Total label at bar top
      if (total > 0) {
        ctx.fillStyle = '#3B2F56';
        ctx.font = 'bold 14px Tahoma, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(formatCompactBaht(total), cx, baseY - pH - sH - 8);
      }

      // X-axis label
      ctx.fillStyle = '#574F63';
      ctx.font = '15px Tahoma, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(item.label, cx, baseY + 26);
    });

    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

export function renderHorizontalBarChartBase64(
  title: string,
  items: { label: string; value: number; tipLabel: string }[]
): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const W = 1120;
    const H = 480;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#E5DCEB';
    ctx.lineWidth = 2;
    drawRoundedRect(ctx, 2, 2, W - 4, H - 4, 18);
    ctx.stroke();

    ctx.fillStyle = '#2A223A';
    ctx.font = 'bold 24px Tahoma, sans-serif';
    ctx.fillText(title, 34, 46);

    const rows = items.slice(0, 10);
    if (rows.length === 0) {
      ctx.fillStyle = '#8C8496';
      ctx.font = '18px Tahoma, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('ยังไม่มีข้อมูลในช่วงเวลาที่เลือก', W / 2, H / 2);
      return canvas.toDataURL('image/png');
    }

    const padLeft = 240;
    const padRight = 180;
    const padTop = 76;
    const padBottom = 26;
    const availH = H - padTop - padBottom;
    const rowH = availH / rows.length;
    const barH = Math.min(24, rowH * 0.62);
    const maxBarW = W - padLeft - padRight;
    const maxVal = Math.max(1, ...rows.map((r) => r.value));

    rows.forEach((item, idx) => {
      const cy = padTop + rowH * idx + rowH / 2;
      const y = cy - barH / 2;

      // Label
      ctx.fillStyle = '#332C3F';
      ctx.font = '15px Tahoma, sans-serif';
      ctx.textAlign = 'right';
      const lbl = item.label.length > 22 ? item.label.slice(0, 21) + '…' : item.label;
      ctx.fillText(`${idx + 1}. ${lbl}`, padLeft - 14, cy + 5);

      // Track
      ctx.fillStyle = '#F5F1FA';
      drawRoundedRect(ctx, padLeft, y, maxBarW, barH, 6);
      ctx.fill();

      // Fill
      const w = Math.max(8, (item.value / maxVal) * maxBarW);
      ctx.fillStyle = CHART_PASTEL_HEX[idx % CHART_PASTEL_HEX.length];
      drawRoundedRect(ctx, padLeft, y, w, barH, 6);
      ctx.fill();

      // Tip label
      ctx.fillStyle = '#3B2F56';
      ctx.font = 'bold 14px Tahoma, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(item.tipLabel, padLeft + w + 10, cy + 5);
    });

    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}
