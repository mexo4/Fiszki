import type { FiszkiDB } from './database';
import { exportBackup, restoreBackup, validateBackup, type BackupData } from './backup';
import type { CardKey, Deck, DeckItem, Library, Progress, Review, Sentence, Word } from '../model/types';

/**
 * SYNCHRONIZACJA MIĘDZY KOMPUTEREM A TELEFONEM
 * --------------------------------------------
 * Bezpłatna, bez własnego serwera: dane zapisywane są w PRYWATNYM (sekretnym) GitHub Gist.
 * Obie aplikacje (komputer i telefon) łączą oba zestawy danych (`mergeBackupData`),
 * zachowując nowsze edycje oraz postępy z obu urządzeń.
 *
 * Token GitHub (z uprawnieniem wyłącznie `gist`) pozostaje wyłącznie w `localStorage` urządzenia.
 */

const GIST_FILENAME = 'fiszki-sync.json';

/** Bezpieczne dwustronne scalenie dwóch kopii danych (komputer ↔ telefon). */
export function mergeBackupData(local: BackupData, remote: BackupData): BackupData {
  // Słowa: według id, wygrywa nowszy `updatedAt`.
  const wordsMap = new Map<string, Word>();
  for (const w of local.words) wordsMap.set(w.id, w);
  for (const w of remote.words) {
    const cur = wordsMap.get(w.id);
    if (!cur || w.updatedAt > cur.updatedAt) wordsMap.set(w.id, w);
  }

  // Zdania: według id, wygrywa nowszy `updatedAt`.
  const sentencesMap = new Map<string, Sentence>();
  for (const s of local.sentences) sentencesMap.set(s.id, s);
  for (const s of remote.sentences) {
    const cur = sentencesMap.get(s.id);
    if (!cur || s.updatedAt > cur.updatedAt) sentencesMap.set(s.id, s);
  }

  // Postępy: dla każdej karty bierzemy rekord z nowszym `lastReviewedAt`
  // (a przy remisie — ten z większą liczbą prób).
  const progressMap = new Map<CardKey, Progress>();
  for (const p of local.progress) progressMap.set(p.cardKey, p);
  for (const p of remote.progress) {
    const cur = progressMap.get(p.cardKey);
    if (!cur) {
      progressMap.set(p.cardKey, p);
      continue;
    }
    const curTs = cur.lastReviewedAt ?? 0;
    const remTs = p.lastReviewedAt ?? 0;
    if (remTs > curTs) {
      progressMap.set(p.cardKey, p);
    } else if (remTs === curTs) {
      const curAttempts = cur.knownCount + cur.unknownCount;
      const remAttempts = p.knownCount + p.unknownCount;
      if (remAttempts > curAttempts || (remAttempts === curAttempts && p.difficult && !cur.difficult)) {
        progressMap.set(p.cardKey, p);
      }
    }
  }

  // Zestawy: suma po id.
  const decksMap = new Map<string, Deck>();
  for (const d of local.decks) decksMap.set(d.id, d);
  for (const d of remote.decks) {
    if (!decksMap.has(d.id)) decksMap.set(d.id, d);
  }

  // Przynależność do zestawów: suma po parze deckId+wordId.
  const deckItemsMap = new Map<string, DeckItem>();
  for (const di of local.deckItems) deckItemsMap.set(`${di.deckId}|${di.wordId}`, di);
  for (const di of remote.deckItems) {
    const k = `${di.deckId}|${di.wordId}`;
    if (!deckItemsMap.has(k)) deckItemsMap.set(k, di);
  }

  // Historia ocen: deduplikacja po (cardKey, at, result, sessionId).
  const reviewsMap = new Map<string, Review>();
  for (const r of [...local.reviews, ...remote.reviews]) {
    const key = `${r.cardKey}|${r.at}|${r.result}|${r.sessionId}`;
    if (!reviewsMap.has(key)) reviewsMap.set(key, r);
  }

  // Biblioteki: suma po id.
  const libsMap = new Map<string, Library>();
  for (const l of local.libraries ?? []) libsMap.set(l.id, l);
  for (const l of remote.libraries ?? []) {
    if (!libsMap.has(l.id)) libsMap.set(l.id, l);
  }

  return {
    format: 'fiszki-chinski-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    words: [...wordsMap.values()],
    sentences: [...sentencesMap.values()],
    progress: [...progressMap.values()],
    reviews: [...reviewsMap.values()].sort((a, b) => a.at - b.at),
    decks: [...decksMap.values()],
    deckItems: [...deckItemsMap.values()],
    libraries: [...libsMap.values()],
  };
}

export interface SyncResult {
  gistId: string;
  syncedAt: string;
  words: number;
  sentences: number;
  decks: number;
}

function gistHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token.trim()}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
  };
}

/** Dwustronna synchronizacja z prywatnym GitHub Gist. Jeśli `gistId` jest puste, tworzy nowy Gist. */
export async function syncWithGist(
  db: FiszkiDB,
  token: string,
  gistId: string,
): Promise<SyncResult> {
  const cleanToken = token.trim();
  if (!cleanToken) throw new Error('Podaj token GitHub (z uprawnieniem „gist”).');

  const local = await exportBackup(db);
  let targetGistId = gistId.trim();
  let merged: BackupData = local;

  if (targetGistId) {
    const getRes = await fetch(`https://api.github.com/gists/${encodeURIComponent(targetGistId)}`, {
      headers: gistHeaders(cleanToken),
    });
    if (!getRes.ok) {
      throw new Error(`Nie udało się pobrać Gista (HTTP ${getRes.status}). Sprawdź token i ID Gista.`);
    }
    const gistJson = (await getRes.json()) as {
      files?: Record<string, { content?: string; truncated?: boolean; raw_url?: string }>;
    };
    const file = gistJson.files?.[GIST_FILENAME];
    if (file) {
      let contentText = file.content ?? '';
      if (file.truncated && file.raw_url) {
        const rawRes = await fetch(file.raw_url);
        if (rawRes.ok) contentText = await rawRes.text();
      }
      if (contentText.trim()) {
        const remote = validateBackup(JSON.parse(contentText) as unknown);
        merged = mergeBackupData(local, remote);
      }
    }

    await restoreBackup(db, merged, 'replace');

    const patchRes = await fetch(`https://api.github.com/gists/${encodeURIComponent(targetGistId)}`, {
      method: 'PATCH',
      headers: gistHeaders(cleanToken),
      body: JSON.stringify({
        files: {
          [GIST_FILENAME]: { content: JSON.stringify(merged) },
        },
      }),
    });
    if (!patchRes.ok) {
      throw new Error(`Nie udało się zapisać zmian w Gist (HTTP ${patchRes.status}).`);
    }
  } else {
    const createRes = await fetch('https://api.github.com/gists', {
      method: 'POST',
      headers: gistHeaders(cleanToken),
      body: JSON.stringify({
        description: 'Fiszki 中文 — prywatna synchronizacja (komputer ↔ telefon)',
        public: false,
        files: {
          [GIST_FILENAME]: { content: JSON.stringify(merged) },
        },
      }),
    });
    if (!createRes.ok) {
      throw new Error(`Nie udało się utworzyć Gista (HTTP ${createRes.status}). Sprawdź uprawnienie „gist” w tokenie.`);
    }
    const created = (await createRes.json()) as { id: string };
    targetGistId = created.id;
  }

  return {
    gistId: targetGistId,
    syncedAt: new Date().toISOString(),
    words: merged.words.length,
    sentences: merged.sentences.length,
    decks: merged.decks.length,
  };
}

/** Wysyła plik kopii przez systemowe okno Udostępnij (AirDrop / telefon) lub pobiera plik JSON. */
export async function shareBackupFile(db: FiszkiDB): Promise<'shared' | 'downloaded'> {
  const data = await exportBackup(db);
  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `fiszki-chinski-kopia-${stamp}.json`;
  const jsonText = JSON.stringify(data, null, 2);
  const file = new File([jsonText], filename, { type: 'application/json' });

  if (typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title: 'Fiszki 中文 — kopia zapasowa' });
    return 'shared';
  }
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}
