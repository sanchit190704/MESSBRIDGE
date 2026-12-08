import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { apiFetch, setCsrfToken } from '../lib/api';

export interface UserInfo {
  id: number;
  full_name: string;
  email: string | null;
  phone: string | null;
  role: 'super_admin' | 'owner' | 'staff' | 'customer';
  status: string;
}

export interface BusinessMembershipInfo {
  id: number;
  business_id: number;
  branch_id: number | null;
  staff_role: string;
  permissions: string[];
  business_name: string;
  business_slug: string;
  approval_status: string;
  onboarding_completed: number;
  onboarding_step: number;
  verified_badge: number;
  subscription_status: string | null;
  plan_name: string | null;
  plan_code: string | null;
  customer_limit: number | null;
  staff_limit: number | null;
  branch_limit: number | null;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface AuthContextValue {
  user: UserInfo | null;
  businesses: BusinessMembershipInfo[];
  activeBusiness: BusinessMembershipInfo | null;
  setActiveBusinessId: (bizId: number) => void;
  unreadNotifications: number;
  systemAnnouncements: Array<{ id: number; title: string; message: string; created_at: string }>;
  loading: boolean;
  isOnline: boolean;
  canInstallPwa: boolean;
  installPwa: () => Promise<void>;
  refreshAuth: () => Promise<void>;
  logout: () => Promise<void>;
  hasPermission: (perm: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserInfo | null>(null);
  const [businesses, setBusinesses] = useState<BusinessMembershipInfo[]>([]);
  const [selectedBizId, setSelectedBizId] = useState<number | null>(() => {
    const saved = localStorage.getItem('mb_active_biz_id');
    return saved ? Number(saved) : null;
  });
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [systemAnnouncements, setSystemAnnouncements] = useState<Array<{ id: number; title: string; message: string; created_at: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  const refreshAuth = useCallback(async () => {
    try {
      const data = await apiFetch<{
        user: UserInfo | null;
        csrfToken: string | null;
        businesses: BusinessMembershipInfo[];
        unreadNotifications: number;
        systemAnnouncements?: Array<{ id: number; title: string; message: string; created_at: string }>;
      }>('/api/auth/me');
      setUser(data.user);
      setCsrfToken(data.csrfToken);
      setBusinesses(data.businesses || []);
      setUnreadNotifications(data.unreadNotifications || 0);
      setSystemAnnouncements(data.systemAnnouncements || []);
    } catch {
      setUser(null);
      setCsrfToken(null);
      setBusinesses([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshAuth();
  }, [refreshAuth]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('beforeinstallprompt', onPrompt);
    };
  }, []);

  const installPwa = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  const setActiveBusinessId = (bizId: number) => {
    setSelectedBizId(bizId);
    localStorage.setItem('mb_active_biz_id', String(bizId));
  };

  const activeBusiness =
    businesses.find((b) => b.business_id === selectedBizId) || businesses[0] || null;

  const logout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    setUser(null);
    setCsrfToken(null);
    setBusinesses([]);
  };

  const hasPermission = (perm: string): boolean => {
    if (!user) return false;
    if (user.role === 'super_admin') return true;
    if (!activeBusiness) return false;
    if (activeBusiness.staff_role === 'owner') return true;
    return activeBusiness.permissions.includes(perm) || activeBusiness.permissions.includes('*');
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        businesses,
        activeBusiness,
        setActiveBusinessId,
        unreadNotifications,
        systemAnnouncements,
        loading,
        isOnline,
        canInstallPwa: Boolean(installPrompt),
        installPwa,
        refreshAuth,
        logout,
        hasPermission,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
