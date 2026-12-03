import React from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { CustomerLayout } from './components/CustomerLayout';
import { AdminLayout } from './components/AdminLayout';
import { HomePage } from './pages/customer/HomePage';
import { CataloguePage, PlantDetailPage } from './pages/customer/CataloguePages';
import { ForgotPasswordPage, LoginPage, RegisterPage, VerifyEmailPage } from './pages/customer/AuthPages';
import { BookingCheckoutPage } from './pages/customer/BookingCheckoutPage';
import { BookingPaymentPage } from './pages/customer/BookingPaymentPage';
import { AccountBookingDetailPage, AccountDashboardPage } from './pages/customer/AccountPages';
import { ContactPage, PoliciesPage, VerifyDocumentPage } from './pages/customer/PublicInfoPages';
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage';
import { AdminBookingsPage } from './pages/admin/AdminBookingsPage';
import { AdminPaymentsPage } from './pages/admin/AdminPaymentsPage';
import { AdminSeasonsPage } from './pages/admin/AdminSeasonsPage';
import {
  AdminAuditLogsPage,
  AdminCustomersPage,
  AdminDispatchPage,
  AdminImportsPage,
  AdminInventoryPage,
  AdminRefundsPage,
  AdminSettingsPage,
} from './pages/admin/AdminOperationsPages';

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<CustomerLayout />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/plants" element={<CataloguePage />} />
            <Route path="/plants/:slug" element={<PlantDetailPage />} />
            <Route path="/booking/checkout" element={<BookingCheckoutPage />} />
            <Route path="/booking/payment/:bookingId" element={<BookingPaymentPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/verify-email" element={<VerifyEmailPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/account" element={<AccountDashboardPage />} />
            <Route path="/account/bookings" element={<AccountDashboardPage />} />
            <Route path="/account/bookings/:bookingId" element={<AccountBookingDetailPage />} />
            <Route path="/policies" element={<PoliciesPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/verify-document/:token" element={<VerifyDocumentPage />} />
          </Route>

          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<AdminDashboardPage />} />
            <Route path="bookings" element={<AdminBookingsPage />} />
            <Route path="seasons" element={<AdminSeasonsPage />} />
            <Route path="payments/verification" element={<AdminPaymentsPage />} />
            <Route path="inventory" element={<AdminInventoryPage />} />
            <Route path="dispatch" element={<AdminDispatchPage />} />
            <Route path="refunds" element={<AdminRefundsPage />} />
            <Route path="customers" element={<AdminCustomersPage />} />
            <Route path="imports" element={<AdminImportsPage />} />
            <Route path="analytics" element={<AdminDashboardPage />} />
            <Route path="audit-logs" element={<AdminAuditLogsPage />} />
            <Route path="settings" element={<AdminSettingsPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
