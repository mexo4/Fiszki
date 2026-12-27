import { unzipSync } from 'fflate';
import { decompress } from 'fzstd';
import initSqlJs from 'sql.js';
import type { Word } from '../model/types';
import { generatePinyin, hasChinese, lookupWordOffline } from '../autofill/dict';
import { detectTopics } from '../autofill/topics';
import {
  assignSentenceLinks,
  cleanAnkiText,
  MAX_AUTO_SENTENCES_PER_WORD,
  type ImportPreview,
  type PreviewSentenceItem,
  type PreviewWordItem,
} from './csvImport';

/**
 * IMPORTER PLIKÓW ANKI (.apkg)
 * ----------------------------
 * Działa w 100% lokalnie w przeglądarce (bez wysyłania pliku na żaden serwer):
 *  - rozpakowuje archiwum ZIP (`fflate`),
 *  - obsługuje zarówno nowy format Anki 23+ (`collection.anki21b` kompresowany zstd via `fzstd`),
 *    jak i starsze (`collection.anki21` / `collection.anki2`),
 *  - odczytuje tabelę `notes` (`sql.js` / SQLite WASM z `public/wasm/sql-wasm.wasm`),
 *  - rozpoznaje fiszki słów i zdań (w tym talię `iKnow! Vocabulary` / `iKnow! Sentences`),
 *  - wyciąga uproszczone znaki (`hans:`), powiązane słowo z `<b>...</b>` lub `słowo -- ...`,
 *  - czyści `[sound:...]` i HTML, a brakujące pinyin / HSK / tematy uzupełnia offline!
 */

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/\[sound:[^\]]*\]/gi, '')
    .replace(/<img[^>]*>/gi, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Wyciąga uproszczony tekst (`hans:`) oraz opcjonalne pogrubione słowo `<b>...</b>` (relacja zdanie → słowo). */
function parseSentenceFront(rawFront: string): { hanzi: string; boldWord: string } {
  const withoutMedia = rawFront.replace(/\[sound:[^\]]*\]/gi, '').replace(/<img[^>]*>/gi, '');
  let section = withoutMedia;

  const hansMatch = withoutMedia.match(/hans:\s*(.+)$/is);
  if (hansMatch) {
    section = hansMatch[1];
  } else {
    section = section.replace(/<br\s*\/?>/gi, ' ');
  }

  const boldMatch = section.match(/<b>([^<]+)<\/b>/i);
  const boldWord = boldMatch ? stripHtmlTags(boldMatch[1]).replace(/[，。！？；：、,.!?;:\s]/g, '') : '';
  const hanzi = stripHtmlTags(section).trim();

  return { hanzi, boldWord };
}

/** Wyciąga tłumaczenie zdania oraz słowo rodzica z formatu `Tłumaczenie<br />我 -- ♦ I...`. */
function parseSentenceBack(rawBack: string): { translation: string; linkedWord: string } {
  const cleanedMedia = rawBack.replace(/\[sound:[^\]]*\]/gi, '').replace(/<img[^>]*>/gi, '');
  const parts = cleanedMedia.split(/<br\s*\/?>/i).map((p) => cleanAnkiText(p)).filter(Boolean);
  const translation = parts[0] ?? '';
  let linkedWord = '';
  for (const part of parts.slice(1)) {
    const m = part.match(/^([\u3400-\u9fff]+)\s*--/);
    if (m) {
      linkedWord = m[1].trim();
      break;
    }
  }
  return { translation, linkedWord };
}

/** Rozbija znaczenia `♦ I ♦ we ♦ {written} our` na główne i dodatkowe. */
function splitMeanings(rawMeaning: string): { main: string; extra: string } {
  const pieces = rawMeaning
    .replace(/\[sound:[^\]]*\]/gi, '')
    .replace(/<img[^>]*>/gi, '')
    .replace(/<br\s*\/?>/gi, '♦')
    .replace(/<[^>]+>/g, '')
    .split(/[♦]/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  if (pieces.length === 0) return { main: '', extra: '' };
  return {
    main: pieces[0],
    extra: pieces.slice(1).join('; '),
  };
}

/**
 * Otwiera bytes archiwum `.apkg` i zwraca `ImportPreview` gotowy do wyświetlenia w UI.
 * W środowisku Node (testy) można przekazać opcjonalne `wasmBinary`.
 */
export async function parseApkgBytes(
  bytes: Uint8Array,
  fileName: string,
  existingWords: Word[],
  wasmBinary?: ArrayBuffer,
): Promise<ImportPreview> {
  const files = unzipSync(bytes, {
    filter: (f) => /^collection\.anki2/.test(f.name),
  });

  let sqliteBytes: Uint8Array | null = null;
  if (files['collection.anki21b']) {
    sqliteBytes = decompress(files['collection.anki21b']);
  } else if (files['collection.anki21']) {
    sqliteBytes = files['collection.anki21'];
  } else if (files['collection.anki2']) {
    sqliteBytes = files['collection.anki2'];
  } else {
    throw new Error('Nie znaleziono bazy Anki (collection.anki21b / .anki21 / .anki2) w pliku .apkg.');
  }

  const base = typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL ? import.meta.env.BASE_URL : './';
  let resolvedWasm = wasmBinary;
  if (!resolvedWasm) {
    const res = await fetch(`${base}wasm/sql-wasm.wasm`);
    if (!res.ok) throw new Error(`Nie można pobrać silnika SQLite (HTTP ${res.status}).`);
    resolvedWasm = await res.arrayBuffer();
  }
  const SQL = await initSqlJs({ wasmBinary: resolvedWasm });

  const sqlDb = new SQL.Database(sqliteBytes);
  const words: PreviewWordItem[] = [];
  const sentences: PreviewSentenceItem[] = [];
  const errors: string[] = [];

  try {
    const queryResult = sqlDb.exec('SELECT mid, flds, tags FROM notes');
    const noteRows = queryResult[0]?.values ?? [];

    const existingSet = new Set(existingWords.map((w) => w.hanzi.trim()));
    const seenWords = new Set<string>();
    const rawSentences: Array<{
      rowNumber: number;
      parentCandidates: string[];
      hanzi: string;
      pinyin: string;
      translationPl: string;
      notes: string;
    }> = [];

    for (let i = 0; i < noteRows.length; i++) {
      const fldsRaw = String(noteRows[i][1] ?? '');
      const tagsRaw = String(noteRows[i][2] ?? '').trim();
      const fields = fldsRaw.split('\x1f');
      const lastField = (fields[fields.length - 1] ?? '').trim().toLowerCase();
      const firstField = fields[0] ?? '';
      const secondField = fields[1] ?? '';
      const thirdField = fields[2] ?? '';

      const isSentence =
        lastField === 'sentence'
          ? true
          : lastField === 'item'
            ? false
            : /[。！？!?]/.test(stripHtmlTags(firstField)) && stripHtmlTags(firstField).length > 3;

      if (isSentence) {
        const { hanzi, boldWord } = parseSentenceFront(firstField);
        if (!hanzi) continue;
        const { translation, linkedWord } = parseSentenceBack(secondField);
        const pinyinRaw = cleanAnkiText(thirdField);
        const pinyin = pinyinRaw || generatePinyin(hanzi);
        const parentCandidates = [linkedWord, boldWord].filter(Boolean);

        rawSentences.push({
          rowNumber: i + 1,
          parentCandidates,
          hanzi,
          pinyin,
          translationPl: translation,
          notes: tagsRaw,
        });
      } else {
        const hanzi = cleanAnkiText(firstField);
        if (!hanzi || !hasChinese(hanzi)) continue;

        const { main, extra } = splitMeanings(secondField);
        const rawPinyin = cleanAnkiText(thirdField);
        const hit = await lookupWordOffline(hanzi);
        const pinyin = rawPinyin || hit.pinyin || generatePinyin(hanzi);
        const hskLevel = hit.hskLevel;
        const topics = detectTopics(hanzi, [...hit.meaningsEn.slice(0, 2), main]);

        const warnings: string[] = [];
        if (!pinyin) warnings.push('brak pinyinu');
        if (!main) warnings.push('brak znaczenia');

        const isDuplicate = existingSet.has(hanzi) || seenWords.has(hanzi);
        seenWords.add(hanzi);

        words.push({
          rowNumber: i + 1,
          hanzi,
          pinyin,
          meaningPl: main,
          extraMeanings: extra,
          hskLevel,
          topics,
          notes: tagsRaw,
          isDuplicate,
          warnings,
        });
      }
    }

    // Dopasuj każde zdanie do jednego lub kilku słów z limitem 2 zdań na słowo!
    const allKnownWords = [...new Set([...existingSet, ...seenWords])];
    const knownWordSet = new Set(allKnownWords);
    const links = assignSentenceLinks(
      rawSentences.map((s) => ({ hanzi: s.hanzi, explicitParents: s.parentCandidates })),
      allKnownWords,
      undefined,
      MAX_AUTO_SENTENCES_PER_WORD,
    );

    for (let idx = 0; idx < rawSentences.length; idx++) {
      const s = rawSentences[idx];
      const linkedWords = links[idx] ?? [];
      const hasExistingMatch =
        s.parentCandidates.some((p) => knownWordSet.has(p)) ||
        allKnownWords.some((w) => w.length > 0 && s.hanzi.includes(w));
      const cappedOut = linkedWords.length === 0 && hasExistingMatch;
      const missingParent = linkedWords.length === 0 && !cappedOut;
      const parentWordHanzi = linkedWords[0] ?? (cappedOut ? '' : (s.parentCandidates[0] ?? ''));
      const warnings: string[] = [];
      if (!s.pinyin) warnings.push('brak pinyinu');
      if (!s.translationPl) warnings.push('brak tłumaczenia');
      if (cappedOut) warnings.push(`pominięte: limit ${MAX_AUTO_SENTENCES_PER_WORD} zdań na słowo`);
      else if (missingParent) warnings.push(parentWordHanzi ? `nie znaleziono słowa „${parentWordHanzi}”` : 'brak powiązanego słowa');

      sentences.push({
        rowNumber: s.rowNumber,
        parentWordHanzi,
        parentWordHanzis: linkedWords,
        hanzi: s.hanzi,
        pinyin: s.pinyin,
        translationPl: s.translationPl,
        notes: s.notes,
        missingParent,
        cappedOut,
        warnings,
      });
    }
  } finally {
    sqlDb.close();
  }

  const suggestedDeckName = fileName.replace(/\.apkg$/i, '').trim() || 'Import z Anki';
  return { words, sentences, errors, suggestedDeckName };
}
