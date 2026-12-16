export function bahtToSatang(baht: number | string | null | undefined): number {
  if (baht === null || baht === undefined || baht === '') return 0;
  const num = typeof baht === 'string' ? Number(baht.replace(/,/g, '').trim()) : baht;
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function satangToBaht(satang: number | null | undefined): number {
  if (satang === null || satang === undefined || !Number.isFinite(satang)) return 0;
  return satang / 100;
}

export function formatTHB(satang: number | null | undefined, showDecimals = false): string {
  if (satang === null || satang === undefined || !Number.isFinite(satang)) return '—';
  const baht = satang / 100;
  const hasFraction = Math.abs(satang % 100) !== 0;
  return new Intl.NumberFormat('th-TH', {
    style: 'currency',
    currency: 'THB',
    minimumFractionDigits: showDecimals || hasFraction ? 2 : 0,
    maximumFractionDigits: showDecimals || hasFraction ? 2 : 0,
  }).format(baht);
}

export function formatNumber(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '0';
  return new Intl.NumberFormat('th-TH').format(n);
}

export function getBangkokDateParts(date: Date = new Date()): {
  dateKey: string;
  monthKey: string;
  yearKey: string;
  beYear: number;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const dateKey = formatter.format(date); // YYYY-MM-DD
  const monthKey = dateKey.slice(0, 7);
  const yearKey = dateKey.slice(0, 4);
  return {
    dateKey,
    monthKey,
    yearKey,
    beYear: Number(yearKey) + 543,
  };
}

export function formatThaiDate(dateKey: string, yearFormat: 'BE' | 'CE' = 'BE'): string {
  if (!dateKey || dateKey.length < 10) return '—';
  const [yStr, mStr, dStr] = dateKey.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (!y || !m || !d) return dateKey;
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const displayYear = yearFormat === 'BE' ? y + 543 : y;
  return `${d} ${months[m - 1] ?? mStr} ${displayYear}`;
}

export function sanitizeFirestoreId(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 96);
  if (cleaned.length > 0) return cleaned;
  // Deterministic hex hash for purely non-ASCII strings (e.g. Thai shop names)
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `id_${(hash >>> 0).toString(16)}`;
}

export function hashThaiOrAsciiId(prefix: string, raw: string): string {
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const slug = raw
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  const hex = (hash >>> 0).toString(16);
  return slug ? `${prefix}_${slug}_${hex}` : `${prefix}_${hex}`;
}

export function calcPctDelta(current: number, previous: number): { label: string; direction: 'up' | 'down' | 'none' } {
  if (!previous || previous === 0) {
    return { label: 'ไม่มีฐานเปรียบเทียบ', direction: 'none' };
  }
  const pct = ((current - previous) / Math.abs(previous)) * 100;
  return {
    label: `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`,
    direction: pct >= 0 ? 'up' : 'down',
  };
}

export function getMondayToSundayRange(referenceDate: Date = new Date()): { startKey: string; endKey: string } {
  const { dateKey } = getBangkokDateParts(referenceDate);
  const d = new Date(`${dateKey}T12:00:00Z`);
  const day = d.getUTCDay(); // 0 Sun .. 6 Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  const mon = new Date(d.getTime() + diffToMon * 86400000);
  const sun = new Date(mon.getTime() + 6 * 86400000);
  return {
    startKey: mon.toISOString().slice(0, 10),
    endKey: sun.toISOString().slice(0, 10),
  };
}
