import { cleanEnglishMeaning } from './dict';

/**
 * TŁUMACZENIE ONLINE (MyMemory API)
 * ---------------------------------
 * Darmowe publiczne API z nagłówkiem CORS=*, więc działa bezpośrednio z przeglądarki.
 *  - Wymaga połączenia z internetem (gdy brak sieci, po prostu zwraca null).
 *  - Dla pojedynczych słów tłumaczymy definicję EN→PL ze słownika HSK (znacznie
 *    lepsza jakość niż bezpośrednie ZH→PL, które bywa fragmentami napisów filmowych).
 *  - Dla zdań używamy bezpośrednio ZH→PL.
 */

interface MyMemoryMatch {
  translation?: string;
}
interface MyMemoryResponse {
  responseStatus?: number;
  responseData?: { translatedText?: string };
  matches?: MyMemoryMatch[];
}

const cache = new Map<string, string>();

function normalizeTranslation(text: string, isSingleWord: boolean): string {
  let s = text.trim();
  if (isSingleWord) {
    s = s.replace(/[。.]+$/, '').trim();
    // Usuwa zbędne "żeby się " na początku czasowników z tłumaczenia "to learn" → "nauczyć się"
    s = s.replace(/^żeby się\s+/i, '');
  }
  return s;
}

/** Wybiera najlepszy wynik; jeśli główny jest identyczny z oryginałem (np. "apple" → "apple"), szuka w `matches`. */
function pickBestTranslation(source: string, data: MyMemoryResponse, isSingleWord: boolean): string | null {
  const srcLower = source.trim().toLowerCase();
  const candidates: string[] = [];
  if (data.responseData?.translatedText) candidates.push(data.responseData.translatedText);
  for (const m of data.matches ?? []) {
    if (m.translation) candidates.push(m.translation);
  }
  for (const c of candidates) {
    const cleaned = normalizeTranslation(c, isSingleWord);
    if (cleaned && cleaned.toLowerCase() !== srcLower && !/MYMEMORY WARNING/i.test(cleaned)) {
      return cleaned;
    }
  }
  return null;
}

async function callMyMemory(
  text: string,
  langpair: 'en|pl' | 'zh-CN|pl',
  isSingleWord: boolean,
  signal?: AbortSignal,
): Promise<string | null> {
  const clean = text.trim();
  if (!clean) return null;
  const key = `${langpair}:${clean}`;
  if (cache.has(key)) return cache.get(key)!;

  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(clean)}&langpair=${langpair}`;
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const data = (await res.json()) as MyMemoryResponse;
    if (data.responseStatus && data.responseStatus !== 200) return null;
    const best = pickBestTranslation(clean, data, isSingleWord);
    if (best) cache.set(key, best);
    return best;
  } catch {
    return null;
  }
}

/** Tłumaczy definicje słowa (z EN na PL) i rozdziela na znaczenie główne i dodatkowe. */
export async function translateWordMeanings(
  meaningsEn: string[],
  signal?: AbortSignal,
): Promise<{ meaningPl: string; extraMeanings: string } | null> {
  const cleaned = meaningsEn.map(cleanEnglishMeaning).filter(Boolean);
  if (cleaned.length === 0) return null;

  const first = await callMyMemory(cleaned[0], 'en|pl', true, signal);
  if (!first) return null;

  let extraMeanings = '';
  if (cleaned.length > 1) {
    const rest = cleaned.slice(1, 3).join('; ');
    const extra = await callMyMemory(rest, 'en|pl', true, signal);
    if (extra && extra.toLowerCase() !== first.toLowerCase()) {
      extraMeanings = extra;
    }
  }
  return { meaningPl: first, extraMeanings };
}

/** Tłumaczy chińskie zdanie na język polski (ZH→PL). */
export async function translateChineseSentence(
  hanzi: string,
  signal?: AbortSignal,
): Promise<string | null> {
  return callMyMemory(hanzi, 'zh-CN|pl', false, signal);
}

/** Zapasowe tłumaczenie pojedynczego słowa bezpośrednio z ZH→PL (gdy brak hasła w słowniku HSK). */
export async function translateChineseWordFallback(
  hanzi: string,
  signal?: AbortSignal,
): Promise<string | null> {
  return callMyMemory(hanzi, 'zh-CN|pl', true, signal);
}
