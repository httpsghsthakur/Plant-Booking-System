import React from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  open: boolean;
  origin?: HTMLElement | null;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidthClass?: string;
}

export function Modal({ open, origin, onClose, title, subtitle, children, maxWidthClass = 'max-w-lg' }: ModalProps) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  const heading = React.useId();
  React.useLayoutEffect(() => {
    const node = dialog.current;
    if (!open || !node) return;
    const opener = origin ?? document.activeElement;
    node.showModal();
    if (origin && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const rect = origin.getBoundingClientRect();
      const box = node.getBoundingClientRect();
      node.style.transformOrigin = (rect.left + rect.width/2 - box.left) + 'px ' + (rect.top + rect.height/2 - box.top) + 'px';
      node.animate([{opacity:0, transform:'scale(.64)'}, {opacity:1,transform:'scale(1)'}], {duration:245,easing:'cubic-bezier(.2,.85,.25,1)'});
    }
    return () => {
      node.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open, origin]);
  if (!open) return null;

  return (
    <dialog
      ref={dialog}
      aria-labelledby={heading}
      onCancel={onClose}
      className={'modal ' + (origin ? 'origin-menu ' : '') + maxWidthClass}
      onClick={onClose}
    >
      <div
        className={`bg-white rounded-2xl ${maxWidthClass} w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl border border-stone-200/80 space-y-5`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-stone-200 pb-3.5">
          <div>
            <h2 id={heading} className="text-lg font-bold text-[#17231C]">
              {title}
            </h2>
            {subtitle && <p className="text-xs text-[#17231C]/65 mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#17231C]/60 hover:text-[#17231C] hover:bg-stone-100 transition-colors"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

const STATUS_STYLES: Record<string, string> = {
  OPEN: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  CONFIRMED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  VERIFIED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  FULLY_PAID: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  READY: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  COMPLETED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  APPROVED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  SUBMITTED: 'bg-amber-50 text-amber-800 border-amber-200',
  UNDER_REVIEW: 'bg-amber-50 text-amber-800 border-amber-200',
  AWAITING_ADVANCE: 'bg-amber-50 text-amber-800 border-amber-200',
  ADVANCE_UNDER_REVIEW: 'bg-amber-50 text-amber-800 border-amber-200',
  ADVANCE_PAID: 'bg-sky-50 text-sky-800 border-sky-200',
  PARTIALLY_PAID: 'bg-sky-50 text-sky-800 border-sky-200',
  PAUSED: 'bg-amber-50 text-amber-800 border-amber-200',
  REQUESTED: 'bg-amber-50 text-amber-800 border-amber-200',
  REJECTED: 'bg-red-50 text-red-800 border-red-200',
  REVERSED: 'bg-red-50 text-red-800 border-red-200',
  CANCELLED: 'bg-red-50 text-red-800 border-red-200',
  EXPIRED: 'bg-stone-100 text-stone-700 border-stone-300',
  CLOSED: 'bg-stone-100 text-stone-700 border-stone-300',
};

export function StatusBadge({ status }: { status: string }) {
  const cls = STATUS_STYLES[status] ?? 'bg-[#F6F4EC] text-[#17231C] border-stone-200';
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${cls}`}
    >
      {status.replace(/_/g, ' ')}
    </span>
  );
}
