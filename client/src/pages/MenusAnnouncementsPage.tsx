import { MenuPicture } from '../components/MenuPicture';
import React, { useEffect, useState } from 'react';
import { Plus, Megaphone, History } from 'lucide-react';
import { AppShell } from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { apiFetch, formatDateIN, todayIST } from '../lib/api';
import { AlertBanner, LoadingState, Modal, StatusBadge } from '../components/UI';

export function MenusAnnouncementsPage() {
  const { activeBusiness, hasPermission } = useAuth();
  const bizId = activeBusiness?.business_id;
  const [menus, setMenus] = useState<Array<Record<string, unknown>>>([]);
  const [announcements, setAnnouncements] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  // Menu form
  const [menuDate, setMenuDate] = useState(todayIST());
  const [mealSlot, setMealSlot] = useState<'breakfast' | 'lunch' | 'snacks' | 'dinner'>('lunch');
  const [itemsCsv, setItemsCsv] = useState('Phulka Chapati, Dal Tadka, Jeera Rice, Seasonal Sabzi');
  const [publicVisible, setPublicVisible] = useState(true);

  // History modal
  const [historyLogs, setHistoryLogs] = useState<Array<Record<string, unknown>>>([]);
  const [historyOpen, setHistoryOpen] = useState(false);

  // Announcement form
  const [annOpen, setAnnOpen] = useState(false);
  const [annCat, setAnnCat] = useState<'general' | 'holiday' | 'closure' | 'special_meal' | 'price_change'>('holiday');
  const [annTitle, setAnnTitle] = useState('');
  const [annMsg, setAnnMsg] = useState('');
  const [annDate, setAnnDate] = useState(todayIST());

  const load = async () => {
    if (!bizId) return;
    setLoading(true);
    try {
      const [mRes, aRes] = await Promise.all([
        apiFetch<{ menus: Array<Record<string, unknown>> }>(`/api/businesses/${bizId}/menus?templates=true`),
        apiFetch<{ announcements: Array<Record<string, unknown>> }>(`/api/businesses/${bizId}/announcements`),
      ]);
      setMenus(mRes.menus);
      setAnnouncements(aRes.announcements);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [bizId]);

  const [savedMenu,setSavedMenu] = useState<Record<string,unknown> | null>(null);
  const saveMenu = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId) return;
    setErr('');
    const items = itemsCsv
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name) => ({ name, description: '', dietary: 'veg' as const, allergens: [] }));
    try {
      const result = await apiFetch<{menu:Record<string,unknown>}>(`/api/businesses/${bizId}/menus`, {
        method: 'POST',
        body: JSON.stringify({ menuDate, mealSlot, items, isPublished: true, publicVisible }),
      });
      setSavedMenu(result.menu);
      setMsg(`Published ${mealSlot} menu for ${formatDateIN(menuDate)}.`);
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const viewHistory = async (menuId: number) => {
    if (!bizId) return;
    const res = await apiFetch<{ history: Array<Record<string, unknown>> }>(`/api/businesses/${bizId}/menus/${menuId}/history`);
    setHistoryLogs(res.history);
    setHistoryOpen(true);
  };

  const postAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId) return;
    setErr('');
    try {
      await apiFetch(`/api/businesses/${bizId}/announcements`, {
        method: 'POST',
        body: JSON.stringify({ category: annCat, title: annTitle, message: annMsg, effectiveDate: annDate }),
      });
      setAnnOpen(false);
      setAnnTitle('');
      setAnnMsg('');
      setMsg('Announcement published & customers notified.');
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <AppShell title="Menus, Holidays & Announcements" breadcrumb={activeBusiness?.business_name}>
      <AlertBanner type="error" message={err} onClose={() => setErr('')} />
      {savedMenu && Number(savedMenu.business_id) === bizId && <MenuPicture menu={savedMenu} business={activeBusiness?.business_name || "MessBridge"} />}
      <AlertBanner type="success" message={msg} onClose={() => setMsg('')} />

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Publish Menu */}
        <div className="space-y-4">
          {hasPermission('menus.manage') && (
            <form onSubmit={saveMenu} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-900">Publish / Update Daily Menu</h2>
              <div className="grid grid-cols-2 gap-3">
                <input type="date" value={menuDate} onChange={(e) => setMenuDate(e.target.value)} className="rounded-xl border px-3 py-2 text-xs" />
                <select value={mealSlot} onChange={(e) => setMealSlot(e.target.value as typeof mealSlot)} className="rounded-xl border px-3 py-2 text-xs">
                  <option value="breakfast">Breakfast</option>
                  <option value="lunch">Lunch</option>
                  <option value="snacks">Snacks</option>
                  <option value="dinner">Dinner</option>
                </select>
              </div>
              <textarea
                rows={2}
                value={itemsCsv}
                onChange={(e) => setItemsCsv(e.target.value)}
                placeholder="Comma-separated dish names..."
                className="w-full rounded-xl border px-3 py-2 text-xs"
              />
              <div className="flex items-center justify-between">
                <label className="inline-flex items-center gap-2 text-xs text-slate-600">
                  <input type="checkbox" checked={publicVisible} onChange={(e) => setPublicVisible(e.target.checked)} /> Show on Public Marketplace
                </label>
                <button type="submit" className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white">Save & Publish</button>
              </div>
            </form>
          )}

          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Upcoming Menus</h3>
            {loading ? (
              <LoadingState />
            ) : (
              <div className="space-y-2.5 text-xs">
                {menus.map((m) => {
                  const items: Array<{ name: string }> = JSON.parse(String(m.items_json || '[]'));
                  return (
                    <div key={String(m.id)} className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                      <div className="flex items-center justify-between">
                        <span className="font-bold uppercase text-teal-800">{formatDateIN(String(m.menu_date))} • {String(m.meal_slot)}</span>
                        <button onClick={() => viewHistory(Number(m.id))} className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800">
                          <History className="h-3.5 w-3.5" /> History
                        </button>
                      </div>
                      <div className="mt-1 text-slate-700">{items.map((i) => i.name).join(', ')}</div>
                      <button className="mt-2 font-semibold text-teal-800" onClick={()=>setSavedMenu(m)}>View menu image</button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Announcements */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Megaphone className="h-4 w-4 text-teal-700" /> Holidays & Announcements
            </h2>
            {hasPermission('announcements.manage') && (
              <button onClick={() => setAnnOpen(true)} className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white">
                <Plus className="h-3.5 w-3.5" /> New Notice
              </button>
            )}
          </div>

          <div className="space-y-2.5 text-xs">
            {announcements.map((a) => (
              <div key={String(a.id)} className="rounded-xl border border-slate-100 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900">{String(a.title)}</span>
                  <StatusBadge status={String(a.category)} />
                </div>
                <p className="mt-1 text-slate-600">{String(a.message)}</p>
                <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
                  <span>Posted {formatDateIN(String(a.created_at))}</span>
                  <span>Reads: {String(a.read_count || 0)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <Modal open={annOpen} title="Post Announcement / Holiday Notice" onClose={() => setAnnOpen(false)}>
        <form onSubmit={postAnnouncement} className="space-y-3">
          <select value={annCat} onChange={(e) => setAnnCat(e.target.value as typeof annCat)} className="w-full rounded-xl border px-3 py-2 text-sm">
            <option value="holiday">Holiday Notice</option>
            <option value="closure">Temporary Closure</option>
            <option value="special_meal">Special Meal</option>
            <option value="price_change">Price Change Notice</option>
            <option value="general">General Announcement</option>
          </select>
          <input required value={annTitle} onChange={(e) => setAnnTitle(e.target.value)} placeholder="Title *" className="w-full rounded-xl border px-3 py-2 text-sm" />
          <textarea required rows={3} value={annMsg} onChange={(e) => setAnnMsg(e.target.value)} placeholder="Notice details..." className="w-full rounded-xl border px-3 py-2 text-sm" />
          <input type="date" value={annDate} onChange={(e) => setAnnDate(e.target.value)} className="w-full rounded-xl border px-3 py-2 text-sm" />
          <button type="submit" className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white">Publish & Notify Customers</button>
        </form>
      </Modal>

      <Modal open={historyOpen} title="Menu Change History" onClose={() => setHistoryOpen(false)}>
        <div className="space-y-2 text-xs">
          {historyLogs.map((h) => (
            <div key={String(h.id)} className="rounded-lg border p-2.5">
              <div className="font-semibold">{String(h.summary)} — {String(h.changed_by_name || 'Staff')}</div>
              <div className="text-slate-400">{formatDateIN(String(h.created_at))}</div>
            </div>
          ))}
        </div>
      </Modal>
    </AppShell>
  );
}
