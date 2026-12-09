import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowUp,
  ArrowUpRight,
  CookingPot,
  PanelLeftClose,
  PanelLeftOpen,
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
  const location = useLocation();
  const [menu, setMenu] = useState(false);
  const [scrolled, setScrolled] = useState(window.scrollY > 8);
  const toggle = useRef<HTMLButtonElement>(null);
  const portal = user?.role === 'super_admin' ? ['/admin', 'Admin Console']
    : user?.role === 'customer' ? ['/portal', 'My Portal'] : ['/app', 'Owner Console'];
  const listDestination = user?.role === 'owner' || user?.role === 'super_admin' ? '/onboarding' : '/register';
  const signOut = async () => { await logout(); setMenu(false); navigate('/'); };

  useEffect(() => { setMenu(false); }, [location.pathname, location.hash]);
  useEffect(() => {
    const update = () => setScrolled(window.scrollY > 8);
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);
  useEffect(() => {
    if (!menu) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setMenu(false); toggle.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu]);

  const brand = <Link to="/" className="food-brand" aria-label="MessBridge home"><span className="food-brand-mark"><CookingPot aria-hidden="true" /></span>MessBridge</Link>;
  const navLinks = <>
    <NavLink to="/discover">Discover</NavLink>
    <Link to="/#how-it-works">How it works</Link>
    <Link to="/#pricing">Pricing</Link>
  </>;

  return <div className="food-public min-h-screen flex flex-col">
    <a href="#main-content" className="food-skip">Skip to content</a>
    {!isOnline && <div role="status" className="bg-amber-700 px-4 py-1.5 text-center text-xs font-medium text-white">Offline. Live listings need an internet connection.</div>}
    <header className={`food-header${scrolled ? ' is-scrolled' : ''}`}>
      <div className="food-shell food-header-row">
        {brand}
        <nav className="food-nav" aria-label="Main navigation">{navLinks}</nav>
        <div className="food-header-actions">
          {canInstallPwa && <button type="button" className="food-icon-button" aria-label="Install app" onClick={installPwa}><Download size={18} /></button>}
          {user ? <>
            <Link className="food-icon-button relative" to="/notifications" aria-label={`Notifications (${unreadNotifications} unread)`}><Bell size={18} />
              {unreadNotifications > 0 && <i className="absolute right-2 top-2 size-2 rounded-full bg-rose-600" />}</Link>
            <Link className="food-button food-button--dark" to={portal[0]}>{portal[1]}</Link>
            <button type="button" className="food-icon-button" aria-label="Log out" onClick={signOut}><LogOut size={18} /></button>
          </> : <>
            <Link to="/login" className="food-button food-button--light">Log in</Link>
            <Link to={listDestination} className="food-button food-button--dark">List Your Mess <ArrowUpRight size={15} /></Link>
          </>}
        </div>
        <button type="button" ref={toggle} className="food-icon-button food-mobile-toggle" aria-expanded={menu} aria-controls="mobile-site-menu"
          aria-label={menu ? 'Close navigation' : 'Open navigation'} onClick={() => setMenu((value) => !value)}>{menu ? <X /> : <Menu />}</button>
      </div>
      {menu && <nav id="mobile-site-menu" className="food-shell food-mobile-menu" aria-label="Mobile navigation">{navLinks}
        {canInstallPwa && <button type="button" onClick={installPwa}>Install App</button>}
        {user ? <>
          <Link to={portal[0]}>{portal[1]}</Link><Link to="/notifications">Notifications ({unreadNotifications})</Link>
          <button type="button" onClick={signOut}>Log out</button>
        </> : <><Link to="/login">Log in</Link><Link to={listDestination}>List Your Mess</Link></>}
      </nav>}
    </header>
    <main id="main-content" tabIndex={-1} className="food-route flex-1" key={location.pathname}>{children}</main>
    <footer className="food-footer">
      <div className="food-shell food-footer-grid">
        <div>{brand}<p>Meal discovery and mess management in Nagpur.</p></div>
        <nav aria-label="Customer links"><h2>For customers</h2><Link to="/discover">Discover messes</Link><Link to={user?.role === 'customer' ? '/portal' : '/login'}>Customer portal</Link><Link to="/support">Support</Link></nav>
        <nav aria-label="Business and legal links"><h2>For businesses</h2><Link to={listDestination}>List your mess</Link><Link to="/#pricing">Software pricing</Link><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link></nav>
        <button type="button" className="food-icon-button self-start" aria-label="Back to top" onClick={() => window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })}><ArrowUp size={21} /></button>
      </div>
      <div className="food-shell food-footer-bottom">MessBridge · Nagpur, Maharashtra</div>
    </footer>
  </div>;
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
  const [compact, setCompact] = useState(() => localStorage.getItem('messbridge-compact-sidebar') === 'true');
  const toggleCompact = () => {
    setCompact(!compact);
    localStorage.setItem('messbridge-compact-sidebar', String(!compact));
  };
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
    <div className={`food-workspace min-h-screen flex flex-col lg:flex-row ${compact ? 'workspace-compact' : ''}`}>
      {/* Desktop Sidebar */}
      <aside className="workspace-sidebar hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 bg-white">
        <div className="flex h-16 items-center justify-between border-b border-slate-100 px-4">
          <Link to="/" aria-label="MessBridge home" className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-700 text-white font-bold">M</div>
            <span className="workspace-expanded font-bold text-slate-900">MessBridge</span>
          </Link>
        </div>

        {businesses.length > 0 && (
          <div className="workspace-expanded border-b border-slate-100 p-3">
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
              aria-label={item.label}
              title={item.label}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
                  isActive ? 'bg-teal-50 text-teal-800' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`
              }
            >
              <item.icon className="h-4 w-4 shrink-0" />
              <span className="workspace-expanded">{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="workspace-expanded border-t border-slate-100 p-3 space-y-1 text-xs">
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
      <div className="workspace-content flex-1 lg:pl-64 flex flex-col min-w-0">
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
            <button type="button" className="food-icon-button hidden! lg:inline-grid!" aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!compact} onClick={toggleCompact}>
              {compact ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
            </button>
            <div className="min-w-0">
              {breadcrumb && <div className="text-[11px] font-medium text-slate-400">{breadcrumb}</div>}
              <h1 className="text-lg font-bold text-slate-900">{title}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link to="/discover" className="hidden sm:inline-flex rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
              Marketplace
            </Link>
            <Link to="/notifications" aria-label="Notifications" className="relative rounded-lg p-2 text-slate-600 hover:bg-slate-100">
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
    <div className="food-workspace min-h-screen flex flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="workspace-role-header mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-2 sm:px-4 sm:py-3">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <Link to="/" className="flex shrink-0 items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-700 text-white font-bold">M</div>
              <span className="font-bold text-slate-900">MessBridge</span>
            </Link>
            <span className="hidden sm:inline rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">{roleLabel}</span>
          </div>
          <div className="workspace-role-actions flex shrink-0 items-center gap-1 sm:gap-3">
            <Link to="/discover" className="workspace-role-link text-xs font-medium text-slate-600 hover:text-slate-900">Marketplace</Link>
            <Link to="/support" className="workspace-role-link text-xs font-medium text-slate-600 hover:text-slate-900">Support</Link>
            <Link to="/notifications" aria-label="Notifications" className="food-icon-button relative text-slate-700">
              <Bell className="h-4 w-4" />
              {unreadNotifications > 0 && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-rose-600" />}
            </Link>
            <span className="hidden sm:inline-flex items-center gap-1 text-xs text-slate-600">
              <UserCircle className="h-4 w-4" /> {user?.full_name}
            </span>
            <button
              onClick={async () => {
                await logout();
                navigate(user?.role === 'super_admin' ? '/admin/login' : '/login');
              }}
              aria-label="Log out"
              className="food-icon-button rounded-lg text-slate-700"
            >
              <LogOut size={17} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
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
