import React, { useEffect, useId, useRef } from 'react';
import { Loader2, AlertCircle, CheckCircle2, X } from 'lucide-react';

export function StatusBadge({ status }: { status: string }) {
  const s = (status || '').toLowerCase();
  let cls = 'bg-slate-100 text-slate-700 border-slate-200';
  if (['active', 'accepted', 'confirmed', 'completed', 'approved', 'paid', 'present', 'succeeded', 'gateway_verified', 'verified_payable', 'converted', 'resolved'].includes(s)) {
    cls = 'bg-emerald-50 text-emerald-700 border-emerald-200';
  } else if (['trial', 'pending', 'payment_pending', 'partial', 'trial_requested', 'trial_scheduled', 'in_progress', 'investigating', 'recorded_manual', 'pending_verification'].includes(s)) {
    cls = 'bg-amber-50 text-amber-800 border-amber-200';
  } else if (['overdue', 'rejected', 'suspended', 'failed', 'disputed', 'cancelled', 'absent', 'expired', 'flagged'].includes(s)) {
    cls = 'bg-rose-50 text-rose-700 border-rose-200';
  } else if (['paused', 'leave', 'archived', 'discontinued'].includes(s)) {
    cls = 'bg-indigo-50 text-indigo-700 border-indigo-200';
  }

  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${cls}`}>
      {status.replace(/_/g, ' ')}
    </span>
  );
}

export function StatCard({
  label,
  value,
  subtext,
  tone = 'default',
}: {
  label: string;
  value: string | number;
  subtext?: string;
  tone?: 'default' | 'teal' | 'amber' | 'rose' | 'indigo';
}) {
  const borderMap = {
    default: 'border-slate-200',
    teal: 'border-teal-200 bg-teal-50/30',
    amber: 'border-amber-200 bg-amber-50/30',
    rose: 'border-rose-200 bg-rose-50/30',
    indigo: 'border-indigo-200 bg-indigo-50/30',
  };
  return (
    <div className={`workspace-stat rounded-xl border bg-white p-4 shadow-xs ${borderMap[tone]}`}>
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">{value}</div>
      {subtext && <div className="mt-1 text-xs text-slate-500">{subtext}</div>}
    </div>
  );
}

export function LoadingState({ message = 'Loading data...' }: { message?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
      <Loader2 className="h-5 w-5 animate-spin text-teal-600" />
      <span>{message}</span>
    </div>
  );
}

export function MetricBars({ title, values }: { title: string; values: Array<{ label: string; value: number }> }) {
  const largest = Math.max(1, ...values.map(({ value }) => value));
  return <section className="workspace-stat rounded-xl border border-stone-200 bg-white p-4">
    <h2 className="mb-3 font-semibold">{title}</h2>
    <dl className="space-y-2.5">{values.map(({ label, value }) => <div key={label} className="grid grid-cols-[minmax(7rem,1fr)_2fr_auto] items-center gap-2 text-xs">
      <dt className="capitalize">{label.replaceAll('_', ' ')}</dt>
      <dd aria-hidden="true" className="h-2.5 rounded-full bg-stone-100"><span className="workspace-metric block h-full rounded-full bg-teal-700" style={{ width: `${Math.max(0, value) / largest * 100}%` }} /></dd>
      <dd className="min-w-7 text-right font-semibold tabular-nums">{value}</dd>
    </div>)}</dl>
  </section>;
}

export function DashboardSkeleton() {
  return <div role="status" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
    <span className="sr-only">Loading dashboard</span>
    {[0, 1, 2, 3].map((index) => <div key={index} aria-hidden="true" className="dashboard-placeholder rounded-xl border border-stone-200 bg-white p-4">
      <div className="mb-3 h-3 w-2/3 rounded bg-stone-100" /><div className="h-7 w-1/2 rounded bg-stone-100" />
    </div>)}
  </div>;
}

export function EmptyState({ title, description, action }: { title: string; description: string; action?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
      <div className="text-base font-semibold text-slate-800">{title}</div>
      <p className="mt-1 text-sm text-slate-500">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function AlertBanner({
  type,
  message,
  onClose,
}: {
  type: 'error' | 'success';
  message: string;
  onClose?: () => void;
}) {
  if (!message) return null;
  const isErr = type === 'error';
  return (
    <div
      role="alert"
      className={`mb-4 flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-sm ${
        isErr ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'
      }`}
    >
      <div className="flex items-start gap-2">
        {isErr ? <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />}
        <span>{message}</span>
      </div>
      {onClose && (
        <button type="button" onClick={onClose} className="rounded p-0.5 hover:bg-black/5" aria-label="Dismiss">
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (!open || !element) return;
    element.showModal();
    return () => element.close();
  }, [open]);

  return (
    <dialog ref={dialog} aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); onClose(); }}
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-2xl bg-white p-5 shadow-xl backdrop:bg-slate-900/50">
      {open && <>
        <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 id={titleId} className="text-lg font-semibold text-slate-900">{title}</h3>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100" aria-label="Close modal">
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </>}
    </dialog>
  );
}
