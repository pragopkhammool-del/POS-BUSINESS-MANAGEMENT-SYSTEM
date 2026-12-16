import type { Timestamp } from 'firebase/firestore';

export type UserRole =
  | 'owner'
  | 'admin'
  | 'manager'
  | 'cashier'
  | 'sales'
  | 'warehouse'
  | 'accountant'
  | 'viewer';

export const COST_AUTHORIZED_ROLES: UserRole[] = ['owner', 'admin', 'manager', 'accountant'];
export const MANAGER_ROLES: UserRole[] = ['owner', 'admin', 'manager'];
export const SALES_ROLES: UserRole[] = ['owner', 'admin', 'manager', 'cashier', 'sales'];
export const INVENTORY_ROLES: UserRole[] = ['owner', 'admin', 'manager', 'warehouse', 'cashier', 'sales'];

export interface AppUser {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  storeId: string;
  isActive: boolean;
  photoURL?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Product {
  id: string;
  sku: string;
  barcode?: string;
  name: string;
  model?: string;
  brand?: string;
  category?: string;
  color?: string;
  style?: string;
  unit: string;
  retailPriceSatang?: number;
  wholesalePriceSatang?: number;
  minSellPriceSatang?: number;
  minStock?: number;
  location?: string;
  imageUrl?: string;
  warrantyMonths?: number;
  description?: string;
  isActive: boolean;
  status: 'active' | 'inactive' | 'discontinued';
  storeId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  schemaVersion: number;
}

export interface ProductCost {
  id: string;
  productId: string;
  purchasePriceSatang?: number;
  caseCostSatang?: number;
  boxCostSatang?: number;
  movementCostSatang?: number;
  handsCostSatang?: number;
  screwCostSatang?: number;
  glassCostSatang?: number;
  assemblyLaborSatang?: number;
  shippingInCostSatang?: number;
  extraCostSatang?: number;
  weightedAvgCostSatang: number;
  storeId: string;
  updatedBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  schemaVersion: number;
}

export type CustomerGroup = 'walkin' | 'retail' | 'wholesale' | 'dealer' | 'online' | 'vip';

export interface Customer {
  id: string;
  code: string;
  name: string;
  shopName?: string;
  contactName?: string;
  phone?: string;
  lineId?: string;
  email?: string;
  address?: string;
  shippingAddress?: string;
  taxId?: string;
  customerGroup: CustomerGroup;
  creditLimitSatang: number;
  creditTermDays?: number;
  outstandingBalanceSatang: number;
  totalPurchasedSatang: number;
  lastPurchaseDate?: string;
  isActive: boolean;
  note?: string;
  storeId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  schemaVersion: number;
}

export interface Supplier {
  id: string;
  code: string;
  name: string;
  contactName?: string;
  phone?: string;
  email?: string;
  address?: string;
  taxId?: string;
  payableBalanceSatang: number;
  creditTermDays?: number;
  isActive: boolean;
  note?: string;
  storeId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  schemaVersion: number;
}

export interface CustomerPrice {
  id: string;
  customerId: string;
  productId: string;
  unitPriceSatang: number;
  minimumQuantity: number;
  effectiveFrom?: string;
  effectiveTo?: string;
  isActive: boolean;
  note?: string;
  storeId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  schemaVersion: number;
}

export interface StockBalance {
  id: string;
  productId: string;
  warehouseId: string;
  storeId: string;
  quantityOnHand: number;
  reservedQuantity: number;
  availableQuantity: number;
  openingBalance?: number;
  totalIn?: number;
  totalOut?: number;
  totalReturned?: number;
  totalAdjusted?: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  schemaVersion: number;
}

export type StockMovementType =
  | 'opening'
  | 'purchase_in'
  | 'sale_out'
  | 'wholesale_out'
  | 'return_in'
  | 'supplier_return_out'
  | 'internal_out'
  | 'repair_out'
  | 'damaged_out'
  | 'adjustment_in'
  | 'adjustment_out'
  | 'transfer_in'
  | 'transfer_out';

export interface StockMovement {
  id: string;
  productId: string;
  productNameSnapshot?: string;
  warehouseId: string;
  storeId: string;
  movementType: StockMovementType;
  quantity: number;
  quantityChange: number;
  unitCostSatang?: number;
  referenceType?: string;
  referenceId?: string;
  documentNumber?: string;
  customerId?: string;
  supplierId?: string;
  serialNumber?: string;
  note?: string;
  dateKey: string;
  createdBy: string;
  createdAt?: Timestamp;
  schemaVersion: number;
}

export type SaleStatus =
  | 'draft'
  | 'confirmed'
  | 'preparing'
  | 'partial_shipment'
  | 'shipped'
  | 'completed'
  | 'cancelled'
  | 'returned';

export type PaymentMethod = 'cash' | 'transfer' | 'qr' | 'card' | 'credit' | 'deposit' | 'split';

export interface Sale {
  id: string;
  documentNumber: string;
  saleChannel: 'pos' | 'wholesale' | 'online';
  saleType: 'retail' | 'wholesale';
  customerId: string;
  customerNameSnapshot: string;
  storeId: string;
  warehouseId: string;
  dateKey: string;
  monthKey: string;
  yearKey: string;
  subtotalSatang: number;
  discountSatang: number;
  shippingSatang?: number;
  serviceFeeSatang?: number;
  taxSatang?: number;
  grandTotalSatang: number;
  paidAmountSatang: number;
  outstandingSatang: number;
  paymentMethod: PaymentMethod;
  paymentStatus: 'unpaid' | 'partial' | 'paid' | 'refunded';
  status: SaleStatus;
  dueDate?: string;
  shippingAddress?: string;
  carrier?: string;
  trackingNumber?: string;
  idempotencyKey?: string;
  note?: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  schemaVersion: number;
}

export interface SaleItem {
  id: string;
  saleId: string;
  productId: string;
  skuSnapshot?: string;
  productNameSnapshot: string;
  unitSnapshot?: string;
  quantity: number;
  shippedQuantity: number;
  unitPriceSatang: number;
  discountSatang: number;
  lineTotalSatang: number;
  createdAt?: Timestamp;
}

export interface FinancialTransaction {
  id: string;
  txType: 'income' | 'expense';
  category: string;
  title: string;
  amountSatang: number;
  paymentMethod: 'cash' | 'transfer' | 'qr' | 'card' | 'credit';
  referenceType?: string;
  referenceId?: string;
  documentNumber?: string;
  dateKey: string;
  monthKey: string;
  yearKey: string;
  note?: string;
  status: 'active' | 'voided';
  storeId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  schemaVersion: number;
}

export interface CustomerPayment {
  id: string;
  documentNumber: string;
  customerId: string;
  customerNameSnapshot: string;
  saleId?: string;
  amountSatang: number;
  paymentMethod: 'cash' | 'transfer' | 'qr' | 'card';
  dateKey: string;
  note?: string;
  storeId: string;
  createdBy: string;
  createdAt?: Timestamp;
  schemaVersion: number;
}

export interface SummaryMetric {
  id: string;
  periodKey: string;
  storeId: string;
  salesCount: number;
  grossSalesSatang: number;
  cashSalesSatang?: number;
  creditSalesSatang?: number;
  collectedCashSatang?: number;
  cogsSatang?: number;
  expenseSatang?: number;
  otherIncomeSatang?: number;
  purchaseInSatang?: number;
  unitsIn?: number;
  unitsOut?: number;
  updatedAt?: Timestamp;
}

export interface StoreSettings {
  id: string;
  storeId: string;
  shopName: string;
  shopSubtitle?: string;
  taxId?: string;
  phone?: string;
  address?: string;
  bankInfo?: string;
  currency: 'THB';
  yearFormat: 'BE' | 'CE';
  vatEnabled: boolean;
  vatRatePercent: number;
  defaultWarehouseId: string;
  updatedAt?: Timestamp;
}

export interface NotificationItem {
  id: string;
  type: 'low_stock' | 'out_of_stock' | 'overdue_ar' | 'below_cost' | 'import_error' | 'system';
  title: string;
  message: string;
  isRead: boolean;
  referenceId?: string;
  storeId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ImportBatch {
  id: string;
  fileName: string;
  sheetsProcessed: string[];
  totalRows: number;
  importedRows: number;
  skippedRows: number;
  errorRows: number;
  totalAmountSatang: number;
  status: 'completed' | 'partial' | 'failed';
  storeId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CashRegisterSession {
  id: string;
  storeId: string;
  warehouseId: string;
  cashierUid: string;
  cashierName: string;
  openingFloatSatang: number;
  cashSalesSatang: number;
  closingCountedSatang?: number;
  varianceSatang?: number;
  status: 'open' | 'closed';
  openedDateKey: string;
  note?: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface BudgetItem {
  id: string;
  monthKey: string;
  category: string;
  txType: 'income' | 'expense';
  plannedAmountSatang: number;
  storeId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FinancialPeriod {
  id: string; // YYYY-MM
  monthKey: string;
  isClosed: boolean;
  note?: string;
  storeId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ShipmentRecord {
  id: string;
  documentNumber: string;
  saleId: string;
  saleDocNumber: string;
  customerId: string;
  customerName: string;
  carrier: string;
  trackingNumber: string;
  totalUnitsShipped: number;
  dateKey: string;
  note?: string;
  storeId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface GoodsReceiptRecord {
  id: string;
  documentNumber: string;
  supplierId: string;
  supplierName: string;
  warehouseId: string;
  totalUnits: number;
  totalCostSatang: number;
  shippingCostSatang: number;
  extraCostSatang: number;
  dateKey: string;
  note?: string;
  storeId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export const KEY_10_CUSTOMERS = [
  'อมรรัตน์',
  'เจ๊ฮั้ว',
  'เกียง',
  'นริส',
  'LINE ราคาเขียว',
  'LINE ราคาฟ้า',
  'ตี๋แกรนไชน่า',
  'ก้วงเฮงฮวด',
  'ไค้กี่',
  'สามารถ',
] as const;

export interface MonthlyLedgerCustomerStat {
  customerId: string;
  customerName: string;
  totalSatang: number;
  cashSatang: number;
  creditSatang: number;
  billsCount: number;
  rowsCount: number;
  units: number;
}

export interface MonthlyLedgerProductStat {
  productId: string;
  productName: string;
  unit: string;
  units: number;
  totalSatang: number;
  rowsCount: number;
  topCustomer: string;
}

export interface MonthlyLedger {
  id: string;
  monthKey: string;
  yearKey: string;
  yearBE: number;
  month: number;
  storeId: string;
  totalSalesSatang: number;
  cashSalesSatang: number;
  creditSalesSatang: number;
  billsCount: number;
  rowsCount: number;
  totalUnits: number;
  customerStats: MonthlyLedgerCustomerStat[];
  productStats: MonthlyLedgerProductStat[];
  updatedBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  schemaVersion: number;
}

