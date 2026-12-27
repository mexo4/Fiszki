import Dexie, { type EntityTable, type Table } from 'dexie';
import type { Deck, DeckItem, Progress, Review, Sentence, Word } from '../model/types';

/**
 * BAZA DANYCH (IndexedDB przez bibliotekę Dexie)
 * ----------------------------------------------
 * IndexedDB to baza wbudowana w przeglądarkę. Dane zostają po odświeżeniu strony
 * i po ponownym uruchomieniu przeglądarki/komputera.
 *
 * W `stores()` wypisujemy, po jakich polach chcemy szybko wyszukiwać (indeksy).
 * Pierwsze pole to klucz główny. Pozostałe pola obiektów też są zapisywane –
 * po prostu nie są indeksowane.
 *   '*topics'        – indeks „wielowartościowy” (każdy temat z tablicy osobno)
 *   '[deckId+wordId]' – klucz złożony: para (zestaw, słowo) jest unikalna,
 *                      więc to samo słowo nie trafi dwa razy do jednego zestawu
 *   '++id'           – liczba nadawana automatycznie
 */
export class FiszkiDB extends Dexie {
  words!: EntityTable<Word, 'id'>;
  sentences!: EntityTable<Sentence, 'id'>;
  progress!: EntityTable<Progress, 'cardKey'>;
  reviews!: EntityTable<Review, 'id'>;
  decks!: EntityTable<Deck, 'id'>;
  deckItems!: Table<DeckItem, [string, string]>;

  constructor(name = 'fiszki-chinski') {
    super(name);
    // Wersja 1 schematu. Gdy kiedyś zmienimy strukturę, dodamy `this.version(2)...`
    // z migracją – Dexie przeprowadzi ją automatycznie u użytkownika.
    this.version(1).stores({
      words: 'id, hanzi, pinyin, createdAt, hskLevel, *topics',
      sentences: 'id, wordId, createdAt',
      progress: 'cardKey, kind, lastReviewedAt',
      reviews: '++id, cardKey, at, sessionId',
      decks: 'id, name, createdAt',
      deckItems: '[deckId+wordId], deckId, wordId',
    });
  }
}

/** Jedna wspólna instancja bazy używana przez interfejs aplikacji. */
export const db = new FiszkiDB();
