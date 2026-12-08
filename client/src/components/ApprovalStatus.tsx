import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../lib/api';
import { StatusBadge } from './UI';

type Row = Record<string, unknown>;

export function ApprovalStatus({ business, listing }: { business: Row; listing: Row | null }) {
  const status = String(business.approval_status || '');
  const published = Boolean(listing?.is_published);
  const messages: Record<string, string> = {
    pending: listing?.submitted_at
      ? 'Your mess listing has been submitted successfully and is awaiting admin approval. It will appear on the Discover page after approval.'
      : 'Complete setup and submit your mess listing for review.',
    approved: published ? 'Your mess has been approved. Your published listing is now visible on the marketplace.'
      : 'Your mess has been approved. Publish your listing to show it on Discover.',
    rejected: 'Your mess listing requires changes. Please review the reason provided by the administrator and resubmit your listing.',
    suspended: "Your marketplace listing has been suspended. Please contact support or review the administrator's reason.",
    deactivated: 'Your marketplace listing has been deactivated. Contact support for help.',
  };
  if (!status) return null;
  return <section className="mb-3 space-y-2 rounded-xl border border-teal-100 bg-teal-50 p-4 text-sm">
    <h2 className="font-semibold">Marketplace approval</h2>
    <div className="flex flex-wrap items-center gap-2"><StatusBadge status={status} /> <span>{published ? 'Published' : 'Unpublished'}</span></div>
    <p>{messages[status]}</p>
    {Boolean(business.rejection_reason) && <p className="font-medium">{String(business.rejection_reason)}</p>}
  </section>;
}

export function OwnerApprovalPanel({ businessId }: { businessId: number }) {
  const [data, setData] = useState<{ business: Row; listing: Row | null }>();
  useEffect(() => {
    const controller = new AbortController();
    setData(undefined);
    apiFetch<{ business: Row; listing: Row | null }>(`/api/businesses/${businessId}/marketplace`, { signal: controller.signal })
      .then(setData).catch(() => {});
    return () => controller.abort();
  }, [businessId]);
  return data && <div className="mb-4"><ApprovalStatus {...data} />
    <Link to="/app/marketplace?tab=listing" className="text-sm font-semibold text-teal-800 underline">Manage mess listing</Link>
  </div>;
}
