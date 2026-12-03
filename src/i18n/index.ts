import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './en.json';
import hi from './hi.json';

export interface LanguageOption {
  code: string;
  label: string;
  dir: 'ltr' | 'rtl';
}

export const SUPPORTED_UI_LANGUAGES: LanguageOption[] = [
  { code: 'en', label: 'English', dir: 'ltr' },
  { code: 'hi', label: 'हिन्दी (Hindi)', dir: 'ltr' },
  { code: 'ur', label: 'اردو (Urdu)', dir: 'rtl' },
  { code: 'doi', label: 'डोगरी (Dogri)', dir: 'ltr' },
  { code: 'ks', label: 'کٲشُر (Kashmiri)', dir: 'rtl' },
  { code: 'pa', label: 'ਪੰਜਾਬੀ (Punjabi)', dir: 'ltr' },
  { code: 'bn', label: 'বাংলা (Bengali)', dir: 'ltr' },
  { code: 'mr', label: 'मराठी (Marathi)', dir: 'ltr' },
  { code: 'gu', label: 'ગુજરાતી (Gujarati)', dir: 'ltr' },
  { code: 'ta', label: 'தமிழ் (Tamil)', dir: 'ltr' },
  { code: 'te', label: 'తెలుగు (Telugu)', dir: 'ltr' },
];

export function applyLanguageDirection(langCode: string) {
  const meta = SUPPORTED_UI_LANGUAGES.find((l) => l.code === langCode);
  const dir = meta?.dir ?? 'ltr';
  document.documentElement.dir = dir;
  document.documentElement.lang = langCode;
}

const initialLang = localStorage.getItem('kgn_lang') || 'en';
applyLanguageDirection(initialLang);

i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    hi: { translation: hi },
  },
  lng: initialLang,
  fallbackLng: 'en',
  interpolation: {
    escapeValue: false,
  },
});

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '';

export async function switchAppLanguage(langCode: string): Promise<void> {
  localStorage.setItem('kgn_lang', langCode);
  applyLanguageDirection(langCode);
  await i18n.changeLanguage(langCode);

  if (langCode === 'en' || langCode === 'hi') return;

  try {
    const res = await fetch(`${API_BASE}/api/v1/i18n/dictionary/${encodeURIComponent(langCode)}`);
    if (!res.ok) return;
    const json = (await res.json()) as {
      ok: boolean;
      data?: { entries: Record<string, string> };
    };
    const entries = json.data?.entries;
    if (entries && Object.keys(entries).length > 0) {
      i18n.addResourceBundle(langCode, 'translation', entries, true, true);
    }
  } catch {
    // Graceful English fallback when API is offline
  }
}

export default i18n;
