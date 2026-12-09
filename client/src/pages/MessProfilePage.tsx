import { MessGallery, PublicMenuBoard } from '../components/MessDining';
import { magnetic } from '../components/FoodMotion';
import React, { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { MapPin, Clock, CheckCircle2, Star, ExternalLink, Flag, Send } from 'lucide-react';
import { PublicLayout } from '../components/Layout';
import { apiFetch, formatDateIN, formatINR } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { AlertBanner, LoadingState, Modal } from '../components/UI';

import { BookingForm } from '../components/Bookings';

export function MessProfilePage() {
  const { slug } = useParams();
  const { user } = useAuth();
  const [data, setData] = useState<{
    listing: Record<string, unknown>;
    mealPlans: Array<Record<string, unknown>>;
    menus: Array<Record<string, unknown>>;
    reviews: Array<Record<string, unknown>>;
  } | null>(null);
  const listingRequest = useRef<AbortController | null>(null);
  const [bookingPlan, setBookingPlan] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  // Enquiry Form
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [enqType, setEnqType] = useState<'enquiry' | 'trial_request' | 'join_request'>('trial_request');
  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  const [enqMsg, setEnqMsg] = useState('');
  const [submittingEnq, setSubmittingEnq] = useState(false);

  // Review Form
  const [rating, setRating] = useState(5);
  const [revTitle, setRevTitle] = useState('');
  const [revComment, setRevComment] = useState('');

  // Report / Complaint Modal
  const [reportOpen, setReportOpen] = useState(false);
  const [cmpCat, setCmpCat] = useState('listing_mismatch');
  const [cmpTitle, setCmpTitle] = useState('');
  const [cmpDesc, setCmpDesc] = useState('');

  useEffect(() => {
    setBookingPlan(null);
    setErr('');
    setLoading(true);
    const load = async () => {
      listingRequest.current?.abort();
      const controller = new AbortController();
      listingRequest.current = controller;
      try {
        const result = await apiFetch<typeof data>(`/api/marketplace/listings/${slug}`, { signal: controller.signal });
        if (!controller.signal.aborted) setData(result);
      } catch (error) {
        if (controller.signal.aborted) return;
        setData(null);
        setBookingPlan(null);
        setErr((error as Error).message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    const refresh = () => { if (document.visibilityState === 'visible') void load(); };
    void load();
    window.addEventListener('focus', refresh);
    return () => {
      listingRequest.current?.abort();
      window.removeEventListener('focus', refresh);
    };
  }, [slug, user?.id]);

  useEffect(() => {
    setCustName(user?.full_name || '');
    setCustPhone(user?.phone || '');
    setCustEmail(user?.email || '');
  }, [user]);

  const submitEnquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    setSubmittingEnq(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiFetch<{ enquiry: { enquiry_code: string }; isDuplicate: boolean }>('/api/marketplace/enquiries', {
        method: 'POST',
        body: JSON.stringify({
          businessId: Number(data.listing.id),
          mealPlanId: selectedPlanId ? Number(selectedPlanId) : null,
          customerName: custName,
          customerPhone: custPhone,
          customerEmail: custEmail,
          enquiryType: enqType,
          message: enqMsg,
          referralSource: 'marketplace_profile',
        }),
      });
      setMsg(
        `Enquiry ${res.enquiry.enquiry_code} submitted! The mess owner will contact you shortly.${
          res.isDuplicate ? ' (Linked to your active enquiry window.)' : ''
        }`
      );
      setEnqMsg('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSubmittingEnq(false);
    }
  };

  const submitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    setErr('');
    setMsg('');
    try {
      await apiFetch('/api/marketplace/reviews', {
        method: 'POST',
        body: JSON.stringify({
          businessId: Number(data.listing.id),
          rating,
          title: revTitle,
          comment: revComment,
        }),
      });
      setMsg('Review submitted for moderation. Thank you!');
      setRevTitle('');
      setRevComment('');
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const submitComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    try {
      const fd = new FormData();
      fd.append('businessId', String(data.listing.id));
      fd.append('category', cmpCat);
      fd.append('title', cmpTitle);
      fd.append('description', cmpDesc);
      await apiFetch('/api/marketplace/complaints', { method: 'POST', body: fd });
      setReportOpen(false);
      setMsg('Report/complaint submitted to platform support team.');
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  if (loading) {
    return (
      <PublicLayout>
        <LoadingState />
      </PublicLayout>
    );
  }
  if (!data) {
    return (
      <PublicLayout>
        <div className="mx-auto max-w-3xl p-6">
          <AlertBanner type="error" message={err || 'Listing not found'} />
        </div>
      </PublicLayout>
    );
  }

  const L = data.listing;
  const photos = (Array.isArray(L.photos) ? L.photos : []).filter((photo): photo is string => typeof photo === 'string' && Boolean(photo));
  const mapsUrl = L.latitude != null && L.longitude != null
    ? `https://www.google.com/maps/search/?api=1&query=${L.latitude},${L.longitude}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${L.address}, ${L.locality}, ${L.city}`)}`;

  return (
    <PublicLayout>
      <div className="food-shell food-profile py-6">
        <AlertBanner type="error" message={err} onClose={() => setErr('')} />
        <AlertBanner type="success" message={msg} onClose={() => setMsg('')} />

        <div className="mb-5 flex flex-wrap gap-2" aria-label="Mess profile sections">
          <a className="food-button food-button--light" href="#meal-plans">Meal plans</a><a className="food-button food-button--light" href="#menu">Menu</a><a className="food-button food-button--light" href="#reviews">Reviews</a>
        </div>
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2 space-y-6">
            <MessGallery key={slug} name={String(L.name)} photos={photos} />
            {/* Header Card */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-slate-100 px-2.5 py-0.5 text-xs font-semibold uppercase text-slate-600">
                      {String(L.category).replace('_', ' ')}
                    </span>
                    {Boolean(L.verified_badge) && (
                      <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Verified Business
                      </span>
                    )}
                    <span className={`rounded px-2.5 py-0.5 text-xs font-semibold ${L.is_accepting_customers ? 'bg-teal-50 text-teal-800' : 'bg-amber-50 text-amber-800'}`}>
                      {L.is_accepting_customers ? 'Accepting Admissions' : 'Temporarily Full'}
                    </span>
                  </div>
                  <h1 className="food-profile-title mt-2">{String(L.name)}</h1>
                  <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-600">
                    <MapPin className="h-4 w-4 text-teal-700" />
                    {String(L.address)}, {String(L.locality)}, {String(L.city)} - {String(L.pin_code)}
                  </p>
                </div>

                <div className="flex gap-2">
                  <a
                    href={mapsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Directions <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                  <button
                    onClick={() => setReportOpen(true)}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-rose-50 hover:text-rose-700"
                  >
                    <Flag className="h-3.5 w-3.5" /> Report
                  </button>
                </div>
              </div>

              <p className="mt-4 text-sm text-slate-700 leading-relaxed">{String(L.description)}</p>

              <div className="mt-4 grid gap-3 sm:grid-cols-2 rounded-xl bg-slate-50 p-4 text-xs">
                <div className="flex items-start gap-2">
                  <Clock className="h-4 w-4 text-teal-700 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-slate-800">Service Timings</div>
                    <div className="text-slate-600">{String(L.service_timings)}</div>
                  </div>
                </div>
                <div>
                  <div className="font-semibold text-slate-800">Service Area & Contact</div>
                  <div className="text-slate-600">{String(L.service_area)} • {String(L.phone)}</div>
                </div>
              </div>
            </div>

            {/* Meal Plans */}
            <div id="meal-plans" className="food-panel">
              <h2 className="text-lg font-bold text-slate-900">Meal Plans & Pricing</h2>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {data.mealPlans.map((p) => (
                  <div key={String(p.id)} className="food-plan rounded-xl border border-orange-100 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-slate-900">{String(p.name)}</div>
                        <div className="text-xs text-slate-500 capitalize">
                          {String(p.plan_type)} • {String(p.duration_days)} days • {(p.meals_included as string[]).join(', ')}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-lg font-extrabold text-teal-800 tabular-nums">{formatINR(Number(p.price))}</div>
                        {Number(p.deposit_amount) > 0 && (
                          <div className="text-[11px] text-slate-500">+{formatINR(Number(p.deposit_amount))} deposit</div>
                        )}
                      </div>
                    </div>
                    {Boolean(p.description) && <p className="mt-2 text-xs text-slate-600">{String(p.description)}</p>}
                    <p className="mt-2 text-xs text-slate-600">{(data.listing.highlights as string[])?.join(' · ')}</p>
                    <p className="mt-2 text-xs font-medium">{data.listing.is_accepting_customers ? 'Available' : 'Currently unavailable'}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" disabled={!data.listing.is_accepting_customers} onClick={() => setBookingPlan(p)}
                        className="food-button food-button--dark" {...magnetic}>Book Plan</button>
                      <button type="button" onClick={() => {
                        setSelectedPlanId(String(p.id));
                        setEnqType('enquiry');
                        document.getElementById('mess-enquiry')?.focus();
                      }} className="food-button food-button--light" {...magnetic}>Send Enquiry</button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {bookingPlan && <BookingForm plan={bookingPlan} mess={data.listing} onClose={() => setBookingPlan(null)} />}
            <PublicMenuBoard menus={data.menus} />

            {/* Reviews */}
            <div id="reviews" className="food-panel">
              <h2 className="text-lg font-bold text-slate-900">Verified Customer Reviews</h2>
              <div className="mt-4 space-y-3">
                {data.reviews.length === 0 ? (
                  <p className="text-sm text-slate-500">No approved reviews yet.</p>
                ) : (
                  data.reviews.map((r) => (
                    <div key={String(r.id)} className="rounded-xl border border-slate-100 p-4">
                      <div className="flex items-center justify-between">
                        <div className="font-semibold text-slate-900">{String(r.title)}</div>
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-700">
                          <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" /> {String(r.rating)}/5
                        </span>
                      </div>
                      <p className="mt-1 text-sm text-slate-600">{String(r.comment)}</p>
                      <div className="mt-1 text-xs text-slate-600">
                        By {String(r.reviewer_name)} on {formatDateIN(String(r.created_at))}
                      </div>
                      {Boolean(r.owner_response) && (
                        <div className="mt-2 rounded-lg bg-teal-50 p-2.5 text-xs text-teal-900">
                          <strong>Owner Reply:</strong> {String(r.owner_response)}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              {user && (
                <form onSubmit={submitReview} className="mt-5 border-t border-slate-100 pt-4 space-y-3">
                  <div className="text-sm font-semibold text-slate-800">Write a Review (verified customers / completed trials)</div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <select aria-label="Rating" value={rating} onChange={(e) => setRating(Number(e.target.value))} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
                      {[5, 4, 3, 2, 1].map((n) => (
                        <option key={n} value={n}>{n} Stars</option>
                      ))}
                    </select>
                    <input
                      required
                      aria-label="Review headline" value={revTitle}
                      onChange={(e) => setRevTitle(e.target.value)}
                      placeholder="Short headline"
                      className="sm:col-span-2 rounded-lg border border-slate-200 px-3 py-2 text-sm"
                    />
                  </div>
                  <textarea
                    required
                    aria-label="Review description" value={revComment}
                    onChange={(e) => setRevComment(e.target.value)}
                    placeholder="Share your honest meal quality & hygiene experience..."
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                    rows={2}
                  />
                  <button type="submit" className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white">
                    Submit Review
                  </button>
                </form>
              )}
            </div>
          </div>

          {/* Right Sidebar: Enquiry / Trial Form */}
          <div className="space-y-4">
            <div className="sticky top-20 rounded-2xl border border-teal-200 bg-white p-5 shadow-xs">
              <h2 className="text-lg font-bold text-slate-900">Enquire or Book a Trial Meal</h2>
              <p className="mt-1 text-xs text-slate-500">
                Direct enquiry with the mess owner. No obligation until you join.
              </p>

              <form id="mess-enquiry" tabIndex={-1} onSubmit={submitEnquiry} className="mt-4 space-y-3">
                <div>
                  <label htmlFor="request-type" className="block text-xs font-medium text-slate-700">Request Type</label>
                  <select
                    id="request-type" value={enqType}
                    onChange={(e) => setEnqType(e.target.value as typeof enqType)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  >
                    <option value="trial_request">Request Trial Meal</option>
                    <option value="join_request">Ready to Join</option>
                    <option value="enquiry">General Enquiry</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="interested-plan" className="block text-xs font-medium text-slate-700">Interested Plan (optional)</label>
                  <select
                    id="interested-plan" value={selectedPlanId}
                    onChange={(e) => setSelectedPlanId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  >
                    <option value="">Select a meal plan...</option>
                    {data.mealPlans.map((p) => (
                      <option key={String(p.id)} value={String(p.id)}>
                        {String(p.name)} ({formatINR(Number(p.price))})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="enquiry-name" className="block text-xs font-medium text-slate-700">Your Name *</label>
                  <input
                    required
                    id="enquiry-name" autoComplete="name" value={custName}
                    onChange={(e) => setCustName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="enquiry-phone" className="block text-xs font-medium text-slate-700">Mobile Number *</label>
                  <input
                    required
                    id="enquiry-phone" type="tel" autoComplete="tel" value={custPhone}
                    onChange={(e) => setCustPhone(e.target.value)}
                    placeholder="10-digit phone"
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="enquiry-email" className="block text-xs font-medium text-slate-700">Email (optional)</label>
                  <input
                    type="email"
                    id="enquiry-email" autoComplete="email" value={custEmail}
                    onChange={(e) => setCustEmail(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="enquiry-message" className="block text-xs font-medium text-slate-700">Message</label>
                  <textarea
                    rows={3}
                    id="enquiry-message" value={enqMsg}
                    onChange={(e) => setEnqMsg(e.target.value)}
                    placeholder="Preferred start date, dietary note, or tiffin timing..."
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <button
                  disabled={submittingEnq}
                  type="submit"
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  <Send className="h-4 w-4" /> {submittingEnq ? 'Sending...' : 'Send Enquiry'}
                </button>
              </form>
            </div>
          </div>
        </div>
      </div>

      <div className="food-booking-dock">
        {data.mealPlans.length > 0 && <a href="#meal-plans" className="food-button food-button--dark">{L.is_accepting_customers ? 'Book Plan' : 'View Plans'}</a>}
        <a href="#mess-enquiry" className="food-button food-button--light">Send Enquiry</a>
      </div>
      <Modal open={reportOpen} title="Report Listing or File Complaint" onClose={() => setReportOpen(false)}>
        <form onSubmit={submitComplaint} className="space-y-3">
          <div>
            <label htmlFor="report-category" className="block text-xs font-medium text-slate-700">Category</label>
            <select id="report-category" value={cmpCat} onChange={(e) => setCmpCat(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
              <option value="listing_mismatch">Listing Price / Info Mismatch</option>
              <option value="hygiene">Hygiene Issue</option>
              <option value="food_quality">Food Quality</option>
              <option value="billing">Billing Dispute</option>
              <option value="behavior">Staff / Owner Behavior</option>
              <option value="other">Other</option>
            </select>
          </div>
          <input required aria-label="Report subject" value={cmpTitle} onChange={(e) => setCmpTitle(e.target.value)} placeholder="Subject" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          <textarea required rows={3} aria-label="Issue description" value={cmpDesc} onChange={(e) => setCmpDesc(e.target.value)} placeholder="Describe the issue..." className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          <button type="submit" className="w-full rounded-xl bg-rose-600 py-2 text-sm font-semibold text-white">Submit Report</button>
        </form>
      </Modal>
    </PublicLayout>
  );
}
