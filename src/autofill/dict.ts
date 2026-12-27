import { pinyin } from 'pinyin-pro';

/**
 * SŁOWNIK OFFLINE I AUTOMATYCZNY PINYIN
 * -------------------------------------
 * 1. Pinyin działa w 100% offline dzięki bibliotece `pinyin-pro` (słowa i całe zdania).
 * 2. Poziom HSK i angielskie znaczenia pochodzą z pliku `public/data/hsk.json`
 *    (11 470 haseł wygenerowanych ze słownika complete-hsk-vocabulary).
 *    Plik ładujemy leniwie (dopiero przy pierwszym użyciu) i zapamiętujemy w pamięci.
 */

export type HskEntry = [pinyin: string, hskLevel: number | null, meaningsEn: string[]];
type HskDict = Record<string, HskEntry>;

export interface OfflineWordLookup {
  pinyin: string;
  hskLevel: number | null;
  meaningsEn: string[];
  fromHskDict: boolean;
}

let dictPromise: Promise<HskDict> | null = null;
let loadedDict: HskDict | null = null;

/** Liczy liczbę znaków chińskich (hanzi) w tekście. */
export function countChineseChars(text: string): number {
  return (text.match(/[\u3400-\u9fff]/g) ?? []).length;
}

/** Sprawdza, czy tekst zawiera przynajmniej jeden znak chiński. */
export function hasChinese(text: string): boolean {
  return /[\u3400-\u9fff]/.test(text);
}

/** Zwraca pinyin z oznaczeniem tonów dla słowa lub zdania (100% offline).
 *  Jeśli tekst jest głównie niechiński (np. długa notatka po polsku), zwraca pusty ciąg. */
export function generatePinyin(text: string): string {
  const clean = text.trim();
  const zhCount = countChineseChars(clean);
  if (!clean || zhCount === 0) return '';
  const nonSpaceLen = clean.replace(/\s+/g, '').length;
  if (nonSpaceLen > 20 && zhCount / nonSpaceLen < 0.25) return '';
  return pinyin(clean, { toneType: 'symbol', nonZh: 'consecutive' })
    .replace(/\s+([，。！？；：、,.!?;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
export function loadHskDict(): Promise<HskDict> {
  if (loadedDict) return Promise.resolve(loadedDict);
  if (!dictPromise) {
    const base = typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL ? import.meta.env.BASE_URL : './';
    dictPromise = fetch(`${base}data/hsk.json`)
      .then((res) => (res.ok ? (res.json() as Promise<HskDict>) : {}))
      .then((data) => {
        loadedDict = data;
        return data;
      })
      .catch(() => {
        dictPromise = null;
        return {};
      });
  }
  return dictPromise;
}

/** Pozwala w testach wstrzyknąć mały słownik zamiast fetch(). */
export function setHskDictForTest(dict: HskDict | null): void {
  loadedDict = dict;
  dictPromise = dict ? Promise.resolve(dict) : null;
}

/** Wyszukuje hasło synchronicznie w już załadowanym słowniku HSK + liczy pinyin. */
export function lookupWordSync(hanzi: string): OfflineWordLookup {
  const clean = hanzi.trim();
  if (!clean) return { pinyin: '', hskLevel: null, meaningsEn: [], fromHskDict: false };
  const entry = loadedDict?.[clean];
  if (entry) {
    const [dictPinyin, hskLevel, meaningsEn] = entry;
    return {
      pinyin: dictPinyin || generatePinyin(clean),
      hskLevel,
      meaningsEn,
      fromHskDict: true,
    };
  }
  return {
    pinyin: generatePinyin(clean),
    hskLevel: null,
    meaningsEn: [],
    fromHskDict: false,
  };
}

/** Ładuje słownik HSK (jeśli jeszcze nie jest wczytany) i wyszukuje hasło. */
export async function lookupWordOffline(hanzi: string): Promise<OfflineWordLookup> {
  if (!loadedDict) await loadHskDict();
  return lookupWordSync(hanzi);
}

/** Czyści angielską definicję ze słownika przed tłumaczeniem (np. usuwa nawiasy techniczne). */
export function cleanEnglishMeaning(raw: string): string {
  return raw
    .replace(/\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
