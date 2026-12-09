import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CustomerLayout } from './components/CustomerLayout';
import { AdminLayout } from './components/AdminLayout';
import { HomePage } from './pages/customer/HomePage';
import { CataloguePage, PlantDetailPage } from './pages/customer/CataloguePages';
import { ForgotPasswordPage, LoginPage, RegisterPage, VerifyEmailPage } from './pages/customer/AuthPages';
import { BookingCheckoutPage } from './pages/customer/BookingCheckoutPage';
import { BookingPaymentPage } from './pages/customer/BookingPaymentPage';
import { AccountBookingDetailPage, AccountDashboardPage, AccountProfilePage } from './pages/customer/AccountPages';
import { ContactPage, PoliciesPage, VerifyDocumentPage } from './pages/customer/PublicInfoPages';
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage';
import { AdminBookingsPage } from './pages/admin/AdminBookingsPage';
import { AdminPaymentsPage } from './pages/admin/AdminPaymentsPage';
import { AdminSeasonsPage } from './pages/admin/AdminSeasonsPage';
import { AdminVarietiesPage } from './pages/admin/AdminVarietiesPage';
import { AdminAnalyticsPage, AdminLanguagesPage, AdminNotificationsPage, AdminTeamPage } from './pages/admin/AdminControlPages';
import {
  AdminAuditLogsPage,
  AdminCustomersPage,
  AdminDispatchPage,
  AdminImportsPage,
  AdminInventoryPage,
  AdminRefundsPage,
  AdminSettingsPage,
} from './pages/admin/AdminOperationsPages';

function LandingRoute() {
  const { user, loading } = useAuth();
  if (loading) {
    return <div className="max-w-4xl mx-auto p-8 text-sm">Loading...</div>;
  }
  if (user) {
    return <Navigate to={user.isStaff ? '/admin' : '/account'} replace />;
  }
  return <HomePage />;
}

function RequireCustomerAuth({ children }: { children: React.ReactElement }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return <div className="max-w-4xl mx-auto p-8 text-sm">Checking session...</div>;
  }
  if (!user) {
    return <Navigate to={`/login?redirect=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  }
  return children;
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<CustomerLayout />}>
            <Route path="/" element={<LandingRoute />} />
            <Route path="/plants" element={<CataloguePage />} />
            <Route path="/plants/:slug" element={<PlantDetailPage />} />
            <Route
              path="/booking/checkout"
              element={
                <RequireCustomerAuth>
                  <BookingCheckoutPage />
                </RequireCustomerAuth>
              }
            />
            <Route
              path="/booking/payment/:bookingId"
              element={
                <RequireCustomerAuth>
                  <BookingPaymentPage />
                </RequireCustomerAuth>
              }
            />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/verify-email" element={<VerifyEmailPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route
              path="/account"
              element={
                <RequireCustomerAuth>
                  <AccountDashboardPage />
                </RequireCustomerAuth>
              }
            />
            <Route
              path="/account/bookings"
              element={
                <RequireCustomerAuth>
                  <AccountDashboardPage />
                </RequireCustomerAuth>
              }
            />
            <Route
              path="/account/bookings/:bookingId"
              element={
                <RequireCustomerAuth>
                  <AccountBookingDetailPage />
                </RequireCustomerAuth>
              }
            />
            <Route
              path="/account/profile"
              element={
                <RequireCustomerAuth>
                  <AccountProfilePage />
                </RequireCustomerAuth>
              }
            />
            <Route path="/policies" element={<PoliciesPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/verify-document/:token" element={<VerifyDocumentPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>

          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<AdminDashboardPage />} />
            <Route path="bookings" element={<AdminBookingsPage />} />
            <Route path="varieties" element={<AdminVarietiesPage />} />
            <Route path="seasons" element={<AdminSeasonsPage />} />
            <Route path="payments/verification" element={<AdminPaymentsPage />} />
            <Route path="inventory" element={<AdminInventoryPage />} />
            <Route path="dispatch" element={<AdminDispatchPage />} />
            <Route path="refunds" element={<AdminRefundsPage />} />
            <Route path="customers" element={<AdminCustomersPage />} />
            <Route path="notifications" element={<AdminNotificationsPage />} />
            <Route path="languages" element={<AdminLanguagesPage />} />
            <Route path="team" element={<AdminTeamPage />} />
            <Route path="imports" element={<AdminImportsPage />} />
            <Route path="analytics" element={<AdminAnalyticsPage />} />
            <Route path="audit-logs" element={<AdminAuditLogsPage />} />
            <Route path="settings" element={<AdminSettingsPage />} />
            <Route path="*" element={<Navigate to="/admin" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
