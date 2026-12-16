import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { DEFAULT_STORE_ID, DEFAULT_WAREHOUSE_ID } from '../contexts/AuthContext';
import type { StockBalance, StockMovement, StockMovementType } from '../types/domain';
import { bahtToSatang, getBangkokDateParts } from '../utils/formatters';
import {
  applySummaryDeltaTx,
  assertPeriodOpen,
  commitDocumentNumberTx,
  createSystemNotification,
  prepareDocumentNumberTx,
} from './firestoreHelpers';

export async function listStockBalances(maxCount = 300): Promise<StockBalance[]> {
  const path = 'stockBalances';
  try {
    const q = query(
      collection(db, path),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StockBalance, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listStockMovements(productId?: string, maxCount = 120): Promise<StockMovement[]> {
  const path = 'stockMovements';
  try {
    const q = productId
      ? query(
          collection(db, path),
          where('productId', '==', productId),
          limit(maxCount)
        )
      : query(
          collection(db, path),
          where('storeId', '==', DEFAULT_STORE_ID),
          limit(maxCount)
        );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<StockMovement, 'id'>) }))
      .sort((a, b) => {
        const ta = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
        const tb = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
        return tb - ta;
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export interface ReceiveStockLineInput {
  productId: string;
  productName: string;
  quantity: number;
  unitCostBaht: number;
  serialNumber?: string;
}

export interface ReceiveStockInput {
  supplierId: string;
  supplierName: string;
  warehouseId?: string;
  dateKey?: string;
  shippingCostBaht: number;
  extraCostBaht: number;
  note?: string;
  lines: ReceiveStockLineInput[];
}

export async function receiveStock(uid: string, input: ReceiveStockInput): Promise<string> {
  if (input.lines.length === 0) throw new Error('กรุณาเพิ่มรายการสินค้าอย่างน้อย 1 รายการ');
  const { dateKey: todayKey } = getBangkokDateParts();
  const dateKey = input.dateKey || todayKey;
  const warehouseId = input.warehouseId || DEFAULT_WAREHOUSE_ID;
  await assertPeriodOpen(dateKey.slice(0, 7));

  const totalUnits = input.lines.reduce((s, l) => s + Math.max(0, Math.round(l.quantity)), 0);
  if (totalUnits <= 0) throw new Error('จำนวนสินค้ารับเข้าต้องมากกว่า 0');

  const shippingSatang = bahtToSatang(input.shippingCostBaht);
  const extraSatang = bahtToSatang(input.extraCostBaht);
  const sharedOverheadPerUnit = Math.round((shippingSatang + extraSatang) / totalUnits);

  const grnRef = doc(collection(db, 'goodsReceipts'));

  try {
    const docNumber = await runTransaction(db, async (tx) => {
      // 1. ALL READS FIRST
      const preparedDoc = await prepareDocumentNumberTx(tx, 'GRN', dateKey);
      const generatedNum = preparedDoc.documentNumber;
      const lineReads = await Promise.all(
        input.lines.map(async (line) => {
          const balId = `${warehouseId}__${line.productId}`;
          const balRef = doc(db, 'stockBalances', balId);
          const costRef = doc(db, 'productCosts', line.productId);
          const [balSnap, costSnap] = await Promise.all([tx.get(balRef), tx.get(costRef)]);
          return { line, balId, balRef, balSnap, costRef, costSnap };
        })
      );

      let totalGoodsCostSatang = 0;

      // 2. ALL WRITES
      commitDocumentNumberTx(tx, preparedDoc);
      for (const item of lineReads) {
        const qty = Math.round(item.line.quantity);
        if (qty <= 0) continue;

        const baseUnitCost = bahtToSatang(item.line.unitCostBaht);
        const landedUnitCost = baseUnitCost + sharedOverheadPerUnit;
        totalGoodsCostSatang += landedUnitCost * qty;

        const prevOnHand = item.balSnap.exists() ? Number(item.balSnap.data().quantityOnHand || 0) : 0;
        const prevReserved = item.balSnap.exists() ? Number(item.balSnap.data().reservedQuantity || 0) : 0;
        const prevIn = item.balSnap.exists() ? Number(item.balSnap.data().totalIn || 0) : 0;
        const newOnHand = prevOnHand + qty;

        if (!item.balSnap.exists()) {
          tx.set(item.balRef, {
            productId: item.line.productId,
            warehouseId,
            storeId: DEFAULT_STORE_ID,
            quantityOnHand: newOnHand,
            reservedQuantity: prevReserved,
            availableQuantity: newOnHand - prevReserved,
            openingBalance: 0,
            totalIn: qty,
            totalOut: 0,
            totalReturned: 0,
            totalAdjusted: 0,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            schemaVersion: 1,
          });
        } else {
          tx.update(item.balRef, {
            quantityOnHand: newOnHand,
            availableQuantity: newOnHand - prevReserved,
            totalIn: prevIn + qty,
            updatedAt: serverTimestamp(),
          });
        }

        // Moving Weighted Average Cost calculation
        const prevAvg = item.costSnap.exists() ? Number(item.costSnap.data().weightedAvgCostSatang || 0) : 0;
        const newAvg =
          prevOnHand + qty > 0
            ? prevOnHand > 0 && prevAvg > 0
              ? Math.round((prevOnHand * prevAvg + qty * landedUnitCost) / (prevOnHand + qty))
              : landedUnitCost
            : landedUnitCost;

        if (!item.costSnap.exists()) {
          tx.set(item.costRef, {
            productId: item.line.productId,
            purchasePriceSatang: baseUnitCost,
            shippingInCostSatang: sharedOverheadPerUnit,
            weightedAvgCostSatang: newAvg,
            storeId: DEFAULT_STORE_ID,
            updatedBy: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            schemaVersion: 1,
          });
        } else {
          tx.update(item.costRef, {
            purchasePriceSatang: baseUnitCost,
            weightedAvgCostSatang: newAvg,
            updatedBy: uid,
            updatedAt: serverTimestamp(),
          });
        }

        const movRef = doc(collection(db, 'stockMovements'));
        tx.set(movRef, {
          productId: item.line.productId,
          productNameSnapshot: item.line.productName,
          warehouseId,
          storeId: DEFAULT_STORE_ID,
          movementType: 'purchase_in' as StockMovementType,
          quantity: qty,
          quantityChange: qty,
          unitCostSatang: landedUnitCost,
          referenceType: 'goods_receipt',
          referenceId: grnRef.id,
          documentNumber: generatedNum,
          supplierId: input.supplierId,
          serialNumber: item.line.serialNumber || '',
          note: input.note || `รับสินค้าจาก ${input.supplierName}`,
          dateKey,
          createdBy: uid,
          createdAt: serverTimestamp(),
          schemaVersion: 1,
        });
      }

      tx.set(grnRef, {
        documentNumber: generatedNum,
        supplierId: input.supplierId,
        supplierName: input.supplierName,
        warehouseId,
        totalUnits,
        totalCostSatang: totalGoodsCostSatang,
        shippingCostSatang: shippingSatang,
        extraCostSatang: extraSatang,
        dateKey,
        note: input.note || '',
        storeId: DEFAULT_STORE_ID,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      applySummaryDeltaTx(tx, dateKey, DEFAULT_STORE_ID, {
        purchaseInSatang: totalGoodsCostSatang,
        unitsIn: totalUnits,
      });

      return generatedNum;
    });

    await createSystemNotification(
      uid,
      'system',
      `รับสินค้าเข้าคลัง ${docNumber}`,
      `รับสินค้าจาก ${input.supplierName} จำนวน ${totalUnits} หน่วยเรียบร้อย`,
      grnRef.id
    );

    return docNumber;
  } catch (err) {
    if (err instanceof Error && err.message.includes('งวดบัญชี')) throw err;
    handleFirestoreError(err, OperationType.WRITE, 'goodsReceipts');
  }
}

export interface StockOutOrAdjustInput {
  productId: string;
  productName: string;
  warehouseId?: string;
  movementType:
    | 'internal_out'
    | 'repair_out'
    | 'damaged_out'
    | 'supplier_return_out'
    | 'adjustment_in'
    | 'adjustment_out'
    | 'opening';
  quantity: number;
  customerId?: string;
  serialNumber?: string;
  note: string;
  dateKey?: string;
}

export async function recordStockAdjustmentOrOut(
  uid: string,
  input: StockOutOrAdjustInput,
  minStock = 5
): Promise<void> {
  const qty = Math.round(input.quantity);
  if (qty <= 0) throw new Error('จำนวนต้องมากกว่า 0');
  const { dateKey: todayKey } = getBangkokDateParts();
  const dateKey = input.dateKey || todayKey;
  const warehouseId = input.warehouseId || DEFAULT_WAREHOUSE_ID;
  await assertPeriodOpen(dateKey.slice(0, 7));

  const isIncrease = input.movementType === 'adjustment_in' || input.movementType === 'opening';
  const quantityChange = isIncrease ? qty : -qty;
  const balId = `${warehouseId}__${input.productId}`;
  const balRef = doc(db, 'stockBalances', balId);

  try {
    const newAvail = await runTransaction(db, async (tx) => {
      const balSnap = await tx.get(balRef);
      const prevOnHand = balSnap.exists() ? Number(balSnap.data().quantityOnHand || 0) : 0;
      const prevReserved = balSnap.exists() ? Number(balSnap.data().reservedQuantity || 0) : 0;
      const prevAvail = prevOnHand - prevReserved;

      if (!isIncrease && qty > prevAvail) {
        throw new Error(`จำนวนพร้อมเบิกไม่เพียงพอ (พร้อมขาย ${prevAvail}, ขอเบิก ${qty})`);
      }

      const newOnHand = prevOnHand + quantityChange;
      const nextAvail = newOnHand - prevReserved;

      if (!balSnap.exists()) {
        tx.set(balRef, {
          productId: input.productId,
          warehouseId,
          storeId: DEFAULT_STORE_ID,
          quantityOnHand: newOnHand,
          reservedQuantity: 0,
          availableQuantity: nextAvail,
          openingBalance: input.movementType === 'opening' ? qty : 0,
          totalIn: isIncrease ? qty : 0,
          totalOut: isIncrease ? 0 : qty,
          totalReturned: 0,
          totalAdjusted: input.movementType.startsWith('adjustment') ? quantityChange : 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          schemaVersion: 1,
        });
      } else {
        const d = balSnap.data();
        tx.update(balRef, {
          quantityOnHand: newOnHand,
          availableQuantity: nextAvail,
          openingBalance: input.movementType === 'opening' ? Number(d.openingBalance || 0) + qty : Number(d.openingBalance || 0),
          totalOut: isIncrease ? Number(d.totalOut || 0) : Number(d.totalOut || 0) + qty,
          totalAdjusted: input.movementType.startsWith('adjustment')
            ? Number(d.totalAdjusted || 0) + quantityChange
            : Number(d.totalAdjusted || 0),
          updatedAt: serverTimestamp(),
        });
      }

      const movRef = doc(collection(db, 'stockMovements'));
      tx.set(movRef, {
        productId: input.productId,
        productNameSnapshot: input.productName,
        warehouseId,
        storeId: DEFAULT_STORE_ID,
        movementType: input.movementType,
        quantity: qty,
        quantityChange,
        referenceType: 'stock_operation',
        referenceId: movRef.id,
        documentNumber: `STK-${dateKey.replace(/-/g, '')}`,
        customerId: input.customerId || '',
        serialNumber: input.serialNumber || '',
        note: input.note.slice(0, 500),
        dateKey,
        createdBy: uid,
        createdAt: serverTimestamp(),
        schemaVersion: 1,
      });

      applySummaryDeltaTx(tx, dateKey, DEFAULT_STORE_ID, {
        unitsIn: isIncrease ? qty : 0,
        unitsOut: isIncrease ? 0 : qty,
      });

      return nextAvail;
    });

    if (newAvail <= 0) {
      await createSystemNotification(
        uid,
        'out_of_stock',
        `สินค้าหมด: ${input.productName}`,
        `คงเหลือพร้อมขาย 0 หน่วย หลังการเบิก/ปรับสต๊อก`,
        input.productId
      );
    } else if (newAvail <= minStock) {
      await createSystemNotification(
        uid,
        'low_stock',
        `สินค้าใกล้หมด: ${input.productName}`,
        `คงเหลือพร้อมขาย ${newAvail} หน่วย (ขั้นต่ำ ${minStock})`,
        input.productId
      );
    }
  } catch (err) {
    if (err instanceof Error && (err.message.includes('ไม่เพียงพอ') || err.message.includes('งวดบัญชี'))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `stockBalances/${balId}`);
  }
}

export async function listGoodsReceipts(maxCount = 60) {
  const path = 'goodsReceipts';
  try {
    const q = query(
      collection(db, path),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    const items: Array<Record<string, unknown> & { id: string }> = snap.docs.map((d) => ({
      ...(d.data() as Record<string, unknown>),
      id: d.id,
    }));
    return items.sort((a, b) => String(b.dateKey ?? '').localeCompare(String(a.dateKey ?? '')));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}
