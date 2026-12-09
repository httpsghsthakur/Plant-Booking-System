import React, { useEffect, useState } from 'react';
import { BarChart3, Bell, Download, Globe, MessageSquare, Send, UserPlus, Users } from 'lucide-react';
import { apiFetch, formatInrFromPaise } from '../../lib/api';
import { Modal, StatusBadge } from '../../components/Modal';

export function AdminNotificationsPage() {
  const [items, setItems] = useState<
    Array<{ id: string; title: string; body: string; channel: string; language: string; status: string; createdAt: string }>
  >([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [channel, setChannel] = useState<'IN_APP' | 'EMAIL' | 'WHATSAPP' | 'SMS'>('IN_APP');
  const [language, setLanguage] = useState<'en' | 'hi'>('en');
  const [msg, setMsg] = useState('');

  const load = () => apiFetch<typeof items>('/admin/notifications').then(setItems);
  useEffect(() => {
    load();
  }, []);

  const sendBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiFetch<{ recipientsQueued: number; status: string }>('/admin/notifications/broadcast', {
      method: 'POST',
      body: JSON.stringify({ title, body, channel, language }),
    });
    setMsg(`Queued for ${res.recipientsQueued} customers (Status: ${res.status}).`);
    setTitle('');
    setBody('');
    load();
  };

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
        <Bell className="w-6 h-6 text-[#14452B]" /> Notifications &amp; Announcements
      </h1>
      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">{msg}</div>}

      <form onSubmit={sendBroadcast} className="bg-white rounded-2xl border border-stone-200 p-6 space-y-4 shadow-xs text-xs max-w-2xl">
        <h2 className="font-bold text-sm text-[#14452B]">Send Seasonal Announcement / Payment Reminder</h2>
        <div className="grid grid-cols-2 gap-3">
          <select value={channel} onChange={(e) => setChannel(e.target.value as typeof channel)} className="px-3 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200">
            <option value="IN_APP">In-App Notification</option>
            <option value="EMAIL">Email (SMTP/SES)</option>
            <option value="WHATSAPP">WhatsApp (Requires Config)</option>
            <option value="SMS">SMS (Requires Config)</option>
          </select>
          <select value={language} onChange={(e) => setLanguage(e.target.value as typeof language)} className="px-3 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200">
            <option value="en">English (en)</option>
            <option value="hi">Hindi (hi)</option>
          </select>
        </div>
        <input required placeholder="Notification Title" value={title} onChange={(e) => setTitle(e.target.value)} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm" />
        <textarea required rows={3} placeholder="Message body..." value={body} onChange={(e) => setBody(e.target.value)} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm" />
        <button type="submit" className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#14452B] text-white font-bold">
          <Send className="w-3.5 h-3.5" /> Send Broadcast
        </button>
      </form>

      <div className="bg-white rounded-2xl border border-stone-200 overflow-x-auto shadow-xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F6F4EC] text-[#14452B] uppercase border-b border-stone-200">
            <tr>
              <th className="p-3.5">Title</th>
              <th className="p-3.5">Channel</th>
              <th className="p-3.5">Lang</th>
              <th className="p-3.5">Status</th>
              <th className="p-3.5">Sent At</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/70">
            {items.length === 0 ? (
              <tr><td colSpan={5} className="p-6 text-center text-[#17231C]/60">No notifications sent yet.</td></tr>
            ) : (
              items.map((n) => (
                <tr key={n.id}>
                  <td className="p-3.5 font-semibold">{n.title}</td>
                  <td className="p-3.5">{n.channel}</td>
                  <td className="p-3.5 uppercase">{n.language}</td>
                  <td className="p-3.5"><StatusBadge status={n.status} /></td>
                  <td className="p-3.5">{new Date(n.createdAt).toLocaleString('en-IN')}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminTeamPage() {
  const [users, setUsers] = useState<
    Array<{ id: string; email: string; fullName: string; isStaff: boolean; isActive: boolean; roles: string[] }>
  >([]);
  const [showAssign, setShowAssign] = useState(false);
  const [email, setEmail] = useState('');
  const [roleCode, setRoleCode] = useState('BOOKING_MANAGER');
  const [isStaff, setIsStaff] = useState(true);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = () => apiFetch<typeof users>('/admin/team').then(setUsers);
  useEffect(() => {
    load();
  }, []);

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch('/admin/team/role', {
        method: 'POST',
        body: JSON.stringify({ email, roleCode, isStaff }),
      });
      setMsg(`Updated role ${roleCode} for ${email}.`);
      setShowAssign(false);
      setEmail('');
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to assign role');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
          <Users className="w-6 h-6 text-[#14452B]" /> Team &amp; Role Permissions
        </h1>
        <button
          type="button"
          onClick={() => setShowAssign(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#14452B] text-white text-xs font-bold"
        >
          <UserPlus className="w-4 h-4" /> Assign Staff Role
        </button>
      </div>
      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">{msg}</div>}

      <div className="bg-white rounded-2xl border border-stone-200 overflow-x-auto shadow-xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F6F4EC] text-[#14452B] uppercase border-b border-stone-200">
            <tr>
              <th className="p-3.5">Name</th>
              <th className="p-3.5">Email</th>
              <th className="p-3.5">Staff Access</th>
              <th className="p-3.5">Roles</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/70">
            {users.map((u) => (
              <tr key={u.id}>
                <td className="p-3.5 font-bold">{u.fullName}</td>
                <td className="p-3.5">{u.email}</td>
                <td className="p-3.5"><StatusBadge status={u.isStaff ? 'APPROVED' : 'CLOSED'} /></td>
                <td className="p-3.5">{u.roles.join(', ') || 'Customer'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal open={showAssign} onClose={() => setShowAssign(false)} title="Assign Staff Role">
        <form onSubmit={handleAssign} className="space-y-4 text-xs">
          {err && <div className="p-2.5 rounded-lg bg-red-50 text-red-800">{err}</div>}
          <input required type="email" placeholder="Registered User Email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm" />
          <select value={roleCode} onChange={(e) => setRoleCode(e.target.value)} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm">
            <option value="SUPER_ADMIN">SUPER_ADMIN</option>
            <option value="BOOKING_MANAGER">BOOKING_MANAGER</option>
            <option value="FINANCE_MANAGER">FINANCE_MANAGER</option>
            <option value="INVENTORY_MANAGER">INVENTORY_MANAGER</option>
            <option value="DISPATCH_MANAGER">DISPATCH_MANAGER</option>
            <option value="ANALYST">ANALYST</option>
            <option value="SUPPORT_STAFF">SUPPORT_STAFF</option>
          </select>
          <label className="flex items-center gap-2 font-semibold">
            <input type="checkbox" checked={isStaff} onChange={(e) => setIsStaff(e.target.checked)} />
            Enable Staff / Admin Portal Access
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowAssign(false)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">Cancel</button>
            <button type="submit" className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold">Save Role</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function AdminLanguagesPage() {
  const [rows, setRows] = useState<
    Array<{ id: string; sourceText: string; targetLang: string; translatedText: string; provider: string }>
  >([]);
  const [editRow, setEditRow] = useState<(typeof rows)[0] | null>(null);
  const [editedText, setEditedText] = useState('');

  const load = () => apiFetch<typeof rows>('/admin/i18n/translations').then(setRows);
  useEffect(() => {
    load();
  }, []);

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editRow) return;
    await apiFetch('/admin/i18n/translations', {
      method: 'PUT',
      body: JSON.stringify({ id: editRow.id, translatedText: editedText }),
    });
    setEditRow(null);
    load();
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
          <Globe className="w-6 h-6 text-[#14452B]" /> Language &amp; Translation Management
        </h1>
        <p className="text-xs text-[#17231C]/65">
          Review and override cached regional translations stored in Supabase.
        </p>
      </div>

      <div className="bg-white rounded-2xl border border-stone-200 overflow-x-auto shadow-xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F6F4EC] text-[#14452B] uppercase border-b border-stone-200">
            <tr>
              <th className="p-3.5">Lang</th>
              <th className="p-3.5">Source (EN)</th>
              <th className="p-3.5">Translation</th>
              <th className="p-3.5">Provider</th>
              <th className="p-3.5 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/70">
            {rows.length === 0 ? (
              <tr><td colSpan={5} className="p-8 text-center text-[#17231C]/60">No cached dynamic translations yet. Built-in EN &amp; HI dictionaries are active.</td></tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id}>
                  <td className="p-3.5 font-bold uppercase">{r.targetLang}</td>
                  <td className="p-3.5">{r.sourceText}</td>
                  <td className="p-3.5 font-medium">{r.translatedText}</td>
                  <td className="p-3.5">{r.provider}</td>
                  <td className="p-3.5 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setEditRow(r);
                        setEditedText(r.translatedText);
                      }}
                      className="px-3 py-1 rounded-lg bg-[#F6F4EC] border border-stone-200 font-semibold"
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <Modal open={Boolean(editRow)} onClose={() => setEditRow(null)} title="Correct Translation">
        <form onSubmit={saveEdit} className="space-y-4 text-xs">
          <p className="p-3 rounded-xl bg-[#F6F4EC] font-medium">{editRow?.sourceText}</p>
          <textarea required rows={3} value={editedText} onChange={(e) => setEditedText(e.target.value)} className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditRow(null)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">Cancel</button>
            <button type="submit" className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold">Save Override</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function AdminAnalyticsPage() {
  const [summary, setSummary] = useState<{
    totalBookings: number;
    confirmedBookings: number;
    totalBookingValuePaise: string;
    netVerifiedPaise: string;
    outstandingPaise: string;
    refundsCompletedPaise: string;
    plantsBooked: number;
    plantsAvailable: number;
    plantsDispatched: number;
  } | null>(null);
  const [varieties, setVarieties] = useState<Array<{ variety: string; totalPlants: number }>>([]);
  const [seasons, setSeasons] = useState<Array<{ id: string; name: string }>>([]);
  const [seasonFilter, setSeasonFilter] = useState('ALL');

  useEffect(() => {
    apiFetch<typeof summary>('/admin/dashboard').then(setSummary).catch(() => {});
    apiFetch<typeof varieties>('/admin/analytics/varieties').then(setVarieties).catch(() => {});
    apiFetch<typeof seasons>('/admin/seasons').then(setSeasons).catch(() => {});
  }, []);

  const exportUrl =
    seasonFilter === 'ALL'
      ? '/api/v1/admin/reports/export'
      : `/api/v1/admin/reports/export?seasonId=${encodeURIComponent(seasonFilter)}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
            <BarChart3 className="w-6 h-6 text-[#14452B]" /> Reports &amp; Analytics
          </h1>
          <p className="text-xs text-[#17231C]/65">
            Financial collections, outstanding receivables, variety demand, and CSV exports.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter report by season"
            value={seasonFilter}
            onChange={(e) => setSeasonFilter(e.target.value)}
            className="px-3 py-2 rounded-xl bg-white border border-stone-200 text-xs font-semibold"
          >
            <option value="ALL">All Seasons</option>
            {seasons.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <a
            href={exportUrl}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#14452B] text-white text-xs font-bold hover:bg-[#0F3822]"
          >
            <Download className="w-3.5 h-3.5" /> Export Bookings CSV
          </a>
        </div>
      </div>

      {summary && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white rounded-2xl border border-stone-200 p-5">
            <p className="text-xs text-[#17231C]/60 font-semibold">Total Booking Value</p>
            <p className="text-2xl font-extrabold text-[#17231C] mt-1 tabular-nums">
              {formatInrFromPaise(summary.totalBookingValuePaise)}
            </p>
            <p className="text-[11px] text-[#17231C]/60 mt-1">
              {summary.confirmedBookings} confirmed / {summary.totalBookings} total
            </p>
          </div>
          <div className="bg-white rounded-2xl border border-stone-200 p-5">
            <p className="text-xs text-[#17231C]/60 font-semibold">Verified Collections</p>
            <p className="text-2xl font-extrabold text-[#14452B] mt-1 tabular-nums">
              {formatInrFromPaise(summary.netVerifiedPaise)}
            </p>
            <p className="text-[11px] text-[#17231C]/60 mt-1">Net verified ledger receipts</p>
          </div>
          <div className="bg-white rounded-2xl border border-stone-200 p-5">
            <p className="text-xs text-[#17231C]/60 font-semibold">Outstanding Balance</p>
            <p className="text-2xl font-extrabold text-amber-800 mt-1 tabular-nums">
              {formatInrFromPaise(summary.outstandingPaise)}
            </p>
            <p className="text-[11px] text-[#17231C]/60 mt-1">Due before dispatch</p>
          </div>
          <div className="bg-white rounded-2xl border border-stone-200 p-5">
            <p className="text-xs text-[#17231C]/60 font-semibold">Plants Booked / Dispatched</p>
            <p className="text-2xl font-extrabold text-[#17231C] mt-1 tabular-nums">
              {summary.plantsBooked.toLocaleString()} / {summary.plantsDispatched.toLocaleString()}
            </p>
            <p className="text-[11px] text-[#17231C]/60 mt-1">
              {summary.plantsAvailable.toLocaleString()} currently available
            </p>
          </div>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-stone-200 p-6 space-y-4">
        <h2 className="font-bold text-base text-[#17231C]">Variety Demand Breakdown</h2>
        {varieties.length === 0 ? (
          <p className="text-xs text-[#17231C]/60">No variety demand data recorded yet.</p>
        ) : (
          <div className="space-y-3">
            {varieties.map((v) => (
              <div key={v.variety} className="flex items-center justify-between text-sm border-b border-stone-100 pb-2">
                <span className="font-semibold text-[#17231C]">{v.variety}</span>
                <span className="font-bold text-[#14452B] tabular-nums">{v.totalPlants.toLocaleString()} plants</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

interface ContactInquiryRow {
  id: string;
  publicReference: string;
  fullName: string;
  mobile: string;
  email: string | null;
  subject: string;
  message: string;
  status: 'NEW' | 'IN_PROGRESS' | 'RESOLVED';
  adminReply?: string | null;
  repliedBy?: string | null;
  repliedAt?: string | null;
  deliveryStatus?: string | null;
  createdAt: string;
}

export function AdminInquiriesPage() {
  const [items, setItems] = useState<ContactInquiryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'ALL' | 'NEW' | 'IN_PROGRESS' | 'RESOLVED'>('ALL');
  const [query, setQuery] = useState('');
  const [replyTarget, setReplyTarget] = useState<ContactInquiryRow | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyStatus, setReplyStatus] = useState<'RESOLVED' | 'IN_PROGRESS'>('RESOLVED');
  const [sendingReply, setSendingReply] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const load = () => {
    setLoading(true);
    apiFetch<ContactInquiryRow[]>('/admin/inquiries')
      .then(setItems)
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const updateStatus = async (id: string, status: 'NEW' | 'IN_PROGRESS' | 'RESOLVED') => {
    await apiFetch(`/admin/inquiries/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    setMsg(`Inquiry marked ${status}.`);
    load();
  };

  const submitReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyTarget) return;
    setErr('');
    setSendingReply(true);
    try {
      const res = await apiFetch<{ deliveryStatus: string; status: string }>(
        `/admin/inquiries/${replyTarget.id}/reply`,
        {
          method: 'POST',
          body: JSON.stringify({ replyMessage: replyText, status: replyStatus }),
        },
      );
      const deliveryLabel =
        res.deliveryStatus === 'EMAIL_SENT'
          ? 'Reply emailed to customer and saved.'
          : res.deliveryStatus === 'NO_EMAIL_ON_FILE'
            ? 'Reply saved (customer did not provide an email — use WhatsApp/Call below).'
            : res.deliveryStatus === 'AWAITING_CONFIGURATION'
              ? 'Reply saved (email provider AWAITING_CONFIGURATION — use Email/WhatsApp link if needed).'
              : `Reply saved (${res.deliveryStatus}).`;
      setMsg(deliveryLabel);
      setReplyTarget(null);
      setReplyText('');
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to send reply.');
    } finally {
      setSendingReply(false);
    }
  };

  const filtered = items.filter((item) => {
    if (filter !== 'ALL' && item.status !== filter) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      item.fullName.toLowerCase().includes(q) ||
      item.mobile.toLowerCase().includes(q) ||
      item.publicReference.toLowerCase().includes(q) ||
      item.subject.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
            <MessageSquare className="w-6 h-6 text-[#14452B]" /> Contact Form Inquiries
          </h1>
          <p className="text-xs text-[#17231C]/65">
            Messages submitted from the public Contact page.
          </p>
        </div>
        <input
          type="search"
          aria-label="Search contact inquiries"
          placeholder="Search name, phone, ref..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="px-3.5 py-2 rounded-xl bg-white border border-stone-200 text-xs w-56"
        />
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        {(['ALL', 'NEW', 'IN_PROGRESS', 'RESOLVED'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setFilter(tab)}
            className={`px-3 py-1.5 rounded-lg font-semibold border ${
              filter === tab ? 'bg-[#14452B] text-white border-[#14452B]' : 'bg-white text-[#17231C] border-stone-200'
            }`}
          >
            {tab.replace('_', ' ')} ({tab === 'ALL' ? items.length : items.filter((i) => i.status === tab).length})
          </button>
        ))}
      </div>

      {msg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
          {msg}
        </div>
      )}

      {loading ? (
        <div className="bg-white rounded-2xl border border-stone-200 p-8 text-center text-xs text-[#17231C]/60">
          Loading inquiries...
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-stone-200 p-10 text-center text-xs text-[#17231C]/60">
          No contact inquiries found.
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((inq) => (
            <div key={inq.id} className="bg-white rounded-2xl border border-stone-200 p-5 space-y-3 shadow-xs text-xs">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-100 pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-[#14452B]">{inq.publicReference}</span>
                    <StatusBadge status={inq.status} />
                  </div>
                  <p className="font-bold text-sm text-[#17231C] mt-1">{inq.subject}</p>
                  <p className="text-[#17231C]/70">
                    {inq.fullName} • <span className="font-semibold tabular-nums">{inq.mobile}</span>
                    {inq.email ? ` • ${inq.email}` : ''}
                  </p>
                </div>
                <span className="text-[11px] text-[#17231C]/55 tabular-nums">
                  {new Date(inq.createdAt).toLocaleString('en-IN')}
                </span>
              </div>

              <p className="text-sm text-[#17231C]/85 whitespace-pre-line leading-relaxed">{inq.message}</p>

              {inq.adminReply && (
                <div className="p-3.5 rounded-xl bg-[#F6F4EC] border border-[#14452B]/20 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-[#14452B]">
                      Official Reply {inq.repliedBy ? `(${inq.repliedBy})` : ''}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-white border border-stone-200 font-semibold text-[#17231C]/75">
                      {inq.deliveryStatus ?? 'RECORDED'}
                    </span>
                  </div>
                  <p className="text-xs text-[#17231C]/85 whitespace-pre-line">{inq.adminReply}</p>
                </div>
              )}

              <div className="flex flex-wrap justify-between items-center gap-2 pt-1">
                <div className="flex flex-wrap gap-2 text-[11px]">
                  {inq.email && (
                    <a
                      href={`mailto:${inq.email}?subject=${encodeURIComponent(`Re: [${inq.publicReference}] ${inq.subject}`)}&body=${encodeURIComponent(inq.adminReply ?? '')}`}
                      className="px-2.5 py-1 rounded-lg border border-stone-200 bg-stone-50 font-semibold hover:bg-stone-100"
                    >
                      Open in Email
                    </a>
                  )}
                  <a
                    href={`https://wa.me/${inq.mobile.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(`Hello ${inq.fullName}, regarding your inquiry ${inq.publicReference}: ${inq.adminReply ?? ''}`)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-900 font-semibold hover:bg-emerald-100"
                  >
                    WhatsApp
                  </a>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setReplyTarget(inq);
                      setReplyText(inq.adminReply ?? '');
                      setReplyStatus('RESOLVED');
                      setErr('');
                    }}
                    className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-[#14452B] text-white font-semibold hover:bg-[#0F3822]"
                  >
                    <Send className="w-3.5 h-3.5" /> {inq.adminReply ? 'Update Reply' : 'Reply'}
                  </button>
                  {inq.status !== 'IN_PROGRESS' && (
                    <button
                      type="button"
                      onClick={() => updateStatus(inq.id, 'IN_PROGRESS')}
                      className="px-3 py-1.5 rounded-lg border border-amber-300 text-amber-900 font-semibold hover:bg-amber-50"
                    >
                      Mark In Progress
                    </button>
                  )}
                  {inq.status !== 'RESOLVED' ? (
                    <button
                      type="button"
                      onClick={() => updateStatus(inq.id, 'RESOLVED')}
                      className="px-3 py-1.5 rounded-lg border border-stone-300 text-[#17231C] font-semibold hover:bg-stone-50"
                    >
                      Mark Resolved
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => updateStatus(inq.id, 'NEW')}
                      className="px-3 py-1.5 rounded-lg border border-stone-300 text-[#17231C] font-semibold hover:bg-stone-50"
                    >
                      Reopen
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={Boolean(replyTarget)}
        onClose={() => setReplyTarget(null)}
        title={replyTarget ? `Reply to ${replyTarget.fullName} (${replyTarget.publicReference})` : 'Reply'}
      >
        {replyTarget && (
          <form onSubmit={submitReply} className="space-y-4 text-xs">
            {err && <div className="p-2.5 rounded-lg bg-red-50 text-red-800">{err}</div>}
            <div className="p-3 rounded-xl bg-[#F6F4EC] border border-stone-200 space-y-1">
              <p className="font-bold text-[#14452B]">{replyTarget.subject}</p>
              <p className="text-[#17231C]/80">{replyTarget.message}</p>
              <p className="text-[11px] text-[#17231C]/60">
                Contact: {replyTarget.mobile} {replyTarget.email ? `• ${replyTarget.email}` : '(No email provided)'}
              </p>
            </div>
            <div>
              <label className="block font-semibold mb-1">Your Reply</label>
              <textarea
                required
                rows={4}
                placeholder="Write your reply to the customer..."
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Status After Reply</label>
              <select
                value={replyStatus}
                onChange={(e) => setReplyStatus(e.target.value as 'RESOLVED' | 'IN_PROGRESS')}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200"
              >
                <option value="RESOLVED">Resolved</option>
                <option value="IN_PROGRESS">In Progress</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-stone-200">
              <button
                type="button"
                onClick={() => setReplyTarget(null)}
                className="px-4 py-2 rounded-xl border border-stone-300 font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={sendingReply}
                className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold disabled:opacity-60"
              >
                {sendingReply ? 'Sending...' : 'Save & Send Reply'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
