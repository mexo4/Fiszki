import type { FiszkiDB } from './database';
import { PRIVATE_LIBRARY_ID, sentenceKey, wordKey, wordLibraryId, type Sentence, type Word } from '../model/types';
import { newId } from '../model/id';

/**
 * BIBLIOTEKA – operacje na słowach i zdaniach.
 * Każda funkcja dostaje bazę jako pierwszy parametr (`db`). Dzięki temu w testach
 * możemy podać osobną, świeżą bazę, a aplikacja podaje swoją główną bazę.
 */

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

/** Dane potrzebne do utworzenia słowa. Wymagane jest tylko `hanzi`. */
export interface WordInput {
  hanzi: string;
  pinyin?: string;
  meaningPl?: string;
  extraMeanings?: string;
  hskLevel?: number | null;
  topics?: string[];
  notes?: string;
  libraryId?: string;
}

export interface SentenceInput {
  hanzi: string;
  pinyin?: string;
  translationPl?: string;
  notes?: string;
}

/** Czyści listę tematów: przycina spacje, usuwa puste i powtórzenia. */
export function normalizeTopics(topics: string[] | undefined): string[] {
  const cleaned = (topics ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean);
  return [...new Set(cleaned)];
}

function normalizeHsk(level: number | null | undefined): number | null {
  if (level === null || level === undefined || Number.isNaN(level)) return null;
  if (!Number.isInteger(level) || level < 1 || level > 9) {
    throw new ValidationError(`Poziom HSK musi być liczbą 1–9 (podano: ${level}).`);
  }
  return level;
}

export async function addWord(db: FiszkiDB, input: WordInput, now = Date.now()): Promise<Word> {
  const hanzi = input.hanzi?.trim() ?? '';
  if (!hanzi) throw new ValidationError('Słowo musi mieć chińskie znaki (hanzi).');
  const word: Word = {
    id: newId(),
    hanzi,
    pinyin: input.pinyin?.trim() ?? '',
    meaningPl: input.meaningPl?.trim() ?? '',
    extraMeanings: input.extraMeanings?.trim() ?? '',
    hskLevel: normalizeHsk(input.hskLevel),
    topics: normalizeTopics(input.topics),
    notes: input.notes?.trim() ?? '',
    libraryId: input.libraryId?.trim() || PRIVATE_LIBRARY_ID,
    createdAt: now,
    updatedAt: now,
  };
  await db.words.add(word);
  return word;
}

export async function updateWord(db: FiszkiDB, id: string, patch: Partial<WordInput>): Promise<Word> {
  const existing = await db.words.get(id);
  if (!existing) throw new ValidationError('Nie znaleziono słowa.');
  const updated: Word = {
    ...existing,
    hanzi: patch.hanzi !== undefined ? patch.hanzi.trim() : existing.hanzi,
    pinyin: patch.pinyin !== undefined ? patch.pinyin.trim() : existing.pinyin,
    meaningPl: patch.meaningPl !== undefined ? patch.meaningPl.trim() : existing.meaningPl,
    extraMeanings: patch.extraMeanings !== undefined ? patch.extraMeanings.trim() : existing.extraMeanings,
    hskLevel: patch.hskLevel !== undefined ? normalizeHsk(patch.hskLevel) : existing.hskLevel,
    topics: patch.topics !== undefined ? normalizeTopics(patch.topics) : existing.topics,
    notes: patch.notes !== undefined ? patch.notes.trim() : existing.notes,
    libraryId: patch.libraryId !== undefined ? (patch.libraryId.trim() || PRIVATE_LIBRARY_ID) : wordLibraryId(existing),
    updatedAt: Date.now(),
  };
  if (!updated.hanzi) throw new ValidationError('Słowo musi mieć chińskie znaki (hanzi).');
  await db.words.put(updated);
  return updated;
}

/**
 * Usuwa słowo RAZEM z jego zdaniami, postępami i przynależnością do zestawów.
 * Zdanie bez słowa łamałoby relację, dlatego nie zostawiamy „sierot”.
 * Transakcja gwarantuje: albo wszystko się usunie, albo nic (np. przy błędzie).
 */
export async function deleteWord(db: FiszkiDB, id: string): Promise<void> {
  await deleteWordsBulk(db, [id]);
}

/**
 * Masowe usuwanie słów wraz z ich zdaniami, postępami, historią i odnośnikami z zestawów.
 * Wszystko w jednej transakcji – szybkie nawet dla setek fiszek.
 */
export async function deleteWordsBulk(db: FiszkiDB, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const uniqueIds = [...new Set(ids)];
  await db.transaction('rw', [db.words, db.sentences, db.progress, db.reviews, db.deckItems], async () => {
    const sentenceIds = (await db.sentences.where('wordId').anyOf(uniqueIds).primaryKeys()) as string[];
    const keys = [...uniqueIds.map(wordKey), ...sentenceIds.map(sentenceKey)];
    await db.progress.bulkDelete(keys);
    await db.reviews.where('cardKey').anyOf(keys).delete();
    await db.sentences.bulkDelete(sentenceIds);
    await db.deckItems.where('wordId').anyOf(uniqueIds).delete();
    await db.words.bulkDelete(uniqueIds);
  });
}

export async function deleteSentencesBulk(db: FiszkiDB, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const uniqueIds = [...new Set(ids)];
  await db.transaction('rw', [db.sentences, db.progress, db.reviews], async () => {
    const keys = uniqueIds.map(sentenceKey);
    await db.progress.bulkDelete(keys);
    await db.reviews.where('cardKey').anyOf(keys).delete();
    await db.sentences.bulkDelete(uniqueIds);
  });
}

/** Ustawia flagę `hidden` dla wskazanych słów w jednej transakcji. */
export async function setWordsHidden(db: FiszkiDB, ids: string[], hidden: boolean): Promise<number> {
  if (ids.length === 0) return 0;
  const uniqueIds = new Set(ids);
  const now = Date.now();
  return db.transaction('rw', db.words, async () => {
    const words = await db.words.bulkGet([...uniqueIds]);
    const toSave: Word[] = [];
    for (const w of words) {
      if (!w) continue;
      if (Boolean(w.hidden) === hidden) continue;
      toSave.push({ ...w, hidden, updatedAt: now });
    }
    if (toSave.length > 0) await db.words.bulkPut(toSave);
    return toSave.length;
  });
}

export type HideDirection = 'after' | 'before';

/**
 * Ogólna reguła ukrywania względem wybranego słowa granicznego (w kolejności dodania):
 *  - 'after': ukrywa wszystkie słowa PO wskazanym słowie (np. po „国”),
 *  - 'before': ukrywa wszystkie słowa PRZED wskazanym słowem.
 * Gdy `libraryId` jest podane, działa wyłącznie w tej bibliotece (nie rusza innych bibliotek).
 */
export async function applyHiddenCutoffRule(
  db: FiszkiDB,
  cutoffWordId: string,
  direction: HideDirection,
  resetOpposite = true,
  libraryId?: string,
): Promise<{ hiddenTotal: number; visibleTotal: number }> {
  return db.transaction('rw', db.words, async () => {
    let all = await db.words.orderBy('createdAt').toArray();
    if (libraryId) {
      all = all.filter((w) => wordLibraryId(w) === libraryId);
    }
    const idx = all.findIndex((w) => w.id === cutoffWordId);
    if (idx < 0) throw new ValidationError('Nie znaleziono wskazanego słowa granicznego.');

    const now = Date.now();
    const toSave: Word[] = [];
    let hiddenTotal = 0;
    let visibleTotal = 0;

    for (let i = 0; i < all.length; i++) {
      const w = all[i];
      const inHiddenZone = direction === 'after' ? i > idx : i < idx;
      let nextHidden = Boolean(w.hidden);
      if (inHiddenZone) {
        nextHidden = true;
      } else if (resetOpposite) {
        nextHidden = false;
      }
      if (nextHidden) hiddenTotal++;
      else visibleTotal++;

      if (Boolean(w.hidden) !== nextHidden) {
        toSave.push({ ...w, hidden: nextHidden, updatedAt: now });
      }
    }
    if (toSave.length > 0) await db.words.bulkPut(toSave);
    return { hiddenTotal, visibleTotal };
  });
}

/** Odkrywa kolejne N ukrytych słów (zaczynając od najwcześniej dodanych, opcjonalnie w jednej bibliotece). */
export async function unhideNextWords(db: FiszkiDB, count: number, libraryId?: string): Promise<number> {
  if (count <= 0) return 0;
  return db.transaction('rw', db.words, async () => {
    let all = await db.words.orderBy('createdAt').toArray();
    if (libraryId) {
      all = all.filter((w) => wordLibraryId(w) === libraryId);
    }
    const targets = all.filter((w) => w.hidden).slice(0, count);
    if (targets.length === 0) return 0;
    const now = Date.now();
    await db.words.bulkPut(targets.map((w) => ({ ...w, hidden: false, updatedAt: now })));
    return targets.length;
  });
}

export async function addSentence(
  db: FiszkiDB,
  wordId: string,
  input: SentenceInput,
  now = Date.now(),
): Promise<Sentence> {
  const hanzi = input.hanzi?.trim() ?? '';
  if (!hanzi) throw new ValidationError('Zdanie musi mieć tekst po chińsku.');
  const word = await db.words.get(wordId);
  if (!word) throw new ValidationError('Nie można dodać zdania: słowo nie istnieje.');
  const sentence: Sentence = {
    id: newId(),
    wordId,
    hanzi,
    pinyin: input.pinyin?.trim() ?? '',
    translationPl: input.translationPl?.trim() ?? '',
    notes: input.notes?.trim() ?? '',
    createdAt: now,
    updatedAt: now,
  };
  await db.sentences.add(sentence);
  return sentence;
}

export async function updateSentence(
  db: FiszkiDB,
  id: string,
  patch: Partial<SentenceInput> & { wordId?: string },
): Promise<Sentence> {
  const existing = await db.sentences.get(id);
  if (!existing) throw new ValidationError('Nie znaleziono zdania.');
  if (patch.wordId !== undefined && !(await db.words.get(patch.wordId))) {
    throw new ValidationError('Wskazane słowo nie istnieje.');
  }
  const updated: Sentence = {
    ...existing,
    wordId: patch.wordId ?? existing.wordId,
    hanzi: patch.hanzi !== undefined ? patch.hanzi.trim() : existing.hanzi,
    pinyin: patch.pinyin !== undefined ? patch.pinyin.trim() : existing.pinyin,
    translationPl: patch.translationPl !== undefined ? patch.translationPl.trim() : existing.translationPl,
    notes: patch.notes !== undefined ? patch.notes.trim() : existing.notes,
    updatedAt: Date.now(),
  };
  if (!updated.hanzi) throw new ValidationError('Zdanie musi mieć tekst po chińsku.');
  await db.sentences.put(updated);
  return updated;
}

export async function deleteSentence(db: FiszkiDB, id: string): Promise<void> {
  await db.transaction('rw', [db.sentences, db.progress, db.reviews], async () => {
    const key = sentenceKey(id);
    await db.progress.delete(key);
    await db.reviews.where('cardKey').equals(key).delete();
    await db.sentences.delete(id);
  });
}

/** Zdania danego słowa, posortowane wg kolejności dodania. */
export async function sentencesOfWord(db: FiszkiDB, wordId: string): Promise<Sentence[]> {
  return db.sentences.where('wordId').equals(wordId).sortBy('createdAt');
}

/** Słowo wraz ze zdaniami (np. do widoku szczegółów). */
export async function getWordWithSentences(
  db: FiszkiDB,
  wordId: string,
): Promise<{ word: Word; sentences: Sentence[] } | null> {
  const word = await db.words.get(wordId);
  if (!word) return null;
  return { word, sentences: await sentencesOfWord(db, wordId) };
}

/**
 * Potencjalne duplikaty: te same znaki (i ten sam pinyin, jeśli podano).
 * Nie blokujemy dodania – w chińskim to samo hanzi może mieć różne czytania (行 xíng / háng).
 */
export async function findPotentialDuplicates(db: FiszkiDB, hanzi: string, pinyin?: string): Promise<Word[]> {
  const same = await db.words.where('hanzi').equals(hanzi.trim()).toArray();
  if (!pinyin?.trim()) return same;
  const p = pinyin.trim().toLowerCase();
  return same.filter((w) => !w.pinyin || w.pinyin.toLowerCase() === p);
}

/** Czy w zdaniu brakuje danych do uzupełnienia? */
export function missingSentenceFields(s: Sentence): string[] {
  const missing: string[] = [];
  if (!s.pinyin) missing.push('pinyin');
  if (!s.translationPl) missing.push('tłumaczenie');
  return missing;
}

/** Czy w słowie brakuje danych do uzupełnienia? */
export function missingWordFields(w: Word): string[] {
  const missing: string[] = [];
  if (!w.pinyin) missing.push('pinyin');
  if (!w.meaningPl) missing.push('znaczenie');
  if (w.hskLevel === null) missing.push('HSK');
  if (w.topics.length === 0) missing.push('temat');
  return missing;
}
