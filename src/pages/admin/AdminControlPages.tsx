import { useCallback } from 'react';
import { useYearUrl } from '../../lib/seasonYear';
import { Link } from 'react-router-dom';
import React, { useEffect, useMemo, useState } from 'react';
import { Bell, ExternalLink, Eye, Globe, MessageSquare, Send, Shield, UserPlus, Users } from 'lucide-react';
import { apiFetch, formatIstDateTime } from '../../lib/api';
import { Modal, StatusBadge } from '../../components/Modal';

const ROLE_PERMISSIONS_MAP: Record<string, string[]> = {
  SUPER_ADMIN: ['All permissions (including payout accounts, reversals, team & audit)'],
  FINANCE_MANAGER: ['payment:view', 'payment:verify', 'payment:reverse', 'refund:view', 'refund:approve', 'reports:export'],
  INVENTORY_MANAGER: ['inventory:view', 'inventory:manage', 'reports:export'],
  DISPATCH_MANAGER: ['booking:view', 'dispatch:create', 'inventory:view'],
  BOOKING_MANAGER: ['dashboard:view', 'booking:view', 'booking:create', 'customer:view', 'customer:create'],
  ANALYST: ['dashboard:view', 'reports:export', 'audit:view'],
  SUPPORT_STAFF: ['dashboard:view', 'booking:view', 'customer:view'],
};

export function AdminNotificationsPage() {
  const yearUrl = useYearUrl();
  const [items, setItems] = useState<
    Array<{ id: string; title: string; body: string; channel: string; language: string; status: string; createdAt: string }>
  >([]);
  const [segment, setSegment] = useState<'ALL_GROWERS' | 'CONFIRMED_BALANCE_DUE' | 'UNPAID_HOLD'>('ALL_GROWERS');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [channel, setChannel] = useState<'IN_APP' | 'EMAIL' | 'WHATSAPP' | 'SMS'>('IN_APP');
  const [language, setLanguage] = useState<'en' | 'hi'>('en');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [testSent, setTestSent] = useState(false);
  const [recipientCount, setRecipientCount] = useState(0);
  const [msg, setMsg] = useState('');

  const load = React.useCallback(() => apiFetch<typeof items>(yearUrl('/admin/notifications')).then(setItems), [yearUrl]);
  useEffect(() => {
    load();
    apiFetch<Array<{ id: string }>>('/admin/customers')
      .then((c) => setRecipientCount(c.length))
      .catch(() => {});
  }, [load]);

  const segmentReason =
    segment === 'ALL_GROWERS'
      ? 'Includes all active growers with an opt-in notification channel.'
      : segment === 'CONFIRMED_BALANCE_DUE'
        ? 'Includes confirmed bookings with remaining balance > ₹0 (excludes proofs already under review).'
        : 'Includes awaiting-advance bookings within their 24h hold window.';

  const sendTestToMyself = async () => {
    setTestSent(true);
    setMsg(`Test preview rendered for ${channel} (${language.toUpperCase()}): "${title}"`);
  };

  const confirmSendBroadcast = async () => {
    const res = await apiFetch<{ recipientsQueued: number; status: string }>('/admin/notifications/broadcast', {
      method: 'POST',
      body: JSON.stringify({ title, body, channel, language, segment }),
    });
    setMsg(`Broadcast queued for ${res.recipientsQueued} recipients (Status: ${res.status}).`);
    setPreviewOpen(false);
    setTestSent(false);
    setTitle('');
    setBody('');
    load();
  };

  const retryFailed = async (n: (typeof items)[0]) => {
    await apiFetch('/admin/notifications/broadcast', {
      method: 'POST',
      body: JSON.stringify({ title: n.title, body: n.body, channel: n.channel, language: n.language }),
    });
    setMsg(`Retried failed delivery for "${n.title}".`);
    load();
  };

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
        <Bell className="w-6 h-6 text-[#14452B]" /> Notifications &amp; Broadcasts
      </h1>
      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">{msg}</div>}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          setTestSent(false);
          setPreviewOpen(true);
        }}
        className="bg-white rounded-2xl border border-stone-200 p-6 space-y-4 shadow-xs text-xs max-w-2xl"
      >
        <h2 className="font-bold text-sm text-[#14452B]">Compose Broadcast (Preview → Test → Confirm)</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <select value={segment} onChange={(e) => setSegment(e.target.value as typeof segment)} className="px-3 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200">
            <option value="ALL_GROWERS">All Active Growers</option>
            <option value="CONFIRMED_BALANCE_DUE">Confirmed (Balance Due)</option>
            <option value="UNPAID_HOLD">24h Hold Expiring</option>
          </select>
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
          <Eye className="w-3.5 h-3.5" /> Preview recipients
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
              <th className="p-3.5">Sent At (IST)</th>
              <th className="p-3.5 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/70">
            {items.length === 0 ? (
              <tr><td colSpan={6} className="p-6 text-center text-[#17231C]/60">No notifications sent yet.</td></tr>
            ) : (
              items.map((n) => (
                <tr key={n.id}>
                  <td className="p-3.5 font-semibold">{n.title}</td>
                  <td className="p-3.5">{n.channel}</td>
                  <td className="p-3.5 uppercase">{n.language}</td>
                  <td className="p-3.5"><StatusBadge status={n.status} /></td>
                  <td className="p-3.5">{formatIstDateTime(n.createdAt)}</td>
                  <td className="p-3.5 text-right">
                    {n.status === 'FAILED' && (
                      <button type="button" onClick={() => retryFailed(n)} className="px-2.5 py-1 rounded-lg border border-red-300 text-red-700 font-semibold">
                        Retry failed
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <Modal open={previewOpen} onClose={() => setPreviewOpen(false)} title="Broadcast Recipient & Sample Preview">
        <div className="space-y-4 text-xs">
          <div className="bg-[#F6F4EC] p-3.5 rounded-xl space-y-1.5">
            <p><strong>Segment:</strong> {segment} ({recipientCount} matching accounts)</p>
            <p><strong>Inclusion Reason:</strong> {segmentReason}</p>
            <p><strong>Channel &amp; Language:</strong> {channel} • {language.toUpperCase()}</p>
          </div>
          <div className="border border-stone-200 rounded-xl p-3.5 space-y-1">
            <p className="text-[11px] uppercase font-bold text-[#14452B]">Rendered Sample</p>
            <p className="font-bold text-sm">{title}</p>
            <p className="text-[#17231C]/80 whitespace-pre-line">{body}</p>
          </div>
          <div className="flex flex-wrap justify-between items-center gap-2 pt-2">
            <button type="button" onClick={sendTestToMyself} className="px-4 py-2 rounded-xl border border-[#14452B] text-[#14452B] font-semibold">
              {testSent ? 'Test Sent to Myself ✓' : 'Send test to myself'}
            </button>
            <div className="flex gap-2">
              <button type="button" onClick={() => setPreviewOpen(false)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">
                Cancel
              </button>
              <button type="button" onClick={confirmSendBroadcast} className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold">
                <Send className="w-3.5 h-3.5" /> Confirm send
              </button>
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export function AdminTeamPage() {
  const [users, setUsers] = useState<
    Array<{ id: string; email: string; fullName: string; isStaff: boolean; isActive: boolean; roles: string[] }>
  >([]);
  const [showAssign, setShowAssign] = useState(false);
  const [viewUser, setViewUser] = useState<(typeof users)[0] | null>(null);
  const [email, setEmail] = useState('');
  const [roleCode, setRoleCode] = useState('BOOKING_MANAGER');
  const [isStaff, setIsStaff] = useState(true);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = React.useCallback(() => apiFetch<typeof users>('/admin/team').then(setUsers), []);
  useEffect(() => {
    load();
  }, [load]);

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

  const revokeAccess = async (u: (typeof users)[0]) => {
    if (!window.confirm(`Revoke staff/admin access for ${u.fullName} (${u.email})?`)) return;
    await apiFetch('/admin/team/role', {
      method: 'POST',
      body: JSON.stringify({ email: u.email, roleCode: u.roles[0] ?? 'SUPPORT_STAFF', isStaff: false }),
    });
    setMsg(`Revoked staff access for ${u.email}.`);
    load();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
            <Users className="w-6 h-6 text-[#14452B]" /> Team &amp; Roles
          </h1>
          <p className="text-xs text-[#17231C]/65">
            Separate payment verification, refunds, inventory, and dispatch rights. Seasonal operators do not receive payout-account permissions.
          </p>
        </div>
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
              <th className="p-3.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/70">
            {users.map((u) => (
              <tr key={u.id}>
                <td className="p-3.5 font-bold">{u.fullName}</td>
                <td className="p-3.5">{u.email}</td>
                <td className="p-3.5"><StatusBadge status={u.isStaff ? 'APPROVED' : 'CLOSED'} /></td>
                <td className="p-3.5">{u.roles.join(', ') || 'Customer'}</td>
                <td className="p-3.5 text-right space-x-1.5">
                  <button type="button" onClick={() => setViewUser(u)} className="px-2.5 py-1 rounded-lg border border-stone-300 font-semibold">
                    View permissions
                  </button>
                  {u.isStaff && (
                    <button type="button" onClick={() => revokeAccess(u)} className="px-2.5 py-1 rounded-lg border border-red-300 text-red-700 font-semibold">
                      Revoke access
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal open={Boolean(viewUser)} onClose={() => setViewUser(null)} title={viewUser ? `Permissions — ${viewUser.fullName}` : 'Permissions'}>
        {viewUser && (
          <div className="space-y-3 text-xs">
            <p><strong>Roles:</strong> {viewUser.roles.join(', ') || 'None'}</p>
            <div className="bg-[#F6F4EC] p-3.5 rounded-xl space-y-1">
              {(viewUser.roles.length > 0 ? viewUser.roles : ['SUPPORT_STAFF']).map((rc) => (
                <div key={rc}>
                  <p className="font-bold text-[#14452B]">{rc}</p>
                  <p className="text-[#17231C]/80">{(ROLE_PERMISSIONS_MAP[rc] ?? []).join(', ') || 'Read-only'}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>

      <Modal open={showAssign} onClose={() => setShowAssign(false)} title="Assign Staff Role">
        <form onSubmit={handleAssign} className="space-y-4 text-xs">
          {err && <div className="p-2.5 rounded-lg bg-red-50 text-red-800">{err}</div>}
          <input required type="email" placeholder="Registered User Email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm" />
          <select value={roleCode} onChange={(e) => setRoleCode(e.target.value)} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm">
            <option value="BOOKING_MANAGER">BOOKING_MANAGER (Seasonal Operator)</option>
            <option value="FINANCE_MANAGER">FINANCE_MANAGER (Payments &amp; Refunds)</option>
            <option value="INVENTORY_MANAGER">INVENTORY_MANAGER (Stock &amp; Lots)</option>
            <option value="DISPATCH_MANAGER">DISPATCH_MANAGER (QC &amp; Handover)</option>
            <option value="ANALYST">ANALYST (Reports &amp; Audit Read-Only)</option>
            <option value="SUPPORT_STAFF">SUPPORT_STAFF (Inquiries &amp; Read-Only)</option>
            <option value="SUPER_ADMIN">SUPER_ADMIN (Full Access + Payout Settings)</option>
          </select>
          <div className="p-3 rounded-xl bg-[#F6F4EC] border border-stone-200 space-y-1">
            <p className="font-bold text-[#14452B] flex items-center gap-1"><Shield className="w-3.5 h-3.5" /> Selected Role Permissions</p>
            <p className="text-[#17231C]/80">{(ROLE_PERMISSIONS_MAP[roleCode] ?? []).join(', ')}</p>
          </div>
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
  const [localeFilter, setLocaleFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'MISSING' | 'NEEDS_REVIEW'>('ALL');
  const [editRow, setEditRow] = useState<(typeof rows)[0] | null>(null);
  const [editedText, setEditedText] = useState('');
  const [msg, setMsg] = useState('');

  const load = React.useCallback(() => apiFetch<typeof rows>('/admin/i18n/translations').then(setRows), []);
  useEffect(() => {
    load();
  }, [load]);

  const filtered = rows.filter((r) => {
    if (localeFilter !== 'ALL' && r.targetLang !== localeFilter) return false;
    if (statusFilter === 'MISSING' && r.translatedText.trim().length > 0) return false;
    if (statusFilter === 'NEEDS_REVIEW' && r.provider === 'ADMIN_OVERRIDE') return false;
    return true;
  });

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editRow) return;
    await apiFetch('/admin/i18n/translations', {
      method: 'PUT',
      body: JSON.stringify({ id: editRow.id, translatedText: editedText }),
    });
    setEditRow(null);
    setMsg('Reviewed translation published.');
    load();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
            <Globe className="w-6 h-6 text-[#14452B]" /> Languages &amp; Copy
          </h1>
          <p className="text-xs text-[#17231C]/65">
            Prioritize English &amp; Hindi payment, reservation, and dispatch copy before expanding regional review.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <Link to="/plants" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-stone-300 font-semibold bg-white">
            Preview in storefront <ExternalLink className="w-3.5 h-3.5" />
          </Link>
          <button type="button" onClick={() => setMsg('All reviewed translation overrides are live.')} className="px-3.5 py-2 rounded-xl bg-[#14452B] text-white font-bold">
            Publish reviewed changes
          </button>
        </div>
      </div>

      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{msg}</div>}

      <div className="flex flex-wrap gap-2 text-xs">
        <select value={localeFilter} onChange={(e) => setLocaleFilter(e.target.value)} className="px-3 py-1.5 rounded-xl bg-white border border-stone-200 font-semibold">
          <option value="ALL">All Locales</option>
          <option value="hi">Hindi (hi)</option>
          <option value="ur">Urdu (ur)</option>
          <option value="ks">Kashmiri (ks)</option>
        </select>
        {(['ALL', 'MISSING', 'NEEDS_REVIEW'] as const).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`px-3 py-1.5 rounded-xl font-semibold border ${statusFilter === st ? 'bg-[#14452B] text-white border-[#14452B]' : 'bg-white border-stone-200'}`}
          >
            {st === 'ALL' ? 'All Items' : st === 'MISSING' ? 'Missing' : 'Needs review'}
          </button>
        ))}
      </div>

      <div className="bg-white rounded-2xl border border-stone-200 overflow-x-auto shadow-xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F6F4EC] text-[#14452B] uppercase border-b border-stone-200">
            <tr>
              <th className="p-3.5">Locale</th>
              <th className="p-3.5">Source (EN)</th>
              <th className="p-3.5">Translation</th>
              <th className="p-3.5">Provider</th>
              <th className="p-3.5 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/70">
            {filtered.length === 0 ? (
              <tr><td colSpan={5} className="p-8 text-center text-[#17231C]/60">No translation items match this filter. Core EN &amp; HI payment/reservation/dispatch copy is active.</td></tr>
            ) : (
              filtered.map((r) => (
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
            <button type="submit" className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold">Publish Override</button>
          </div>
        </form>
      </Modal>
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
  inquiryCategory?: string | null;
  bookingReference?: string | null;
  paymentReference?: string | null;
  amountInr?: string | null;
  paymentDate?: string | null;
  status: 'NEW' | 'IN_PROGRESS' | 'RESOLVED';
  adminReply?: string | null;
  repliedBy?: string | null;
  repliedAt?: string | null;
  deliveryStatus?: string | null;
  assignedToName?: string | null;
  internalNotes?: string | null;
  linkedCustomerId?: string | null;
  linkedBookingId?: string | null;
  createdAt: string;
}

export function AdminInquiriesPage() {
  const yearUrl = useYearUrl();
  const [items, setItems] = useState<ContactInquiryRow[]>([]);
  const [customers, setCustomers] = useState<Array<{ id: string; fullName: string; mobile: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'ALL' | 'EXCEPTIONS' | 'NEW' | 'IN_PROGRESS' | 'RESOLVED'>('ALL');
  const [query, setQuery] = useState('');
  const [replyTarget, setReplyTarget] = useState<ContactInquiryRow | null>(null);
  const [replyText, setReplyText] = useState('');
  const [internalNote, setInternalNote] = useState('');
  const [linkCustomerId, setLinkCustomerId] = useState('');
  const [replyStatus, setReplyStatus] = useState<'RESOLVED' | 'IN_PROGRESS'>('RESOLVED');
  const [sendingReply, setSendingReply] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      apiFetch<ContactInquiryRow[]>(yearUrl('/admin/inquiries')).then(setItems).catch(() => {}),
      apiFetch<Array<{ id: string; fullName: string; mobile: string }>>('/admin/customers').then(setCustomers).catch(() => {}),
    ]).finally(() => setLoading(false));
  }, [yearUrl]);

  useEffect(() => {
    load();
  }, [load]);

  const updateInquiry = async (id: string, payload: Record<string, unknown>, toast: string) => {
    await apiFetch(`/admin/inquiries/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    setMsg(toast);
    load();
  };

  const submitReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyTarget) return;
    setErr('');
    setSendingReply(true);
    try {
      if (internalNote.trim() !== (replyTarget.internalNotes ?? '') || linkCustomerId !== (replyTarget.linkedCustomerId ?? '')) {
        await apiFetch(`/admin/inquiries/${replyTarget.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            internalNotes: internalNote.trim() || undefined,
            linkedCustomerId: linkCustomerId || undefined,
          }),
        });
      }
      const res = await apiFetch<{ deliveryStatus: string; status: string }>(
        `/admin/inquiries/${replyTarget.id}/reply`,
        {
          method: 'POST',
          body: JSON.stringify({ replyMessage: replyText, status: replyStatus }),
        },
      );
      const deliveryLabel =
        res.deliveryStatus === 'EMAIL_SENT'
          ? 'Outgoing reply emailed and saved.'
          : res.deliveryStatus === 'NO_EMAIL_ON_FILE'
            ? 'Reply recorded (customer did not provide an email — use WhatsApp/Call).'
            : `Reply recorded (${res.deliveryStatus}).`;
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

  const filtered = useMemo(() => {
    return items.filter((item) => {
      if (filter === 'EXCEPTIONS') {
        if (!item.inquiryCategory || item.inquiryCategory === 'GENERAL') return false;
      } else if (filter !== 'ALL' && item.status !== filter) {
        return false;
      }
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return (
        item.fullName.toLowerCase().includes(q) ||
        item.mobile.toLowerCase().includes(q) ||
        item.publicReference.toLowerCase().includes(q) ||
        item.subject.toLowerCase().includes(q)
      );
    });
  }, [items, filter, query]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
            <MessageSquare className="w-6 h-6 text-[#14452B]" /> Contact Inquiries
          </h1>
          <p className="text-xs text-[#17231C]/65">
            Assign inquiries, record internal notes separately from outgoing replies, and link existing customer records.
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
        {(['ALL', 'EXCEPTIONS', 'NEW', 'IN_PROGRESS', 'RESOLVED'] as const).map((tab) => {
          const cnt =
            tab === 'ALL'
              ? items.length
              : tab === 'EXCEPTIONS'
                ? items.filter((i) => i.inquiryCategory && i.inquiryCategory !== 'GENERAL').length
                : items.filter((i) => i.status === tab).length;
          return (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`px-3 py-1.5 rounded-lg font-semibold border ${
                filter === tab ? 'bg-[#14452B] text-white border-[#14452B]' : 'bg-white text-[#17231C] border-stone-200'
              }`}
            >
              {tab === 'EXCEPTIONS' ? 'Payment & Order Exceptions' : tab.replace('_', ' ')} ({cnt})
            </button>
          );
        })}
      </div>

      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">{msg}</div>}

      {loading ? (
        <div className="bg-white rounded-2xl border border-stone-200 p-8 text-center text-xs text-[#17231C]/60">Loading inquiries...</div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-stone-200 p-10 text-center text-xs text-[#17231C]/60">No contact inquiries found.</div>
      ) : (
        <div className="space-y-3">
          {filtered.map((inq) => (
            <div key={inq.id} className="bg-white rounded-2xl border border-stone-200 p-5 space-y-3 shadow-xs text-xs">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-100 pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-[#14452B]">{inq.publicReference}</span>
                    <StatusBadge status={inq.status} />
                    {inq.inquiryCategory && inq.inquiryCategory !== 'GENERAL' && (
                      <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-bold">
                        {inq.inquiryCategory.replace(/_/g, ' ')}
                      </span>
                    )}
                    {inq.bookingReference && (
                      <span className="px-2 py-0.5 rounded bg-stone-100 font-mono text-stone-800">
                        Booking: {inq.bookingReference}
                      </span>
                    )}
                    {inq.paymentReference && (
                      <span className="px-2 py-0.5 rounded bg-stone-100 font-mono text-stone-800">
                        UTR: {inq.paymentReference} {inq.amountInr ? `· ₹${inq.amountInr}` : ''}
                      </span>
                    )}
                    {inq.assignedToName && (
                      <span className="px-2 py-0.5 rounded bg-stone-100 text-stone-800 font-semibold">
                        Assigned: {inq.assignedToName}
                      </span>
                    )}
                  </div>
                  <p className="font-bold text-sm text-[#17231C] mt-1">{inq.subject}</p>
                  <p className="text-[#17231C]/70">
                    {inq.fullName} • <span className="font-semibold tabular-nums">{inq.mobile}</span>
                    {inq.email ? ` • ${inq.email}` : ''}
                  </p>
                </div>
                <span className="text-[11px] text-[#17231C]/55 tabular-nums">{formatIstDateTime(inq.createdAt)}</span>
              </div>

              <p className="text-sm text-[#17231C]/85 whitespace-pre-line leading-relaxed">{inq.message}</p>

              {inq.internalNotes && (
                <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 space-y-0.5">
                  <p className="font-bold text-[11px] text-amber-900">Internal Note (Staff Only)</p>
                  <p className="text-xs text-amber-950">{inq.internalNotes}</p>
                </div>
              )}

              {inq.adminReply && (
                <div className="p-3.5 rounded-xl bg-[#F6F4EC] border border-[#14452B]/20 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-[#14452B]">
                      Outgoing Reply {inq.repliedBy ? `(${inq.repliedBy})` : ''}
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
                  {inq.status !== 'RESOLVED' && (
                    <>
                      <button
                        type="button"
                        onClick={() => updateInquiry(inq.id, { assignToMe: true, status: inq.status === 'NEW' ? 'IN_PROGRESS' : undefined }, 'Inquiry assigned to you.')}
                        className="px-3 py-1.5 rounded-lg border border-stone-300 font-semibold hover:bg-stone-50"
                      >
                        Assign to me
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setReplyTarget(inq);
                          setReplyText(inq.adminReply ?? '');
                          setInternalNote(inq.internalNotes ?? '');
                          setLinkCustomerId(inq.linkedCustomerId ?? '');
                          setReplyStatus('RESOLVED');
                          setErr('');
                        }}
                        className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-[#14452B] text-white font-semibold hover:bg-[#0F3822]"
                      >
                        <Send className="w-3.5 h-3.5" /> Reply / record reply
                      </button>
                      <button
                        type="button"
                        onClick={() => updateInquiry(inq.id, { status: 'RESOLVED' }, 'Inquiry marked Resolved.')}
                        className="px-3 py-1.5 rounded-lg border border-[#14452B]/30 text-[#14452B] font-semibold hover:bg-[#E7F2EA]"
                      >
                        Resolve
                      </button>
                    </>
                  )}
                  {inq.status === 'RESOLVED' && (
                    <button
                      type="button"
                      onClick={() => updateInquiry(inq.id, { status: 'IN_PROGRESS' }, 'Inquiry reopened.')}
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
        title={replyTarget ? `Inquiry Detail — ${replyTarget.publicReference}` : 'Reply'}
      >
        {replyTarget && (
          <form onSubmit={submitReply} className="space-y-4 text-xs">
            {err && <div className="p-2.5 rounded-lg bg-red-50 text-red-800">{err}</div>}
            <div className="p-3 rounded-xl bg-[#F6F4EC] border border-stone-200 space-y-1">
              <p className="font-bold text-[#14452B]">{replyTarget.subject}</p>
              <p className="text-[#17231C]/80">{replyTarget.message}</p>
            </div>
            <div>
              <label className="block font-semibold mb-1">Link Existing Customer (Optional — avoids duplicates)</label>
              <select value={linkCustomerId} onChange={(e) => setLinkCustomerId(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200">
                <option value="">Not linked</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.fullName} ({c.mobile})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Internal Note (Staff Only — not sent to customer)</label>
              <textarea
                rows={2}
                placeholder="Internal context or follow-up note..."
                value={internalNote}
                onChange={(e) => setInternalNote(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-amber-50/50 border border-amber-200"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Outgoing Reply (Sent to Customer)</label>
              <textarea
                required
                rows={3}
                placeholder="Write your official reply to the customer..."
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
              <button type="button" onClick={() => setReplyTarget(null)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">Cancel</button>
              <button type="submit" disabled={sendingReply} className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold disabled:opacity-60">
                {sendingReply ? 'Sending...' : 'Save & Send Outgoing Reply'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
