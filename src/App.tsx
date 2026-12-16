import React, { useState } from 'react';
import { AuthProvider } from './contexts/AuthContext';
import { StoreDataProvider } from './contexts/StoreDataContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AppShell, type NavRoute } from './layouts/AppShell';
import { DashboardPage } from './pages/DashboardPage';
import { PosPage } from './pages/PosPage';
import { WholesalePage } from './pages/WholesalePage';
import { ProductsPage } from './pages/ProductsPage';
import { InventoryPage } from './pages/InventoryPage';
import { CustomersPage } from './pages/CustomersPage';
import { PriceMatrixPage } from './pages/PriceMatrixPage';
import { CustomerPricingPage } from './pages/CustomerPricingPage';
import { ProductPricingPage } from './pages/ProductPricingPage';
import { PriceGroupsPage } from './pages/PriceGroupsPage';
import { PriceHistoryPage } from './pages/PriceHistoryPage';
import { PriceComparisonPage } from './pages/PriceComparisonPage';
import { ReceivablesPage } from './pages/ReceivablesPage';
import { FinancePage } from './pages/FinancePage';
import { ReportsPage } from './pages/ReportsPage';
import { AnnualDashboardPage } from './pages/AnnualDashboardPage';
import { ImportExcelPage } from './pages/ImportExcelPage';
import { SettingsPage } from './pages/SettingsPage';
import { NotificationsPage } from './pages/NotificationsPage';

function AppRouter() {
  const [activeRoute, setActiveRoute] = useState<NavRoute>('dashboard');

  const renderPage = () => {
    switch (activeRoute) {
      case 'dashboard':
        return <DashboardPage onNavigate={setActiveRoute} />;
      case 'annual_report':
        return <AnnualDashboardPage />;
      case 'notifications':
        return <NotificationsPage />;
      case 'pos':
        return <PosPage />;
      case 'wholesale':
        return <WholesalePage mode="wholesale" />;
      case 'sales_list':
        return <WholesalePage mode="all" />;
      case 'products':
        return <ProductsPage />;
      case 'stock_in':
        return <InventoryPage initialTab="stock_in" />;
      case 'stock_out':
        return <InventoryPage initialTab="stock_out" />;
      case 'inventory':
        return <InventoryPage initialTab="balances" />;
      case 'customers':
        return <CustomersPage mode="customers" />;
      case 'suppliers':
        return <CustomersPage mode="suppliers" />;
      case 'price_matrix':
        return <PriceMatrixPage />;
      case 'customer_pricing':
        return <CustomerPricingPage />;
      case 'product_pricing':
        return <ProductPricingPage />;
      case 'price_groups':
        return <PriceGroupsPage />;
      case 'price_history':
        return <PriceHistoryPage />;
      case 'price_comparison':
        return <PriceComparisonPage />;
      case 'receivables':
        return <ReceivablesPage />;
      case 'finance':
        return <FinancePage />;
      case 'reports':
        return <ReportsPage />;
      case 'import_excel':
        return <ImportExcelPage />;
      case 'settings':
        return <SettingsPage />;
    }
  };

  return (
    <StoreDataProvider>
      <AppShell activeRoute={activeRoute} onNavigate={setActiveRoute}>
        {renderPage()}
      </AppShell>
    </StoreDataProvider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppRouter />
      </AuthProvider>
    </ErrorBoundary>
  );
}
