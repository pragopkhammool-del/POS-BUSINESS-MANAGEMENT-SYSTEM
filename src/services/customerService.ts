import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { DEFAULT_STORE_ID } from '../contexts/AuthContext';
import type { Customer, CustomerGroup, CustomerPrice, Product, Supplier } from '../types/domain';
import { bahtToSatang, getBangkokDateParts, hashThaiOrAsciiId } from '../utils/formatters';
import { writeAuditLog } from './firestoreHelpers';

export async function listCustomers(maxCount = 250): Promise<Customer[]> {
  const path = 'customers';
  try {
    const q = query(
      collection(db, path),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Customer, 'id'>) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'th'));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listSuppliers(maxCount = 100): Promise<Supplier[]> {
  const path = 'suppliers';
  try {
    const q = query(
      collection(db, path),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Supplier, 'id'>) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'th'));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export interface SaveCustomerInput {
  id?: string;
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
  creditLimitBaht: number;
  creditTermDays: number;
  note?: string;
  isActive?: boolean;
}

export async function saveCustomer(uid: string, input: SaveCustomerInput): Promise<string> {
  const customerId = input.id || hashThaiOrAsciiId('cust', input.code || input.name);
  const ref = doc(db, 'customers', customerId);
  try {
    const existing = await getDoc(ref);
    const base = {
      code: input.code.trim(),
      name: input.name.trim(),
      shopName: (input.shopName || input.name).trim(),
      contactName: (input.contactName || '').trim(),
      phone: (input.phone || '').trim(),
      lineId: (input.lineId || '').trim(),
      email: (input.email || '').trim(),
      address: (input.address || '').trim(),
      shippingAddress: (input.shippingAddress || input.address || '').trim(),
      taxId: (input.taxId || '').trim(),
      customerGroup: input.customerGroup,
      creditLimitSatang: bahtToSatang(input.creditLimitBaht),
      creditTermDays: Math.max(0, Math.round(input.creditTermDays || 30)),
      isActive: input.isActive ?? true,
      note: (input.note || '').trim(),
      storeId: DEFAULT_STORE_ID,
      schemaVersion: 1,
    };
    if (!existing.exists()) {
      await setDoc(ref, {
        ...base,
        outstandingBalanceSatang: 0,
        totalPurchasedSatang: 0,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog(uid, 'create_customer', 'customer', customerId, `เพิ่มลูกค้า ${input.name}`);
    } else {
      await updateDoc(ref, {
        ...base,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog(uid, 'update_customer', 'customer', customerId, `แก้ไขข้อมูลลูกค้า ${input.name}`);
    }
    return customerId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `customers/${customerId}`);
  }
}

export async function saveSupplier(
  uid: string,
  input: {
    id?: string;
    code: string;
    name: string;
    contactName?: string;
    phone?: string;
    email?: string;
    address?: string;
    taxId?: string;
    creditTermDays?: number;
    note?: string;
  }
): Promise<string> {
  const supplierId = input.id || hashThaiOrAsciiId('sup', input.code || input.name);
  const ref = doc(db, 'suppliers', supplierId);
  try {
    const existing = await getDoc(ref);
    const payload = {
      code: input.code.trim(),
      name: input.name.trim(),
      contactName: (input.contactName || '').trim(),
      phone: (input.phone || '').trim(),
      email: (input.email || '').trim(),
      address: (input.address || '').trim(),
      taxId: (input.taxId || '').trim(),
      creditTermDays: Math.max(0, Math.round(input.creditTermDays || 30)),
      isActive: true,
      note: (input.note || '').trim(),
      storeId: DEFAULT_STORE_ID,
      schemaVersion: 1,
    };
    if (!existing.exists()) {
      await setDoc(ref, {
        ...payload,
        payableBalanceSatang: 0,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    }
    return supplierId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `suppliers/${supplierId}`);
  }
}

export async function listCustomerPrices(maxCount = 500): Promise<CustomerPrice[]> {
  const path = 'customerPrices';
  try {
    const q = query(
      collection(db, path),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CustomerPrice, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function upsertCustomerPrice(
  uid: string,
  customerId: string,
  productId: string,
  unitPriceBaht: number,
  options?: {
    minimumQuantity?: number;
    effectiveFrom?: string;
    effectiveTo?: string;
    note?: string;
  }
): Promise<void> {
  const priceId = `${customerId}__${productId}`;
  const priceRef = doc(db, 'customerPrices', priceId);
  const unitPriceSatang = bahtToSatang(unitPriceBaht);
  if (unitPriceSatang <= 0) {
    throw new Error('ราคาขายเฉพาะลูกค้าต้องมากกว่า 0 บาท');
  }

  try {
    const existing = await getDoc(priceRef);
    const oldPriceSatang = existing.exists() ? (existing.data().unitPriceSatang as number) : 0;

    const payload = {
      customerId,
      productId,
      unitPriceSatang,
      minimumQuantity: Math.max(1, options?.minimumQuantity || 1),
      effectiveFrom: options?.effectiveFrom || '',
      effectiveTo: options?.effectiveTo || '',
      isActive: true,
      note: (options?.note || '').slice(0, 300),
      storeId: DEFAULT_STORE_ID,
      schemaVersion: 1,
    };

    if (!existing.exists()) {
      await setDoc(priceRef, {
        ...payload,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(priceRef, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    }

    const histRef = doc(collection(db, 'customerPriceHistory'));
    await setDoc(histRef, {
      customerId,
      productId,
      oldPriceSatang,
      newPriceSatang: unitPriceSatang,
      reason: options?.note || 'ปรับราคาในตาราง Matrix',
      storeId: DEFAULT_STORE_ID,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `customerPrices/${priceId}`);
  }
}

export async function copyCustomerPrices(
  uid: string,
  sourceCustomerId: string,
  targetCustomerId: string,
  allPrices: CustomerPrice[]
): Promise<number> {
  const sourcePrices = allPrices.filter((p) => p.customerId === sourceCustomerId && p.isActive);
  if (sourcePrices.length === 0) return 0;

  try {
    const batch = writeBatch(db);
    for (const sp of sourcePrices) {
      const targetId = `${targetCustomerId}__${sp.productId}`;
      const targetRef = doc(db, 'customerPrices', targetId);
      const existing = await getDoc(targetRef);
      if (!existing.exists()) {
        batch.set(targetRef, {
          customerId: targetCustomerId,
          productId: sp.productId,
          unitPriceSatang: sp.unitPriceSatang,
          minimumQuantity: sp.minimumQuantity || 1,
          effectiveFrom: sp.effectiveFrom || '',
          effectiveTo: sp.effectiveTo || '',
          isActive: true,
          note: `คัดลอกจากลูกค้า ${sourceCustomerId}`,
          storeId: DEFAULT_STORE_ID,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          schemaVersion: 1,
        });
      } else {
        batch.update(targetRef, {
          unitPriceSatang: sp.unitPriceSatang,
          updatedAt: serverTimestamp(),
        });
      }
    }
    await batch.commit();
    return sourcePrices.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'customerPrices');
  }
}

export interface ResolvedPriceResult {
  unitPriceSatang: number | null;
  source: 'customer_specific' | 'quantity_tier' | 'wholesale_standard' | 'retail_standard' | 'missing';
  sourceLabel: string;
}

/**
 * Exact 5-step price resolution cascade from Master Prompt §8:
 * 1. Active customer + product specific price within effective dates
 * 2. Quantity-tiered customer price (minimumQuantity <= qty)
 * 3. Customer group / wholesale standard price
 * 4. Retail standard price
 * 5. Missing -> return null (never silently default to 0)
 */
export function resolveCustomerProductPrice(
  customer: Customer | null,
  product: Product,
  quantity: number,
  customerPrices: CustomerPrice[],
  saleType: 'retail' | 'wholesale' = 'retail'
): ResolvedPriceResult {
  const { dateKey } = getBangkokDateParts();

  if (customer) {
    const activeMatches = customerPrices
      .filter((cp) => {
        if (cp.customerId !== customer.id || cp.productId !== product.id || !cp.isActive) return false;
        if (cp.effectiveFrom && dateKey < cp.effectiveFrom) return false;
        if (cp.effectiveTo && dateKey > cp.effectiveTo) return false;
        return true;
      })
      .sort((a, b) => (b.minimumQuantity || 1) - (a.minimumQuantity || 1));

    const qtyMatch = activeMatches.find((cp) => (cp.minimumQuantity || 1) <= quantity);
    if (qtyMatch && qtyMatch.unitPriceSatang > 0) {
      return {
        unitPriceSatang: qtyMatch.unitPriceSatang,
        source: (qtyMatch.minimumQuantity || 1) > 1 ? 'quantity_tier' : 'customer_specific',
        sourceLabel:
          (qtyMatch.minimumQuantity || 1) > 1
            ? `ราคาตามจำนวน (≥${qtyMatch.minimumQuantity})`
            : `ราคาเฉพาะลูกค้า (${customer.name})`,
      };
    }
  }

  const isWholesale =
    saleType === 'wholesale' ||
    customer?.customerGroup === 'wholesale' ||
    customer?.customerGroup === 'dealer';

  if (isWholesale && product.wholesalePriceSatang && product.wholesalePriceSatang > 0) {
    return {
      unitPriceSatang: product.wholesalePriceSatang,
      source: 'wholesale_standard',
      sourceLabel: 'ราคาขายส่งมาตรฐาน',
    };
  }

  if (product.retailPriceSatang && product.retailPriceSatang > 0) {
    return {
      unitPriceSatang: product.retailPriceSatang,
      source: 'retail_standard',
      sourceLabel: 'ราคาขายปลีกมาตรฐาน',
    };
  }

  if (product.wholesalePriceSatang && product.wholesalePriceSatang > 0) {
    return {
      unitPriceSatang: product.wholesalePriceSatang,
      source: 'wholesale_standard',
      sourceLabel: 'ราคาขายส่งมาตรฐาน',
    };
  }

  return {
    unitPriceSatang: null,
    source: 'missing',
    sourceLabel: 'ยังไม่กำหนดราคาขาย',
  };
}
