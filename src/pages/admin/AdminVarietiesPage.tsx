import { PlantImage } from '../../components/PlantImage';
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Archive, Edit2, ExternalLink, ImagePlus, Plus, Sprout } from 'lucide-react';
import { apiFetch, formatInrFromPaise } from '../../lib/api';
import { Modal, StatusBadge } from '../../components/Modal';

interface VarietyRow {
  id: string;
  slug?: string;
  name: string;
  nameHi: string;
  varietyCode: string;
  botanicalName: string;
  category: string;
  description: string;
  descriptionHi: string;
  plantAge: string;
  rootstockInfo: string;
  climaticConditions: string;
  plantingGuide: string;
  plantingGuideHi: string;
  minBookingQty: number;
  maxBookingQty: number;
  isActive: boolean;
  imageUrl?: string | null;
  unitPricePaise: string | null;
}

function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image format.'));
      img.onload = () => {
        const maxW = 900;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result ?? ''));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result ?? '');
    };
    reader.readAsDataURL(file);
  });
}

const EMPTY_FORM = {
  name: '',
  nameHi: '',
  varietyCode: '',
  botanicalName: 'Juglans regia',
  category: 'Grafted Walnut',
  description: '',
  descriptionHi: '',
  plantAge: '1 Year Grafted',
  rootstockInfo: 'Kishtwar Juglans regia seedling',
  climaticConditions: '1,200m – 2,500m ASL',
  plantingGuide: 'Dig 3x3x3 ft pits 4 weeks before planting.',
  plantingGuideHi: 'रोपण से 4 सप्ताह पहले 3x3x3 फीट के गड्ढे खोदें।',
  minBookingQty: 10,
  maxBookingQty: 5000,
  unitPriceInr: 700,
  initialStockQty: 5000,
  imageUrl: '',
  slug: '',
  isActive: true,
};

function toSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function hasSlugMismatch(slug: string | undefined, name: string): boolean {
  if (!slug || !name) return false;
  const expected = toSlug(name);
  const firstWord = expected.split('-')[0];
  return Boolean(firstWord && !slug.toLowerCase().includes(firstWord));
}

export function AdminVarietiesPage() {
  const [varieties, setVarieties] = useState<VarietyRow[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [editTarget, setEditTarget] = useState<VarietyRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<VarietyRow | null>(null);
  const [editForm, setEditForm] = useState({ ...EMPTY_FORM });
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = () => apiFetch<VarietyRow[]>('/admin/varieties').then(setVarieties).catch(e=>setErr(e.message));
  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      await apiFetch('/admin/varieties', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          unitPricePaise: Math.round(Number(form.unitPriceInr) * 100),
        }),
      });
      setShowCreate(false);
      setForm({ ...EMPTY_FORM });
      setMsg(`Added plant variety ${form.name} with fixed price ₹${form.unitPriceInr}.`);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to create variety');
    } finally {
      setBusy(false);
    }
  };

  const openEdit = (v: VarietyRow) => {
    setEditTarget(v);
    setErr('');
    setEditForm({
      name: v.name ?? '',
      nameHi: v.nameHi ?? '',
      varietyCode: v.varietyCode ?? '',
      botanicalName: v.botanicalName ?? '',
      category: v.category ?? '',
      description: v.description ?? '',
      descriptionHi: v.descriptionHi ?? '',
      plantAge: v.plantAge ?? '',
      rootstockInfo: v.rootstockInfo ?? '',
      climaticConditions: v.climaticConditions ?? '',
      plantingGuide: v.plantingGuide ?? '',
      plantingGuideHi: v.plantingGuideHi ?? '',
      minBookingQty: v.minBookingQty ?? 10,
      maxBookingQty: v.maxBookingQty ?? 5000,
      unitPriceInr: v.unitPricePaise ? Number(v.unitPricePaise) / 100 : 700,
      initialStockQty: 0,
      imageUrl: v.imageUrl ?? '',
      slug: v.slug ?? toSlug(v.name ?? ''),
      isActive: v.isActive,
    });
  };

  const handleArchive = async (v: VarietyRow) => {
    if (!window.confirm(`Archive ${v.name}? It will be hidden from the storefront while preserving existing bookings.`)) {
      return;
    }
    setErr('');
    setBusy(true);
    try {
      await apiFetch(`/admin/varieties/${v.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          unitPricePaise: Number(v.unitPricePaise ?? 0),
          isActive: false,
        }),
      });
      setMsg(`Archived ${v.name}.`);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to archive variety');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setErr('');
    setBusy(true);
    try {
      await apiFetch(`/admin/varieties/${editTarget.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editForm.name,
          nameHi: editForm.nameHi,
          varietyCode: editForm.varietyCode,
          botanicalName: editForm.botanicalName,
          category: editForm.category,
          description: editForm.description,
          descriptionHi: editForm.descriptionHi,
          plantAge: editForm.plantAge,
          rootstockInfo: editForm.rootstockInfo,
          climaticConditions: editForm.climaticConditions,
          plantingGuide: editForm.plantingGuide,
          plantingGuideHi: editForm.plantingGuideHi,
          minBookingQty: Number(editForm.minBookingQty),
          maxBookingQty: Number(editForm.maxBookingQty),
          unitPricePaise: Math.round(Number(editForm.unitPriceInr) * 100),
          imageUrl: editForm.imageUrl.trim(),
          isActive: editForm.isActive,
        }),
      });
      setMsg(`Updated ${editForm.name} details and fixed price (₹${editForm.unitPriceInr}).`);
      setEditTarget(null);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to update variety');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setErr('');
    setBusy(true);
    try {
      await apiFetch(`/admin/varieties/${deleteTarget.id}`, { method: 'DELETE' });
      setMsg(`Deleted variety ${deleteTarget.name} (${deleteTarget.varietyCode}).`);
      setDeleteTarget(null);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to delete variety');
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
            <Sprout className="w-6 h-6 text-[#14452B]" /> Plant Varieties &amp; Fixed Pricing
          </h1>
          <p className="text-xs text-[#17231C]/65">
            Add, edit full botanical/nursery details, configure fixed seasonal prices, or delete unused varieties.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            className="px-3.5 py-2.5 rounded-xl border border-stone-300 bg-white text-xs font-semibold text-[#17231C] hover:bg-stone-50"
          >
            {showArchived ? 'Hide Archived' : `Show Archived (${varieties.filter((v) => !v.isActive).length})`}
          </button>
          <button
            type="button"
            onClick={() => {
              setErr('');
              setShowCreate(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#14452B] text-white text-xs font-bold hover:bg-[#0F3822]"
          >
            <Plus className="w-4 h-4" /> Add Plant Variety
          </button>
        </div>
      </div>

      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">{msg}</div>}
      {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold">{err}</div>}

      <div className="bg-white rounded-2xl border border-stone-200 overflow-x-auto shadow-xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F6F4EC] text-[#14452B] uppercase border-b border-stone-200">
            <tr>
              <th className="p-3.5">Code</th>
              <th className="p-3.5">Variety Name &amp; Botanical</th>
              <th className="p-3.5">Category &amp; Age</th>
              <th className="p-3.5">Fixed Price</th>
              <th className="p-3.5">Qty Limits</th>
              <th className="p-3.5">Status</th>
              <th className="p-3.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/70">
            {varieties
              .filter((v) => (showArchived ? true : v.isActive))
              .map((v) => (
              <tr key={v.id} className="hover:bg-[#F6F4EC]/50">
                <td className="p-3.5 font-bold text-[#14452B]">{v.varietyCode}</td>
                <td className="p-3.5">
                  <div className="flex items-center gap-3">
                    {v.imageUrl ? (
                      <PlantImage src={v.imageUrl} alt={v.name} className="w-11 h-11 rounded-lg object-cover border border-stone-200 shrink-0" />
                    ) : (
                      <span className="w-11 h-11 rounded-lg bg-[#F6F4EC] border border-stone-200 flex items-center justify-center text-[#14452B]/40 shrink-0">
                        <ImagePlus className="w-4 h-4" />
                      </span>
                    )}
                    <div>
                      <div className="font-bold flex flex-wrap items-center gap-1.5">
                        {v.name}
                        {hasSlugMismatch(v.slug, v.name) && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-semibold">
                            <AlertTriangle className="w-3 h-3" /> Slug mismatch ({v.slug})
                          </span>
                        )}
                        {(!v.unitPricePaise || Number(v.unitPricePaise) <= 0) && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-100 text-red-800 text-[10px] font-semibold">
                            Missing active price
                          </span>
                        )}
                        {!v.imageUrl && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-stone-100 text-stone-700 text-[10px] font-semibold">
                            No photo
                          </span>
                        )}
                      </div>
                      <div className="text-[#17231C]/65">{v.nameHi}</div>
                      <div className="text-[11px] italic text-[#17231C]/55">{v.botanicalName}</div>
                    </div>
                  </div>
                </td>
                <td className="p-3.5">
                  <div className="font-medium">{v.category}</div>
                  <div className="text-[11px] text-[#17231C]/60">{v.plantAge}</div>
                </td>
                <td className="p-3.5 font-extrabold text-[#14452B] tabular-nums">
                  {v.unitPricePaise ? formatInrFromPaise(v.unitPricePaise) : 'Not set'}
                </td>
                <td className="p-3.5 tabular-nums">{v.minBookingQty} – {v.maxBookingQty}</td>
                <td className="p-3.5"><StatusBadge status={v.isActive ? 'OPEN' : 'CLOSED'} /></td>
                <td className="p-3.5 text-right">
                  <div className="inline-flex flex-wrap justify-end items-center gap-1.5">
                    {v.slug && (
                      <Link
                        to={`/plants/${v.slug}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-200 font-semibold hover:bg-stone-50"
                      >
                        <ExternalLink className="w-3 h-3" /> Preview
                      </Link>
                    )}
                    <button
                      type="button"
                      onClick={() => openEdit(v)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#F6F4EC] border border-stone-200 font-semibold hover:bg-stone-200/60"
                    >
                      <Edit2 className="w-3.5 h-3.5" /> Set price / Edit
                    </button>
                    {v.isActive && (
                      <button
                        type="button"
                        onClick={() => handleArchive(v)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-300 text-amber-800 font-semibold hover:bg-amber-50"
                      >
                        <Archive className="w-3.5 h-3.5" /> Archive
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Add Variety Modal */}
      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Add New Plant Variety" maxWidthClass="max-w-2xl">
        <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-semibold mb-1">Name (English)</label>
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Name (Hindi)</label>
            <input required value={form.nameHi} onChange={(e) => setForm({ ...form, nameHi: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Variety Code</label>
            <input required placeholder="e.g. WAL-HOWARD" value={form.varietyCode} onChange={(e) => setForm({ ...form, varietyCode: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Botanical Name</label>
            <input required value={form.botanicalName} onChange={(e) => setForm({ ...form, botanicalName: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Category</label>
            <input required value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Plant Age</label>
            <input required value={form.plantAge} onChange={(e) => setForm({ ...form, plantAge: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Rootstock Info</label>
            <input required value={form.rootstockInfo} onChange={(e) => setForm({ ...form, rootstockInfo: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Climatic Conditions</label>
            <input required value={form.climaticConditions} onChange={(e) => setForm({ ...form, climaticConditions: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-semibold mb-1">Description (English)</label>
            <textarea required rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-semibold mb-1">Description (Hindi)</label>
            <textarea required rows={2} value={form.descriptionHi} onChange={(e) => setForm({ ...form, descriptionHi: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-semibold mb-1">Planting Guide (English)</label>
            <textarea required rows={2} value={form.plantingGuide} onChange={(e) => setForm({ ...form, plantingGuide: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-semibold mb-1">Planting Guide (Hindi)</label>
            <textarea required rows={2} value={form.plantingGuideHi} onChange={(e) => setForm({ ...form, plantingGuideHi: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Min Booking Qty</label>
            <input required type="number" min={1} value={form.minBookingQty} onChange={(e) => setForm({ ...form, minBookingQty: Number(e.target.value) })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Max Booking Qty</label>
            <input required type="number" min={1} value={form.maxBookingQty} onChange={(e) => setForm({ ...form, maxBookingQty: Number(e.target.value) })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Fixed Price (₹ / plant)</label>
            <input required type="number" min={1} value={form.unitPriceInr} onChange={(e) => setForm({ ...form, unitPriceInr: Number(e.target.value) })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Initial Stock Qty</label>
            <input required type="number" min={0} value={form.initialStockQty} onChange={(e) => setForm({ ...form, initialStockQty: Number(e.target.value) })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div className="sm:col-span-2 p-3 rounded-xl bg-[#F6F4EC] border border-stone-200 space-y-2">
            <label className="block font-semibold">Plant Photograph (Upload or Paste HTTPS URL)</label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const dataUrl = await compressImageFile(f);
                  setForm((prev) => ({ ...prev, imageUrl: dataUrl }));
                }}
                className="text-xs"
              />
              {form.imageUrl && (
                <button type="button" onClick={() => setForm({ ...form, imageUrl: '' })} className="text-red-700 font-semibold underline">
                  Remove Photo
                </button>
              )}
            </div>
            <input
              type="url"
              placeholder="Or paste image URL (https://...)"
              value={form.imageUrl.startsWith('data:') ? '' : form.imageUrl}
              onChange={(e) => setForm({ ...form, imageUrl: e.target.value })}
              className="w-full px-3 py-2 rounded-xl bg-white border border-stone-200"
            />
            {form.imageUrl && (
              <PlantImage src={form.imageUrl} alt="Preview" invalidLabel="Image unavailable. Upload a photo or use a direct image URL." className="h-28 w-44 object-cover rounded-xl border border-stone-200" />
            )}
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2 border-t border-stone-200">
            <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">Cancel</button>
            <button type="submit" disabled={busy} className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold disabled:opacity-60">
              {busy ? 'Creating...' : 'Create Variety'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit All Plant Details & Fixed Price Modal */}
      <Modal open={Boolean(editTarget)} onClose={() => setEditTarget(null)} title={`Edit Plant Details — ${editTarget?.name ?? ''}`} maxWidthClass="max-w-2xl">
        <form onSubmit={handleUpdate} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-semibold mb-1">Name (English)</label>
            <input required value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Name (Hindi)</label>
            <input required value={editForm.nameHi} onChange={(e) => setEditForm({ ...editForm, nameHi: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Variety Code</label>
            <input required value={editForm.varietyCode} onChange={(e) => setEditForm({ ...editForm, varietyCode: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Botanical Name</label>
            <input required value={editForm.botanicalName} onChange={(e) => setEditForm({ ...editForm, botanicalName: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Category</label>
            <input required value={editForm.category} onChange={(e) => setEditForm({ ...editForm, category: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Plant Age</label>
            <input required value={editForm.plantAge} onChange={(e) => setEditForm({ ...editForm, plantAge: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Rootstock Info</label>
            <input value={editForm.rootstockInfo} onChange={(e) => setEditForm({ ...editForm, rootstockInfo: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Climatic Conditions</label>
            <input value={editForm.climaticConditions} onChange={(e) => setEditForm({ ...editForm, climaticConditions: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-semibold mb-1">Description (English)</label>
            <textarea rows={2} value={editForm.description} onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-semibold mb-1">Description (Hindi)</label>
            <textarea rows={2} value={editForm.descriptionHi} onChange={(e) => setEditForm({ ...editForm, descriptionHi: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-semibold mb-1">Planting Guide (English)</label>
            <textarea rows={2} value={editForm.plantingGuide} onChange={(e) => setEditForm({ ...editForm, plantingGuide: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-semibold mb-1">Planting Guide (Hindi)</label>
            <textarea rows={2} value={editForm.plantingGuideHi} onChange={(e) => setEditForm({ ...editForm, plantingGuideHi: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Min Booking Qty</label>
            <input required type="number" min={1} value={editForm.minBookingQty} onChange={(e) => setEditForm({ ...editForm, minBookingQty: Number(e.target.value) })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Max Booking Qty</label>
            <input required type="number" min={1} value={editForm.maxBookingQty} onChange={(e) => setEditForm({ ...editForm, maxBookingQty: Number(e.target.value) })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Fixed Price (₹ / plant)</label>
            <input required type="number" min={1} value={editForm.unitPriceInr} onChange={(e) => setEditForm({ ...editForm, unitPriceInr: Number(e.target.value) })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200 font-bold" />
          </div>
          <div className="flex items-end pb-2">
            <label className="flex items-center gap-2 font-semibold cursor-pointer">
              <input type="checkbox" checked={editForm.isActive} onChange={(e) => setEditForm({ ...editForm, isActive: e.target.checked })} className="accent-[#14452B]" />
              <span>Active in Storefront Catalogue</span>
            </label>
          </div>
          <div className="sm:col-span-2 p-3 rounded-xl bg-[#F6F4EC] border border-stone-200 space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-semibold">Canonical Product URL Slug</label>
              <button
                type="button"
                onClick={() => setEditForm({ ...editForm, slug: toSlug(editForm.name) })}
                className="text-[11px] font-semibold text-[#14452B] underline"
              >
                Sync slug from variety name
              </button>
            </div>
            <input
              type="text"
              value={editForm.slug}
              onChange={(e) => setEditForm({ ...editForm, slug: e.target.value })}
              className="w-full px-3 py-2 rounded-xl bg-white border border-stone-200 font-mono"
            />
            {hasSlugMismatch(editForm.slug, editForm.name) && (
              <p className="text-[11px] text-amber-800 font-semibold">
                Warning: Slug "{editForm.slug}" mismatches variety name "{editForm.name}". Saving a new slug will redirect the old URL automatically.
              </p>
            )}
          </div>
          <div className="sm:col-span-2 p-3 rounded-xl bg-[#F6F4EC] border border-stone-200 flex flex-col sm:flex-row gap-4 items-start">
            <div className="flex-1 space-y-2 w-full">
              <label className="block font-semibold">Plant Photograph (Upload or Paste HTTPS URL)</label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const dataUrl = await compressImageFile(f);
                    setEditForm((prev) => ({ ...prev, imageUrl: dataUrl }));
                  }}
                  className="text-xs"
                />
                {editForm.imageUrl && (
                  <button type="button" onClick={() => setEditForm({ ...editForm, imageUrl: '' })} className="text-red-700 font-semibold underline">
                    Remove Photo
                  </button>
                )}
              </div>
              <input
                type="url"
                placeholder="Or paste image URL (https://...)"
                value={editForm.imageUrl.startsWith('data:') ? '' : editForm.imageUrl}
                onChange={(e) => setEditForm({ ...editForm, imageUrl: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-white border border-stone-200"
              />
            </div>
            {editForm.imageUrl && (
              <PlantImage src={editForm.imageUrl} alt="Preview" invalidLabel="Image unavailable. Upload a photo or use a direct image URL." className="h-24 w-36 object-cover rounded-xl border border-stone-200 shrink-0" />
            )}
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2 border-t border-stone-200">
            <button type="button" onClick={() => setEditTarget(null)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">Cancel</button>
            <button type="submit" disabled={busy} className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold disabled:opacity-60">
              {busy ? 'Saving...' : 'Save Plant Details'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Variety Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={`Delete Variety — ${deleteTarget?.name ?? ''}`}
      >
        {deleteTarget && (
          <div className="space-y-4 text-xs">
            <p className="text-[#17231C]/80 leading-relaxed">
              Are you sure you want to permanently delete <strong>{deleteTarget.name}</strong> ({deleteTarget.varietyCode})?
              If this variety has any existing bookings, deletion will be blocked to preserve booking history (mark it Inactive instead).
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-stone-200">
              <button type="button" onClick={() => setDeleteTarget(null)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleDelete}
                className="px-5 py-2 rounded-xl bg-red-700 text-white font-bold hover:bg-red-800 disabled:opacity-60"
              >
                {busy ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
