import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { DEFAULT_STORE_ID, useAuth } from './AuthContext';
import type {
  Customer,
  CustomerPayment,
  CustomerPrice,
  FinancialPeriod,
  FinancialTransaction,
  MonthlyLedger,
  NotificationItem,
  Product,
  ProductCost,
  Sale,
  StockBalance,
  StoreSettings,
  SummaryMetric,
  Supplier,
} from '../types/domain';
import { listProducts, listProductCosts } from '../services/productService';
import { listCustomers, listCustomerPrices, listSuppliers } from '../services/customerService';
import { listStockBalances } from '../services/inventoryService';
import { listSales } from '../services/salesService';
import {
  listCustomerPayments,
  listFinancialPeriods,
  listFinancialTransactions,
} from '../services/financeService';
import { getStoreSettings, listMonthlyLedgers, listSummaries } from '../services/systemService';

interface StoreDataContextValue {
  loading: boolean;
  error: string | null;
  lastSyncedAt: Date | null;
  products: Product[];
  productCosts: Record<string, ProductCost>;
  customers: Customer[];
  suppliers: Supplier[];
  customerPrices: CustomerPrice[];
  stockBalances: StockBalance[];
  sales: Sale[];
  financialTransactions: FinancialTransaction[];
  customerPayments: CustomerPayment[];
  financialPeriods: FinancialPeriod[];
  dailySummaries: SummaryMetric[];
  monthlySummaries: SummaryMetric[];
  yearlySummaries: SummaryMetric[];
  monthlyLedgers: MonthlyLedger[];
  notifications: NotificationItem[];
  settings: StoreSettings;
  refreshAll: () => Promise<void>;
}

const DEFAULT_SETTINGS: StoreSettings = {
  id: DEFAULT_STORE_ID,
  storeId: DEFAULT_STORE_ID,
  shopName: 'LUXURY WATCH — HOROLOGY & TIMEPIECE BOUTIQUE',
  shopSubtitle: 'นาฬิกาหรู นาฬิกาตั้งโต๊ะ นาฬิกาตั้งพื้น ขายส่งและอะไหล่ครบวงจร',
  currency: 'THB',
  yearFormat: 'BE',
  vatEnabled: false,
  vatRatePercent: 7,
  defaultWarehouseId: 'main-warehouse',
};

const StoreDataContext = createContext<StoreDataContextValue | null>(null);

export function StoreDataProvider({ children }: { children: React.ReactNode }) {
  const { authReady, firebaseUser, canViewCosts, canSell, canManageInventory, isAdmin } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);

  const [products, setProducts] = useState<Product[]>([]);
  const [productCosts, setProductCosts] = useState<Record<string, ProductCost>>({});
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [customerPrices, setCustomerPrices] = useState<CustomerPrice[]>([]);
  const [stockBalances, setStockBalances] = useState<StockBalance[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [financialTransactions, setFinancialTransactions] = useState<FinancialTransaction[]>([]);
  const [customerPayments, setCustomerPayments] = useState<CustomerPayment[]>([]);
  const [financialPeriods, setFinancialPeriods] = useState<FinancialPeriod[]>([]);
  const [dailySummaries, setDailySummaries] = useState<SummaryMetric[]>([]);
  const [monthlySummaries, setMonthlySummaries] = useState<SummaryMetric[]>([]);
  const [yearlySummaries, setYearlySummaries] = useState<SummaryMetric[]>([]);
  const [monthlyLedgers, setMonthlyLedgers] = useState<MonthlyLedger[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [settings, setSettings] = useState<StoreSettings>(DEFAULT_SETTINGS);

  const refreshAll = useCallback(async () => {
    if (!authReady || !firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const [
        prods,
        custs,
        bals,
        salesList,
        periods,
        storeSet,
        dSum,
        mSum,
        ySum,
        mLedgers,
      ] = await Promise.all([
        listProducts(250),
        listCustomers(250),
        listStockBalances(300),
        listSales(3000),
        listFinancialPeriods(),
        getStoreSettings(),
        listSummaries('dailySummaries', 90),
        listSummaries('monthlySummaries', 36),
        listSummaries('yearlySummaries', 10),
        listMonthlyLedgers(48),
      ]);

      setProducts(prods);
      setCustomers(custs);
      setStockBalances(bals);
      setSales(salesList);
      setFinancialPeriods(periods);
      setSettings(storeSet);
      setDailySummaries(dSum);
      setMonthlySummaries(mSum);
      setYearlySummaries(ySum);
      setMonthlyLedgers(mLedgers);

      if (canManageInventory) {
        setSuppliers(await listSuppliers(100));
      }
      if (canSell) {
        setCustomerPrices(await listCustomerPrices(500));
      }
      if (canViewCosts) {
        const [costs, finTxs, custPays] = await Promise.all([
          listProductCosts(250),
          listFinancialTransactions(250),
          listCustomerPayments(150),
        ]);
        setProductCosts(costs);
        setFinancialTransactions(finTxs);
        setCustomerPayments(custPays);
      } else if (canSell) {
        setCustomerPayments(await listCustomerPayments(150));
      }

      setLastSyncedAt(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'โหลดข้อมูลไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, [authReady, firebaseUser, canViewCosts, canSell, canManageInventory, isAdmin]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Real-time listeners strictly on bounded summaries & notifications
  useEffect(() => {
    if (!authReady || !firebaseUser) return;

    const notifQ = query(
      collection(db, 'notifications'),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(30)
    );
    const unsubNotif = onSnapshot(
      notifQ,
      (snap) => {
        const items = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationItem, 'id'>) }))
          .sort((a, b) => {
            const ta = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
            const tb = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
            return tb - ta;
          });
        setNotifications(items);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
    );

    const dailyQ = query(
      collection(db, 'dailySummaries'),
      where('storeId', '==', DEFAULT_STORE_ID),
      limit(90)
    );
    const unsubDaily = onSnapshot(
      dailyQ,
      (snap) => {
        const items = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<SummaryMetric, 'id'>) }))
          .sort((a, b) => b.periodKey.localeCompare(a.periodKey));
        setDailySummaries(items);
        setLastSyncedAt(new Date());
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'dailySummaries')
    );

    return () => {
      unsubNotif();
      unsubDaily();
    };
  }, [authReady, firebaseUser]);

  return (
    <StoreDataContext.Provider
      value={{
        loading,
        error,
        lastSyncedAt,
        products,
        productCosts,
        customers,
        suppliers,
        customerPrices,
        stockBalances,
        sales,
        financialTransactions,
        customerPayments,
        financialPeriods,
        dailySummaries,
        monthlySummaries,
        yearlySummaries,
        monthlyLedgers,
        notifications,
        settings,
        refreshAll,
      }}
    >
      {children}
    </StoreDataContext.Provider>
  );
}

export function useStoreData(): StoreDataContextValue {
  const ctx = useContext(StoreDataContext);
  if (!ctx) throw new Error('useStoreData must be used inside StoreDataProvider');
  return ctx;
}
