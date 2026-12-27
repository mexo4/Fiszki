import type { Sentence, Word } from './types';

/**
 * WYSZUKIWANIE – czyste funkcje.
 * Pinyin porównujemy bez tonów, żeby "xue" znalazło "xué", a "laoshi" – "lǎoshī".
 * Polskie znaki zostawiamy bez zmian (wyszukanie "uczyć" ≠ "uczyc"), żeby nie mieszać słów.
 */

/** Usuwa znaki tonów z pinyinu: "lǎoshī" → "laoshi", "nǚ" → "nu". Usuwa też spacje i apostrofy. */
export function stripTones(text: string): string {
  return text
    .normalize('NFD') // rozkłada "ǎ" na "a" + znak tonu
    .replace(/[\u0300-\u036f]/g, '') // usuwa znaki diakrytyczne (tony, umlaut ü)
    .replace(/[\s'’]/g, '')
    .toLowerCase();
}

function normPinyinCompare(text: string): string {
  return stripTones(text).replace(/[/,;._\-–—:()[\]]/g, '');
}

/**
 * Usuwa zdublowany pinyin z pola znaczenia/tłumaczenia, np.:
 *  - pinyin="ài", meaning="ài - to love"   → "to love"
 *  - pinyin="dàng zuò", meaning="dàng zuò" → ""
 *  - pinyin="ne", meaning="(ne) how about?" → "how about?"
 *  - pinyin="líng", meaning="zero (líng)"  → "zero"
 *  - pinyin="èr liǎng", meaning="two (èr/liǎng)" → "two"
 * Nie rusza zwykłych słów (np. pinyin="a", meaning="a book" → "a book").
 */
export function stripDuplicatedPinyin(pinyin: string, rawMeaning: string): string {
  const m = rawMeaning.trim();
  const pNorm = normPinyinCompare(pinyin);
  if (!m || !pNorm) return m;

  // 1. Całe pole znaczenia to wyłącznie sam pinyin (np. "dàng zuò")
  if (normPinyinCompare(m) === pNorm) return '';

  // 2. Prefiks w nawiasie: "(ne) how about...?" lub "[ài] to love"
  const parenPre = m.match(/^[([]([^)\]]{1,40})[)\]]\s*[\-–—:;·]*\s*(.+)$/);
  if (parenPre && normPinyinCompare(parenPre[1]) === pNorm) {
    return parenPre[2].trim();
  }

  // 3. Prefiks z myślnikiem / dwukropkiem / średnikiem: "ài - to love", "zǒu -; walk, go on foot", "zhēn: really"
  const dashPre = m.match(/^([^\-–—:;]{1,45}?)\s*[\-–—:;·]+\s*(.+)$/);
  if (dashPre && normPinyinCompare(dashPre[1]) === pNorm) {
    return dashPre[2].replace(/^[\-–—:;·\s]+/, '').trim();
  }

  // 4. Prefiks ze znakiem tonu bez myślnika (np. "ài to love" lub "Wǒmen kāihuì. We're in a meeting.")
  const hasTone = (s: string) => /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/.test(s);
  const sentPre = m.match(/^([^.!?]+[.!?])\s+(.+)$/);
  if (sentPre && hasTone(sentPre[1]) && normPinyinCompare(sentPre[1]) === pNorm) {
    return sentPre[2].trim();
  }
  const wordTokens = m.split(/\s+/);
  for (let k = 1; k <= Math.min(4, wordTokens.length - 1); k++) {
    const candidate = wordTokens.slice(0, k).join(' ');
    if (hasTone(candidate) && normPinyinCompare(candidate) === pNorm) {
      const rest = wordTokens.slice(k).join(' ').replace(/^[\-–—:;·\s]+/, '').trim();
      if (rest) return rest;
    }
  }

  // 5. Sufiks w nawiasie na końcu: "zero (líng)", "two (èr/liǎng)", "hotel (jiǔ diàn)"
  const parenSuf = m.match(/^(.+?)\s*[([]([^)\]]{1,40})[)\]]$/);
  if (parenSuf && normPinyinCompare(parenSuf[2]) === pNorm) {
    return parenSuf[1].trim();
  }

  return m;
}

export function wordMatches(word: Word, query: string): boolean {
  const q = query.trim();
  if (!q) return true;
  const ql = q.toLowerCase();
  return (
    word.hanzi.includes(q) ||
    stripTones(word.pinyin).includes(stripTones(q)) ||
    word.meaningPl.toLowerCase().includes(ql) ||
    word.extraMeanings.toLowerCase().includes(ql) ||
    word.topics.some((t) => t.toLowerCase().includes(ql))
  );
}

export function sentenceMatches(sentence: Sentence, query: string): boolean {
  const q = query.trim();
  if (!q) return true;
  return (
    sentence.hanzi.includes(q) ||
    stripTones(sentence.pinyin).includes(stripTones(q)) ||
    sentence.translationPl.toLowerCase().includes(q.toLowerCase())
  );
}
