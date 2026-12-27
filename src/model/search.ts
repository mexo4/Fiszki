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
