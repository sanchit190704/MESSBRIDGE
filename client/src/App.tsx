import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LoadingState } from './components/UI';
import { MarketplaceHome } from './pages/MarketplaceHome';
import { MessProfilePage } from './pages/MessProfilePage';
import { ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage } from './pages/AuthPages';
import { OwnerOnboardingPage } from './pages/OwnerOnboardingPage';
import { OwnerDashboardPage } from './pages/OwnerDashboardPage';
import { CustomersPage } from './pages/CustomersPage';
import { BillingPage } from './pages/BillingPage';
import { AttendancePage } from './pages/AttendancePage';
import { MenusAnnouncementsPage } from './pages/MenusAnnouncementsPage';
import { AccountingPage, InventoryPage } from './pages/AccountingInventoryPages';
import { OwnerMarketplacePage, SaasSubscriptionPage, StaffBranchesPage } from './pages/OwnerMarketplaceAndStaff';
import { CustomerPortalPage } from './pages/CustomerPortalPage';
import { AdminConsolePage } from './pages/AdminConsolePage';
import { NotificationsPage, PrivacyPolicyPage, SupportPage, TermsPage } from './pages/NotificationsSupportLegal';

function ProtectedRoute({
  roles,
  children,
}: {
  roles?: Array<'super_admin' | 'owner' | 'staff' | 'customer'>;
  children: React.ReactNode;
}) {
  const { user, loading } = useAuth();
  if (loading) return <LoadingState message="Checking session..." />;
  if (!user) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          {/* Public Marketplace & Legal */}
          <Route path="/" element={<MarketplaceHome />} />
          <Route path="/mess/:slug" element={<MessProfilePage />} />
          <Route path="/privacy" element={<PrivacyPolicyPage />} />
          <Route path="/terms" element={<TermsPage />} />

          {/* Auth */}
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
          <Route path="/admin" element={<ProtectedRoute roles={['super_admin']}><AdminConsolePage /></ProtectedRoute>} />

          {/* Shared Authenticated */}
          <Route path="/notifications" element={<ProtectedRoute><NotificationsPage /></ProtectedRoute>} />
          <Route path="/support" element={<ProtectedRoute><SupportPage /></ProtectedRoute>} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
export default App;
