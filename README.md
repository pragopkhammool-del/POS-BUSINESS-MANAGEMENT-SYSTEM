# LUXURY WATCH — POS & BUSINESS MANAGEMENT SYSTEM

ระบบบริหารจัดการธุรกิจร้านจำหน่ายนาฬิกาหรู นาฬิกาตั้งโต๊ะ นาฬิกาตั้งพื้น นาฬิกาขายส่ง อะไหล่และส่วนประกอบนาฬิกา พัฒนาบน **Firebase (Authentication + Cloud Firestore + Cloud Storage + Cloud Functions)** โดยใช้หน่วยเงินฐานเป็น **สตางค์ (Integer Satang)** เพื่อความแม่นยำทางบัญชี 100%

## โครงสร้างการทำงานหลัก
- **Executive Dashboard**: ตัวชี้วัด KPI แบบ Real-time, กราฟรายเดือน/รายวัน, Heatmap รายวัน, แยกยอดสด/เครดิต, Top 10 สินค้า, Drill-down รายวัน
- **POS ขายหน้าร้าน**: สแกนบาร์โค้ด, ค้นหาเร็ว, คำนวณราคา 5 ลำดับขั้นจากตารางราคาเฉพาะลูกค้า, Multi-payment + PromptPay/QR, พักบิล, เปิด/ปิดกะแคชเชียร์, พิมพ์ใบเสร็จ 80mm / A4
- **ขายส่ง & จัดส่ง (Wholesale & Delivery)**: จองสต๊อกเมื่อยืนยันคำสั่งซื้อและตัดสต๊อกจริงตามจำนวนส่งมอบ (รองรับส่งบางส่วน Partial Shipment / DO) ป้องกันการตัดซ้ำ
- **คลังสินค้า & อะไหล่ (Inventory & BOM)**: รับเข้าสินค้า (GRN) พร้อมคำนวณต้นทุนเฉลี่ยเคลื่อนที่ (Weighted Average Cost), เบิกใช้ภายใน/ซ่อม/ชำรุด, โครงสร้างต้นทุนแยก (Case, Box, Movement, Hands, Glass, Screw, ค่าแรง)
- **ลูกค้า & ตารางราคาเฉพาะเจ้า (Customer Price Matrix)**: แก้ไขรายช่องแบบ Spreadsheet พร้อมบันทึกประวัติราคาขาย โดยไม่กระทบราคาบิลย้อนหลัง
- **ลูกหนี้ (AR) & การเงิน/งบประมาณ**: รับชำระหนี้โดยเพิ่มเฉพาะกระแสเงินสด (ไม่เบิ้ลยอดขาย), บันทึกรายรับ-รายจ่าย, งบประมาณประจำเดือน, ปิดงวดบัญชีรายเดือน
- **ศูนย์นำเข้าข้อมูล Excel (`สำคัญรายงานจัดการงบปี 2569.xlsx`)**: รองรับอัปโหลดไฟล์ `.xlsx` จากหน้า **นำเข้า Excel** พร้อม Dry-Run ตรวจสอบความถูกต้อง รองรับวันที่ พ.ศ./ค.ศ. และ Export รายงานกลับเป็น Excel/CSV

## ความปลอดภัยและการตั้งค่า Firebase Production
- **การแยกสิทธิ์ข้อมูลต้นทุนและข้อมูลส่วนบุคคล (Cost & PII Isolation)**: เอกสาร `productCosts` และ `sales/{saleId}/itemCosts` อ่านได้เฉพาะ `owner`, `admin`, `manager`, `accountant`
- **Firebase Blaze & Budget Alert**: สำหรับการใช้งาน Cloud Functions และ Storage ใน Production ควรตั้ง **Google Cloud Billing Budget Alert** และควบคุมการ Query ด้วย `limit()` และ Summary Documents (`dailySummaries`, `monthlySummaries`, `yearlySummaries`) ตามแนวทาง FinOps

## การสำรองและกู้คืนข้อมูล (Backup & Restore)
1. กดปุ่ม **ส่งออกสำรองข้อมูล (JSON)** ในหน้า **ตั้งค่า & ผู้ใช้** เพื่อดาวน์โหลด Snapshot ข้อมูลร้านค้า
2. สามารถ Rebuild เอกสารสรุปรายวัน/รายเดือน/รายปีใหม่จากต้นทางได้จากปุ่ม **Reconcile & Rebuild Summary**
3. สำหรับ Cloud Firestore Production แนะนำเปิดใช้ **Scheduled Firestore Backups** ไปยัง Google Cloud Storage Bucket

## คำสั่งตรวจสอบและ Build
```bash
npm run lint
npm run build
npx eslint firestore.rules
npx tsx firestore.rules.test.ts
```
