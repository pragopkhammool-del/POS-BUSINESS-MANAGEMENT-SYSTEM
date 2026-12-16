import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { DEFAULT_STORE_ID, DEFAULT_WAREHOUSE_ID } from '../contexts/AuthContext';
import type {
  CashRegisterSession,
  PaymentMethod,
  Sale,
  SaleItem,
  SaleStatus,
  ShipmentRecord,
} from '../types/domain';
import { bahtToSatang, getBangkokDateParts, hashThaiOrAsciiId } from '../utils/formatters';
import {
  applySummaryDeltaTx,
  assertPeriodOpen,
  commitDocumentNumberTx,
  createSystemNotification,
  prepareDocumentNumberTx,
} from './firestoreHelpers';

export async function listSales(maxCount = 250): Promise<Sale[]> {
  const path = 'sales';
  try {
    const q = query(
      collection(db, path),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Sale, 'id'>) }))
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.documentNumber.localeCompare(a.documentNumber));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function getSaleItems(saleId: string): Promise<SaleItem[]> {
  const path = `sales/${saleId}/items`;
  try {
    const q = query(collection(db, 'sales', saleId, 'items'), where('saleId', '==', saleId));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SaleItem, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export interface CreateSaleLineInput {
  productId: string;
  sku: string;
  productName: string;
  unit: string;
  quantity: number;
  unitPriceSatang: number;
  discountSatang: number;
}

export interface CreateSaleInput {
  saleChannel: 'pos' | 'wholesale' | 'online';
  saleType: 'retail' | 'wholesale';
  customerId: string;
  customerName: string;
  warehouseId?: string;
  dateKey?: string;
  discountBaht: number;
  shippingBaht: number;
  serviceFeeBaht: number;
  taxBaht: number;
  paidAmountBaht: number;
  paymentMethod: PaymentMethod;
  dueDate?: string;
  shippingAddress?: string;
  carrier?: string;
  trackingNumber?: string;
  note?: string;
  idempotencyKey: string;
  deliverImmediately: boolean; // true for POS, false if wholesale preparing partial shipment
  lines: CreateSaleLineInput[];
}

export async function createSaleTransaction(
  uid: string,
  input: CreateSaleInput
): Promise<{ saleId: string; documentNumber: string; belowCostAlerts: string[] }> {
  if (input.lines.length === 0) throw new Error('ไม่มีรายการสินค้าในตะกร้า');
  const { dateKey: todayKey } = getBangkokDateParts();
  const dateKey = input.dateKey || todayKey;
  const monthKey = dateKey.slice(0, 7);
  const yearKey = dateKey.slice(0, 4);
  const warehouseId = input.warehouseId || DEFAULT_WAREHOUSE_ID;
  await assertPeriodOpen(monthKey);

  // Idempotency guard via deterministic sale doc ID (uses safe get instead of unindexed query)
  const deterministicSaleId = hashThaiOrAsciiId('sale', input.idempotencyKey);
  const existingSaleRef = doc(db, 'sales', deterministicSaleId);
  const dupSnap = await getDoc(existingSaleRef);
  if (dupSnap.exists()) {
    return {
      saleId: dupSnap.id,
      documentNumber: String(dupSnap.data().documentNumber),
      belowCostAlerts: [],
    };
  }

  const discountSatang = bahtToSatang(input.discountBaht);
  const shippingSatang = bahtToSatang(input.shippingBaht);
  const serviceFeeSatang = bahtToSatang(input.serviceFeeBaht);
  const taxSatang = bahtToSatang(input.taxBaht);

  const subtotalSatang = input.lines.reduce(
    (sum, l) => sum + Math.max(0, l.quantity * l.unitPriceSatang - l.discountSatang),
    0
  );
  const grandTotalSatang = Math.max(
    0,
    subtotalSatang - discountSatang + shippingSatang + serviceFeeSatang + taxSatang
  );
  const paidAmountSatang =
    input.paymentMethod === 'credit'
      ? Math.min(grandTotalSatang, bahtToSatang(input.paidAmountBaht))
      : Math.min(grandTotalSatang, bahtToSatang(input.paidAmountBaht));
  const outstandingSatang = Math.max(0, grandTotalSatang - paidAmountSatang);
  const paymentStatus =
    paidAmountSatang <= 0
      ? 'unpaid'
      : outstandingSatang === 0
      ? 'paid'
      : 'partial';

  const status: SaleStatus = input.deliverImmediately ? 'completed' : 'confirmed';
  const saleRef = existingSaleRef;
  const prefix = input.saleChannel === 'pos' ? 'POS' : 'SO';

  const belowCostAlerts: string[] = [];

  try {
    const docNumber = await runTransaction(db, async (tx) => {
      // 1. ALL READS FIRST
      const preparedDoc = await prepareDocumentNumberTx(tx, prefix, dateKey);
      const generatedDocNum = preparedDoc.documentNumber;
      const customerRef = doc(db, 'customers', input.customerId);
      const customerSnap = await tx.get(customerRef);

      const lineReads = await Promise.all(
        input.lines.map(async (line) => {
          const balId = `${warehouseId}__${line.productId}`;
          const balRef = doc(db, 'stockBalances', balId);
          const costRef = doc(db, 'productCosts', line.productId);
          const [balSnap, costSnap] = await Promise.all([tx.get(balRef), tx.get(costRef)]);
          return { line, balRef, balSnap, costSnap };
        })
      );

      // Verify stock availability before any write
      for (const r of lineReads) {
        const prevOnHand = r.balSnap.exists() ? Number(r.balSnap.data().quantityOnHand || 0) : 0;
        const prevReserved = r.balSnap.exists() ? Number(r.balSnap.data().reservedQuantity || 0) : 0;
        const prevAvail = prevOnHand - prevReserved;
        if (r.line.quantity > prevAvail) {
          throw new Error(
            `สินค้า "${r.line.productName}" คงเหลือพร้อมขาย ${prevAvail} (ต้องการ ${r.line.quantity})`
          );
        }
      }

      // 2. ALL WRITES
      commitDocumentNumberTx(tx, preparedDoc);
      let totalCogsSatang = 0;
      let totalUnitsOut = 0;

      tx.set(saleRef, {
        documentNumber: generatedDocNum,
        saleChannel: input.saleChannel,
        saleType: input.saleType,
        customerId: input.customerId,
        customerNameSnapshot: input.customerName,
        storeId: DEFAULT_STORE_ID,
        warehouseId,
        dateKey,
        monthKey,
        yearKey,
        subtotalSatang,
        discountSatang,
        shippingSatang,
        serviceFeeSatang,
        taxSatang,
        grandTotalSatang,
        paidAmountSatang,
        outstandingSatang,
        paymentMethod: input.paymentMethod,
        paymentStatus,
        status,
        dueDate: input.dueDate || '',
        shippingAddress: input.shippingAddress || '',
        carrier: input.carrier || '',
        trackingNumber: input.trackingNumber || '',
        idempotencyKey: input.idempotencyKey,
        note: (input.note || '').slice(0, 500),
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        schemaVersion: 1,
      });

      for (const r of lineReads) {
        const qty = Math.round(r.line.quantity);
        const lineTotal = Math.max(0, qty * r.line.unitPriceSatang - r.line.discountSatang);
        const shippedQty = input.deliverImmediately ? qty : 0;

        const itemRef = doc(collection(db, 'sales', saleRef.id, 'items'));
        tx.set(itemRef, {
          saleId: saleRef.id,
          productId: r.line.productId,
          skuSnapshot: r.line.sku,
          productNameSnapshot: r.line.productName,
          unitSnapshot: r.line.unit,
          quantity: qty,
          shippedQuantity: shippedQty,
          unitPriceSatang: r.line.unitPriceSatang,
          discountSatang: r.line.discountSatang,
          lineTotalSatang: lineTotal,
          createdAt: serverTimestamp(),
        });

        const unitCost = r.costSnap.exists()
          ? Number(r.costSnap.data().weightedAvgCostSatang || r.costSnap.data().purchasePriceSatang || 0)
          : 0;
        const lineCogs = unitCost * qty;
        totalCogsSatang += lineCogs;

        if (unitCost > 0 && r.line.unitPriceSatang < unitCost) {
          belowCostAlerts.push(`${r.line.productName} (ขาย ฿${(r.line.unitPriceSatang / 100).toFixed(0)} < ทุน ฿${(unitCost / 100).toFixed(0)})`);
        }

        const itemCostRef = doc(db, 'sales', saleRef.id, 'itemCosts', itemRef.id);
        tx.set(itemCostRef, {
          saleId: saleRef.id,
          productId: r.line.productId,
          unitCostSatang: unitCost,
          lineCostSatang: lineCogs,
          lineProfitSatang: lineTotal - lineCogs,
          storeId: DEFAULT_STORE_ID,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        const prevOnHand = r.balSnap.exists() ? Number(r.balSnap.data().quantityOnHand || 0) : 0;
        const prevReserved = r.balSnap.exists() ? Number(r.balSnap.data().reservedQuantity || 0) : 0;
        const prevOut = r.balSnap.exists() ? Number(r.balSnap.data().totalOut || 0) : 0;

        if (input.deliverImmediately) {
          // Deduct onHand immediately (POS)
          const nextOnHand = prevOnHand - qty;
          tx.update(r.balRef, {
            quantityOnHand: nextOnHand,
            availableQuantity: nextOnHand - prevReserved,
            totalOut: prevOut + qty,
            updatedAt: serverTimestamp(),
          });
          totalUnitsOut += qty;

          const movRef = doc(collection(db, 'stockMovements'));
          tx.set(movRef, {
            productId: r.line.productId,
            productNameSnapshot: r.line.productName,
            warehouseId,
            storeId: DEFAULT_STORE_ID,
            movementType: input.saleType === 'wholesale' ? 'wholesale_out' : 'sale_out',
            quantity: qty,
            quantityChange: -qty,
            unitCostSatang: unitCost,
            referenceType: 'sale',
            referenceId: saleRef.id,
            documentNumber: generatedDocNum,
            customerId: input.customerId,
            note: `ขาย${input.saleType === 'wholesale' ? 'ส่ง' : 'หน้าร้าน'} ${generatedDocNum}`,
            dateKey,
            createdBy: uid,
            createdAt: serverTimestamp(),
            schemaVersion: 1,
          });
        } else {
          // Reserve stock for Wholesale order until shipped (prevents double-deduction!)
          const nextReserved = prevReserved + qty;
          tx.update(r.balRef, {
            reservedQuantity: nextReserved,
            availableQuantity: prevOnHand - nextReserved,
            updatedAt: serverTimestamp(),
          });
        }
      }

      if (customerSnap.exists()) {
        const cust = customerSnap.data();
        tx.update(customerRef, {
          totalPurchasedSatang: Number(cust.totalPurchasedSatang || 0) + grandTotalSatang,
          outstandingBalanceSatang: Number(cust.outstandingBalanceSatang || 0) + outstandingSatang,
          lastPurchaseDate: dateKey,
          updatedAt: serverTimestamp(),
        });
      }

      if (paidAmountSatang > 0) {
        const payRef = doc(collection(db, 'customerPayments'));
        tx.set(payRef, {
          documentNumber: `REC-${generatedDocNum}`,
          customerId: input.customerId,
          customerNameSnapshot: input.customerName,
          saleId: saleRef.id,
          amountSatang: paidAmountSatang,
          paymentMethod:
            input.paymentMethod === 'credit' || input.paymentMethod === 'split' || input.paymentMethod === 'deposit'
              ? 'cash'
              : input.paymentMethod,
          dateKey,
          note: `รับชำระพร้อมบิล ${generatedDocNum}`,
          storeId: DEFAULT_STORE_ID,
          createdBy: uid,
          createdAt: serverTimestamp(),
          schemaVersion: 1,
        });
      }

      const isCredit = input.paymentMethod === 'credit' || outstandingSatang > 0;
      applySummaryDeltaTx(tx, dateKey, DEFAULT_STORE_ID, {
        salesCount: 1,
        grossSalesSatang: grandTotalSatang,
        cashSalesSatang: isCredit ? paidAmountSatang : grandTotalSatang,
        creditSalesSatang: outstandingSatang,
        collectedCashSatang: paidAmountSatang,
        cogsSatang: totalCogsSatang,
        unitsOut: totalUnitsOut,
      });

      return generatedDocNum;
    });

    for (const alert of belowCostAlerts) {
      await createSystemNotification(
        uid,
        'below_cost',
        `แจ้งเตือนขายต่ำกว่าต้นทุน (${docNumber})`,
        alert,
        saleRef.id
      );
    }

    return { saleId: saleRef.id, documentNumber: docNumber, belowCostAlerts };
  } catch (err) {
    if (err instanceof Error && (err.message.includes('คงเหลือ') || err.message.includes('งวดบัญชี'))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, 'sales');
  }
}

export async function shipWholesaleOrder(
  uid: string,
  sale: Sale,
  itemsToShip: { item: SaleItem; shipQty: number }[],
  carrier: string,
  trackingNumber: string,
  note?: string
): Promise<string> {
  const validLines = itemsToShip.filter((x) => x.shipQty > 0);
  if (validLines.length === 0) throw new Error('กรุณาระบุจำนวนสินค้าที่ต้องการส่งอย่างน้อย 1 ชิ้น');

  const { dateKey } = getBangkokDateParts();
  await assertPeriodOpen(dateKey.slice(0, 7));

  const shipmentRef = doc(collection(db, 'shipments'));

  try {
    const doNumber = await runTransaction(db, async (tx) => {
      // 1. ALL READS
      const preparedDo = await prepareDocumentNumberTx(tx, 'DO', dateKey);
      const generatedDo = preparedDo.documentNumber;
      const saleRef = doc(db, 'sales', sale.id);
      const saleSnap = await tx.get(saleRef);
      if (!saleSnap.exists()) throw new Error('ไม่พบเอกสารคำสั่งขาย');

      const lineReads = await Promise.all(
        validLines.map(async ({ item, shipQty }) => {
          const itemRef = doc(db, 'sales', sale.id, 'items', item.id);
          const balRef = doc(db, 'stockBalances', `${sale.warehouseId}__${item.productId}`);
          const [itemSnap, balSnap] = await Promise.all([tx.get(itemRef), tx.get(balRef)]);
          return { item, shipQty, itemRef, itemSnap, balRef, balSnap };
        })
      );

      // 2. ALL WRITES
      commitDocumentNumberTx(tx, preparedDo);
      let totalUnitsShipped = 0;
      let allItemsFullyShipped = true;

      for (const r of lineReads) {
        const curShipped = r.itemSnap.exists()
          ? Number(r.itemSnap.data().shippedQuantity || 0)
          : r.item.shippedQuantity;
        const ordered = r.item.quantity;
        if (curShipped + r.shipQty > ordered) {
          throw new Error(`ไม่สามารถส่งเกินจำนวนสั่งซื้อของ ${r.item.productNameSnapshot}`);
        }
        const newShipped = curShipped + r.shipQty;
        if (newShipped < ordered) allItemsFullyShipped = false;
        totalUnitsShipped += r.shipQty;

        tx.update(r.itemRef, {
          shippedQuantity: newShipped,
        });

        const prevOnHand = r.balSnap.exists() ? Number(r.balSnap.data().quantityOnHand || 0) : 0;
        const prevReserved = r.balSnap.exists() ? Number(r.balSnap.data().reservedQuantity || 0) : 0;
        const prevOut = r.balSnap.exists() ? Number(r.balSnap.data().totalOut || 0) : 0;
        const nextOnHand = Math.max(0, prevOnHand - r.shipQty);
        const nextReserved = Math.max(0, prevReserved - r.shipQty);

        tx.update(r.balRef, {
          quantityOnHand: nextOnHand,
          reservedQuantity: nextReserved,
          availableQuantity: nextOnHand - nextReserved,
          totalOut: prevOut + r.shipQty,
          updatedAt: serverTimestamp(),
        });

        const movRef = doc(collection(db, 'stockMovements'));
        tx.set(movRef, {
          productId: r.item.productId,
          productNameSnapshot: r.item.productNameSnapshot,
          warehouseId: sale.warehouseId,
          storeId: sale.storeId,
          movementType: 'wholesale_out',
          quantity: r.shipQty,
          quantityChange: -r.shipQty,
          referenceType: 'shipment',
          referenceId: shipmentRef.id,
          documentNumber: generatedDo,
          customerId: sale.customerId,
          note: `ส่งมอบบางส่วน/ครบตามใบสั่ง ${sale.documentNumber}`,
          dateKey,
          createdBy: uid,
          createdAt: serverTimestamp(),
          schemaVersion: 1,
        });
      }

      const nextStatus: SaleStatus = allItemsFullyShipped
        ? sale.outstandingSatang === 0
          ? 'completed'
          : 'shipped'
        : 'partial_shipment';

      tx.update(saleRef, {
        status: nextStatus,
        carrier,
        trackingNumber,
        updatedAt: serverTimestamp(),
      });

      tx.set(shipmentRef, {
        documentNumber: generatedDo,
        saleId: sale.id,
        saleDocNumber: sale.documentNumber,
        customerId: sale.customerId,
        customerName: sale.customerNameSnapshot,
        carrier,
        trackingNumber,
        totalUnitsShipped,
        dateKey,
        note: note || '',
        storeId: sale.storeId,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      applySummaryDeltaTx(tx, dateKey, sale.storeId, {
        unitsOut: totalUnitsShipped,
      });

      return generatedDo;
    });

    return doNumber;
  } catch (err) {
    if (err instanceof Error && (err.message.includes('เกิน') || err.message.includes('งวดบัญชี'))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, 'shipments');
  }
}

export async function cancelOrReturnSale(
  uid: string,
  sale: Sale,
  mode: 'cancelled' | 'returned'
): Promise<void> {
  if (sale.status === 'cancelled' || sale.status === 'returned') {
    throw new Error('เอกสารถูกยกเลิกหรือคืนสินค้าแล้ว');
  }
  const { dateKey } = getBangkokDateParts();
  await assertPeriodOpen(sale.monthKey);

  const items = await getSaleItems(sale.id);

  try {
    await runTransaction(db, async (tx) => {
      // 1. ALL READS
      const saleRef = doc(db, 'sales', sale.id);
      const customerRef = doc(db, 'customers', sale.customerId);
      const [saleSnap, customerSnap] = await Promise.all([tx.get(saleRef), tx.get(customerRef)]);
      if (!saleSnap.exists()) throw new Error('ไม่พบเอกสารขาย');

      const itemReads = await Promise.all(
        items.map(async (it) => {
          const balRef = doc(db, 'stockBalances', `${sale.warehouseId}__${it.productId}`);
          const balSnap = await tx.get(balRef);
          return { it, balRef, balSnap };
        })
      );

      // 2. ALL WRITES
      let totalUnitsReturned = 0;

      for (const r of itemReads) {
        const prevOnHand = r.balSnap.exists() ? Number(r.balSnap.data().quantityOnHand || 0) : 0;
        const prevReserved = r.balSnap.exists() ? Number(r.balSnap.data().reservedQuantity || 0) : 0;
        const prevReturned = r.balSnap.exists() ? Number(r.balSnap.data().totalReturned || 0) : 0;

        const shipped = r.it.shippedQuantity;
        const unshippedReserved = Math.max(0, r.it.quantity - shipped);

        const nextOnHand = prevOnHand + shipped;
        const nextReserved = Math.max(0, prevReserved - unshippedReserved);

        if (r.balSnap.exists()) {
          tx.update(r.balRef, {
            quantityOnHand: nextOnHand,
            reservedQuantity: nextReserved,
            availableQuantity: nextOnHand - nextReserved,
            totalReturned: prevReturned + shipped,
            updatedAt: serverTimestamp(),
          });
        }

        if (shipped > 0) {
          totalUnitsReturned += shipped;
          const movRef = doc(collection(db, 'stockMovements'));
          tx.set(movRef, {
            productId: r.it.productId,
            productNameSnapshot: r.it.productNameSnapshot,
            warehouseId: sale.warehouseId,
            storeId: sale.storeId,
            movementType: 'return_in',
            quantity: shipped,
            quantityChange: shipped,
            referenceType: mode === 'cancelled' ? 'sale_cancel' : 'sale_return',
            referenceId: sale.id,
            documentNumber: sale.documentNumber,
            customerId: sale.customerId,
            note: `${mode === 'cancelled' ? 'ยกเลิกบิล' : 'รับคืนสินค้า'} ${sale.documentNumber}`,
            dateKey,
            createdBy: uid,
            createdAt: serverTimestamp(),
            schemaVersion: 1,
          });
        }
      }

      tx.update(saleRef, {
        status: mode,
        paymentStatus: sale.paidAmountSatang > 0 ? 'refunded' : 'unpaid',
        outstandingSatang: 0,
        updatedAt: serverTimestamp(),
      });

      if (customerSnap.exists()) {
        const c = customerSnap.data();
        tx.update(customerRef, {
          outstandingBalanceSatang: Math.max(0, Number(c.outstandingBalanceSatang || 0) - sale.outstandingSatang),
          totalPurchasedSatang: Math.max(0, Number(c.totalPurchasedSatang || 0) - sale.grandTotalSatang),
          updatedAt: serverTimestamp(),
        });
      }

      applySummaryDeltaTx(tx, sale.dateKey, sale.storeId, {
        salesCount: -1,
        grossSalesSatang: -sale.grandTotalSatang,
        cashSalesSatang: -(sale.grandTotalSatang - sale.outstandingSatang),
        creditSalesSatang: -sale.outstandingSatang,
        collectedCashSatang: -sale.paidAmountSatang,
        unitsIn: totalUnitsReturned,
      });
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('งวดบัญชี')) throw err;
    handleFirestoreError(err, OperationType.WRITE, `sales/${sale.id}`);
  }
}

export async function listShipments(maxCount = 80): Promise<ShipmentRecord[]> {
  const path = 'shipments';
  try {
    const q = query(
      collection(db, path),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ShipmentRecord, 'id'>) }))
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function getOpenCashSession(): Promise<CashRegisterSession | null> {
  const path = 'cashRegisterSessions';
  try {
    const q = query(
      collection(db, path),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(30)
    );
    const snap = await getDocs(q);
    const openDoc = snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<CashRegisterSession, 'id'>) }))
      .find((s) => s.status === 'open');
    return openDoc ?? null;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function openCashRegisterSession(
  uid: string,
  cashierName: string,
  openingFloatBaht: number
): Promise<string> {
  const { dateKey } = getBangkokDateParts();
  const ref = doc(collection(db, 'cashRegisterSessions'));
  try {
    await setDoc(ref, {
      storeId: DEFAULT_STORE_ID,
      warehouseId: DEFAULT_WAREHOUSE_ID,
      cashierUid: uid,
      cashierName,
      openingFloatSatang: bahtToSatang(openingFloatBaht),
      cashSalesSatang: 0,
      status: 'open',
      openedDateKey: dateKey,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'cashRegisterSessions');
  }
}

export async function closeCashRegisterSession(
  session: CashRegisterSession,
  closingCountedBaht: number,
  note?: string
): Promise<void> {
  const countedSatang = bahtToSatang(closingCountedBaht);
  const expected = session.openingFloatSatang + session.cashSalesSatang;
  try {
    await updateDoc(doc(db, 'cashRegisterSessions', session.id), {
      closingCountedSatang: countedSatang,
      varianceSatang: countedSatang - expected,
      status: 'closed',
      note: note || '',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `cashRegisterSessions/${session.id}`);
  }
}
