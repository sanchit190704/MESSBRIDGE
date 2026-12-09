import { packQuery } from '../components/PackCheckout';
import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { PublicLayout } from '../components/Layout';
import { ApiError, apiFetch, setCsrfToken } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { AlertBanner } from '../components/UI';

export function LoginPage({ admin = false }: { admin?: boolean }) {
  const [searchParams] = useSearchParams();
  const [showPassword, setShowPassword] = useState(false);
  const { refreshAuth } = useAuth();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  const doLogin = async (id: string, pwd: string) => {
    setLoading(true);
    setErr('');
    try {
      const login = () => apiFetch<{ user: { role: string } }>(admin ? '/api/auth/admin/login' : '/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: id, password: pwd }),
      });

      const res = await login().catch(async (error: unknown) => {
        if (!(error instanceof ApiError) || error.status !== 403 ||
            error.message !== 'Invalid or missing CSRF token') {
          throw error;
        }

        // The browser can have a newer session cookie than this tab's token.
        const session = await apiFetch<{ csrfToken: string | null }>('/api/auth/me', {
          cache: 'no-store',
        });
        setCsrfToken(session.csrfToken);
        return login();
      });
      await refreshAuth();
      if (!admin && packQuery(searchParams)) navigate('/checkout' + packQuery(searchParams));
      else if (res.user.role === 'super_admin') navigate('/admin');
      else if (res.user.role === 'owner' || res.user.role === 'staff') navigate('/app');
      else {
        const next = searchParams.get('next');
        navigate(next && /^\/mess\/[a-z0-9-]+$/.test(next) ? next : '/portal');
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <PublicLayout>
      <div className="mx-auto max-w-md px-4 py-12">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <h1 className="text-xl font-bold text-slate-900">{admin ? 'Admin Portal' : 'Sign In to MessBridge'}</h1>
          {!admin && <p className="mt-1 text-xs text-slate-500">Access your mess console or student portal.</p>}

          <div className="mt-4">
            <AlertBanner type="error" message={err} onClose={() => setErr('')} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              doLogin(identifier, password);
            }}
            className="space-y-4"
          >
            <div>
              <label htmlFor="login-identifier" className="block text-xs font-medium text-slate-700">Phone Number or Email</label>
              <input
                required
                id="login-identifier"
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="e.g. 9823011111 or email"
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="login-password" className="block text-xs font-medium text-slate-700">Password</label>
              <input
                required
                id="login-password"
                autoComplete="current-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <button type="button" className="text-xs text-teal-700" aria-controls="login-password" onClick={() => setShowPassword(!showPassword)}>{showPassword ? 'Hide password' : 'Show password'}</button>
            <button
              disabled={loading}
              type="submit"
              className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              {loading ? 'Signing in...' : 'Sign In'}
            </button>
          </form>

          <div className="mt-4 flex items-center justify-between text-xs">
            <Link to="/forgot-password" className="text-teal-700 hover:underline">Forgot password?</Link>
            {!admin && <Link to={'/register' + packQuery(searchParams)} className="font-semibold text-teal-700 hover:underline">Create account</Link>}
          </div>

          {!admin && import.meta.env.DEV && (
            <div className="mt-6 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 text-xs">
              <div className="font-semibold text-slate-700 mb-2">Dev Seeded Accounts (Password: Demo@12345)</div>
              <div className="grid grid-cols-2 gap-1.5">
                <button type="button" onClick={() => doLogin('rajesh@annapurna.local', 'Demo@12345')} className="rounded bg-white border px-2 py-1 text-left hover:bg-teal-50">
                  Owner (Annapurna)
                </button>
                <button type="button" onClick={() => doLogin('amit.staff@annapurna.local', 'Demo@12345')} className="rounded bg-white border px-2 py-1 text-left hover:bg-teal-50">
                  Staff (Attendance)
                </button>
                <button type="button" onClick={() => doLogin('aarav@student.local', 'Demo@12345')} className="rounded bg-white border px-2 py-1 text-left hover:bg-teal-50">
                  Customer (Aarav)
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </PublicLayout>
  );
}

export function RegisterPage() {
  const [params] = useSearchParams();
  const { refreshAuth } = useAuth();
  const navigate = useNavigate();
  const [role, setRole] = useState<'customer' | 'owner'>('owner');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErr('');
    try {
      await apiFetch('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ fullName, phone, email, password, role, acceptTerms }),
      });
      await refreshAuth();
      navigate(packQuery(params) ? '/checkout' + packQuery(params) : role === 'owner' ? '/onboarding' : '/portal');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <PublicLayout>
      <div className="mx-auto max-w-md px-4 py-10">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <h1 className="text-xl font-bold text-slate-900">Create Your Account</h1>
          <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 text-xs font-semibold">
            <button
              type="button"
              aria-pressed={role === 'owner'} onClick={() => setRole('owner')}
              className={`rounded-lg py-2 ${role === 'owner' ? 'bg-white text-teal-800 shadow-xs' : 'text-slate-600'}`}
            >
              Mess / Tiffin Owner
            </button>
            <button
              type="button"
              aria-pressed={role === 'customer'} onClick={() => setRole('customer')}
              className={`rounded-lg py-2 ${role === 'customer' ? 'bg-white text-teal-800 shadow-xs' : 'text-slate-600'}`}
            >
              Student / Customer
            </button>
          </div>

          <div className="mt-4">
            <AlertBanner type="error" message={err} onClose={() => setErr('')} />
          </div>

          <form onSubmit={submit} className="space-y-3">
            <div>
              <label htmlFor="auth-field-1" className="block text-xs font-medium text-slate-700">Full Name *</label>
              <input id="auth-field-1" autoComplete="name" required value={fullName} onChange={(e) => setFullName(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div>
              <label htmlFor="auth-field-2" className="block text-xs font-medium text-slate-700">Mobile Number *</label>
              <input id="auth-field-2" type="tel" autoComplete="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit mobile" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div>
              <label htmlFor="auth-field-3" className="block text-xs font-medium text-slate-700">Email</label>
              <input id="auth-field-3" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div>
              <label htmlFor="auth-field-4" className="block text-xs font-medium text-slate-700">Password (min 8 characters) *</label>
              <input id="auth-field-4" autoComplete="new-password" required minLength={8} type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <label className="flex items-start gap-2 text-xs text-slate-600">
              <input type="checkbox" checked={acceptTerms} onChange={(e) => setAcceptTerms(e.target.checked)} className="mt-0.5" />
              <span>
                I agree to the <Link to="/terms" className="text-teal-700 underline">Terms of Service</Link> and <Link to="/privacy" className="text-teal-700 underline">Privacy Policy</Link>.
              </span>
            </label>
            <button disabled={loading} type="submit" className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50">
              {loading ? 'Creating Account...' : role === 'owner' ? 'Continue to Business Setup' : 'Create Student Account'}
            </button>
          </form>
        </div>
      </div>
    </PublicLayout>
  );
}

export function ForgotPasswordPage() {
  const [identifier, setIdentifier] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [devToken, setDevToken] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      const res = await apiFetch<{ message: string; devResetToken?: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ identifier }),
      });
      setMsg(res.message);
      if (res.devResetToken) setDevToken(res.devResetToken);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <PublicLayout>
      <div className="mx-auto max-w-md px-4 py-12">
        <div className="rounded-2xl border border-slate-200 bg-white p-6">
          <h1 className="text-xl font-bold text-slate-900">Reset Your Password</h1>
          <div className="mt-4">
            <AlertBanner type="error" message={err} />
            <AlertBanner type="success" message={msg} />
          </div>
          {devToken && (
            <div className="mb-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
              Dev Reset Token: <code>{devToken}</code> — <Link to={`/reset-password?token=${devToken}`} className="underline font-semibold">Reset Now</Link>
            </div>
          )}
          <form onSubmit={submit} className="space-y-3">
            <input required value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder="Registered email or phone" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
            <button type="submit" className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white">Send Reset Instructions</button>
          </form>
        </div>
      </div>
    </PublicLayout>
  );
}

export function ResetPasswordPage() {
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const [token, setToken] = useState(sp.get('token') || '');
  const [newPassword, setNewPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, newPassword }),
      });
      setMsg(res.message);
      setTimeout(() => navigate('/login'), 1500);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <PublicLayout>
      <div className="mx-auto max-w-md px-4 py-12">
        <div className="rounded-2xl border border-slate-200 bg-white p-6">
          <h1 className="text-xl font-bold text-slate-900">Set New Password</h1>
          <div className="mt-4">
            <AlertBanner type="error" message={err} />
            <AlertBanner type="success" message={msg} />
          </div>
          <form onSubmit={submit} className="space-y-3">
            <input required value={token} onChange={(e) => setToken(e.target.value)} placeholder="Reset token" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
            <input required minLength={8} type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="New password (min 8 chars)" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
            <button type="submit" className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white">Update Password</button>
          </form>
        </div>
      </div>
    </PublicLayout>
  );
}
