import type { FiszkiDB } from './database';
import type { Deck, DeckItem, Library, Progress, Review, Sentence, Word } from '../model/types';
import { ensureDefaultLibraries } from './libraries';

/**
 * KOPIA ZAPASOWA (eksport i import JSON) + bezpieczne czyszczenie biblioteki.
 */

export interface BackupData {
  format: 'fiszki-chinski-backup';
  version: 1;
  exportedAt: string;
  words: Word[];
  sentences: Sentence[];
  progress: Progress[];
  reviews: Review[];
  decks: Deck[];
  deckItems: DeckItem[];
  libraries?: Library[];
  deletedWordIds?: string[];
  deletedSentenceIds?: string[];
}

const TOMBSTONES_KEY = 'fiszki-chinski:deleted-ids:v1';
const MAX_TOMBSTONES = 10000;

export function loadDeletedTombstones(): { wordIds: string[]; sentenceIds: string[] } {
  try {
    if (typeof localStorage === 'undefined') return { wordIds: [], sentenceIds: [] };
    const raw = localStorage.getItem(TOMBSTONES_KEY);
    if (!raw) return { wordIds: [], sentenceIds: [] };
    const parsed = JSON.parse(raw) as { wordIds?: unknown; sentenceIds?: unknown };
    return {
      wordIds: Array.isArray(parsed.wordIds) ? (parsed.wordIds.filter((x) => typeof x === 'string') as string[]) : [],
      sentenceIds: Array.isArray(parsed.sentenceIds) ? (parsed.sentenceIds.filter((x) => typeof x === 'string') as string[]) : [],
    };
  } catch {
    return { wordIds: [], sentenceIds: [] };
  }
}

export function recordDeletedTombstones(wordIds: string[], sentenceIds: string[]): void {
  if (wordIds.length === 0 && sentenceIds.length === 0) return;
  try {
    if (typeof localStorage === 'undefined') return;
    const cur = loadDeletedTombstones();
    const nextWords = [...new Set([...cur.wordIds, ...wordIds])].slice(-MAX_TOMBSTONES);
    const nextSentences = [...new Set([...cur.sentenceIds, ...sentenceIds])].slice(-MAX_TOMBSTONES);
    localStorage.setItem(TOMBSTONES_KEY, JSON.stringify({ wordIds: nextWords, sentenceIds: nextSentences }));
  } catch {
    // ignore storage errors
  }
}

export function clearDeletedTombstones(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(TOMBSTONES_KEY);
  } catch {
    // ignore
  }
}

export async function exportBackup(db: FiszkiDB): Promise<BackupData> {
  const [words, sentences, progress, reviews, decks, deckItems, libraries] = await Promise.all([
    db.words.toArray(),
    db.sentences.toArray(),
    db.progress.toArray(),
    db.reviews.toArray(),
    db.decks.toArray(),
    db.deckItems.toArray(),
    db.libraries.toArray(),
  ]);
  const tombstones = loadDeletedTombstones();
  return {
    format: 'fiszki-chinski-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    words,
    sentences,
    progress,
    reviews,
    decks,
    deckItems,
    libraries,
    ...(tombstones.wordIds.length > 0 ? { deletedWordIds: tombstones.wordIds } : {}),
    ...(tombstones.sentenceIds.length > 0 ? { deletedSentenceIds: tombstones.sentenceIds } : {}),
  };
}

export function validateBackup(raw: unknown): BackupData {
  if (!raw || typeof raw !== 'object') throw new Error('Plik nie jest poprawną kopią zapasową JSON.');
  const data = raw as Partial<BackupData>;
  if (data.format !== 'fiszki-chinski-backup' || data.version !== 1) {
    throw new Error('Nieznany format lub wersja kopii zapasowej.');
  }
  if (
    !Array.isArray(data.words) ||
    !Array.isArray(data.sentences) ||
    !Array.isArray(data.progress) ||
    !Array.isArray(data.reviews) ||
    !Array.isArray(data.decks) ||
    !Array.isArray(data.deckItems)
  ) {
    throw new Error('Kopia zapasowa jest niekompletna (brakuje jednej z tabel).');
  }
  return data as BackupData;
}

/**
 * Odtwarza kopię zapasową:
 *  - 'replace': zastępuje całą bibliotekę (wymaga wcześniejszego potwierdzenia użytkownika!),
 *  - 'merge': dopisuje brakujące rekordy, nie kasując istniejących.
 */
export async function restoreBackup(
  db: FiszkiDB,
  backup: BackupData,
  mode: 'replace' | 'merge',
): Promise<{ words: number; sentences: number; decks: number }> {
  await db.transaction('rw', [db.libraries, db.words, db.sentences, db.progress, db.reviews, db.decks, db.deckItems], async () => {
    if (backup.deletedWordIds?.length || backup.deletedSentenceIds?.length) {
      recordDeletedTombstones(backup.deletedWordIds ?? [], backup.deletedSentenceIds ?? []);
    }
    const libs = backup.libraries ?? [];
    if (mode === 'replace') {
      await Promise.all([
        db.libraries.clear(),
        db.words.clear(),
        db.sentences.clear(),
        db.progress.clear(),
        db.reviews.clear(),
        db.decks.clear(),
        db.deckItems.clear(),
      ]);
      if (libs.length > 0) await db.libraries.bulkPut(libs);
      await db.words.bulkPut(backup.words);
      await db.sentences.bulkPut(backup.sentences);
      await db.progress.bulkPut(backup.progress);
      await db.reviews.bulkPut(backup.reviews);
      await db.decks.bulkPut(backup.decks);
      await db.deckItems.bulkPut(backup.deckItems);
    } else {
      if (libs.length > 0) await db.libraries.bulkPut(libs);
      await db.words.bulkPut(backup.words);
      await db.sentences.bulkPut(backup.sentences);
      await db.progress.bulkPut(backup.progress);
      await db.decks.bulkPut(backup.decks);
      await db.deckItems.bulkPut(backup.deckItems);
      // reviews mają autoincrement id – przy scalaniu dopisujemy bez id, żeby nie nadpisywać
      await db.reviews.bulkAdd(backup.reviews.map(({ id: _ignored, ...rest }) => rest));
    }
  });
  await ensureDefaultLibraries(db);
  return { words: backup.words.length, sentences: backup.sentences.length, decks: backup.decks.length };
}

/** Usuwa wszystkie dane z biblioteki (zostawia domyślne biblioteki Prywatna i Anki). */
export async function clearAllData(db: FiszkiDB): Promise<void> {
  clearDeletedTombstones();
  await db.transaction('rw', [db.words, db.sentences, db.progress, db.reviews, db.decks, db.deckItems], async () => {
    await Promise.all([
      db.words.clear(),
      db.sentences.clear(),
      db.progress.clear(),
      db.reviews.clear(),
      db.decks.clear(),
      db.deckItems.clear(),
    ]);
  });
  await ensureDefaultLibraries(db);
}

export function downloadJson(data: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
