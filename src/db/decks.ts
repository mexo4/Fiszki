import type { FiszkiDB } from './database';
import type { Deck, DeckOrigin } from '../model/types';
import { newId } from '../model/id';
import { ValidationError } from './library';

/**
 * ZESTAWY – zestaw przechowuje tylko ODNOŚNIKI do słów (tabela deckItems).
 * Dlatego to samo słowo może być w wielu zestawach bez kopiowania,
 * a usunięcie zestawu nie usuwa żadnych fiszek z biblioteki.
 */

export async function createDeck(
  db: FiszkiDB,
  name: string,
  description = '',
  origin: DeckOrigin = 'manual',
): Promise<Deck> {
  const trimmed = name.trim();
  if (!trimmed) throw new ValidationError('Zestaw musi mieć nazwę.');
  const deck: Deck = { id: newId(), name: trimmed, description: description.trim(), origin, createdAt: Date.now() };
  await db.decks.add(deck);
  return deck;
}

export async function renameDeck(db: FiszkiDB, deckId: string, name: string, description?: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) throw new ValidationError('Zestaw musi mieć nazwę.');
  const changes: Partial<Deck> = { name: trimmed };
  if (description !== undefined) changes.description = description.trim();
  const count = await db.decks.update(deckId, changes);
  if (count === 0) throw new ValidationError('Nie znaleziono zestawu.');
}

/** Usuwa zestaw i jego odnośniki. Słowa i zdania zostają w bibliotece. */
export async function deleteDeck(db: FiszkiDB, deckId: string): Promise<void> {
  await db.transaction('rw', [db.decks, db.deckItems], async () => {
    await db.deckItems.where('deckId').equals(deckId).delete();
    await db.decks.delete(deckId);
  });
}

/**
 * Dodaje słowa do zestawu. Bezpieczne przy powtórzeniach: klucz [deckId+wordId]
 * jest unikalny, więc ponowne dodanie tego samego słowa niczego nie duplikuje.
 * Zwraca liczbę słów, które były NOWE w tym zestawie.
 */
export async function addWordsToDeck(db: FiszkiDB, deckId: string, wordIds: string[]): Promise<number> {
  return db.transaction('rw', [db.decks, db.words, db.deckItems], async () => {
    if (!(await db.decks.get(deckId))) throw new ValidationError('Nie znaleziono zestawu.');
    const unique = [...new Set(wordIds)];
    const existingWords = await db.words.bulkGet(unique);
    const validIds = unique.filter((_, i) => existingWords[i] !== undefined);
    const already = await db.deckItems.bulkGet(validIds.map((wid) => [deckId, wid] as [string, string]));
    const toAdd = validIds.filter((_, i) => already[i] === undefined);
    const now = Date.now();
    await db.deckItems.bulkAdd(toAdd.map((wordId) => ({ deckId, wordId, addedAt: now })));
    return toAdd.length;
  });
}

/** Usuwa słowo tylko z zestawu – w bibliotece zostaje nienaruszone. */
export async function removeWordFromDeck(db: FiszkiDB, deckId: string, wordId: string): Promise<void> {
  await db.deckItems.delete([deckId, wordId]);
}

export async function wordIdsInDeck(db: FiszkiDB, deckId: string): Promise<string[]> {
  const items = await db.deckItems.where('deckId').equals(deckId).toArray();
  return items.map((i) => i.wordId);
}

export async function decksOfWord(db: FiszkiDB, wordId: string): Promise<Deck[]> {
  const items = await db.deckItems.where('wordId').equals(wordId).toArray();
  const decks = await db.decks.bulkGet(items.map((i) => i.deckId));
  return decks.filter((d): d is Deck => d !== undefined);
}
