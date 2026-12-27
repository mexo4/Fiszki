import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FiszkiDB } from './database';
import { createLibrary, deleteLibrary, ensureDefaultLibraries, moveWordsToLibrary, renameLibrary } from './libraries';
import { addWord, applyHiddenCutoffRule, ValidationError } from './library';
import { ANKI_LIBRARY_ID, PRIVATE_LIBRARY_ID, wordLibraryId } from '../model/types';
import { freshDb } from '../test/helpers';

let db: FiszkiDB;
beforeEach(() => { db = freshDb(); });
afterEach(async () => { await db.delete(); });

describe('wiele bibliotek (Prywatna, Anki, własne)', () => {
  it('tworzy domyślne biblioteki Prywatna i Anki oraz pozwala dodawać własne', async () => {
    const libs = await ensureDefaultLibraries(db);
    expect(libs.map((l) => l.id)).toEqual([PRIVATE_LIBRARY_ID, ANKI_LIBRARY_ID]);

    const custom = await createLibrary(db, 'Podręcznik');
    await renameLibrary(db, custom.id, 'HSK 2');
    expect((await db.libraries.get(custom.id))?.name).toBe('HSK 2');

    // Duplikat nazwy jest odrzucany
    await expect(createLibrary(db, 'anki')).rejects.toBeInstanceOf(ValidationError);
  });

  it('przenosi słowa między bibliotekami i nie pozwala usunąć wbudowanych', async () => {
    await ensureDefaultLibraries(db);
    const custom = await createLibrary(db, 'Własna 2');
    const w = await addWord(db, { hanzi: '学', libraryId: custom.id });
    expect(wordLibraryId(w)).toBe(custom.id);

    await moveWordsToLibrary(db, [w.id], ANKI_LIBRARY_ID);
    expect(wordLibraryId((await db.words.get(w.id))!)).toBe(ANKI_LIBRARY_ID);

    await expect(deleteLibrary(db, PRIVATE_LIBRARY_ID)).rejects.toBeInstanceOf(ValidationError);

    // Usunięcie własnej biblioteki z przeniesieniem do Prywatnej
    const w2 = await addWord(db, { hanzi: '吃', libraryId: custom.id });
    await deleteLibrary(db, custom.id, PRIVATE_LIBRARY_ID);
    expect(wordLibraryId((await db.words.get(w2.id))!)).toBe(PRIVATE_LIBRARY_ID);
  });

  it('reguła ukrywania po słowie w bibliotece Anki nie ukrywa słów w Prywatnej', async () => {
    await ensureDefaultLibraries(db);
    const p1 = await addWord(db, { hanzi: '朋友', libraryId: PRIVATE_LIBRARY_ID }, 10);
    const a1 = await addWord(db, { hanzi: '国', libraryId: ANKI_LIBRARY_ID }, 2);
    const a2 = await addWord(db, { hanzi: '上', libraryId: ANKI_LIBRARY_ID }, 3);

    await applyHiddenCutoffRule(db, a1.id, 'after', true, ANKI_LIBRARY_ID);

    expect((await db.words.get(a1.id))?.hidden).toBeFalsy();
    expect((await db.words.get(a2.id))?.hidden).toBe(true);
    expect((await db.words.get(p1.id))?.hidden).toBeFalsy(); // Prywatna nietknięta!
  });
});
