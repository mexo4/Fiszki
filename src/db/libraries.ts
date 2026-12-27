import { BUILTIN_LIBRARIES, type FiszkiDB } from './database';
import { PRIVATE_LIBRARY_ID, type Library, type Word } from '../model/types';
import { newId } from '../model/id';
import { ValidationError, deleteWordsBulk } from './library';

/**
 * BIBLIOTEKI – główne zbiory fiszek (np. Prywatna, Anki oraz własne).
 */

/** Odczyt bibliotek bezpieczny wewnątrz `useLiveQuery` (bez zapisu do bazy!). */
export async function listLibraries(db: FiszkiDB): Promise<Library[]> {
  const rows = await db.libraries.orderBy('createdAt').toArray();
  return rows.length > 0 ? rows : BUILTIN_LIBRARIES;
}

export async function ensureDefaultLibraries(db: FiszkiDB): Promise<Library[]> {
  const existing = await db.libraries.toArray();
  const byId = new Map(existing.map((l) => [l.id, l]));
  const toCreate = BUILTIN_LIBRARIES.filter((b) => !byId.has(b.id));
  if (toCreate.length > 0) {
    await db.libraries.bulkPut(toCreate);
  }
  return db.libraries.orderBy('createdAt').toArray();
}

export async function createLibrary(db: FiszkiDB, name: string, description = ''): Promise<Library> {
  const clean = name.trim();
  if (!clean) throw new ValidationError('Biblioteka musi mieć nazwę.');
  await ensureDefaultLibraries(db);
  const existing = await db.libraries.toArray();
  if (existing.some((l) => l.name.toLowerCase() === clean.toLowerCase())) {
    throw new ValidationError(`Biblioteka o nazwie „${clean}” już istnieje.`);
  }
  const lib: Library = {
    id: newId(),
    name: clean,
    description: description.trim(),
    createdAt: Date.now(),
  };
  await db.libraries.add(lib);
  return lib;
}

export async function renameLibrary(db: FiszkiDB, id: string, name: string): Promise<void> {
  const clean = name.trim();
  if (!clean) throw new ValidationError('Biblioteka musi mieć nazwę.');
  const updated = await db.libraries.update(id, { name: clean });
  if (updated === 0) throw new ValidationError('Nie znaleziono biblioteki.');
}

/** Przenosi wybrane słowa do wskazanej biblioteki (bez zmiany ich zdań ani postępów). */
export async function moveWordsToLibrary(db: FiszkiDB, wordIds: string[], targetLibraryId: string): Promise<number> {
  if (wordIds.length === 0) return 0;
  await ensureDefaultLibraries(db);
  if (!(await db.libraries.get(targetLibraryId))) {
    throw new ValidationError('Docelowa biblioteka nie istnieje.');
  }
  const unique = [...new Set(wordIds)];
  const now = Date.now();
  return db.transaction('rw', db.words, async () => {
    const words = await db.words.bulkGet(unique);
    const toUpdate = words
      .filter((w): w is Word => w !== undefined && (w.libraryId || PRIVATE_LIBRARY_ID) !== targetLibraryId)
      .map((w) => ({ ...w, libraryId: targetLibraryId, updatedAt: now }));
    if (toUpdate.length > 0) await db.words.bulkPut(toUpdate);
    return toUpdate.length;
  });
}

/**
 * Usuwa własną bibliotekę. Jeśli podano `moveToLibraryId`, przenosi jej słowa
 * do tamtej biblioteki; w przeciwnym razie usuwa jej słowa razem ze zdaniami.
 */
export async function deleteLibrary(db: FiszkiDB, id: string, moveToLibraryId?: string): Promise<void> {
  const lib = await db.libraries.get(id);
  if (!lib) return;
  if (lib.isBuiltin) {
    throw new ValidationError('Wbudowanych bibliotek (Prywatna, Anki) nie można usunąć.');
  }
  const wordIds = (await db.words.where('libraryId').equals(id).primaryKeys()) as string[];
  if (moveToLibraryId) {
    await moveWordsToLibrary(db, wordIds, moveToLibraryId);
  } else {
    await deleteWordsBulk(db, wordIds);
  }
  await db.libraries.delete(id);
}
