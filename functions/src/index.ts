import * as admin from 'firebase-admin';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';

admin.initializeApp();
const db = admin.firestore();

/**
 * Triggered when a new stock movement is logged: checks low-stock / out-of-stock
 * thresholds and emits a system alert if needed.
 */
export const onStockMovementAlert = onDocumentCreated(
  { document: 'stockMovements/{movementId}', region: 'asia-southeast1' },
  async (event) => {
    const data = event.data?.data();
    if (!data) return;
    const productId = String(data.productId || '');
    const warehouseId = String(data.warehouseId || 'main-warehouse');
    if (!productId) return;

    const [prodSnap, balSnap] = await Promise.all([
      db.collection('products').doc(productId).get(),
      db.collection('stockBalances').doc(`${warehouseId}__${productId}`).get(),
    ]);

    if (!prodSnap.exists || !balSnap.exists) return;
    const minStock = Number(prodSnap.data()?.minStock ?? 5);
    const available = Number(balSnap.data()?.availableQuantity ?? 0);
    const productName = String(prodSnap.data()?.name ?? productId);

    if (available <= minStock) {
      await db.collection('notifications').add({
        type: available <= 0 ? 'out_of_stock' : 'low_stock',
        title: available <= 0 ? `สินค้าหมด: ${productName}` : `สินค้าใกล้หมด: ${productName}`,
        message: `คงเหลือพร้อมขาย ${available} หน่วย (ขั้นต่ำ ${minStock})`,
        isRead: false,
        referenceId: productId,
        storeId: String(data.storeId || 'main-store'),
        createdBy: 'system',
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    }
  }
);

/**
 * Daily 02:00 Asia/Bangkok scheduled check for overdue AR invoices.
 */
export const checkOverdueReceivables = onSchedule(
  { schedule: '0 2 * * *', timeZone: 'Asia/Bangkok', region: 'asia-southeast1' },
  async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
    const snap = await db
      .collection('sales')
      .where('outstandingSatang', '>', 0)
      .limit(200)
      .get();

    for (const docSnap of snap.docs) {
      const s = docSnap.data();
      if (s.dueDate && String(s.dueDate) < today && s.status !== 'cancelled' && s.status !== 'returned') {
        await db.collection('notifications').add({
          type: 'overdue_ar',
          title: `แจ้งเตือนค้างชำระเกินกำหนด: ${s.documentNumber}`,
          message: `ลูกค้า ${s.customerNameSnapshot} ครบกำหนด ${s.dueDate}`,
          isRead: false,
          referenceId: docSnap.id,
          storeId: String(s.storeId || 'main-store'),
          createdBy: 'system',
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
      }
    }
  }
);
