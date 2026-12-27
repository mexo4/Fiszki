import { parseCardKey, sentenceWordIds, type CardKey, type Sentence, type Word } from '../model/types';
import type { StudyCard } from './buildSession';

/**
 * ZAPISYWANIE AKTYWNEJ SESJI NAUKI (localStorage)
 * ----------------------------------------------
 * Dzięki temu po wyjściu z aplikacji, zamknięciu karty lub odświeżeniu strony
 * użytkownik może wrócić DOKŁADNIE do tej samej karty (np. 43 / 84, Runda 2)
 * bez utraty liczników „umiem” i „nie umiem” w sesji.
 */

const ACTIVE_SESSION_KEY = 'fiszki-chinski:active-session:v1';

export interface SavedStudySession {
  sessionId: string;
  round: number;
  index: number;
  initialKeys: CardKey[];
  queueKeys: CardKey[];
  masteredKeys: CardKey[];
  roundUnknownKeys: CardKey[];
  unknownOverallKeys: CardKey[];
  allAnswersCount: { known: number; unknown: number };
  roundBanner: string;
  shuffle: boolean;
  autoRelapse: boolean;
  updatedAt: number;
}

export function saveActiveSession(state: SavedStudySession): void {
  try {
    localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(state));
  } catch {
    // ignorujemy np. zablokowane localStorage w trybie prywatnym
  }
}

export function loadActiveSession(): SavedStudySession | null {
  try {
    const raw = localStorage.getItem(ACTIVE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedStudySession>;
    if (
      !parsed ||
      typeof parsed.sessionId !== 'string' ||
      !Array.isArray(parsed.queueKeys) ||
      parsed.queueKeys.length === 0 ||
      typeof parsed.index !== 'number'
    ) {
      return null;
    }
    return {
      sessionId: parsed.sessionId,
      round: typeof parsed.round === 'number' ? parsed.round : 1,
      index: Math.max(0, Math.min(parsed.queueKeys.length - 1, parsed.index)),
      initialKeys: Array.isArray(parsed.initialKeys) ? parsed.initialKeys : parsed.queueKeys,
      queueKeys: parsed.queueKeys,
      masteredKeys: Array.isArray(parsed.masteredKeys) ? parsed.masteredKeys : [],
      roundUnknownKeys: Array.isArray(parsed.roundUnknownKeys) ? parsed.roundUnknownKeys : [],
      unknownOverallKeys: Array.isArray(parsed.unknownOverallKeys) ? parsed.unknownOverallKeys : [],
      allAnswersCount: parsed.allAnswersCount ?? { known: 0, unknown: 0 },
      roundBanner: typeof parsed.roundBanner === 'string' ? parsed.roundBanner : '',
      shuffle: typeof parsed.shuffle === 'boolean' ? parsed.shuffle : true,
      autoRelapse: typeof parsed.autoRelapse === 'boolean' ? parsed.autoRelapse : true,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function clearActiveSession(): void {
  try {
    localStorage.removeItem(ACTIVE_SESSION_KEY);
  } catch {
    // ignore
  }
}

/** Odtwarza obiekty `StudyCard` z zapisanych kluczy (`w:<id>` / `s:<id>`), pomijając usunięte oraz ukryte fiszki. */
export function resolveCardsFromKeys(
  keys: CardKey[],
  words: Word[],
  sentences: Sentence[],
): StudyCard[] {
  const wordsById = new Map(words.map((w) => [w.id, w]));
  const hiddenWordIds = new Set(words.filter((w) => w.hidden).map((w) => w.id));
  const hiddenHanzis = new Set(words.filter((w) => w.hidden && w.hanzi.trim()).map((w) => w.hanzi.trim()));
  const sentencesById = new Map(sentences.map((s) => [s.id, s]));
  const cards: StudyCard[] = [];

  for (const key of keys) {
    const { kind, id } = parseCardKey(key);
    if (kind === 'word') {
      const w = wordsById.get(id);
      if (w && !w.hidden && !hiddenHanzis.has(w.hanzi.trim())) {
        cards.push({ cardKey: key, kind: 'word', wordId: w.id, word: w });
      }
    } else {
      const s = sentencesById.get(id);
      if (!s) continue;
      const linked = sentenceWordIds(s);
      if (hiddenWordIds.has(s.wordId) || linked.some((wid) => hiddenWordIds.has(wid))) continue;
      const w = wordsById.get(s.wordId) ?? linked.map((wid) => wordsById.get(wid)).find((x) => x && !x.hidden);
      if (w && !w.hidden && !hiddenHanzis.has(w.hanzi.trim())) {
        cards.push({ cardKey: key, kind: 'sentence', wordId: w.id, word: w, sentence: s });
      }
    }
  }
  return cards;
}
