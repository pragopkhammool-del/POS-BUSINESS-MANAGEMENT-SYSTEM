import { z } from 'zod';

export const productFormSchema = z.object({
  sku: z.string().trim().min(1, 'กรุณาระบุ SKU').max(80),
  barcode: z.string().trim().max(80).optional().default(''),
  name: z.string().trim().min(1, 'กรุณาระบุชื่อสินค้า').max(200),
  model: z.string().trim().max(120).optional().default(''),
  brand: z.string().trim().max(100).optional().default(''),
  category: z.string().trim().max(100).optional().default('นาฬิกา'),
  color: z.string().trim().max(80).optional().default(''),
  style: z.string().trim().max(100).optional().default(''),
  unit: z.string().trim().min(1, 'กรุณาระบุหน่วยนับ').max(40).default('เรือน'),
  retailPriceBaht: z.coerce.number().min(0).default(0),
  wholesalePriceBaht: z.coerce.number().min(0).default(0),
  minSellPriceBaht: z.coerce.number().min(0).default(0),
  minStock: z.coerce.number().int().min(0).default(5),
  location: z.string().trim().max(100).optional().default('คลังหลัก'),
  warrantyMonths: z.coerce.number().int().min(0).default(12),
  description: z.string().trim().max(1000).optional().default(''),
  imageUrl: z.string().trim().max(500).optional().default(''),
});

export const customerFormSchema = z.object({
  code: z.string().trim().min(1, 'กรุณาระบุรหัสลูกค้า').max(64),
  name: z.string().trim().min(1, 'กรุณาระบุชื่อลูกค้า').max(200),
  shopName: z.string().trim().max(200).optional().default(''),
  contactName: z.string().trim().max(120).optional().default(''),
  phone: z.string().trim().max(40).optional().default(''),
  lineId: z.string().trim().max(80).optional().default(''),
  email: z.string().trim().max(200).optional().default(''),
  address: z.string().trim().max(400).optional().default(''),
  shippingAddress: z.string().trim().max(400).optional().default(''),
  taxId: z.string().trim().max(40).optional().default(''),
  customerGroup: z.enum(['walkin', 'retail', 'wholesale', 'dealer', 'online', 'vip']).default('wholesale'),
  creditLimitBaht: z.coerce.number().min(0).default(0),
  creditTermDays: z.coerce.number().int().min(0).default(30),
  note: z.string().trim().max(500).optional().default(''),
});

export const financialTxSchema = z.object({
  txType: z.enum(['income', 'expense']),
  category: z.string().trim().min(1).max(120),
  title: z.string().trim().min(1, 'กรุณาระบุชื่อรายการ').max(200),
  amountBaht: z.coerce.number().positive('จำนวนเงินต้องมากกว่า 0'),
  paymentMethod: z.enum(['cash', 'transfer', 'qr', 'card', 'credit']),
  dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().trim().max(500).optional().default(''),
});
