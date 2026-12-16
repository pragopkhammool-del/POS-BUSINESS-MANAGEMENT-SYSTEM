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
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { db, storage } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { DEFAULT_STORE_ID, DEFAULT_WAREHOUSE_ID } from '../contexts/AuthContext';
import type { Product, ProductCost } from '../types/domain';
import { bahtToSatang, hashThaiOrAsciiId } from '../utils/formatters';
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
      const balId = `${DEFAULT_WAREHOUSE_ID}__${productId}`;
      const balRef = doc(db, 'stockBalances', balId);
      const balSnap = await getDoc(balRef);
      if (!balSnap.exists()) {
        await setDoc(balRef, {
          productId,
          warehouseId: DEFAULT_WAREHOUSE_ID,
          storeId: DEFAULT_STORE_ID,
          quantityOnHand: 0,
          reservedQuantity: 0,
          availableQuantity: 0,
          openingBalance: 0,
          totalIn: 0,
          totalOut: 0,
          totalReturned: 0,
          totalAdjusted: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          schemaVersion: 1,
        });
      }
      await writeAuditLog(uid, 'create_product', 'product', productId, `สร้างสินค้า ${input.name}`);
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
