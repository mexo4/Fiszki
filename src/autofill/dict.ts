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

/** Sprawdza, czy tekst zawiera przynajmniej jeden znak chiński. */
export function hasChinese(text: string): boolean {
  return /[\u3400-\u9fff]/.test(text);
}

/** Ładuje słownik HSK z `public/data/hsk.json` (raz na sesję). */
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

/** Zwraca pinyin z oznaczeniem tonów dla słowa lub zdania (100% offline). */
export function generatePinyin(text: string): string {
  const clean = text.trim();
  if (!clean || !hasChinese(clean)) return '';
  return pinyin(clean, { toneType: 'symbol', nonZh: 'consecutive' })
    .replace(/\s+([，。！？；：、,.!?;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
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
