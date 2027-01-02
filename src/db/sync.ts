import type { FiszkiDB } from './database';
import { exportBackup, restoreBackup, validateBackup, type BackupData } from './backup';
import { sentenceKey, sentenceWordIds, wordKey, type CardKey, type Deck, type DeckItem, type Library, type Progress, type Review, type Sentence, type Word } from '../model/types';

/**
 * SYNCHRONIZACJA MIĘDZY KOMPUTEREM A TELEFONEM
 * --------------------------------------------
 * Bezpłatna, bez własnego serwera: dane zapisywane są w PRYWATNYM (sekretnym) GitHub Gist.
 * Wystarczy wkleić sam Token GitHub (`gist`) na komputerze i na telefonie — aplikacja
 * sama odnajdzie istniejący plik `fiszki-sync.json` na Twoim koncie GitHub.
 */

const GIST_FILENAME = 'fiszki-sync.json';

/** Bezpieczne dwustronne scalenie dwóch kopii danych (komputer ↔ telefon), z uwzględnieniem usuniętych/scalonych duplikatów. */
export function mergeBackupData(local: BackupData, remote: BackupData): BackupData {
  const deletedWordSet = new Set<string>([
    ...(local.deletedWordIds ?? []),
    ...(remote.deletedWordIds ?? []),
  ]);
  const deletedSentSet = new Set<string>([
    ...(local.deletedSentenceIds ?? []),
    ...(remote.deletedSentenceIds ?? []),
  ]);
  const deletedCardKeys = new Set<CardKey>([
    ...[...deletedWordSet].map(wordKey),
    ...[...deletedSentSet].map(sentenceKey),
  ]);

  const wordsMap = new Map<string, Word>();
  for (const w of local.words) {
    if (!deletedWordSet.has(w.id)) wordsMap.set(w.id, w);
  }
  for (const w of remote.words) {
    if (deletedWordSet.has(w.id)) continue;
    const cur = wordsMap.get(w.id);
    if (!cur || w.updatedAt > cur.updatedAt) wordsMap.set(w.id, w);
  }

  const sentencesMap = new Map<string, Sentence>();
  const addOrMergeSentence = (s: Sentence) => {
    if (deletedSentSet.has(s.id)) return;
    const validWordIds = sentenceWordIds(s).filter((wid) => !deletedWordSet.has(wid) && wordsMap.has(wid));
    if (validWordIds.length === 0) return;
    const normalized: Sentence =
      validWordIds[0] !== s.wordId || validWordIds.length !== sentenceWordIds(s).length
        ? { ...s, wordId: validWordIds[0], wordIds: validWordIds }
        : s;
    const cur = sentencesMap.get(normalized.id);
    if (!cur || normalized.updatedAt > cur.updatedAt) sentencesMap.set(normalized.id, normalized);
  };
  for (const s of local.sentences) addOrMergeSentence(s);
  for (const s of remote.sentences) addOrMergeSentence(s);

  const progressMap = new Map<CardKey, Progress>();
  for (const p of local.progress) {
    if (!deletedCardKeys.has(p.cardKey)) progressMap.set(p.cardKey, p);
  }
  for (const p of remote.progress) {
    if (deletedCardKeys.has(p.cardKey)) continue;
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

  const decksMap = new Map<string, Deck>();
  for (const d of local.decks) decksMap.set(d.id, d);
  for (const d of remote.decks) {
    if (!decksMap.has(d.id)) decksMap.set(d.id, d);
  }

  const deckItemsMap = new Map<string, DeckItem>();
  for (const di of [...local.deckItems, ...remote.deckItems]) {
    if (deletedWordSet.has(di.wordId) || !wordsMap.has(di.wordId)) continue;
    const k = `${di.deckId}|${di.wordId}`;
    if (!deckItemsMap.has(k)) deckItemsMap.set(k, di);
  }

  const reviewsMap = new Map<string, Review>();
  for (const r of [...local.reviews, ...remote.reviews]) {
    if (deletedCardKeys.has(r.cardKey)) continue;
    const key = `${r.cardKey}|${r.at}|${r.result}|${r.sessionId}`;
    if (!reviewsMap.has(key)) reviewsMap.set(key, r);
  }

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
    ...(deletedWordSet.size > 0 ? { deletedWordIds: [...deletedWordSet] } : {}),
    ...(deletedSentSet.size > 0 ? { deletedSentenceIds: [...deletedSentSet] } : {}),
  };
}

export interface SyncResult {
  gistId: string;
  syncedAt: string;
  words: number;
  sentences: number;
  decks: number;
}

interface GistListEntry {
  id: string;
  updated_at?: string;
  files?: Record<string, { size?: number }>;
}

function authHeaders(token: string, withJsonBody = false): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token.trim()}`,
    Accept: 'application/vnd.github+json',
  };
  if (withJsonBody) headers['Content-Type'] = 'application/json';
  return headers;
}

/** Wybiera najlepszy Gist z plikiem `fiszki-sync.json` (największy plik danych, potem najnowszy). */
export function pickBestSyncGist(gists: GistListEntry[]): string | null {
  const matches = gists
    .filter((g) => Boolean(g.files?.[GIST_FILENAME]))
    .map((g) => ({
      id: g.id,
      size: g.files?.[GIST_FILENAME]?.size ?? 0,
      updated: g.updated_at ? Date.parse(g.updated_at) : 0,
    }));
  if (matches.length === 0) return null;
  // Preferuj Gist z największą ilością danych (żeby pusty Gist z drugiego urządzenia nie przysłonił pełnej biblioteki).
  matches.sort((a, b) => (b.size !== a.size ? b.size - a.size : b.updated - a.updated));
  return matches[0].id;
}

async function findExistingSyncGist(token: string): Promise<string | null> {
  const res = await fetch('https://api.github.com/gists?per_page=100', {
    headers: authHeaders(token, false),
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Błąd logowania tokenem GitHub (HTTP ${res.status}). Sprawdź, czy token ma uprawnienie „gist”.`);
  }
  const list = (await res.json()) as GistListEntry[];
  return pickBestSyncGist(list);
}

async function fetchRemoteBackup(token: string, gistId: string): Promise<BackupData | null> {
  const getRes = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
    headers: authHeaders(token, false),
    cache: 'no-store',
  });
  if (!getRes.ok) {
    throw new Error(`Nie udało się pobrać Gista (HTTP ${getRes.status}). Sprawdź token i ID Gista.`);
  }
  const gistJson = (await getRes.json()) as {
    files?: Record<string, { content?: string; truncated?: boolean; raw_url?: string }>;
  };
  const file = gistJson.files?.[GIST_FILENAME];
  if (!file) return null;
  let contentText = file.content ?? '';
  if (file.truncated && file.raw_url) {
    const rawRes = await fetch(file.raw_url, { cache: 'no-store' });
    if (rawRes.ok) contentText = await rawRes.text();
  }
  if (!contentText.trim()) return null;
  return validateBackup(JSON.parse(contentText) as unknown);
}

/**
 * Dwustronna synchronizacja z prywatnym GitHub Gist.
 * - Jeśli `gistId` jest puste, automatycznie odnajduje istniejący `fiszki-sync.json` na koncie!
 * - Jeśli obecny `gistId` wskazuje na pusty plik, a na koncie jest inny Gist z danymi, przełącza się automatycznie!
 */
export async function syncWithGist(
  db: FiszkiDB,
  token: string,
  gistId: string,
): Promise<SyncResult> {
  const cleanToken = token.trim();
  if (!cleanToken) throw new Error('Podaj token GitHub (z uprawnieniem „gist”).');

  const local = await exportBackup(db);
  let targetGistId = gistId.trim();

  if (!targetGistId) {
    targetGistId = (await findExistingSyncGist(cleanToken)) ?? '';
  }

  let merged: BackupData = local;

  if (targetGistId) {
    let remote = await fetchRemoteBackup(cleanToken, targetGistId);

    // Jeśli wskazany Gist i lokalna baza są puste, sprawdź, czy na koncie istnieje inny, niepusty Gist z fiszkami!
    if (local.words.length === 0 && (!remote || remote.words.length === 0)) {
      const betterId = await findExistingSyncGist(cleanToken);
      if (betterId && betterId !== targetGistId) {
        targetGistId = betterId;
        remote = await fetchRemoteBackup(cleanToken, targetGistId);
      }
    }

    if (remote) {
      merged = mergeBackupData(local, remote);
    }

    await restoreBackup(db, merged, 'replace');

    const patchRes = await fetch(`https://api.github.com/gists/${encodeURIComponent(targetGistId)}`, {
      method: 'PATCH',
      headers: authHeaders(cleanToken, true),
      cache: 'no-store',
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
      headers: authHeaders(cleanToken, true),
      cache: 'no-store',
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
