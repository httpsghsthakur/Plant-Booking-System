import React from 'react';
import { useTranslation } from 'react-i18next';
import { Globe } from 'lucide-react';
import { SUPPORTED_UI_LANGUAGES, switchAppLanguage } from '../i18n';

export function LanguageSwitcher({ className = '' }: { className?: string }) {
  const { i18n } = useTranslation();

  return (
    <div className={`language inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg bg-white/10 border border-white/15 shrink-0 ${className}`}>
      <Globe className="w-3.5 h-3.5 text-[#D7B77B] shrink-0" />
      <select
        aria-label={i18n.language==="hi"?"भाषा चुनें":"Select language"}
        value={i18n.language}
        onChange={(e) => void switchAppLanguage(e.target.value)}
        className="bg-transparent text-[11px] sm:text-xs font-semibold text-white focus:outline-none cursor-pointer max-w-[74px] sm:max-w-[130px] truncate"
      >
        {SUPPORTED_UI_LANGUAGES.map((l) => (
          <option key={l.code} value={l.code} className="text-[#17231C] bg-white">
            {l.code==='hi'?'हिन्दी':l.label}
          </option>
        ))}
      </select>
    </div>
  );
}
