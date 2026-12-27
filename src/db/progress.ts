import type { FiszkiDB } from './database';
import type { CardKey, Progress, ReviewResult } from '../model/types';
import { applyAnswer, emptyProgress } from '../model/mastery';

/**
 * POSTĘPY – zapis ocen. Każda karta (słowo LUB zdanie) ma osobny rekord
 * identyfikowany kluczem "w:<id>" / "s:<id>". Funkcje dotykają wyłącznie
 * wskazanej karty – nie ma tu żadnego wpływu oceny słowa na zdania ani odwrotnie.
 */

export async function getProgress(db: FiszkiDB, cardKey: CardKey): Promise<Progress> {
  return (await db.progress.get(cardKey)) ?? emptyProgress(cardKey);
}

/** Zapisuje ocenę: aktualizuje postęp karty i dopisuje wpis do historii (w jednej transakcji). */
export async function recordAnswer(
  db: FiszkiDB,
  cardKey: CardKey,
  result: ReviewResult,
  sessionId: string,
  at = Date.now(),
): Promise<Progress> {
  return db.transaction('rw', [db.progress, db.reviews], async () => {
    const current = await getProgress(db, cardKey);
    const next = applyAnswer(current, result, at);
    await db.progress.put(next);
    await db.reviews.add({ cardKey, result, at, sessionId });
    return next;
  });
}

/** Oznacza lub odznacza fiszkę jako trudną. Nie zmienia liczników ocen. */
export async function setDifficult(db: FiszkiDB, cardKey: CardKey, difficult: boolean): Promise<void> {
  await db.transaction('rw', db.progress, async () => {
    const current = await getProgress(db, cardKey);
    await db.progress.put({ ...current, difficult });
  });
}

/** Wszystkie postępy jako mapa cardKey → Progress (wygodne w widokach i statystykach). */
export async function progressMap(db: FiszkiDB): Promise<Map<CardKey, Progress>> {
  const all = await db.progress.toArray();
  return new Map(all.map((p) => [p.cardKey, p]));
}
