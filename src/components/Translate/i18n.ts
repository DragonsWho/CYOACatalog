// Desk UI language: English or Korean (proofreaders are native speakers of either). Strings live
// next to their use as t('English', '한국어') pairs; the choice is remembered per browser.

import { createContext, useContext } from 'react';

export type UiLang = 'en' | 'ko';

const LS_KEY = 'tr.ui';

export function initialUiLang(): UiLang {
  try {
    const v = localStorage.getItem(LS_KEY);
    if (v === 'en' || v === 'ko') return v;
  } catch { /* storage blocked */ }
  return typeof navigator !== 'undefined' && navigator.language?.startsWith('ko') ? 'ko' : 'en';
}

export function storeUiLang(l: UiLang): void {
  try { localStorage.setItem(LS_KEY, l); } catch { /* storage blocked */ }
}

export const UiLangContext = createContext<UiLang>('en');

export function useT(): (en: string, ko: string) => string {
  const lang = useContext(UiLangContext);
  return (en, ko) => (lang === 'ko' ? ko : en);
}

export const LANG_LABEL: Record<string, string> = {
  en: 'EN', ko: 'KO', ja: 'JA', zh: 'ZH', ru: 'RU', de: 'DE', fr: 'FR', es: 'ES',
};
