import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';

function canMove(event: PointerEvent) {
  return event.pointerType === 'mouse' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export const magnetic = {
  onPointerMove(event: PointerEvent<HTMLAnchorElement>) {
    if (!canMove(event)) return;
    const button = event.currentTarget;
    const rect = button.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width - 0.5;
    const y = (event.clientY - rect.top) / rect.height - 0.5;
    button.style.translate = x * 14 + 'px ' + y * 9 + 'px';
  },
  onPointerLeave(event: PointerEvent<HTMLAnchorElement>) {
    event.currentTarget.style.translate = '';
  },
  onPointerCancel(event: PointerEvent<HTMLAnchorElement>) {
    event.currentTarget.style.translate = '';
  },
};

export function useTilt() {
  const previous = useRef<{ x: number; y: number; time: number } | undefined>(undefined);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  function reset(node: HTMLElement) {
    previous.current = undefined;
    clearTimeout(timer.current);
    node.style.transform = '';
  }
  return {
    onPointerMove(event: PointerEvent<HTMLElement>) {
      if (!canMove(event)) return;
      const node = event.currentTarget;
      const last = previous.current;
      const { clientX: x, clientY: y, timeStamp: time } = event;
      previous.current = { x, y, time };
      if (!last) return;
      const angle = (delta: number) => Math.max(-5, Math.min(5, (delta * 3) / Math.max(8, time - last.time)));
      node.style.transform =
        'perspective(750px) rotateX(' + angle(last.y - y) + 'deg) rotateY(' + angle(x - last.x) + 'deg)';
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => reset(node), 125);
    },
    onPointerLeave(event: PointerEvent<HTMLElement>) {
      reset(event.currentTarget);
    },
    onPointerCancel(event: PointerEvent<HTMLElement>) {
      reset(event.currentTarget);
    },
  };
}

export function HoldRequest({
  onConfirm,
  disabled,
  busy,
}: {
  onConfirm: () => void;
  disabled: boolean;
  busy: boolean;
}) {
  const hi = useTranslation().i18n.language === 'hi';
  const timer = useRef<number | undefined>(undefined);
  const [holding, setHolding] = useState(false);
  const pointer = useRef<number | undefined>(undefined);
  function stop() {
    clearTimeout(timer.current);
    pointer.current = undefined;
    setHolding(false);
  }
  useEffect(() => {
    if (disabled) stop();
    window.addEventListener('blur', stop);
    document.addEventListener('visibilitychange', stop);
    return () => {
      window.removeEventListener('blur', stop);
      document.removeEventListener('visibilitychange', stop);
      clearTimeout(timer.current);
    };
  }, [disabled]);
  function ask() {
    if (
      !disabled &&
      window.confirm(hi ? 'रद्द करने का अनुरोध भेजें?' : 'Submit this cancellation request for review?')
    )
      onConfirm();
  }
  return (
    <div className="hold-controls">
      <button
        className="hold-request"
        type="button"
        aria-busy={busy}
        disabled={disabled}
        data-holding={holding}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0 || disabled) return;
          pointer.current = event.pointerId;
          event.currentTarget.setPointerCapture(event.pointerId);
          setHolding(true);
          timer.current = window.setTimeout(() => {
            stop();
            onConfirm();
          }, 1000);
        }}
        onPointerMove={(event) => {
          if (event.pointerId !== pointer.current) return;
          const r = event.currentTarget.getBoundingClientRect();
          if (
            event.clientX < r.left ||
            event.clientX > r.right ||
            event.clientY < r.top ||
            event.clientY > r.bottom
          )
            stop();
        }}
        onPointerCancel={stop}
        onPointerUp={stop}
        onLostPointerCapture={stop}
        onBlur={stop}
        onContextMenu={(e) => e.preventDefault()}
        onClick={(e) => {
          if (e.detail === 0) ask();
        }}
      >
        <span>
          {busy ? (hi ? 'भेज रहे हैं…' : 'Sending…') : hi ? 'भेजने के लिए 1 सेकंड दबाएँ' : 'Hold 1s to submit'}
        </span>
      </button>
      <button className="text-xs underline" type="button" onClick={ask} disabled={disabled}>
        {hi ? 'बिना दबाए पुष्टि करें' : 'Confirm without holding'}
      </button>
    </div>
  );
}
