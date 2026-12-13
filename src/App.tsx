import { RouteInfo } from './components/RouteInfo';
import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CustomerLayout } from './components/CustomerLayout';
import { AdminLayout } from './components/AdminLayout';
import { HomePage } from './pages/customer/HomePage';

const CataloguePage = lazy(() =>
  import('./pages/customer/CataloguePages').then((m) => ({ default: m.CataloguePage })),
);
const PlantDetailPage = lazy(() =>
  import('./pages/customer/CataloguePages').then((m) => ({ default: m.PlantDetailPage })),
);
const LoginPage = lazy(() => import('./pages/customer/AuthPages').then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import('./pages/customer/AuthPages').then((m) => ({ default: m.RegisterPage })));
const VerifyEmailPage = lazy(() =>
  import('./pages/customer/AuthPages').then((m) => ({ default: m.VerifyEmailPage })),
);
const ForgotPasswordPage = lazy(() =>
  import('./pages/customer/AuthPages').then((m) => ({ default: m.ForgotPasswordPage })),
);
const BookingCheckoutPage = lazy(() =>
  import('./pages/customer/BookingCheckoutPage').then((m) => ({ default: m.BookingCheckoutPage })),
);
const BookingPaymentPage = lazy(() =>
  import('./pages/customer/BookingPaymentPage').then((m) => ({ default: m.BookingPaymentPage })),
);
const AccountDashboardPage = lazy(() =>
  import('./pages/customer/AccountPages').then((m) => ({ default: m.AccountDashboardPage })),
);
const AccountBookingDetailPage = lazy(() =>
  import('./pages/customer/AccountPages').then((m) => ({ default: m.AccountBookingDetailPage })),
);
const AccountProfilePage = lazy(() =>
  import('./pages/customer/AccountPages').then((m) => ({ default: m.AccountProfilePage })),
);
const PoliciesPage = lazy(() =>
  import('./pages/customer/PublicInfoPages').then((m) => ({ default: m.PoliciesPage })),
);
const ContactPage = lazy(() =>
  import('./pages/customer/PublicInfoPages').then((m) => ({ default: m.ContactPage })),
);
const VerifyDocumentPage = lazy(() =>
  import('./pages/customer/PublicInfoPages').then((m) => ({ default: m.VerifyDocumentPage })),
);

const AdminDashboardPage = lazy(() =>
  import('./pages/admin/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage })),
);
const AdminTodaysWorkPage = lazy(() =>
  import('./pages/admin/AdminTodaysWorkPage').then((m) => ({ default: m.AdminTodaysWorkPage })),
);
const AdminDispatchOrderPage = lazy(() =>
  import('./pages/admin/AdminDispatchOrderPage').then((m) => ({ default: m.AdminDispatchOrderPage })),
);
const AdminBookingsPage = lazy(() =>
  import('./pages/admin/AdminBookingsPage').then((m) => ({ default: m.AdminBookingsPage })),
);
const AdminPaymentsPage = lazy(() =>
  import('./pages/admin/AdminPaymentsPage').then((m) => ({ default: m.AdminPaymentsPage })),
);
const AdminSeasonsPage = lazy(() =>
  import('./pages/admin/AdminSeasonsPage').then((m) => ({ default: m.AdminSeasonsPage })),
);
const AdminVarietiesPage = lazy(() =>
  import('./pages/admin/AdminVarietiesPage').then((m) => ({ default: m.AdminVarietiesPage })),
);
const AdminNotificationsPage = lazy(() =>
  import('./pages/admin/AdminControlPages').then((m) => ({ default: m.AdminNotificationsPage })),
);
const AdminLanguagesPage = lazy(() =>
  import('./pages/admin/AdminControlPages').then((m) => ({ default: m.AdminLanguagesPage })),
);
const AdminTeamPage = lazy(() =>
  import('./pages/admin/AdminControlPages').then((m) => ({ default: m.AdminTeamPage })),
);
const AdminAnalyticsPage = lazy(() =>
  import('./pages/admin/AdminControlPages').then((m) => ({ default: m.AdminAnalyticsPage })),
);
const AdminInquiriesPage = lazy(() =>
  import('./pages/admin/AdminControlPages').then((m) => ({ default: m.AdminInquiriesPage })),
);
const AdminInventoryPage = lazy(() =>
  import('./pages/admin/AdminOperationsPages').then((m) => ({ default: m.AdminInventoryPage })),
);
const AdminDispatchPage = lazy(() =>
  import('./pages/admin/AdminOperationsPages').then((m) => ({ default: m.AdminDispatchPage })),
);
const AdminRefundsPage = lazy(() =>
  import('./pages/admin/AdminOperationsPages').then((m) => ({ default: m.AdminRefundsPage })),
);
const AdminCustomersPage = lazy(() =>
  import('./pages/admin/AdminOperationsPages').then((m) => ({ default: m.AdminCustomersPage })),
);
const AdminImportsPage = lazy(() =>
  import('./pages/admin/AdminOperationsPages').then((m) => ({ default: m.AdminImportsPage })),
);
const AdminAuditLogsPage = lazy(() =>
  import('./pages/admin/AdminOperationsPages').then((m) => ({ default: m.AdminAuditLogsPage })),
);
const AdminSettingsPage = lazy(() =>
  import('./pages/admin/AdminOperationsPages').then((m) => ({ default: m.AdminSettingsPage })),
);

function PageFallback() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-4 animate-pulse">
      <div className="h-7 w-56 rounded-lg bg-[#E6E0D0]" />
      <div className="h-44 rounded-2xl bg-[#FDFCF8] border border-[#DAD3C5]" />
    </div>
  );
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Unexpected rendering error' };
  }
  override render() {
    if (this.state.hasError) {
      return (
        <div className="max-w-xl mx-auto my-12 p-6 rounded-2xl bg-white border border-red-200 space-y-3 text-sm">
          <h1 className="text-lg font-bold text-red-800">Something went wrong loading this page</h1>
          <p className="text-xs text-[#17231C]/75">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-lg bg-[#14452B] text-white text-xs font-semibold"
          >
            Reload Page
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function LandingRoute() {
  const { user } = useAuth();
  if (user) {
    return <Navigate to={user.isStaff ? '/admin' : '/account'} replace />;
  }
  return <HomePage />;
}

function RequireCustomerAuth({ children }: { children: React.ReactElement }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return <PageFallback />;
  }
  if (!user) {
    return <Navigate to={`/login?redirect=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  }
  return <React.Fragment key={location.pathname}>{children}</React.Fragment>;
}

export function App() {
  return (
    <AppErrorBoundary>
      <AuthProvider>
        <BrowserRouter>
          <RouteInfo />
          <Suspense fallback={<PageFallback />}>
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
                <Route path="todays-work" element={<AdminTodaysWorkPage />} />
                <Route path="bookings" element={<AdminBookingsPage />} />
                <Route path="varieties" element={<AdminVarietiesPage />} />
                <Route path="seasons" element={<AdminSeasonsPage />} />
                <Route path="payments/verification" element={<AdminPaymentsPage />} />
                <Route path="inventory" element={<AdminInventoryPage />} />
                <Route path="dispatch" element={<AdminDispatchPage />} />
                <Route path="dispatch/:bookingId" element={<AdminDispatchOrderPage />} />
                <Route path="refunds" element={<AdminRefundsPage />} />
                <Route path="customers" element={<AdminCustomersPage />} />
                <Route path="inquiries" element={<AdminInquiriesPage />} />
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
          </Suspense>
        </BrowserRouter>
      </AuthProvider>
    </AppErrorBoundary>
  );
}

export default App;
