import React, { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  CreditCard,
  CalendarCheck,
  UtensilsCrossed,
  Wallet,
  Package,
  Store,
  ShieldCheck,
  Bell,
  HelpCircle,
  LogOut,
  Menu,
  X,
  Download,
  WifiOff,
  Building2,
  UserCircle,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function PublicLayout({ children }: { children: React.ReactNode }) {
  const { user, unreadNotifications, isOnline, canInstallPwa, installPwa, logout } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      {!isOnline && (
        <div className="bg-amber-600 px-4 py-1.5 text-center text-xs font-medium text-white flex items-center justify-center gap-2">
          <WifiOff className="h-3.5 w-3.5" /> You are offline. Cached public marketplace shell is active; live data requires connectivity.
        </div>
      )}
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-700 text-white font-bold">
              M
            </div>
            <div>
              <div className="text-base font-bold text-slate-900 leading-tight">MessBridge</div>
              <div className="text-[11px] font-medium text-teal-700">Nagpur Mess & Tiffin Network</div>
            </div>
          </Link>

          <nav className="flex items-center gap-2 sm:gap-3">
            {canInstallPwa && (
              <button
                onClick={installPwa}
                className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100"
              >
                <Download className="h-3.5 w-3.5" /> Install App
              </button>
            )}
            <Link to="/" className="rounded-lg px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100">
              Discover
            </Link>
            {user ? (
              <>
                <Link
                  to="/notifications"
                  className="relative rounded-lg p-2 text-slate-600 hover:bg-slate-100"
                  aria-label="Notifications"
                >
                  <Bell className="h-4 w-4" />
                  {unreadNotifications > 0 && (
                    <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
                      {unreadNotifications}
                    </span>
                  )}
                </Link>
                {user.role === 'super_admin' && (
                  <Link to="/admin" className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white">
                    Super Admin
                  </Link>
                )}
                {(user.role === 'owner' || user.role === 'staff') && (
                  <Link to="/app" className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800">
                    Owner Console
                  </Link>
                )}
                {user.role === 'customer' && (
                  <Link to="/portal" className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800">
                    My Portal
                  </Link>
                )}
                <button
                  onClick={async () => {
                    await logout();
                    navigate('/');
                  }}
                  className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  Logout
                </button>
              </>
            ) : (
              <>
                <Link to="/login" className="rounded-lg px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100">
                  Login
                </Link>
                <Link
                  to="/register"
                  className="rounded-lg bg-teal-700 px-3.5 py-1.5 text-sm font-semibold text-white hover:bg-teal-800"
                >
                  List Your Mess
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-slate-200 bg-white py-8 text-xs text-slate-500">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <span className="font-semibold text-slate-800">MessBridge Nagpur</span> — Mess Management SaaS & Discovery Marketplace (INR ₹ | IST Asia/Kolkata)
          </div>
          <div className="flex flex-wrap gap-4">
            <Link to="/" className="hover:text-slate-900">Marketplace</Link>
            <Link to="/register" className="hover:text-slate-900">For Mess Owners</Link>
            <Link to="/privacy" className="hover:text-slate-900">Privacy Policy</Link>
            <Link to="/terms" className="hover:text-slate-900">Terms of Service</Link>
            <Link to="/support" className="hover:text-slate-900">Support</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

export function AppShell({
  title,
  breadcrumb,
  children,
}: {
  title: string;
  breadcrumb?: string;
  children: React.ReactNode;
}) {
  const { user, businesses, activeBusiness, setActiveBusinessId, unreadNotifications, systemAnnouncements, isOnline, hasPermission, logout } =
    useAuth();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const navigate = useNavigate();

  const navItems = [
    { to: '/app', label: 'Overview', icon: LayoutDashboard, show: true, end: true },
    { to: '/app/customers', label: 'Customers & Plans', icon: Users, show: hasPermission('customers.view') },
    { to: '/app/billing', label: 'Billing & Dues', icon: CreditCard, show: hasPermission('billing.view') },
    { to: '/app/attendance', label: 'Attendance & QR', icon: CalendarCheck, show: hasPermission('attendance.view') },
    { to: '/app/menus', label: 'Menus & Notices', icon: UtensilsCrossed, show: hasPermission('menus.view') },
    { to: '/app/accounting', label: 'Expenses & P&L', icon: Wallet, show: hasPermission('expenses.view') || hasPermission('reports.financial') },
    { to: '/app/inventory', label: 'Inventory & Suppliers', icon: Package, show: hasPermission('inventory.view') || hasPermission('suppliers.manage') },
    { to: '/app/marketplace', label: 'Marketplace & Leads', icon: Store, show: hasPermission('marketplace.manage') },
    { to: '/app/staff', label: 'Staff & Branches', icon: Building2, show: hasPermission('staff.manage') || hasPermission('settings.manage') },
    { to: '/app/subscription', label: 'SaaS Plan & Export', icon: Sparkles, show: true },
  ].filter((i) => i.show);

  const subExpired =
    activeBusiness?.subscription_status &&
    ['expired', 'cancelled', 'suspended'].includes(activeBusiness.subscription_status);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 bg-white">
        <div className="flex h-16 items-center justify-between border-b border-slate-100 px-4">
          <Link to="/" className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-700 text-white font-bold">M</div>
            <span className="font-bold text-slate-900">MessBridge</span>
          </Link>
          <span className="rounded bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-800 uppercase">SaaS</span>
        </div>

        {businesses.length > 0 && (
          <div className="border-b border-slate-100 p-3">
            <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">Active Business</label>
            <select
              value={activeBusiness?.business_id || ''}
              onChange={(e) => setActiveBusinessId(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800"
            >
              {businesses.map((b) => (
                <option key={b.business_id} value={b.business_id}>
                  {b.business_name} ({b.staff_role})
                </option>
              ))}
            </select>
          </div>
        )}

        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
                  isActive ? 'bg-teal-50 text-teal-800' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`
              }
            >
              <item.icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-slate-100 p-3 space-y-1 text-xs">
          <Link to="/onboarding" className="flex items-center gap-2 rounded-lg px-3 py-2 text-slate-600 hover:bg-slate-100">
            <Sparkles className="h-4 w-4" /> Setup Wizard
          </Link>
          <Link to="/support" className="flex items-center gap-2 rounded-lg px-3 py-2 text-slate-600 hover:bg-slate-100">
            <HelpCircle className="h-4 w-4" /> Support Tickets
          </Link>
          <button
            onClick={async () => {
              await logout();
              navigate('/login');
            }}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-rose-600 hover:bg-rose-50"
          >
            <LogOut className="h-4 w-4" /> Logout ({user?.full_name})
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {!isOnline && (
          <div className="bg-amber-600 px-4 py-1.5 text-center text-xs font-medium text-white">
            Offline Mode: Live mutations are paused until connection is restored.
          </div>
        )}
        {subExpired && (
          <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Subscription {activeBusiness?.subscription_status}:</strong> Read-only access & data exports remain enabled. Renew your SaaS plan to resume adding/editing records.
            </span>
            <Link to="/app/subscription" className="rounded bg-amber-700 px-2.5 py-1 font-semibold text-white">
              Renew Plan
            </Link>
          </div>
        )}
        {systemAnnouncements.length > 0 && (
          <div className="bg-indigo-50 border-b border-indigo-200 px-4 py-1.5 text-xs text-indigo-900">
            <strong>Notice:</strong> {systemAnnouncements[0].title} — {systemAnnouncements[0].message}
          </div>
        )}

        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileNavOpen(true)}
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div>
              {breadcrumb && <div className="text-[11px] font-medium text-slate-400">{breadcrumb}</div>}
              <h1 className="text-lg font-bold text-slate-900">{title}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link to="/" className="hidden sm:inline-flex rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
              Marketplace
            </Link>
            <Link to="/notifications" className="relative rounded-lg p-2 text-slate-600 hover:bg-slate-100">
              <Bell className="h-4 w-4" />
              {unreadNotifications > 0 && (
                <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-rose-600" />
              )}
            </Link>
            {user?.role === 'super_admin' && (
              <Link to="/admin" className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white">
                Admin
              </Link>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 pb-20 lg:pb-8">{children}</main>
      </div>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-slate-900/50" onClick={() => setMobileNavOpen(false)} />
          <div className="relative z-10 flex w-72 flex-col bg-white p-4 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <span className="font-bold text-slate-900">MessBridge Menu</span>
              <button onClick={() => setMobileNavOpen(false)} className="rounded-lg p-1 text-slate-500">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-1">
              {navItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setMobileNavOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium ${
                      isActive ? 'bg-teal-50 text-teal-800' : 'text-slate-700'
                    }`
                  }
                >
                  <item.icon className="h-4 w-4" />
                  {item.label}
                </NavLink>
              ))}
            </div>
            <button
              onClick={async () => {
                await logout();
                navigate('/login');
              }}
              className="mt-4 flex items-center gap-2 rounded-lg bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700"
            >
              <LogOut className="h-4 w-4" /> Logout
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function SimpleRoleLayout({
  title,
  roleLabel,
  children,
}: {
  title: string;
  roleLabel: string;
  children: React.ReactNode;
}) {
  const { user, unreadNotifications, logout } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-3">
            <Link to="/" className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-700 text-white font-bold">M</div>
              <span className="font-bold text-slate-900">MessBridge</span>
            </Link>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">{roleLabel}</span>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <Link to="/" className="text-xs font-medium text-slate-600 hover:text-slate-900">Marketplace</Link>
            <Link to="/support" className="text-xs font-medium text-slate-600 hover:text-slate-900">Support</Link>
            <Link to="/notifications" className="relative rounded-lg p-2 text-slate-600 hover:bg-slate-100">
              <Bell className="h-4 w-4" />
              {unreadNotifications > 0 && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-rose-600" />}
            </Link>
            <span className="hidden sm:inline-flex items-center gap-1 text-xs text-slate-600">
              <UserCircle className="h-4 w-4" /> {user?.full_name}
            </span>
            <button
              onClick={async () => {
                await logout();
                navigate('/login');
              }}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              Logout
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">
        <div className="mb-5 flex items-center justify-between">
          <h1 className="text-xl font-bold text-slate-900">{title}</h1>
          {user?.role === 'super_admin' && (
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold text-white">
              <ShieldCheck className="h-3.5 w-3.5" /> Super Admin Console
            </span>
          )}
        </div>
        {children}
      </main>
    </div>
  );
}
