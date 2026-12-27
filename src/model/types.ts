/**
 * MODEL DANYCH
 * ------------
 * Ten plik opisuje KSZTAŁT danych w aplikacji. Nie zawiera logiki ani dostępu do bazy.
 * TypeScript sprawdza w czasie kompilacji, że wszędzie używamy tych pól poprawnie
 * (np. że każde zdanie ma `wordId`).
 */

/** Rodzaj fiszki. Słowo i zdanie to dwa osobne typy kart. */
export type CardKind = 'word' | 'sentence';

export const PRIVATE_LIBRARY_ID = 'private';
export const ANKI_LIBRARY_ID = 'anki';

/** Biblioteka (główny zbiór słów, np. Prywatna, Anki lub własna). */
export interface Library {
  id: string;
  name: string;
  description: string;
  isBuiltin?: boolean;
  createdAt: number;
}

/** Słowo – podstawowa jednostka nauki. */
export interface Word {
  id: string;
  hanzi: string; // chińskie znaki, np. "学"
  pinyin: string; // z tonami, np. "xué"
  meaningPl: string; // główne znaczenie po polsku
  extraMeanings: string; // dodatkowe znaczenia (może być pusty)
  hskLevel: number | null; // 1–9; null = poziom NIEZNANY (nie zgadujemy!)
  topics: string[]; // np. ["szkoła"]; pusta tablica = temat nieuzupełniony
  notes: string;
  libraryId?: string; // do której biblioteki należy (domyślnie 'private')
  hidden?: boolean; // true = ukryte (pomijane w nauce i domyślnym widoku biblioteki)
  createdAt: number; // znacznik czasu (ms) – służy też do grupowania „wg kolejności dodania”
  updatedAt: number;
}

export function wordLibraryId(word: Pick<Word, 'libraryId'>): string {
  return word.libraryId || PRIVATE_LIBRARY_ID;
}

/**
 * Zdanie – osobna fiszka powiązana z jednym lub wieloma słowami (`wordId` + `wordIds`).
 * Nie kopiujemy tu danych słowa: gdy potrzebujemy słów, odczytujemy je po ich identyfikatorach.
 */
export interface Sentence {
  id: string;
  wordId: string; // główne słowo, do którego przypisane jest zdanie
  wordIds?: string[]; // wszystkie powiązane słowa (zawsze zawiera `wordId`)
  hanzi: string;
  pinyin: string; // może być pusty – do uzupełnienia później
  translationPl: string; // może być pusty – do uzupełnienia później
  notes: string;
  createdAt: number;
  updatedAt: number;
}

/** Zwraca unikalną listę wszystkich ID słów powiązanych ze zdaniem. */
export function sentenceWordIds(sentence: Pick<Sentence, 'wordId' | 'wordIds'>): string[] {
  const raw = sentence.wordIds && sentence.wordIds.length > 0 ? sentence.wordIds : [sentence.wordId];
  const unique = [...new Set(raw.filter(Boolean))];
  if (sentence.wordId && !unique.includes(sentence.wordId)) unique.unshift(sentence.wordId);
  return unique;
}

/**
 * Klucz karty używany w postępach i historii: "w:<id>" dla słowa, "s:<id>" dla zdania.
 * Dzięki prefiksowi słowo i zdanie NIGDY nie dzielą rekordu postępu.
 */
export type CardKey = `w:${string}` | `s:${string}`;

/** Postęp jednej fiszki. Każde słowo i każde zdanie ma swój własny rekord. */
export interface Progress {
  cardKey: CardKey;
  kind: CardKind;
  knownCount: number; // ile razy oceniono „umiem”
  unknownCount: number; // ile razy oceniono „nie umiem”
  streak: number; // ile razy POD RZĄD ostatnio „umiem” (zeruje się po „nie umiem”)
  lastReviewedAt: number | null;
  difficult: boolean; // ręczne oznaczenie „trudna”
}

/** Wynik samodzielnej oceny w trakcie nauki. */
export type ReviewResult = 'known' | 'unknown';

/** Pojedynczy wpis historii nauki (jedna ocena jednej fiszki). */
export interface Review {
  id?: number; // nadawany automatycznie przez bazę
  cardKey: CardKey;
  result: ReviewResult;
  at: number;
  sessionId: string;
}

/** Skąd pochodzi zestaw – ręczny albo utworzony z propozycji automatycznego grupowania. */
export type DeckOrigin = 'manual' | 'auto-order' | 'auto-topic' | 'auto-hsk';

/** Zestaw (talia) – nazwana grupa słów. Sam zestaw NIE zawiera kopii fiszek. */
export interface Deck {
  id: string;
  name: string;
  description: string;
  origin: DeckOrigin;
  createdAt: number;
}

/** Przynależność słowa do zestawu (tabela łącząca „wiele do wielu”). */
export interface DeckItem {
  deckId: string;
  wordId: string;
  addedAt: number;
}

/** Stan opanowania – wyliczany z postępu (patrz model/mastery.ts), nie zapisywany. */
export type Mastery = 'new' | 'struggling' | 'learning' | 'mastered';

/** Funkcje pomocnicze do tworzenia i rozkładania kluczy kart. */
export function wordKey(id: string): CardKey {
  return `w:${id}`;
}

export function sentenceKey(id: string): CardKey {
  return `s:${id}`;
}

export function parseCardKey(key: CardKey): { kind: CardKind; id: string } {
  return key.startsWith('w:')
    ? { kind: 'word', id: key.slice(2) }
    : { kind: 'sentence', id: key.slice(2) };
}
