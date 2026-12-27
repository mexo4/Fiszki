import Dexie, { type EntityTable, type Table } from 'dexie';
import {
  ANKI_LIBRARY_ID,
  PRIVATE_LIBRARY_ID,
  type Deck,
  type DeckItem,
  type Library,
  type Progress,
  type Review,
  type Sentence,
  type Word,
} from '../model/types';

export const BUILTIN_LIBRARIES: Library[] = [
  {
    id: PRIVATE_LIBRARY_ID,
    name: 'Prywatna',
    description: 'Twoje własne słowa',
    isBuiltin: true,
    createdAt: 1,
  },
  {
    id: ANKI_LIBRARY_ID,
    name: 'Anki',
    description: 'Fiszki zaimportowane z Anki',
    isBuiltin: true,
    createdAt: 2,
  },
];

/**
 * BAZA DANYCH (IndexedDB przez bibliotekę Dexie)
 * ----------------------------------------------
 * Wersja 2 dodaje tabelę `libraries` (Prywatna, Anki, własne) oraz pole `libraryId` w `words`.
 */
export class FiszkiDB extends Dexie {
  libraries!: EntityTable<Library, 'id'>;
  words!: EntityTable<Word, 'id'>;
  sentences!: EntityTable<Sentence, 'id'>;
  progress!: EntityTable<Progress, 'cardKey'>;
  reviews!: EntityTable<Review, 'id'>;
  decks!: EntityTable<Deck, 'id'>;
  deckItems!: Table<DeckItem, [string, string]>;

  constructor(name = 'fiszki-chinski') {
    super(name);
    this.version(1).stores({
      words: 'id, hanzi, pinyin, createdAt, hskLevel, *topics',
      sentences: 'id, wordId, createdAt',
      progress: 'cardKey, kind, lastReviewedAt',
      reviews: '++id, cardKey, at, sessionId',
      decks: 'id, name, createdAt',
      deckItems: '[deckId+wordId], deckId, wordId',
    });

    this.version(2)
      .stores({
        libraries: 'id, name, createdAt',
        words: 'id, hanzi, pinyin, libraryId, createdAt, hskLevel, *topics',
        sentences: 'id, wordId, createdAt',
        progress: 'cardKey, kind, lastReviewedAt',
        reviews: '++id, cardKey, at, sessionId',
        decks: 'id, name, createdAt',
        deckItems: '[deckId+wordId], deckId, wordId',
      })
      .upgrade(async (tx) => {
        const libsTable = tx.table<Library, string>('libraries');
        for (const lib of BUILTIN_LIBRARIES) {
          if (!(await libsTable.get(lib.id))) {
            await libsTable.put(lib);
          }
        }
        await tx
          .table<Word, string>('words')
          .toCollection()
          .modify((w) => {
            if (!w.libraryId) w.libraryId = PRIVATE_LIBRARY_ID;
          });
      });

    this.version(3)
      .stores({
        libraries: 'id, name, createdAt',
        words: 'id, hanzi, pinyin, libraryId, createdAt, hskLevel, *topics',
        sentences: 'id, wordId, *wordIds, createdAt',
        progress: 'cardKey, kind, lastReviewedAt',
        reviews: '++id, cardKey, at, sessionId',
        decks: 'id, name, createdAt',
        deckItems: '[deckId+wordId], deckId, wordId',
      })
      .upgrade(async (tx) => {
        await tx
          .table<Sentence, string>('sentences')
          .toCollection()
          .modify((s) => {
            if (!Array.isArray(s.wordIds) || s.wordIds.length === 0) {
              s.wordIds = [s.wordId];
            }
          });
      });

    // Dla zupełnie nowej bazy: automatycznie wpisz domyślne biblioteki przy pierwszym otwarciu.
    this.on('populate', (tx) => {
      void tx.table<Library, string>('libraries').bulkPut(BUILTIN_LIBRARIES);
    });
  }
}

/** Jedna wspólna instancja bazy używana przez interfejs aplikacji. */
export const db = new FiszkiDB();
