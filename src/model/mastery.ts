import type { CardKey, CardKind, Mastery, Progress, ReviewResult } from './types';
import { parseCardKey } from './types';

/**
 * REGUŁY POSTĘPU – czyste funkcje (bez bazy danych), więc łatwo je testować.
 *
 * Prosty, zrozumiały mechanizm zamiast algorytmu powtórek rozłożonych w czasie:
 *  - nowa         → jeszcze nigdy nie oceniana
 *  - do powtórki  → ostatnia ocena „nie umiem”
 *  - w trakcie    → 1–2 razy pod rząd „umiem”
 *  - opanowana    → co najmniej MASTERED_STREAK razy pod rząd „umiem”
 * Jedna odpowiedź nigdy nie wystarcza do „opanowanej”.
 */
export const MASTERED_STREAK = 3;

/** Pusty postęp – używany, gdy fiszka nie była jeszcze ćwiczona. */
export function emptyProgress(cardKey: CardKey): Progress {
  const kind: CardKind = parseCardKey(cardKey).kind;
  return {
    cardKey,
    kind,
    knownCount: 0,
    unknownCount: 0,
    streak: 0,
    lastReviewedAt: null,
    difficult: false,
  };
}

/** Liczba prób jest wyliczana – dzięki temu nie może się „rozjechać” z licznikami. */
export function attempts(p: Progress): number {
  return p.knownCount + p.unknownCount;
}

/** Skuteczność 0–1 albo null, gdy nie było prób. */
export function accuracy(p: Progress): number | null {
  const n = attempts(p);
  return n === 0 ? null : p.knownCount / n;
}

export function masteryOf(p: Progress | undefined): Mastery {
  if (!p || attempts(p) === 0) return 'new';
  if (p.streak === 0) return 'struggling';
  if (p.streak < MASTERED_STREAK) return 'learning';
  return 'mastered';
}

/**
 * Zwraca NOWY obiekt postępu po ocenie (nie modyfikuje starego).
 * Funkcja dotyczy jednej karty – nie ma tu żadnego „przenoszenia” oceny na słowo/zdania.
 */
export function applyAnswer(p: Progress, result: ReviewResult, at: number): Progress {
  return {
    ...p,
    knownCount: p.knownCount + (result === 'known' ? 1 : 0),
    unknownCount: p.unknownCount + (result === 'unknown' ? 1 : 0),
    streak: result === 'known' ? p.streak + 1 : 0,
    lastReviewedAt: at,
  };
}

export const MASTERY_LABELS: Record<Mastery, string> = {
  new: 'nowa',
  struggling: 'do powtórki',
  learning: 'w trakcie',
  mastered: 'opanowana',
};
