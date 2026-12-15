import type { Language } from '../lib/i18n';
import type { GuideTranslation } from './AppGuide.types';
import { GUIDE_DE } from './AppGuide.de';
import { GUIDE_ES } from './AppGuide.es';
import { GUIDE_FR } from './AppGuide.fr';
import { GUIDE_JA } from './AppGuide.ja';
import { GUIDE_KO } from './AppGuide.ko';
import { GUIDE_PT } from './AppGuide.pt';
import { GUIDE_RU } from './AppGuide.ru';
import { GUIDE_ZH } from './AppGuide.zh';

/** English is the source in AppGuide.tsx; every other language has its own copy. */
export const GUIDE_TRANSLATIONS: Partial<Record<Language, GuideTranslation>> = {
  es: GUIDE_ES,
  de: GUIDE_DE,
  fr: GUIDE_FR,
  pt: GUIDE_PT,
  ru: GUIDE_RU,
  zh: GUIDE_ZH,
  ja: GUIDE_JA,
  ko: GUIDE_KO,
};
