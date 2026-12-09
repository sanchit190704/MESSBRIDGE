import { PackCheckout } from './components/PackCheckout';
import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LoadingState } from './components/UI';
import { ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage } from './pages/AuthPages';

const MarketplaceHome = React.lazy(() => import('./pages/MarketplaceHome').then((module) => ({ default: module.MarketplaceHome })));
const MessProfilePage = React.lazy(() => import('./pages/MessProfilePage').then((module) => ({ default: module.MessProfilePage })));
const OwnerOnboardingPage = React.lazy(() => import('./pages/OwnerOnboardingPage').then((module) => ({ default: module.OwnerOnboardingPage })));
const OwnerDashboardPage = React.lazy(() => import('./pages/OwnerDashboardPage').then((module) => ({ default: module.OwnerDashboardPage })));
const CustomersPage = React.lazy(() => import('./pages/CustomersPage').then((module) => ({ default: module.CustomersPage })));
const BillingPage = React.lazy(() => import('./pages/BillingPage').then((module) => ({ default: module.BillingPage })));
const AttendancePage = React.lazy(() => import('./pages/AttendancePage').then((module) => ({ default: module.AttendancePage })));
const MenusAnnouncementsPage = React.lazy(() => import('./pages/MenusAnnouncementsPage').then((module) => ({ default: module.MenusAnnouncementsPage })));
const AccountingPage = React.lazy(() => import('./pages/AccountingInventoryPages').then((module) => ({ default: module.AccountingPage })));
const InventoryPage = React.lazy(() => import('./pages/AccountingInventoryPages').then((module) => ({ default: module.InventoryPage })));
const OwnerMarketplacePage = React.lazy(() => import('./pages/OwnerMarketplaceAndStaff').then((module) => ({ default: module.OwnerMarketplacePage })));
const SaasSubscriptionPage = React.lazy(() => import('./pages/OwnerMarketplaceAndStaff').then((module) => ({ default: module.SaasSubscriptionPage })));
const StaffBranchesPage = React.lazy(() => import('./pages/OwnerMarketplaceAndStaff').then((module) => ({ default: module.StaffBranchesPage })));
const CustomerPortalPage = React.lazy(() => import('./pages/CustomerPortalPage').then((module) => ({ default: module.CustomerPortalPage })));
const NotificationsPage = React.lazy(() => import('./pages/NotificationsSupportLegal').then((module) => ({ default: module.NotificationsPage })));
const PrivacyPolicyPage = React.lazy(() => import('./pages/NotificationsSupportLegal').then((module) => ({ default: module.PrivacyPolicyPage })));
const SupportPage = React.lazy(() => import('./pages/NotificationsSupportLegal').then((module) => ({ default: module.SupportPage })));
const TermsPage = React.lazy(() => import('./pages/NotificationsSupportLegal').then((module) => ({ default: module.TermsPage })));
const LandingPage = React.lazy(() => import('./pages/LandingPage').then((module) => ({ default: module.LandingPage })));

const AdminConsolePage = React.lazy(async () => ({ default: (await import('./pages/AdminConsolePage')).AdminConsolePage }));

function ProtectedRoute({
  roles,
  children,
}: {
  roles?: Array<'super_admin' | 'owner' | 'staff' | 'customer'>;
  children: React.ReactNode;
}) {
  const { user, loading } = useAuth();
  if (loading) return <LoadingState message="Checking session..." />;
  if (!user) return <Navigate to={roles?.length === 1 && roles[0] === 'super_admin' ? '/admin/login' : '/login'} replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function RouteScroll() {
  const { pathname, hash } = useLocation();
  const navigation = useNavigationType();
  React.useEffect(() => {
    if (!hash) { if (navigation !== 'POP') window.scrollTo(0, 0); return; }
    const id = hash.slice(1);
    const findSection = () => {
      const section = document.getElementById(id);
      if (!section) return false;
      section.scrollIntoView();
      return true;
    };
    if (findSection()) return;
    const observer = new MutationObserver(() => { if (findSection()) observer.disconnect(); });
    observer.observe(document.getElementById('root')!, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [pathname, hash, navigation]);
  return null;
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <RouteScroll />
        <React.Suspense fallback={<LoadingState message="Loading MessBridge…" />}>
        <Routes>
          {/* Public Marketplace & Legal */}
          <Route path="/" element={<LandingPage />} />
          <Route path="/discover" element={<MarketplaceHome />} />
          <Route path="/mess/:slug" element={<MessProfilePage />} />
          <Route path="/privacy" element={<PrivacyPolicyPage />} />
          <Route path="/terms" element={<TermsPage />} />

          {/* Auth */}
          <Route path="/checkout" element={<PackCheckout />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />

          {/* Owner Onboarding */}
          <Route
            path="/onboarding"
            element={
              <ProtectedRoute roles={['owner', 'super_admin']}>
                <OwnerOnboardingPage />
              </ProtectedRoute>
            }
          />

          {/* Owner & Staff SaaS Routes */}
          <Route path="/app" element={<ProtectedRoute roles={['owner', 'staff', 'super_admin']}><OwnerDashboardPage /></ProtectedRoute>} />
          <Route path="/app/customers" element={<ProtectedRoute roles={['owner', 'staff', 'super_admin']}><CustomersPage /></ProtectedRoute>} />
          <Route path="/app/billing" element={<ProtectedRoute roles={['owner', 'staff', 'super_admin']}><BillingPage /></ProtectedRoute>} />
          <Route path="/app/attendance" element={<ProtectedRoute roles={['owner', 'staff', 'super_admin']}><AttendancePage /></ProtectedRoute>} />
          <Route path="/app/menus" element={<ProtectedRoute roles={['owner', 'staff', 'super_admin']}><MenusAnnouncementsPage /></ProtectedRoute>} />
          <Route path="/app/accounting" element={<ProtectedRoute roles={['owner', 'staff', 'super_admin']}><AccountingPage /></ProtectedRoute>} />
          <Route path="/app/inventory" element={<ProtectedRoute roles={['owner', 'staff', 'super_admin']}><InventoryPage /></ProtectedRoute>} />
          <Route path="/app/marketplace" element={<ProtectedRoute roles={['owner', 'staff', 'super_admin']}><OwnerMarketplacePage /></ProtectedRoute>} />
          <Route path="/app/staff" element={<ProtectedRoute roles={['owner', 'staff', 'super_admin']}><StaffBranchesPage /></ProtectedRoute>} />
          <Route path="/app/subscription" element={<ProtectedRoute roles={['owner', 'staff', 'super_admin']}><SaasSubscriptionPage /></ProtectedRoute>} />

          {/* Customer Portal */}
          <Route path="/portal" element={<ProtectedRoute roles={['customer', 'super_admin']}><CustomerPortalPage /></ProtectedRoute>} />

          {/* Super Admin Console */}
          <Route path="/admin/login" element={<LoginPage admin />} />
          <Route path="/admin" element={<ProtectedRoute roles={['super_admin']}><React.Suspense fallback={<LoadingState />}><AdminConsolePage /></React.Suspense></ProtectedRoute>} />

          {/* Shared Authenticated */}
          <Route path="/notifications" element={<ProtectedRoute><NotificationsPage /></ProtectedRoute>} />
          <Route path="/support" element={<ProtectedRoute><SupportPage /></ProtectedRoute>} />
        </Routes>
        </React.Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
}
export default App;
