import i18n from './index';
export function copy(en: string, hi: string) {
  return i18n.language === 'hi' ? hi : en;
}
