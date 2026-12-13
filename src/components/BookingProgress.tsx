import { useTranslation } from 'react-i18next';
import { useState, useEffect } from 'react';
import { formatIstDateTime } from '../lib/api';

export function BookingProgress({ step }: { step: number }) {
  const hi = useTranslation().i18n.language === 'hi';
  const stages = hi
    ? ['पौधे', 'विवरण', 'समीक्षा', 'भुगतान', 'प्रमाण', 'सत्यापन']
    : ['Plants & quantity', 'Your details', 'Review', 'Payment', 'Proof', 'Verification'];
  return (
    <ol className="steps" aria-label={hi ? 'बुकिंग चरण' : 'Booking progress'}>
      {stages.map((label, i) => (
        <li key={label} data-active={i <= step} aria-current={i === step ? 'step' : undefined}>
          {i + 1} <span>{label}</span>
        </li>
      ))}
    </ol>
  );
}
export function HoldClock({ expires }: { expires: string }) {
  const hi = useTranslation().i18n.language === 'hi';
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const left = Math.ceil((Date.parse(expires) - now) / 1000);
  if (!Number.isFinite(left)) return null;
  const clock = [Math.floor(left / 3600), Math.floor(left / 60) % 60, left % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
  return (
    <span className="block text-sm font-semibold text-amber-900">
      {hi ? 'आरक्षण की समय सीमा' : 'Hold deadline'} · {formatIstDateTime(expires)} ·{' '}
      <time role="timer" dateTime={expires}>
        {left > 0 ? clock : hi ? 'समय समाप्त। बुकिंग स्थिति जाँचें।' : 'Deadline reached. Check booking status.'}
      </time>
    </span>
  );
}
