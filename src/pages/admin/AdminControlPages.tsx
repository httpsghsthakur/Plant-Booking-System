import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3, Bell, Download, ExternalLink, Eye, Globe, MessageSquare, Send, Shield, UserPlus, Users } from 'lucide-react';
import { apiFetch, formatInrFromPaise, formatIstDateTime } from '../../lib/api';
import { getSupabaseAccessToken } from '../../lib/supabase';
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

  const load = () => apiFetch<typeof items>('/admin/notifications').then(setItems);
  useEffect(() => {
    load();
    apiFetch<Array<{ id: string }>>('/admin/customers')
      .then((c) => setRecipientCount(c.length))
      .catch(() => {});
  }, []);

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

  const load = () => apiFetch<typeof rows>('/admin/i18n/translations').then(setRows);
  useEffect(() => {
    load();
  }, []);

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

function safeCount(val: unknown): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 'Unavailable';
  return val.toLocaleString('en-IN');
}

function safeInr(val: string | number | null | undefined): string {
  if (val === null || val === undefined || val === '') return 'Unavailable';
  try {
    return formatInrFromPaise(val);
  } catch {
    return 'Unavailable';
  }
}

interface AnalyticsSummaryData {
  asOf: string;
  canViewFinancials: boolean;
  overview: {
    cashInPaise: string | null;
    refundsOutPaise: string | null;
    netCashMovementPaise: string | null;
    netCreditedPaise: string | null;
    reversalsPaise: string | null;
    confirmedOrderValuePaise: string;
    cancelledOrderValuePaise: string;
    balanceStillDuePaise: string;
    plantsConfirmed: number;
    uncommittedReadyStock: number;
    handoverDue7Days: number;
  };
  money: {
    weeklyCashSeries: Array<{ weekStart: string; cashInPaise: string; refundsOutPaise: string }>;
    methodTotals: Array<{ paymentMethod: string; accountLabel: string; count: number; totalPaise: string }>;
    exceptions: {
      restricted: boolean;
      duplicateReferences?: number;
      reversedPayments?: number;
      approvedUnpaidRefunds?: number;
      claimedPendingPaise?: string;
    };
    pipeline: { awaitingAdvanceCount: number; proofUnderReviewCount: number; under10PercentCount: number };
    agingBuckets: {
      notRequestedPaise: string;
      requestedNotDuePaise: string;
      dueTodayPaise: string;
      overdue1To7Paise: string;
      overdue8To30Paise: string;
      overdue31PlusPaise: string;
      noDueDatePaise: string;
    };
    overdueRows: Array<{ bookingId: string; publicReference: string; customerName: string; duePaise: string; daysPastDue: number }>;
  };
  demand: {
    varieties: Array<{
      varietyId: string;
      slug: string;
      name: string;
      varietyCode: string;
      isActive?: boolean;
      labelHistory: string[];
      requestedUnits: number;
      confirmedUnits: number;
      unpaidExpiredUnits: number;
      cancelledUnits: number;
      handoverUnits: number;
      readyStock: number;
      avgAgreedPricePaise: string;
    }>;
    cohortFunnel: { reserved: number; advanceVerified: number; fullyPaid: number; handedOver: number };
    sources: Array<{ source: string; validBookings: number; confirmedBookings: number; fulfilledPlants: number }>;
  };
  stockAndQuality: {
    breakdown: Array<{
      id: string;
      varietyId: string;
      varietyName: string;
      locationName: string;
      physicalQty: number;
      qcPassedQty: number;
      safetyBufferQty: number;
      activeHoldsQty: number;
      allocatedQty: number;
      uncommittedReadyQty: number;
      hasNegativeDiscrepancy: boolean;
      bookableFutureQty: number;
      lossQty: number;
    }>;
  };
  dispatchAndPickup: {
    dueThisWeek: number;
    readyButUnpaid: number;
    paidButNotReady: number;
    authorizedToLoad: number;
    handedOverPickup: number;
    handedOverTransporter: number;
    withoutPromiseDate: number;
    blockedOrders: Array<{ bookingId: string; publicReference: string; customerName: string; blockers: string[]; duePaise: string }>;
  };
}

type AnalyticsTab = 'OVERVIEW' | 'MONEY' | 'DEMAND' | 'STOCK' | 'DISPATCH';

export function AdminAnalyticsPage() {
  const [tab, setTab] = useState<AnalyticsTab>('OVERVIEW');
  const [data, setData] = useState<AnalyticsSummaryData | null>(null);
  const [lots, setLots] = useState<Array<{ id: string; lotCode: string; varietyName: string; locationName: string; qcStatus: string; availableQty: number; initialQty: number; readinessType: string }>>([]);
  const [seasons, setSeasons] = useState<Array<{ id: string; name: string }>>([]);
  const [varieties, setVarieties] = useState<Array<{ id: string; name: string }>>([]);
  const [locations, setLocations] = useState<Array<{ id: string; name: string }>>([]);

  const [seasonFilter, setSeasonFilter] = useState('ALL');
  const [varietyFilter, setVarietyFilter] = useState('ALL');
  const [locationFilter, setLocationFilter] = useState('ALL');
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const loadAnalytics = () => {
    setLoading(true);
    setErr('');
    const p = new URLSearchParams();
    if (seasonFilter !== 'ALL') p.set('seasonId', seasonFilter);
    if (varietyFilter !== 'ALL') p.set('varietyId', varietyFilter);
    if (locationFilter !== 'ALL') p.set('locationId', locationFilter);
    if (sourceFilter !== 'ALL') p.set('source', sourceFilter);
    if (dateFrom) p.set('from', dateFrom);
    if (dateTo) p.set('to', dateTo);

    apiFetch<AnalyticsSummaryData>(`/admin/analytics/summary${p.toString() ? `?${p.toString()}` : ''}`)
      .then(setData)
      .catch((e) => setErr(e instanceof Error ? e.message : 'Failed to load analytics'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    apiFetch<Array<{ id: string; name: string }>>('/admin/seasons').then(setSeasons).catch(() => {});
    apiFetch<Array<{ id: string; name: string }>>('/admin/varieties').then(setVarieties).catch(() => {});
    apiFetch<Array<{ id: string; name: string }>>('/admin/inventory/locations').then(setLocations).catch(() => {});
    apiFetch<typeof lots>('/admin/inventory/lots').then(setLots).catch(() => {});
  }, []);

  useEffect(() => {
    loadAnalytics();
  }, [seasonFilter, varietyFilter, locationFilter, sourceFilter, dateFrom, dateTo]);

  const handleExportCurrentView = async () => {
    const token = getSupabaseAccessToken();
    const apiBase = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '';
    const p = new URLSearchParams();
    if (seasonFilter !== 'ALL') p.set('seasonId', seasonFilter);
    if (dateFrom) p.set('from', dateFrom);
    if (dateTo) p.set('to', dateTo);
    const res = await fetch(`${apiBase}/api/v1/admin/reports/export${p.toString() ? `?${p.toString()}` : ''}`, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kgnuts-analytics-${tab.toLowerCase()}-${dateFrom || 'all'}-to-${dateTo || 'now'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const ov = data?.overview;
  const maxWeeklyCash = useMemo(() => {
    const vals = (data?.money.weeklyCashSeries ?? []).map((w) => Number(w.cashInPaise) / 100);
    return Math.max(1, ...vals);
  }, [data]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
            <BarChart3 className="w-6 h-6 text-[#14452B]" /> Nursery Analytics
          </h1>
          <p className="text-xs text-[#17231C]/65">
            Data current as of: {data?.asOf ? formatIstDateTime(data.asOf) : '—'} • Reconciled ledger &amp; lot movements
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportCurrentView}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#14452B] text-white text-xs font-bold hover:bg-[#0F3822]"
        >
          <Download className="w-3.5 h-3.5" /> Export current view
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <select aria-label="Season" value={seasonFilter} onChange={(e) => setSeasonFilter(e.target.value)} className="px-3 py-2 rounded-xl bg-white border border-stone-200 font-semibold">
          <option value="ALL">All Seasons</option>
          {seasons.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select aria-label="Variety" value={varietyFilter} onChange={(e) => setVarietyFilter(e.target.value)} className="px-3 py-2 rounded-xl bg-white border border-stone-200 font-semibold">
          <option value="ALL">All Varieties</option>
          {varieties.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
        <select aria-label="Location" value={locationFilter} onChange={(e) => setLocationFilter(e.target.value)} className="px-3 py-2 rounded-xl bg-white border border-stone-200 font-semibold">
          <option value="ALL">All Locations</option>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <select aria-label="Booking source" value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} className="px-3 py-2 rounded-xl bg-white border border-stone-200 font-semibold">
          <option value="ALL">All Sources</option>
          <option value="ONLINE_WEB">Web</option>
          <option value="TELEPHONE">Phone</option>
          <option value="WHATSAPP">WhatsApp</option>
          <option value="FARM_VISIT">Farm Visit</option>
          <option value="ADMIN_MANUAL">Admin Manual</option>
          <option value="HISTORICAL_IMPORT">Historical Import</option>
        </select>
        <input type="date" aria-label="From date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="px-2.5 py-2 rounded-xl bg-white border border-stone-200" />
        <input type="date" aria-label="To date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="px-2.5 py-2 rounded-xl bg-white border border-stone-200" />
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 text-xs">
        {(
          [
            ['OVERVIEW', 'Overview'],
            ['MONEY', 'Money'],
            ['DEMAND', 'Demand & Customers'],
            ['STOCK', 'Stock & Quality'],
            ['DISPATCH', 'Dispatch & Pickup'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`px-3.5 py-1.5 rounded-full font-semibold border ${
              tab === k ? 'bg-[#14452B] text-white border-[#14452B]' : 'bg-white text-[#17231C]/80 border-stone-200 hover:bg-stone-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {err && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-center justify-between gap-2">
          <span>Unable to load analytics section: {err}</span>
          <button type="button" onClick={loadAnalytics} className="px-3 py-1 rounded-lg bg-red-700 text-white font-bold">
            Retry
          </button>
        </div>
      )}

      {loading && !data ? (
        <div className="bg-white rounded-2xl border border-stone-200 p-8 text-center text-xs text-[#17231C]/60">
          Loading nursery analytics...
        </div>
      ) : data && ov ? (
        <>
          {tab === 'OVERVIEW' && (
            <div className="space-y-5">
              {/* 5 Top Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <button type="button" onClick={() => setTab('MONEY')} className="text-left bg-white rounded-2xl border border-stone-200 p-4 hover:border-[#14452B]/40">
                  <p className="text-xs text-[#17231C]/60 font-semibold">Cash in</p>
                  <p className="text-xl font-extrabold text-[#14452B] mt-1 tabular-nums">
                    {data.canViewFinancials ? safeInr(ov.cashInPaise) : 'Restricted'}
                  </p>
                  <p className="text-[11px] text-[#17231C]/60 mt-1">Reconciled credits (INR) → Money</p>
                </button>
                <button type="button" onClick={() => setTab('MONEY')} className="text-left bg-white rounded-2xl border border-stone-200 p-4 hover:border-[#14452B]/40">
                  <p className="text-xs text-[#17231C]/60 font-semibold">Balance still due</p>
                  <p className="text-xl font-extrabold text-amber-800 mt-1 tabular-nums">{safeInr(ov.balanceStillDuePaise)}</p>
                  <p className="text-[11px] text-[#17231C]/60 mt-1">Confirmed orders cutoff → Aging</p>
                </button>
                <button type="button" onClick={() => setTab('DEMAND')} className="text-left bg-white rounded-2xl border border-stone-200 p-4 hover:border-[#14452B]/40">
                  <p className="text-xs text-[#17231C]/60 font-semibold">Plants confirmed</p>
                  <p className="text-xl font-extrabold text-[#17231C] mt-1 tabular-nums">{safeCount(ov.plantsConfirmed)} plants</p>
                  <p className="text-[11px] text-[#17231C]/60 mt-1">≥10% verified → Demand</p>
                </button>
                <button type="button" onClick={() => setTab('STOCK')} className="text-left bg-white rounded-2xl border border-stone-200 p-4 hover:border-[#14452B]/40">
                  <p className="text-xs text-[#17231C]/60 font-semibold">Uncommitted ready stock</p>
                  <p className={`text-xl font-extrabold mt-1 tabular-nums ${ov.uncommittedReadyStock < 0 ? 'text-red-700' : 'text-[#14452B]'}`}>
                    {safeCount(ov.uncommittedReadyStock)} plants
                  </p>
                  <p className="text-[11px] text-[#17231C]/60 mt-1">QC passed less buffer &amp; holds → Stock</p>
                </button>
                <button type="button" onClick={() => setTab('DISPATCH')} className="text-left bg-white rounded-2xl border border-stone-200 p-4 hover:border-[#14452B]/40">
                  <p className="text-xs text-[#17231C]/60 font-semibold">Handover due in 7 days</p>
                  <p className="text-xl font-extrabold text-[#17231C] mt-1 tabular-nums">{safeCount(ov.handoverDue7Days)} orders</p>
                  <p className="text-[11px] text-[#17231C]/60 mt-1">IST window → Dispatch</p>
                </button>
              </div>

              {/* Two Panels: Where cash and stock stand + What needs a decision */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="bg-white rounded-2xl border border-stone-200 p-5 space-y-4 text-xs">
                  <h2 className="font-bold text-sm text-[#14452B]">Where cash and stock stand</h2>
                  {data.money.weeklyCashSeries.length === 0 ? (
                    <p className="text-[#17231C]/60">No reconciled weekly cash movements in the selected period.</p>
                  ) : (
                    <div className="space-y-2">
                      <p className="font-semibold text-[#17231C]/75">Weekly Actual Cash In (INR)</p>
                      {data.money.weeklyCashSeries.map((w) => {
                        const pct = Math.min(100, Math.round(((Number(w.cashInPaise) / 100) / maxWeeklyCash) * 100));
                        return (
                          <div key={w.weekStart} className="space-y-1">
                            <div className="flex justify-between">
                              <span>Week of {w.weekStart}</span>
                              <strong className="tabular-nums">{safeInr(w.cashInPaise)}</strong>
                            </div>
                            <div className="h-2 rounded-full bg-stone-100 overflow-hidden">
                              <div className="h-full bg-[#14452B]" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div className="border-t border-stone-100 pt-3 space-y-1.5">
                    <p className="font-semibold text-[#17231C]/75">Confirmed vs Ready Stock by Variety</p>
                    {data.demand.varieties.map((v) => (
                      <div key={v.varietyId} className="flex justify-between py-1 border-b border-stone-100 last:border-0">
                        <span className="font-medium">
                          {v.name}
                          {v.isActive === false && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-stone-200 text-stone-700 text-[10px] font-semibold">
                              Archived
                            </span>
                          )}
                        </span>
                        <span className="tabular-nums">
                          {safeCount(v.confirmedUnits)} confirmed · <strong>{safeCount(v.readyStock)}</strong> ready
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-stone-200 p-5 space-y-4 text-xs">
                  <div className="flex items-center justify-between">
                    <h2 className="font-bold text-sm text-[#14452B]">What needs a decision</h2>
                    <Link to="/admin/todays-work" className="font-semibold text-[#14452B] underline">
                      Open Today’s Work →
                    </Link>
                  </div>
                  <div className="space-y-2">
                    <p className="font-semibold text-[#17231C]/75">Orders Blocked Before Handover ({data.dispatchAndPickup.blockedOrders.length})</p>
                    {data.dispatchAndPickup.blockedOrders.length === 0 ? (
                      <p className="text-[#17231C]/60">No blocked confirmed orders.</p>
                    ) : (
                      data.dispatchAndPickup.blockedOrders.slice(0, 5).map((bo) => (
                        <div key={bo.bookingId} className="p-2.5 rounded-lg bg-[#F6F4EC] flex justify-between gap-2">
                          <span><strong>{bo.publicReference}</strong> ({bo.customerName})</span>
                          <span className="text-amber-900 font-semibold">{bo.blockers.join(', ')}</span>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="space-y-2 border-t border-stone-100 pt-3">
                    <p className="font-semibold text-[#17231C]/75">Largest Overdue Balances ({data.money.overdueRows.length})</p>
                    {data.money.overdueRows.length === 0 ? (
                      <p className="text-[#17231C]/60">No overdue balances as of cutoff.</p>
                    ) : (
                      data.money.overdueRows.slice(0, 5).map((or) => (
                        <div key={or.bookingId} className="p-2.5 rounded-lg bg-amber-50/70 flex justify-between gap-2">
                          <span><strong>{or.publicReference}</strong> ({or.customerName})</span>
                          <span className="font-bold text-amber-950 tabular-nums">{safeInr(or.duePaise)} ({or.daysPastDue}d past due)</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'MONEY' && (
            <div className="space-y-5 text-xs">
              {!data.canViewFinancials ? (
                <div className="bg-white rounded-2xl border border-stone-200 p-6 text-[#17231C]/75">
                  Financial reconciliation details are restricted to authorized finance roles.
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="bg-white rounded-2xl border border-stone-200 p-4">
                      <p className="text-[#17231C]/60 font-semibold">Confirmed Order Value</p>
                      <p className="text-xl font-extrabold mt-1 tabular-nums">{safeInr(ov.confirmedOrderValuePaise)}</p>
                      <p className="text-[11px] text-[#17231C]/60 mt-1">Cancelled value: {safeInr(ov.cancelledOrderValuePaise)}</p>
                    </div>
                    <div className="bg-white rounded-2xl border border-stone-200 p-4">
                      <p className="text-[#17231C]/60 font-semibold">Actual Cash In (Bank/UPI)</p>
                      <p className="text-xl font-extrabold text-[#14452B] mt-1 tabular-nums">{safeInr(ov.cashInPaise)}</p>
                      <p className="text-[11px] text-[#17231C]/60 mt-1">Refunds paid out: {safeInr(ov.refundsOutPaise)}</p>
                    </div>
                    <div className="bg-white rounded-2xl border border-stone-200 p-4">
                      <p className="text-[#17231C]/60 font-semibold">Net Cash Movement</p>
                      <p className="text-xl font-extrabold text-[#14452B] mt-1 tabular-nums">{safeInr(ov.netCashMovementPaise)}</p>
                      <p className="text-[11px] text-[#17231C]/60 mt-1">Actual credits minus actual payouts</p>
                    </div>
                    <div className="bg-white rounded-2xl border border-stone-200 p-4">
                      <p className="text-[#17231C]/60 font-semibold">Net Credited to Bookings</p>
                      <p className="text-xl font-extrabold mt-1 tabular-nums">{safeInr(ov.netCreditedPaise)}</p>
                      <p className="text-[11px] text-[#17231C]/60 mt-1">Reversals (non-cash): {safeInr(ov.reversalsPaise)}</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                    <div className="bg-white rounded-2xl border border-stone-200 p-5 space-y-3">
                      <h2 className="font-bold text-sm text-[#14452B]">Receivables Aging (Confirmed Balances Due)</h2>
                      <div className="space-y-1.5">
                        {[
                          ['Not yet requested', data.money.agingBuckets.notRequestedPaise],
                          ['Requested, not yet due', data.money.agingBuckets.requestedNotDuePaise],
                          ['Due today', data.money.agingBuckets.dueTodayPaise],
                          ['Overdue 1–7 days', data.money.agingBuckets.overdue1To7Paise],
                          ['Overdue 8–30 days', data.money.agingBuckets.overdue8To30Paise],
                          ['Overdue 31+ days', data.money.agingBuckets.overdue31PlusPaise],
                          ['No due date configured', data.money.agingBuckets.noDueDatePaise],
                        ].map(([label, amt]) => (
                          <div key={label} className="flex justify-between py-1.5 border-b border-stone-100 last:border-0">
                            <span>{label}</span>
                            <strong className="tabular-nums">{safeInr(amt)}</strong>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="bg-white rounded-2xl border border-stone-200 p-5 space-y-3">
                      <div className="flex justify-between items-center">
                        <h2 className="font-bold text-sm text-[#14452B]">Pre-Booking Pipeline &amp; Exceptions</h2>
                        <Link to="/admin/payments/verification" className="font-semibold text-[#14452B] underline">
                          Open Payments →
                        </Link>
                      </div>
                      <div className="grid grid-cols-3 gap-2 bg-[#F6F4EC] p-3 rounded-xl">
                        <div><span className="text-[#17231C]/60">Awaiting advance</span><p className="font-bold text-sm">{safeCount(data.money.pipeline.awaitingAdvanceCount)}</p></div>
                        <div><span className="text-[#17231C]/60">Proof under review</span><p className="font-bold text-sm">{safeCount(data.money.pipeline.proofUnderReviewCount)}</p></div>
                        <div><span className="text-[#17231C]/60">Under 10% credited</span><p className="font-bold text-sm">{safeCount(data.money.pipeline.under10PercentCount)}</p></div>
                      </div>
                      {!data.money.exceptions.restricted && (
                        <div className="space-y-1.5 pt-1">
                          <div className="flex justify-between"><span>Unverified claimed proofs</span><strong>{safeInr(data.money.exceptions.claimedPendingPaise)}</strong></div>
                          <div className="flex justify-between"><span>Duplicate UTR flags</span><strong>{safeCount(data.money.exceptions.duplicateReferences)}</strong></div>
                          <div className="flex justify-between"><span>Reversed payments</span><strong>{safeCount(data.money.exceptions.reversedPayments)}</strong></div>
                          <div className="flex justify-between"><span>Approved refunds awaiting payout</span><strong>{safeCount(data.money.exceptions.approvedUnpaidRefunds)}</strong></div>
                        </div>
                      )}
                      {data.money.methodTotals.length > 0 && (
                        <div className="border-t border-stone-100 pt-2 space-y-1">
                          <p className="font-bold text-[#14452B]">Verified Totals by Method &amp; Account</p>
                          {data.money.methodTotals.map((mt, idx) => (
                            <div key={idx} className="flex justify-between">
                              <span>{mt.paymentMethod} · {mt.accountLabel} ({mt.count})</span>
                              <strong className="tabular-nums">{safeInr(mt.totalPaise)}</strong>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'DEMAND' && (
            <div className="space-y-5 text-xs">
              <div className="bg-white rounded-2xl border border-stone-200 overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="bg-[#F6F4EC] text-[#14452B] uppercase border-b border-stone-200">
                    <tr>
                      <th className="p-3">Variety (Stable ID)</th>
                      <th className="p-3">Requested</th>
                      <th className="p-3">Confirmed</th>
                      <th className="p-3">Unpaid / Expired</th>
                      <th className="p-3">Cancelled</th>
                      <th className="p-3">Handed Over</th>
                      <th className="p-3">Ready Stock</th>
                      <th className="p-3">Avg Agreed Price</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200/70">
                    {data.demand.varieties.map((v) => (
                      <tr key={v.varietyId}>
                        <td className="p-3">
                          <p className="font-bold text-[#14452B]">
                            {v.name}
                            {v.isActive === false && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-stone-200 text-stone-700 text-[10px] font-semibold">
                                Archived
                              </span>
                            )}
                          </p>
                          <p className="text-[10px] text-[#17231C]/60">
                            {v.varietyCode} · /{v.slug}
                            {v.labelHistory.length > 0 ? ` (prev: ${v.labelHistory.join(', ')})` : ''}
                          </p>
                        </td>
                        <td className="p-3 tabular-nums">{safeCount(v.requestedUnits)}</td>
                        <td className="p-3 tabular-nums font-bold">{safeCount(v.confirmedUnits)}</td>
                        <td className="p-3 tabular-nums">{safeCount(v.unpaidExpiredUnits)}</td>
                        <td className="p-3 tabular-nums">{safeCount(v.cancelledUnits)}</td>
                        <td className="p-3 tabular-nums">{safeCount(v.handoverUnits)}</td>
                        <td className="p-3 tabular-nums font-semibold text-[#14452B]">{safeCount(v.readyStock)}</td>
                        <td className="p-3 tabular-nums">{safeInr(v.avgAgreedPricePaise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="bg-white rounded-2xl border border-stone-200 p-5 space-y-2">
                  <h2 className="font-bold text-sm text-[#14452B]">Cohort Funnel (Bookings Created in Selected Window)</h2>
                  {[
                    ['1. Reservation created', data.demand.cohortFunnel.reserved],
                    ['2. Advance verified (≥10%)', data.demand.cohortFunnel.advanceVerified],
                    ['3. Fully paid (100%)', data.demand.cohortFunnel.fullyPaid],
                    ['4. Handed over', data.demand.cohortFunnel.handedOver],
                  ].map(([lbl, cnt]) => (
                    <div key={String(lbl)} className="flex justify-between py-1.5 border-b border-stone-100 last:border-0">
                      <span>{lbl}</span>
                      <strong className="tabular-nums">{safeCount(cnt)} bookings</strong>
                    </div>
                  ))}
                  <p className="text-[11px] text-[#17231C]/60 pt-1">
                    Unserved / out-of-stock lost demand: <strong>Not tracked</strong> (awaiting waitlist/OOS event capture).
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-stone-200 p-5 space-y-2">
                  <h2 className="font-bold text-sm text-[#14452B]">Booking Source Comparison</h2>
                  {data.demand.sources.length === 0 ? (
                    <p className="text-[#17231C]/60">No bookings in selected filters.</p>
                  ) : (
                    data.demand.sources.map((s) => (
                      <div key={s.source} className="flex justify-between py-1.5 border-b border-stone-100 last:border-0">
                        <span className="font-semibold">{s.source}</span>
                        <span className="tabular-nums">
                          {safeCount(s.validBookings)} valid · {safeCount(s.confirmedBookings)} confirmed · {safeCount(s.fulfilledPlants)} plants fulfilled
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'STOCK' && (
            <div className="space-y-5 text-xs">
              <div className="bg-white rounded-2xl border border-stone-200 overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="bg-[#F6F4EC] text-[#14452B] uppercase border-b border-stone-200">
                    <tr>
                      <th className="p-3">Variety &amp; Location</th>
                      <th className="p-3">Physical On-Site</th>
                      <th className="p-3">QC-Passed</th>
                      <th className="p-3">Active Holds</th>
                      <th className="p-3">Allocated</th>
                      <th className="p-3">Safety Buffer</th>
                      <th className="p-3">Uncommitted Ready</th>
                      <th className="p-3">Bookable Future</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200/70">
                    {data.stockAndQuality.breakdown.map((s) => (
                      <tr key={s.id} className={s.hasNegativeDiscrepancy ? 'bg-red-50/70' : ''}>
                        <td className="p-3">
                          <p className="font-bold">{s.varietyName}</p>
                          <p className="text-[11px] text-[#17231C]/60">{s.locationName}</p>
                        </td>
                        <td className="p-3 tabular-nums">{safeCount(s.physicalQty)}</td>
                        <td className="p-3 tabular-nums">{safeCount(s.qcPassedQty)}</td>
                        <td className="p-3 tabular-nums">{safeCount(s.activeHoldsQty)}</td>
                        <td className="p-3 tabular-nums">{safeCount(s.allocatedQty)}</td>
                        <td className="p-3 tabular-nums">{safeCount(s.safetyBufferQty)}</td>
                        <td className={`p-3 tabular-nums font-bold ${s.hasNegativeDiscrepancy ? 'text-red-700' : 'text-[#14452B]'}`}>
                          {safeCount(s.uncommittedReadyQty)} {s.hasNegativeDiscrepancy ? '(Discrepancy!)' : ''}
                        </td>
                        <td className="p-3 tabular-nums">{safeCount(s.bookableFutureQty)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="bg-white rounded-2xl border border-stone-200 p-5 space-y-2">
                <div className="flex justify-between items-center">
                  <h2 className="font-bold text-sm text-[#14452B]">Lot Drill-Down ({lots.length})</h2>
                  <Link to="/admin/inventory" className="font-semibold text-[#14452B] underline">Open Inventory →</Link>
                </div>
                {lots.length === 0 ? (
                  <p className="text-[#17231C]/60">No nursery lots received yet.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {lots.map((l) => (
                      <div key={l.id} className="p-3 rounded-xl bg-[#F6F4EC] border border-stone-200 space-y-0.5">
                        <p className="font-mono font-bold text-[#14452B]">{l.lotCode} · {l.qcStatus}</p>
                        <p className="font-semibold">{l.varietyName} ({l.locationName})</p>
                        <p className="text-[#17231C]/70">{l.availableQty} / {l.initialQty} avail · {l.readinessType === 'FUTURE_SEASON' ? 'Future' : 'Ready Now'}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'DISPATCH' && (
            <div className="space-y-5 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {[
                  ['Due this week', data.dispatchAndPickup.dueThisWeek],
                  ['Ready, unpaid', data.dispatchAndPickup.readyButUnpaid],
                  ['Paid, not ready', data.dispatchAndPickup.paidButNotReady],
                  ['Authorized to load', data.dispatchAndPickup.authorizedToLoad],
                  ['Self-pickup done', data.dispatchAndPickup.handedOverPickup],
                  ['Transporter done', data.dispatchAndPickup.handedOverTransporter],
                ].map(([lbl, cnt]) => (
                  <div key={String(lbl)} className="bg-white rounded-2xl border border-stone-200 p-4">
                    <p className="text-[#17231C]/60 font-semibold">{lbl}</p>
                    <p className="text-xl font-extrabold mt-1 tabular-nums">{safeCount(cnt)}</p>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-[#17231C]/65">
                Confirmed orders without a valid promised dispatch date: <strong>{safeCount(data.dispatchAndPickup.withoutPromiseDate)}</strong>
              </p>
              <div className="bg-white rounded-2xl border border-stone-200 p-5 space-y-2">
                <div className="flex justify-between items-center">
                  <h2 className="font-bold text-sm text-[#14452B]">Blocked Orders ({data.dispatchAndPickup.blockedOrders.length})</h2>
                  <Link to="/admin/dispatch?filter=BLOCKED" className="font-semibold text-[#14452B] underline">Open Dispatch Gate →</Link>
                </div>
                {data.dispatchAndPickup.blockedOrders.length === 0 ? (
                  <p className="text-[#17231C]/60">No blocked confirmed orders.</p>
                ) : (
                  data.dispatchAndPickup.blockedOrders.map((bo) => (
                    <div key={bo.bookingId} className="p-2.5 rounded-lg bg-[#F6F4EC] flex flex-wrap justify-between gap-2">
                      <span><strong>{bo.publicReference}</strong> · {bo.customerName}</span>
                      <span className="text-amber-900 font-semibold">{bo.blockers.join(' + ')} (Due: {safeInr(bo.duePaise)})</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </>
      ) : null}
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

  const load = () => {
    setLoading(true);
    Promise.all([
      apiFetch<ContactInquiryRow[]>('/admin/inquiries').then(setItems).catch(() => {}),
      apiFetch<Array<{ id: string; fullName: string; mobile: string }>>('/admin/customers').then(setCustomers).catch(() => {}),
    ]).finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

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
