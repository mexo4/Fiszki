import type { FiszkiDB } from './database';
import { PRIVATE_LIBRARY_ID, sentenceKey, sentenceWordIds, wordKey, wordLibraryId, type Sentence, type Word } from '../model/types';
import { cleanEnglishMeaning, countChineseChars, loadHskDict, lookupWordSync } from '../autofill/dict';
import { detectTopics } from '../autofill/topics';
import { stripDuplicatedPinyin } from '../model/search';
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
  const removedSet = new Set(uniqueIds);
  await db.transaction('rw', [db.words, db.sentences, db.progress, db.reviews, db.deckItems], async () => {
    const affected = await db.sentences.where('wordIds').anyOf(uniqueIds).toArray();
    const byPrimary = await db.sentences.where('wordId').anyOf(uniqueIds).toArray();
    const seen = new Map<string, Sentence>();
    for (const s of [...affected, ...byPrimary]) seen.set(s.id, s);

    const sentenceIdsToDelete: string[] = [];
    const sentencesToUpdate: Sentence[] = [];
    for (const s of seen.values()) {
      const remaining = sentenceWordIds(s).filter((wid) => !removedSet.has(wid));
      if (remaining.length === 0) {
        sentenceIdsToDelete.push(s.id);
      } else {
        sentencesToUpdate.push({ ...s, wordId: remaining[0], wordIds: remaining, updatedAt: Date.now() });
      }
    }

    const keys = [...uniqueIds.map(wordKey), ...sentenceIdsToDelete.map(sentenceKey)];
    await db.progress.bulkDelete(keys);
    await db.reviews.where('cardKey').anyOf(keys).delete();
    if (sentenceIdsToDelete.length > 0) await db.sentences.bulkDelete(sentenceIdsToDelete);
    if (sentencesToUpdate.length > 0) await db.sentences.bulkPut(sentencesToUpdate);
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
  input: SentenceInput & { extraWordIds?: string[] },
  now = Date.now(),
): Promise<Sentence> {
  const hanzi = input.hanzi?.trim() ?? '';
  if (!hanzi) throw new ValidationError('Zdanie musi mieć tekst po chińsku.');
  const word = await db.words.get(wordId);
  if (!word) throw new ValidationError('Nie można dodać zdania: słowo nie istnieje.');
  const allWordIds = [...new Set([wordId, ...(input.extraWordIds ?? [])])];
  const sentence: Sentence = {
    id: newId(),
    wordId,
    wordIds: allWordIds,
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
  patch: Partial<SentenceInput> & { wordId?: string; wordIds?: string[] },
): Promise<Sentence> {
  const existing = await db.sentences.get(id);
  if (!existing) throw new ValidationError('Nie znaleziono zdania.');
  if (patch.wordId !== undefined && !(await db.words.get(patch.wordId))) {
    throw new ValidationError('Wskazane słowo nie istnieje.');
  }
  const nextWordId = patch.wordId ?? existing.wordId;
  const nextWordIds = patch.wordIds
    ? [...new Set([nextWordId, ...patch.wordIds])]
    : [...new Set([nextWordId, ...sentenceWordIds(existing).filter((x) => x !== existing.wordId || nextWordId === existing.wordId)])];
  const updated: Sentence = {
    ...existing,
    wordId: nextWordId,
    wordIds: nextWordIds,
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

/** Zdania powiązane z danym słowem (również wielokrotne powiązania), posortowane wg kolejności dodania. */
export async function sentencesOfWord(db: FiszkiDB, wordId: string): Promise<Sentence[]> {
  const [byMulti, byPrimary] = await Promise.all([
    db.sentences.where('wordIds').equals(wordId).toArray(),
    db.sentences.where('wordId').equals(wordId).toArray(),
  ]);
  const map = new Map<string, Sentence>();
  for (const s of [...byMulti, ...byPrimary]) map.set(s.id, s);
  return [...map.values()].sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * Naprawia i łączy istniejącą bibliotekę (szczególnie po wcześniejszych importach):
 *  1) zamienia błędnie zaimportowane długie zdania-słowa (≥ 5 znaków chińskich, np. „她把我当作好朋友”)
 *     w pełnoprawne zdania połączone ze słowami (np. „当作”),
 *  2) uzupełnia brakujące/zdublowane znaczenia (np. „当作 → dàng zuò”) ze słownika offline HSK,
 *  3) łączy zdania z pasującymi słowami (z limitem `maxPerWord`, domyślnie 2 zdania na słowo).
 */
export async function autoLinkSentencesToWords(
  db: FiszkiDB,
  maxPerWord = 2,
): Promise<{ linkedPairs: number; updatedSentences: number; convertedToSentences: number; fixedMeanings: number }> {
  await loadHskDict().catch(() => {});
  return db.transaction('rw', [db.words, db.sentences, db.progress, db.reviews, db.deckItems], async () => {
    const [rawWords, rawSentences] = await Promise.all([
      db.words.orderBy('createdAt').toArray(),
      db.sentences.orderBy('createdAt').toArray(),
    ]);
    const now = Date.now();
    let convertedToSentences = 0;
    let fixedMeanings = 0;

    // Krok 1: sprawdź słowa o ≥ 5 znakach chińskich (bez własnych zdań), które pasują do istniejących krótszych słów.
    const shortWords = rawWords.filter((w) => countChineseChars(w.hanzi) > 0 && countChineseChars(w.hanzi) <= 4);
    const shortSorted = [...shortWords].sort((a, b) => b.hanzi.length - a.hanzi.length);
    const wordIdsHavingChildren = new Set<string>();
    for (const s of rawSentences) for (const wid of sentenceWordIds(s)) wordIdsHavingChildren.add(wid);

    const existingSentHanzi = new Set(rawSentences.map((s) => s.hanzi.trim()));
    const wordsToDelete: string[] = [];
    const newSentences: Sentence[] = [];
    const remainingWords: Word[] = [];

    for (const w of rawWords) {
      const zhLen = countChineseChars(w.hanzi);
      const canConvert = zhLen >= 5 && !wordIdsHavingChildren.has(w.id);
      const matchingParents = canConvert ? shortSorted.filter((sw) => w.hanzi.includes(sw.hanzi)) : [];
      if (canConvert && matchingParents.length > 0) {
        wordsToDelete.push(w.id);
        if (!existingSentHanzi.has(w.hanzi.trim())) {
          existingSentHanzi.add(w.hanzi.trim());
          newSentences.push({
            id: newId(),
            wordId: matchingParents[0].id,
            wordIds: [matchingParents[0].id],
            hanzi: w.hanzi,
            pinyin: w.pinyin,
            translationPl: w.meaningPl,
            notes: w.notes,
            createdAt: w.createdAt,
            updatedAt: now,
          });
        }
        convertedToSentences++;
      } else {
        remainingWords.push(w);
      }
    }

    if (wordsToDelete.length > 0) {
      const keys = wordsToDelete.map(wordKey);
      await db.progress.bulkDelete(keys);
      await db.reviews.where('cardKey').anyOf(keys).delete();
      await db.deckItems.where('wordId').anyOf(wordsToDelete).delete();
      await db.words.bulkDelete(wordsToDelete);
    }
    if (newSentences.length > 0) {
      await db.sentences.bulkAdd(newSentences);
    }

    // Krok 2: napraw puste, „pinyinowe” (当作 → dàng zuò) oraz prefiksowe (爱 → ài - to love) znaczenia.
    const wordsToUpdate: Word[] = [];
    for (const w of remainingWords) {
      let nextMeaning = stripDuplicatedPinyin(w.pinyin, w.meaningPl);
      let nextHsk = w.hskLevel;
      let nextTopics = w.topics;
      let changed = nextMeaning !== w.meaningPl;

      if (!nextMeaning) {
        const hit = lookupWordSync(w.hanzi);
        if (hit.meaningsEn.length > 0) {
          const filledMeaning = hit.meaningsEn.slice(0, 2).map(cleanEnglishMeaning).filter(Boolean).join('; ');
          if (filledMeaning) {
            nextMeaning = filledMeaning;
            nextHsk = nextHsk ?? hit.hskLevel;
            nextTopics = nextTopics.length > 0 ? nextTopics : detectTopics(w.hanzi, hit.meaningsEn.slice(0, 2));
            changed = true;
          }
        }
      }

      if (changed) {
        wordsToUpdate.push({
          ...w,
          meaningPl: nextMeaning,
          hskLevel: nextHsk,
          topics: nextTopics,
          updatedAt: now,
        });
        fixedMeanings++;
      }
    }
    if (wordsToUpdate.length > 0) await db.words.bulkPut(wordsToUpdate);

    // Krok 3: połącz zdania z pasującymi słowami (limit maxPerWord = 2 na słowo!).
    const allSentences = [...rawSentences, ...newSentences];
    const countPerWord = new Map<string, number>();
    for (const s of allSentences) {
      for (const wid of sentenceWordIds(s)) {
        countPerWord.set(wid, (countPerWord.get(wid) ?? 0) + 1);
      }
    }

    const sortedWords = [...remainingWords].sort((a, b) => b.hanzi.length - a.hanzi.length);
    const toSave: Sentence[] = [];
    let linkedPairs = 0;

    for (const s of allSentences) {
      const currentIds = new Set(sentenceWordIds(s));
      let changed = false;
      const matching = sortedWords
        .filter((w) => !currentIds.has(w.id) && w.hanzi.length > 0 && s.hanzi.includes(w.hanzi))
        .sort((a, b) => (countPerWord.get(a.id) ?? 0) - (countPerWord.get(b.id) ?? 0));

      for (const w of matching) {
        const curCount = countPerWord.get(w.id) ?? 0;
        if (curCount >= maxPerWord) continue;
        currentIds.add(w.id);
        countPerWord.set(w.id, curCount + 1);
        linkedPairs++;
        changed = true;
      }

      if (changed) {
        toSave.push({ ...s, wordIds: [...currentIds], updatedAt: now });
      }
    }

    if (toSave.length > 0) await db.sentences.bulkPut(toSave);
    return { linkedPairs, updatedSentences: toSave.length, convertedToSentences, fixedMeanings };
  });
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

/** Ciche automatyczne czyszczenie zdublowanego pinyinu w istniejących fiszkach przy starcie aplikacji. */
export async function silentCleanWordMeanings(db: FiszkiDB): Promise<number> {
  await loadHskDict().catch(() => {});
  return db.transaction('rw', [db.words, db.sentences], async () => {
    const [words, sentences] = await Promise.all([db.words.toArray(), db.sentences.toArray()]);
    const now = Date.now();
    const wordsToSave: Word[] = [];
    for (const w of words) {
      let cleaned = stripDuplicatedPinyin(w.pinyin, w.meaningPl);
      let nextHsk = w.hskLevel;
      let nextTopics = w.topics;
      if (!cleaned) {
        const hit = lookupWordSync(w.hanzi);
        if (hit.meaningsEn.length > 0) {
          cleaned = hit.meaningsEn.slice(0, 2).map(cleanEnglishMeaning).filter(Boolean).join('; ');
          nextHsk = nextHsk ?? hit.hskLevel;
          nextTopics = nextTopics.length > 0 ? nextTopics : detectTopics(w.hanzi, hit.meaningsEn.slice(0, 2));
        }
      }
      if (cleaned && cleaned !== w.meaningPl) {
        wordsToSave.push({ ...w, meaningPl: cleaned, hskLevel: nextHsk, topics: nextTopics, updatedAt: now });
      }
    }
    const sentsToSave: Sentence[] = [];
    for (const s of sentences) {
      const cleaned = stripDuplicatedPinyin(s.pinyin, s.translationPl);
      if (cleaned && cleaned !== s.translationPl) {
        sentsToSave.push({ ...s, translationPl: cleaned, updatedAt: now });
      }
    }
    if (wordsToSave.length > 0) await db.words.bulkPut(wordsToSave);
    if (sentsToSave.length > 0) await db.sentences.bulkPut(sentsToSave);
    return wordsToSave.length + sentsToSave.length;
  });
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
