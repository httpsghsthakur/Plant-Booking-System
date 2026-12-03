import React, { useEffect, useState } from 'react';
import { Edit2, Plus, Sprout } from 'lucide-react';
import { apiFetch, formatInrFromPaise } from '../../lib/api';
import { Modal, StatusBadge } from '../../components/Modal';

interface VarietyRow {
  id: string;
  name: string;
  nameHi: string;
  varietyCode: string;
  botanicalName: string;
  category: string;
  plantAge: string;
  minBookingQty: number;
  maxBookingQty: number;
  isActive: boolean;
  unitPricePaise: string | null;
}

export function AdminVarietiesPage() {
  const [varieties, setVarieties] = useState<VarietyRow[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [editTarget, setEditTarget] = useState<VarietyRow | null>(null);
  const [editPriceInr, setEditPriceInr] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [form, setForm] = useState({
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
  });

  const load = () => apiFetch<VarietyRow[]>('/admin/varieties').then(setVarieties);
  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch('/admin/varieties', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          unitPricePaise: Math.round(Number(form.unitPriceInr) * 100),
        }),
      });
      setShowCreate(false);
      setMsg(`Added plant variety ${form.name} with fixed price ₹${form.unitPriceInr}.`);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to create variety');
    }
  };

  const handleUpdatePrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    await apiFetch(`/admin/varieties/${editTarget.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        unitPricePaise: Math.round(Number(editPriceInr) * 100),
        isActive: editActive,
      }),
    });
    setMsg(`Updated ${editTarget.name} price to ₹${editPriceInr}.`);
    setEditTarget(null);
    load();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
            <Sprout className="w-6 h-6 text-[#14452B]" /> Plant Varieties &amp; Fixed Pricing
          </h1>
          <p className="text-xs text-[#17231C]/65">
            Add walnut varieties, configure fixed seasonal prices, and set initial nursery stock.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#14452B] text-white text-xs font-bold hover:bg-[#0F3822]"
        >
          <Plus className="w-4 h-4" /> Add Plant Variety
        </button>
      </div>

      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">{msg}</div>}
      {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold">{err}</div>}

      <div className="bg-white rounded-2xl border border-stone-200 overflow-x-auto shadow-xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F6F4EC] text-[#14452B] uppercase border-b border-stone-200">
            <tr>
              <th className="p-3.5">Code</th>
              <th className="p-3.5">Variety Name (EN / HI)</th>
              <th className="p-3.5">Category</th>
              <th className="p-3.5">Fixed Price</th>
              <th className="p-3.5">Qty Limits</th>
              <th className="p-3.5">Status</th>
              <th className="p-3.5 text-right">Edit</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/70">
            {varieties.map((v) => (
              <tr key={v.id} className="hover:bg-[#F6F4EC]/50">
                <td className="p-3.5 font-bold text-[#14452B]">{v.varietyCode}</td>
                <td className="p-3.5">
                  <div className="font-bold">{v.name}</div>
                  <div className="text-[#17231C]/65">{v.nameHi}</div>
                </td>
                <td className="p-3.5">{v.category}</td>
                <td className="p-3.5 font-extrabold text-[#14452B] tabular-nums">
                  {v.unitPricePaise ? formatInrFromPaise(v.unitPricePaise) : 'Not set'}
                </td>
                <td className="p-3.5 tabular-nums">{v.minBookingQty} – {v.maxBookingQty}</td>
                <td className="p-3.5"><StatusBadge status={v.isActive ? 'OPEN' : 'CLOSED'} /></td>
                <td className="p-3.5 text-right">
                  <button
                    type="button"
                    onClick={() => {
                      setEditTarget(v);
                      setEditPriceInr(v.unitPricePaise ? (Number(v.unitPricePaise) / 100).toString() : '700');
                      setEditActive(v.isActive);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#F6F4EC] border border-stone-200 font-semibold"
                  >
                    <Edit2 className="w-3.5 h-3.5" /> Price / Status
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Add New Plant Variety" maxWidthClass="max-w-2xl">
        <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <input required placeholder="Name (English)" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="px-3 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          <input required placeholder="Name (Hindi)" value={form.nameHi} onChange={(e) => setForm({ ...form, nameHi: e.target.value })} className="px-3 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          <input required placeholder="Code (e.g. WAL-HOWARD)" value={form.varietyCode} onChange={(e) => setForm({ ...form, varietyCode: e.target.value })} className="px-3 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          <input required placeholder="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="px-3 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          <input required placeholder="Description (English)" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="sm:col-span-2 px-3 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          <input required placeholder="Description (Hindi)" value={form.descriptionHi} onChange={(e) => setForm({ ...form, descriptionHi: e.target.value })} className="sm:col-span-2 px-3 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          <div>
            <label className="block font-semibold mb-1">Fixed Price (₹ / plant)</label>
            <input required type="number" min={1} value={form.unitPriceInr} onChange={(e) => setForm({ ...form, unitPriceInr: Number(e.target.value) })} className="w-full px-3 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Initial Stock Qty</label>
            <input required type="number" min={0} value={form.initialStockQty} onChange={(e) => setForm({ ...form, initialStockQty: Number(e.target.value) })} className="w-full px-3 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">Cancel</button>
            <button type="submit" className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold">Create Variety</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(editTarget)} onClose={() => setEditTarget(null)} title={`Edit ${editTarget?.name ?? ''}`}>
        <form onSubmit={handleUpdatePrice} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold mb-1">Fixed Seasonal Price (₹ / plant)</label>
            <input required type="number" min={1} value={editPriceInr} onChange={(e) => setEditPriceInr(e.target.value)} className="w-full px-3 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm font-bold" />
          </div>
          <label className="flex items-center gap-2 font-semibold">
            <input type="checkbox" checked={editActive} onChange={(e) => setEditActive(e.target.checked)} />
            Active in Public Catalogue
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditTarget(null)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">Cancel</button>
            <button type="submit" className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold">Save Changes</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
