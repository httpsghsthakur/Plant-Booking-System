import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Heart } from 'lucide-react';

const key = 'kgn.saved-plants.v1';
let memory: string | undefined;
function snapshot() {
  if (memory !== undefined) return memory;
  try {
    return localStorage.getItem(key) ?? '[]';
  } catch {
    return '[]';
  }
}
function subscribe(listener: () => void) {
  window.addEventListener('storage', listener);
  window.addEventListener(key, listener);
  return () => {
    window.removeEventListener('storage', listener);
    window.removeEventListener(key, listener);
  };
}
function decode(raw: string): string[] {
  try {
    const ids: unknown = JSON.parse(raw);
    if (Array.isArray(ids)) return ids.filter((id) => typeof id === 'string');
  } catch {
    /* Ignore corrupted local preferences. */
  }
  return [];
}
export function useSavedPlants() {
  return new Set(decode(useSyncExternalStore(subscribe, snapshot)));
}
export function SavePlant({ id, name }: { id: string; name: string }) {
  const hi = useTranslation().i18n.language === 'hi';
  const saved = useSavedPlants().has(id);
  const label = (hi ? 'इस डिवाइस पर सहेजें' : 'Save on this device') + ' · ' + name;
  function toggle() {
    const ids = new Set(decode(snapshot()));
    if (ids.has(id)) ids.delete(id);
    else ids.add(id);
    const value = JSON.stringify([...ids]);
    try {
      localStorage.setItem(key, value);
      memory = undefined;
    } catch {
      memory = value;
    }
    window.dispatchEvent(new Event(key));
  }
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={saved}
      className="plant-heart"
      onClick={toggle}
    >
      <Heart size={21} strokeWidth={1.8} aria-hidden="true" />
      <Heart size={21} className="heart-fill" fill="currentColor" aria-hidden="true" />
    </button>
  );
}
