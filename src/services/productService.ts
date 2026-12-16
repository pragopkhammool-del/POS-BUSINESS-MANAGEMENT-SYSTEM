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
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { db, storage } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { DEFAULT_STORE_ID, DEFAULT_WAREHOUSE_ID } from '../contexts/AuthContext';
import type { Product, ProductCost, StockBalance } from '../types/domain';
import { bahtToSatang, getBangkokDateParts, hashThaiOrAsciiId } from '../utils/formatters';
import { writeAuditLog } from './firestoreHelpers';

export async function listProducts(maxCount = 250): Promise<Product[]> {
  const path = 'products';
  try {
    const q = query(
      collection(db, path),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'th'));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listProductCosts(maxCount = 200): Promise<Record<string, ProductCost>> {
  const path = 'productCosts';
  try {
    const q = query(
      collection(db, path),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    const map: Record<string, ProductCost> = {};
    snap.docs.forEach((d) => {
      const data = d.data() as Omit<ProductCost, 'id'>;
      map[d.id] = { id: d.id, ...data };
    });
    return map;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export interface SaveProductInput {
  id?: string;
  sku: string;
  barcode?: string;
  name: string;
  model?: string;
  brand?: string;
  category?: string;
  color?: string;
  style?: string;
  unit: string;
  retailPriceBaht: number;
  wholesalePriceBaht: number;
  minSellPriceBaht: number;
  minStock: number;
  location?: string;
  warrantyMonths?: number;
  description?: string;
  imageUrl?: string;
  isActive?: boolean;
  initialStock?: number;
  // Optional cost fields (saved only if authorized)
  costComponents?: {
    purchasePriceBaht: number;
    caseCostBaht: number;
    boxCostBaht: number;
    movementCostBaht: number;
    handsCostBaht: number;
    screwCostBaht: number;
    glassCostBaht: number;
    assemblyLaborBaht: number;
    shippingInCostBaht: number;
    extraCostBaht: number;
  };
}

export async function saveProduct(
  uid: string,
  input: SaveProductInput,
  canEditCosts: boolean
): Promise<string> {
  const productId = input.id || hashThaiOrAsciiId('prod', input.sku || input.name);
  const productRef = doc(db, 'products', productId);

  try {
    const existing = await getDoc(productRef);
    const payload = {
      sku: input.sku.trim(),
      barcode: (input.barcode || input.sku).trim(),
      name: input.name.trim(),
      model: (input.model || input.name).trim(),
      brand: (input.brand || 'Luxury Watch').trim(),
      category: (input.category || 'นาฬิกา').trim(),
      color: (input.color || '').trim(),
      style: (input.style || '').trim(),
      unit: input.unit.trim() || 'เรือน',
      retailPriceSatang: bahtToSatang(input.retailPriceBaht),
      wholesalePriceSatang: bahtToSatang(input.wholesalePriceBaht),
      minSellPriceSatang: bahtToSatang(input.minSellPriceBaht),
      minStock: Math.max(0, Math.round(input.minStock || 0)),
      location: (input.location || 'คลังหลัก').trim(),
      imageUrl: (input.imageUrl || '').trim(),
      warrantyMonths: Math.max(0, Math.round(input.warrantyMonths || 12)),
      description: (input.description || '').trim(),
      isActive: input.isActive ?? true,
      status: (input.isActive ?? true) ? 'active' : 'inactive',
      storeId: DEFAULT_STORE_ID,
      schemaVersion: 1,
    };

    if (!existing.exists()) {
      await setDoc(productRef, {
        ...payload,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      // Ensure initial stockBalance doc exists
      const initQty = Math.max(0, Math.round(input.initialStock ?? 0));
      const balId = `${DEFAULT_WAREHOUSE_ID}__${productId}`;
      const balRef = doc(db, 'stockBalances', balId);
      const balSnap = await getDoc(balRef);
      if (!balSnap.exists()) {
        await setDoc(balRef, {
          productId,
          warehouseId: DEFAULT_WAREHOUSE_ID,
          storeId: DEFAULT_STORE_ID,
          quantityOnHand: initQty,
          reservedQuantity: 0,
          availableQuantity: initQty,
          openingBalance: initQty,
          totalIn: initQty,
          totalOut: 0,
          totalReturned: 0,
          totalAdjusted: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          schemaVersion: 1,
        });
        if (initQty > 0) {
          const { dateKey } = getBangkokDateParts();
          await setDoc(doc(collection(db, 'stockMovements')), {
            productId,
            productNameSnapshot: input.name.trim(),
            warehouseId: DEFAULT_WAREHOUSE_ID,
            storeId: DEFAULT_STORE_ID,
            movementType: 'opening',
            quantity: initQty,
            quantityChange: initQty,
            referenceType: 'product_init',
            referenceId: productId,
            documentNumber: `INIT-${dateKey.replace(/-/g, '')}`,
            note: 'ตั้งยอดสต๊อกเริ่มต้นพร้อมขาย',
            dateKey,
            createdBy: uid,
            createdAt: serverTimestamp(),
            schemaVersion: 1,
          });
        }
      }
      await writeAuditLog(uid, 'create_product', 'product', productId, `สร้างสินค้า ${input.name} (สต๊อกเริ่มต้น ${initQty})`);
    } else {
      await updateDoc(productRef, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog(uid, 'update_product', 'product', productId, `แก้ไขสินค้า ${input.name}`);
    }

    if (canEditCosts && input.costComponents) {
      const c = input.costComponents;
      const purchasePriceSatang = bahtToSatang(c.purchasePriceBaht);
      const caseCostSatang = bahtToSatang(c.caseCostBaht);
      const boxCostSatang = bahtToSatang(c.boxCostBaht);
      const movementCostSatang = bahtToSatang(c.movementCostBaht);
      const handsCostSatang = bahtToSatang(c.handsCostBaht);
      const screwCostSatang = bahtToSatang(c.screwCostBaht);
      const glassCostSatang = bahtToSatang(c.glassCostBaht);
      const assemblyLaborSatang = bahtToSatang(c.assemblyLaborBaht);
      const shippingInCostSatang = bahtToSatang(c.shippingInCostBaht);
      const extraCostSatang = bahtToSatang(c.extraCostBaht);
      const bomSum =
        caseCostSatang +
        boxCostSatang +
        movementCostSatang +
        handsCostSatang +
        screwCostSatang +
        glassCostSatang +
        assemblyLaborSatang +
        shippingInCostSatang +
        extraCostSatang;
      const weightedAvgCostSatang = purchasePriceSatang > 0 ? purchasePriceSatang + shippingInCostSatang + extraCostSatang : bomSum;

      const costRef = doc(db, 'productCosts', productId);
      const costSnap = await getDoc(costRef);
      const costData = {
        productId,
        purchasePriceSatang,
        caseCostSatang,
        boxCostSatang,
        movementCostSatang,
        handsCostSatang,
        screwCostSatang,
        glassCostSatang,
        assemblyLaborSatang,
        shippingInCostSatang,
        extraCostSatang,
        weightedAvgCostSatang,
        storeId: DEFAULT_STORE_ID,
        updatedBy: uid,
        schemaVersion: 1,
      };
      if (!costSnap.exists()) {
        await setDoc(costRef, {
          ...costData,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(costRef, {
          ...costData,
          updatedAt: serverTimestamp(),
        });
      }
    }

    return productId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `products/${productId}`);
  }
}

export async function archiveProduct(uid: string, productId: string, isActive: boolean): Promise<void> {
  const path = `products/${productId}`;
  try {
    await updateDoc(doc(db, 'products', productId), {
      isActive,
      status: isActive ? 'active' : 'inactive',
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog(uid, isActive ? 'activate_product' : 'archive_product', 'product', productId, `ปรับสถานะสินค้าเป็น ${isActive ? 'เปิดขาย' : 'ปิดการขาย'}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function uploadProductImage(productId: string, file: File): Promise<string> {
  const safeName = `${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const storageRef = ref(storage, `products/${productId}/${safeName}`);
  await uploadBytes(storageRef, file);
  return getDownloadURL(storageRef);
}

/**
 * Restocks all active products whose available quantity is <= minStock so that every
 * active item in the catalog is ready for sale strictly above its Min Stock threshold.
 */
export async function restockAllProductsAboveMin(
  uid: string,
  products: Product[],
  stockBalances: StockBalance[],
  extraAboveMin = 15
): Promise<{ updatedCount: number; addedUnits: number }> {
  const balByProduct = new Map<string, StockBalance>();
  for (const b of stockBalances) {
    if (b.warehouseId === DEFAULT_WAREHOUSE_ID || !balByProduct.has(b.productId)) {
      balByProduct.set(b.productId, b);
    }
  }

  const { dateKey } = getBangkokDateParts();
  let batch = writeBatch(db);
  let ops = 0;
  let updatedCount = 0;
  let addedUnits = 0;

  try {
    for (const p of products) {
      if (!p.isActive) continue;
      const minQty = p.minStock ?? 5;
      const bal = balByProduct.get(p.id);
      const prevOnHand = bal?.quantityOnHand || 0;
      const prevReserved = bal?.reservedQuantity || 0;
      const prevAvail = bal ? bal.availableQuantity : 0;

      if (prevAvail > minQty) continue;

      const targetAvail = Math.max(minQty + Math.max(1, extraAboveMin), minQty * 2 + 10, 20);
      const delta = targetAvail - prevAvail;
      if (delta <= 0) continue;

      const nextOnHand = prevOnHand + delta;
      const nextAvail = nextOnHand - prevReserved;
      const balId = bal?.id || `${DEFAULT_WAREHOUSE_ID}__${p.id}`;
      const balRef = doc(db, 'stockBalances', balId);

      if (!bal) {
        batch.set(balRef, {
          productId: p.id,
          warehouseId: DEFAULT_WAREHOUSE_ID,
          storeId: DEFAULT_STORE_ID,
          quantityOnHand: nextOnHand,
          reservedQuantity: 0,
          availableQuantity: nextAvail,
          openingBalance: delta,
          totalIn: delta,
          totalOut: 0,
          totalReturned: 0,
          totalAdjusted: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          schemaVersion: 1,
        });
      } else {
        batch.update(balRef, {
          quantityOnHand: nextOnHand,
          availableQuantity: nextAvail,
          totalIn: Number(bal.totalIn || 0) + delta,
          totalAdjusted: Number(bal.totalAdjusted || 0) + delta,
          updatedAt: serverTimestamp(),
        });
      }
      ops++;

      const movRef = doc(collection(db, 'stockMovements'));
      batch.set(movRef, {
        productId: p.id,
        productNameSnapshot: p.name,
        warehouseId: DEFAULT_WAREHOUSE_ID,
        storeId: DEFAULT_STORE_ID,
        movementType: 'adjustment_in',
        quantity: delta,
        quantityChange: delta,
        referenceType: 'bulk_restock',
        referenceId: movRef.id,
        documentNumber: `RST-${dateKey.replace(/-/g, '')}`,
        note: `เติมสต๊อกพร้อมขายเกิน Min (${minQty} -> ${nextAvail})`,
        dateKey,
        createdBy: uid,
        createdAt: serverTimestamp(),
        schemaVersion: 1,
      });
      ops++;

      updatedCount++;
      addedUnits += delta;

      if (ops >= 350) {
        await batch.commit();
        batch = writeBatch(db);
        ops = 0;
      }
    }

    if (ops > 0) {
      await batch.commit();
    }

    if (updatedCount > 0) {
      await writeAuditLog(
        uid,
        'bulk_restock_above_min',
        'stockBalances',
        DEFAULT_WAREHOUSE_ID,
        `เติมสต๊อกสินค้าพร้อมขาย (> Min) จำนวน ${updatedCount} รุ่น (+${addedUnits} ชิ้น)`
      );
    }

    return { updatedCount, addedUnits };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'stockBalances');
  }
}
