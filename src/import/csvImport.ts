import type { FiszkiDB } from '../db/database';
import { normalizeTopics } from '../db/library';
import { addWordsToDeck, createDeck } from '../db/decks';
import { cleanEnglishMeaning, countChineseChars, generatePinyin, hasChinese, lookupWordSync } from '../autofill/dict';
import { detectTopics } from '../autofill/topics';
import { stripTones } from '../model/search';
import { newId } from '../model/id';
import {
  ANKI_LIBRARY_ID,
  PRIVATE_LIBRARY_ID,
  sentenceWordIds,
  type Sentence,
  type Word,
} from '../model/types';

/**
 * IMPORT DANYCH (CSV / TSV oraz .apkg)
 * ------------------------------------
 * - Obsługuje zarówno czyste CSV/TSV, eksport Anki (Notes i Cards in Plain Text),
 *   jak i bezpośrednie archiwa `.apkg` (`apkgImport.ts`).
 * - Zdanie może być połączone z wieloma słowami (`parentWordHanzis`), z limitem
 *   domyślnie `MAX_AUTO_SENTENCES_PER_WORD = 2` zdań na jedno słowo.
 */

export const MAX_AUTO_SENTENCES_PER_WORD = 2;

export type Delimiter = ',' | '\t' | ';';

export interface ParsedTable {
  delimiter: Delimiter;
  rows: string[][];
  columnCount: number;
}

export type ImportField =
  | 'ignore'
  | 'kind'
  | 'wordHanzi'
  | 'wordPinyin'
  | 'wordMeaningPl'
  | 'wordExtraMeanings'
  | 'wordHsk'
  | 'wordTopics'
  | 'wordNotes'
  | 'sentenceHanzi'
  | 'sentencePinyin'
  | 'sentenceTranslationPl'
  | 'sentenceNotes';

export interface ImportMapping {
  hasHeader: boolean;
  columns: ImportField[];
  defaultRowKind: 'auto' | 'word' | 'sentence';
  skipDuplicates: boolean;
}

export interface PreviewWordItem {
  rowNumber: number;
  hanzi: string;
  pinyin: string;
  meaningPl: string;
  extraMeanings: string;
  hskLevel: number | null;
  topics: string[];
  notes: string;
  isDuplicate: boolean;
  warnings: string[];
}

export interface PreviewSentenceItem {
  rowNumber: number;
  parentWordHanzi: string; // główne słowo
  parentWordHanzis?: string[]; // wszystkie powiązane słowa (może być kilka!)
  hanzi: string;
  pinyin: string;
  translationPl: string;
  notes: string;
  missingParent: boolean;
  cappedOut?: boolean;
  warnings: string[];
}

export interface ImportPreview {
  words: PreviewWordItem[];
  sentences: PreviewSentenceItem[];
  errors: string[];
  suggestedDeckName?: string;
}

export interface ImportResult {
  addedWords: number;
  skippedDuplicates: number;
  addedSentences: number;
  errors: string[];
  createdDeckName?: string;
}

/** Czyści tekst pola Anki: usuwa `[sound:...]`, `<img ...>`, tagi HTML, rozdziela `♦`. */
export function cleanAnkiText(value: string): string {
  let s = value
    .replace(/\[sound:[^\]]*\]/gi, '')
    .replace(/<img[^>]*>/gi, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s*♦\s*/g, '; ')
    .replace(/\s*;\s*(;\s*)+/g, '; ')
    .replace(/^\s*;\s*/, '')
    .replace(/\s*;\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  const hansMatch = s.match(/hans:\s*(.+)$/i);
  if (hansMatch) {
    s = hansMatch[1].trim();
  }
  return s;
}

/** Wyciąga powiązane słowo i czyste tłumaczenie z połączonego pola Anki (np. `Wǒ shì lǎoshī. I'm a teacher. 我 -- ...`). */
function parseCombinedAnkiBack(raw: string): { pinyin: string; translation: string; linkedWord: string } {
  let linkedWord = '';
  let body = raw;
  const wordHint = raw.match(/([\u3400-\u9fff]+)\s*--/);
  if (wordHint) {
    linkedWord = wordHint[1].trim();
    body = raw.slice(0, wordHint.index).trim();
  }
  // Jeśli w polu jest pinyin ze znakami tonów przed tłumaczeniem: spróbuj rozdzielić po pierwszym zdaniu pinyinu.
  const hasToneMarks = /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/.test(body);
  if (hasToneMarks) {
    const m = body.match(/^([^.!?]+[.!?])\s+(.+)$/);
    if (m && /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/.test(m[1])) {
      return { pinyin: m[1].trim(), translation: m[2].trim(), linkedWord };
    }
  }
  return { pinyin: '', translation: body.trim(), linkedWord };
}

/** Rozpoznaje zapisy typu `zhēn - really` lub `dàng zuò` (sam pinyin zamiast znaczenia). */
function normalizeMeaningAndPinyin(
  hanzi: string,
  rawPinyin: string,
  rawMeaning: string,
): { pinyin: string; meaning: string } {
  const offline = lookupWordSync(hanzi);
  let pinyin = rawPinyin.trim();
  let meaning = rawMeaning.trim();

  // Przypadek „zhēn - really” / „dǒng – to understand” w kolumnie znaczenia:
  const dashSplit = meaning.match(/^([^\-\–—]{1,40}?)\s*[\-\–—]\s*(.+)$/);
  if (dashSplit) {
    const left = dashSplit[1].trim();
    const right = dashSplit[2].trim();
    const expected = stripTones(pinyin || offline.pinyin || generatePinyin(hanzi));
    if (expected && stripTones(left) === expected) {
      if (!pinyin) pinyin = left;
      meaning = right;
    }
  }

  // Przypadek, gdy kolumna znaczenia zawiera WYŁĄCZNIE sam pinyin (np. 当作 → „dàng zuò”):
  const expectedPinyin = stripTones(pinyin || offline.pinyin || generatePinyin(hanzi));
  if (meaning && expectedPinyin && stripTones(meaning) === expectedPinyin) {
    if (!pinyin) pinyin = meaning;
    meaning = '';
  }

  // Jeśli nadal brakuje znaczenia, uzupełnij ze słownika offline HSK (np. 当作 → „to treat as; to regard as”).
  if (!meaning && offline.meaningsEn.length > 0) {
    meaning = offline.meaningsEn.slice(0, 2).map(cleanEnglishMeaning).filter(Boolean).join('; ');
  }

  return {
    pinyin: pinyin || offline.pinyin || generatePinyin(hanzi),
    meaning,
  };
}

/**
 * Dwuetapowe przypisywanie zdań do słów (zdanie może łączyć się z wieloma słowami,
 * ale każde słowo dostaje MAKSYMALNIE `maxPerWord` — domyślnie 2 — zdań!).
 *
 * Etap 1: najpierw jawni rodzice (np. pogrubione słowo w Anki), do limitu 2 na słowo.
 * Etap 2: dodatkowe pasujące słowa występujące w zdaniu (preferując te z 0, potem 1 zdaniem), do limitu 2.
 */
export function assignSentenceLinks(
  sentences: Array<{
    hanzi: string;
    explicitParents: string[];
  }>,
  availableWordHanzis: string[],
  existingCounts?: Map<string, number>,
  maxPerWord = MAX_AUTO_SENTENCES_PER_WORD,
): string[][] {
  const uniqueWords = [...new Set(availableWordHanzis.filter(Boolean))];
  const wordSet = new Set(uniqueWords);
  const sortedWords = [...uniqueWords].sort((a, b) => b.length - a.length);
  const counts = new Map<string, number>(existingCounts ?? []);
  const results: string[][] = sentences.map(() => []);

  const addIfAllowed = (idx: number, w: string): boolean => {
    if (!w || !wordSet.has(w) || results[idx].includes(w)) return false;
    const cur = counts.get(w) ?? 0;
    if (cur >= maxPerWord) return false;
    results[idx].push(w);
    counts.set(w, cur + 1);
    return true;
  };

  // Etap 1: najpierw jawni rodzice (żeby wczesne wielokrotne łączenie nie zabrało limitu właściwemu słowu).
  for (let i = 0; i < sentences.length; i++) {
    for (const p of sentences[i].explicitParents) {
      addIfAllowed(i, p);
    }
  }

  // Etap 2: dopasuj inne słowa występujące w treści zdania (najpierw słowa mające 0 zdań, potem 1, stop przy 2).
  for (let i = 0; i < sentences.length; i++) {
    const s = sentences[i];
    const matches = sortedWords
      .filter((w) => !results[i].includes(w) && s.hanzi.includes(w))
      .sort((a, b) => (counts.get(a) ?? 0) - (counts.get(b) ?? 0));
    for (const w of matches) {
      addIfAllowed(i, w);
    }
  }

  return results;
}

/** Automatycznie zgaduje separator (pomijając linie `#...` z nagłówka eksportu Anki). */
export function detectDelimiter(text: string): Delimiter {
  const sample = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('#'))
    .slice(0, 10)
    .join('\n');
  const tabs = (sample.match(/\t/g) ?? []).length;
  const semis = (sample.match(/;/g) ?? []).length;
  const commas = (sample.match(/,/g) ?? []).length;
  if (tabs >= semis && tabs >= commas && tabs > 0) return '\t';
  if (semis > commas && semis > 0) return ';';
  return ',';
}

/** Prosty parser RFC 4180 (cudzysłowy, ucieczki `""`, BOM, CRLF, pomijanie linii `#...` z Anki). */
export function parseDelimitedText(raw: string, forcedDelimiter?: Delimiter): ParsedTable {
  const text = raw.replace(/^\uFEFF/, '');
  let delimiter = forcedDelimiter;

  if (!delimiter) {
    const sepLine = text.match(/^#separator:\s*(\w+)/im);
    if (sepLine) {
      const s = sepLine[1].toLowerCase();
      if (s === 'tab') delimiter = '\t';
      else if (s === 'semicolon') delimiter = ';';
      else if (s === 'comma') delimiter = ',';
    }
  }
  delimiter = delimiter ?? detectDelimiter(text);

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field.trim());
      const firstCell = row[0] ?? '';
      if (row.some((c) => c !== '') && !firstCell.startsWith('#')) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== '') && !(row[0] ?? '').startsWith('#')) {
    rows.push(row);
  }

  const columnCount = rows.reduce((max, r) => Math.max(max, r.length), 0);
  return { delimiter, rows, columnCount };
}

function parseHskCell(raw: string): { value: number | null; warning?: string } {
  const clean = raw.trim();
  if (!clean) return { value: null };
  const m = clean.match(/\d+/);
  if (!m) return { value: null, warning: `Nie rozpoznano poziomu HSK: „${clean}”` };
  const n = Number(m[0]);
  if (n < 1 || n > 9) return { value: null, warning: `Poziom HSK poza zakresem 1–9: „${clean}”` };
  return { value: n };
}

/** Domyślne mapowanie na podstawie nazw nagłówków (jeśli są) albo kolejności kolumn. */
export function guessMapping(table: ParsedTable): ImportMapping {
  const first = table.rows[0] ?? [];
  const headerHints = first.map((c) => c.toLowerCase());
  const looksLikeHeader = headerHints.some((h) =>
    /(hanzi|word|słowo|slowo|pinyin|meaning|znaczeni|translation|tłumacz|tlumacz|sentence|zdani|hsk|topic|temat|type|typ)/.test(h),
  );

  const columns: ImportField[] = [];
  if (looksLikeHeader) {
    for (const h of headerHints) {
      if (/^(typ|type|kind|rodzaj)/.test(h)) columns.push('kind');
      else if (/zdani|sentence|example|przykład/.test(h) && /pinyin/.test(h)) columns.push('sentencePinyin');
      else if (/zdani|sentence|example|przykład/.test(h) && /tłum|tlum|trans|pl/.test(h)) columns.push('sentenceTranslationPl');
      else if (/zdani|sentence|example|przykład/.test(h) && /not/.test(h)) columns.push('sentenceNotes');
      else if (/zdani|sentence|example|przykład/.test(h)) columns.push('sentenceHanzi');
      else if (/hanzi|słowo|slowo|word|przód|przod|front/.test(h)) columns.push('wordHanzi');
      else if (/pinyin/.test(h)) columns.push('wordPinyin');
      else if (/dodatk|extra/.test(h)) columns.push('wordExtraMeanings');
      else if (/znaczeni|meaning|tłum|tlum|trans|tył|tyl|back/.test(h)) columns.push('wordMeaningPl');
      else if (/hsk/.test(h)) columns.push('wordHsk');
      else if (/temat|topic|tag/.test(h)) columns.push('wordTopics');
      else if (/notat|note/.test(h)) columns.push('wordNotes');
      else columns.push('ignore');
    }
  } else if (table.columnCount === 2) {
    // 2-kolumnowy eksport z Anki (przód \t tył)
    columns.push('wordHanzi', 'wordMeaningPl');
  } else {
    const fallback: ImportField[] = ['wordHanzi', 'wordPinyin', 'wordMeaningPl', 'sentenceHanzi', 'sentencePinyin', 'sentenceTranslationPl'];
    for (let i = 0; i < table.columnCount; i++) columns.push(fallback[i] ?? 'ignore');
  }

  return {
    hasHeader: looksLikeHeader,
    columns,
    defaultRowKind: 'auto',
    skipDuplicates: true,
  };
}

/** Buduje podgląd importu bez zapisywania czegokolwiek w bazie. */
export function buildImportPreview(
  table: ParsedTable,
  mapping: ImportMapping,
  existingWords: Word[],
  maxSentencesPerWord = MAX_AUTO_SENTENCES_PER_WORD,
): ImportPreview {
  const existingSet = new Set(existingWords.map((w) => w.hanzi.trim()));
  const seenInImport = new Set<string>();
  const words: PreviewWordItem[] = [];
  const rawSentences: Array<{
    rowNumber: number;
    explicitParents: string[];
    hanzi: string;
    pinyin: string;
    translationPl: string;
    notes: string;
  }> = [];
  const errors: string[] = [];

  const startIdx = mapping.hasHeader ? 1 : 0;

  for (let i = startIdx; i < table.rows.length; i++) {
    const rawRow = table.rows[i];
    const rowNumber = i + 1;
    const get = (field: ImportField): string => {
      const idx = mapping.columns.indexOf(field);
      return idx >= 0 ? cleanAnkiText(rawRow[idx] ?? '') : '';
    };

    const kindRaw = get('kind').toLowerCase();
    const isMarkedSentence = /^(s|sentence|zdanie)$/.test(kindRaw);
    const isMarkedWord = /^(w|word|słowo|slowo)$/.test(kindRaw);

    const wHanzi = get('wordHanzi');
    const wPinyin = get('wordPinyin');
    const wMeaning = get('wordMeaningPl');
    const wExtra = get('wordExtraMeanings');
    const wHskRaw = get('wordHsk');
    const wTopicsRaw = get('wordTopics');
    const wNotes = get('wordNotes');

    const sHanzi = get('sentenceHanzi');
    const sPinyin = get('sentencePinyin');
    const sTrans = get('sentenceTranslationPl');
    const sNotes = get('sentenceNotes');

    // Pomijamy karty „Listen.” i odwrotne (angielski→chiński bez znaków chińskich z przodu) z eksportów kart Anki.
    if (!isMarkedSentence && !sHanzi && mapping.defaultRowKind === 'auto') {
      if (/^listen\.?$/i.test(wHanzi) || (wHanzi && !hasChinese(wHanzi))) {
        continue;
      }
    }

    const hasSentenceCol = mapping.columns.includes('sentenceHanzi');
    const zhLen = countChineseChars(wHanzi);
    const nonSpaceLen = wHanzi.replace(/\s+/g, '').length;
    // Ignorujemy gigantyczne notatki gramatyczne głównie po polsku/angielsku (poniżej 25% znaków chińskich przy > 40 znakach).
    if (!isMarkedSentence && !isMarkedWord && !sHanzi && nonSpaceLen > 40 && zhLen / nonSpaceLen < 0.25) {
      continue;
    }

    // Zdanie: kończy się interpunkcją zdaniową LUB ma co najmniej 5 znaków chińskich (np. „她把我当作好朋友” bez kropki!).
    const looksLikeStandaloneSentence =
      mapping.defaultRowKind === 'auto' &&
      !hasSentenceCol &&
      !isMarkedWord &&
      ((/[。！？!?]/.test(wHanzi) && zhLen > 2) || zhLen >= 5);

    if (isMarkedSentence || mapping.defaultRowKind === 'sentence' || looksLikeStandaloneSentence) {
      const hanzi = sHanzi || wHanzi;
      const explicitParent = sHanzi ? wHanzi : '';
      if (!hanzi) { errors.push(`Wiersz ${rowNumber}: brak treści zdania.`); continue; }

      const combined = looksLikeStandaloneSentence
        ? parseCombinedAnkiBack(wMeaning || wPinyin)
        : { pinyin: '', translation: '', linkedWord: '' };

      const effectivePinyin = sPinyin || combined.pinyin || (looksLikeStandaloneSentence && !wMeaning ? '' : wPinyin) || generatePinyin(hanzi);
      const effectiveTrans = sTrans || combined.translation || (looksLikeStandaloneSentence ? wMeaning : '');
      const explicitParents = [explicitParent, combined.linkedWord].filter(Boolean);

      rawSentences.push({
        rowNumber,
        explicitParents,
        hanzi,
        pinyin: effectivePinyin,
        translationPl: effectiveTrans,
        notes: sNotes,
      });
      continue;
    }

    if (wHanzi) {
      const warnings: string[] = [];
      const hsk = parseHskCell(wHskRaw);
      if (hsk.warning) warnings.push(hsk.warning);
      const offline = lookupWordSync(wHanzi);
      const normalized = normalizeMeaningAndPinyin(wHanzi, wPinyin, wMeaning);
      const finalPinyin = normalized.pinyin;
      const finalMeaning = normalized.meaning;
      const finalHsk = hsk.value ?? offline.hskLevel;
      const parsedTopics = wTopicsRaw ? normalizeTopics(wTopicsRaw.split(/[,;]/)) : [];
      const finalTopics = parsedTopics.length > 0
        ? parsedTopics
        : detectTopics(wHanzi, [...offline.meaningsEn.slice(0, 2), finalMeaning]);

      if (!finalPinyin) warnings.push('brak pinyinu');
      if (!finalMeaning) warnings.push('brak znaczenia');
      const isDuplicate = existingSet.has(wHanzi) || seenInImport.has(wHanzi);
      seenInImport.add(wHanzi);
      words.push({
        rowNumber,
        hanzi: wHanzi,
        pinyin: finalPinyin,
        meaningPl: finalMeaning,
        extraMeanings: wExtra,
        hskLevel: finalHsk,
        topics: finalTopics,
        notes: wNotes,
        isDuplicate,
        warnings,
      });
    } else if (!sHanzi) {
      errors.push(`Wiersz ${rowNumber}: brak hanzi słowa i zdania.`);
    }

    if (!isMarkedWord && sHanzi) {
      rawSentences.push({
        rowNumber,
        explicitParents: wHanzi ? [wHanzi] : [],
        hanzi: sHanzi,
        pinyin: sPinyin || generatePinyin(sHanzi),
        translationPl: sTrans,
        notes: sNotes,
      });
    }
  }

  // Połącz zdania ze słowami (z obsługą wielu słów na zdanie i limitem 2 zdań na słowo!).
  const allAvailableWords = [...new Set([...existingSet, ...seenInImport])];
  const availableWordSet = new Set(allAvailableWords);
  const links = assignSentenceLinks(rawSentences, allAvailableWords, undefined, maxSentencesPerWord);

  const sentences: PreviewSentenceItem[] = rawSentences.map((s, idx) => {
    const linkedWords = links[idx] ?? [];
    const hasExistingMatch =
      s.explicitParents.some((p) => availableWordSet.has(p)) ||
      allAvailableWords.some((w) => w.length > 0 && s.hanzi.includes(w));
    const cappedOut = linkedWords.length === 0 && hasExistingMatch;
    const missingParent = linkedWords.length === 0 && !cappedOut;
    const primary = linkedWords[0] ?? (cappedOut ? '' : (s.explicitParents[0] ?? ''));
    const warnings: string[] = [];
    if (!s.pinyin) warnings.push('brak pinyinu');
    if (!s.translationPl) warnings.push('brak tłumaczenia');
    if (cappedOut) warnings.push(`pominięte: limit ${maxSentencesPerWord} zdań na słowo`);
    else if (missingParent) warnings.push(primary ? `nie znaleziono słowa „${primary}”` : 'brak powiązanego słowa');
    return {
      rowNumber: s.rowNumber,
      parentWordHanzi: primary,
      parentWordHanzis: linkedWords,
      hanzi: s.hanzi,
      pinyin: s.pinyin,
      translationPl: s.translationPl,
      notes: s.notes,
      missingParent,
      cappedOut,
      warnings,
    };
  });

  return { words, sentences, errors };
}

/**
 * Zapisuje zatwierdzony podgląd do bazy w JEDNEJ zbiorczej transakcji (`bulkAdd`).
 * Każde zdanie zapisuje wszystkie powiązane słowa (`wordIds`), bez duplikowania karty zdania.
 */
export async function executeImport(
  db: FiszkiDB,
  preview: ImportPreview,
  options: { skipDuplicates: boolean; createDeckName?: string; libraryId?: string },
): Promise<ImportResult> {
  const targetLibraryId = options.libraryId?.trim() || ANKI_LIBRARY_ID;
  const existing = await db.words.toArray();
  const wordIdByHanzi = new Map(existing.map((w) => [w.hanzi.trim(), w.id]));

  const wordsToInsert: Word[] = [];
  const sentencesToInsert: Sentence[] = [];
  const deckWordIds: string[] = [];
  let skippedDuplicates = 0;
  const errors: string[] = [...preview.errors];
  const baseNow = Date.now();

  for (let i = 0; i < preview.words.length; i++) {
    const w = preview.words[i];
    const hanzi = w.hanzi.trim();
    if (!hanzi) {
      errors.push(`Wiersz ${w.rowNumber}: puste hanzi.`);
      continue;
    }
    if (options.skipDuplicates && wordIdByHanzi.has(hanzi)) {
      deckWordIds.push(wordIdByHanzi.get(hanzi)!);
      skippedDuplicates++;
      continue;
    }
    const id = newId();
    const record: Word = {
      id,
      hanzi,
      pinyin: w.pinyin.trim(),
      meaningPl: w.meaningPl.trim(),
      extraMeanings: w.extraMeanings.trim(),
      hskLevel: w.hskLevel,
      topics: normalizeTopics(w.topics),
      notes: w.notes.trim(),
      libraryId: targetLibraryId || PRIVATE_LIBRARY_ID,
      createdAt: baseNow + i,
      updatedAt: baseNow + i,
    };
    wordsToInsert.push(record);
    if (!wordIdByHanzi.has(hanzi)) wordIdByHanzi.set(hanzi, id);
    deckWordIds.push(id);
  }

  // Sprawdź istniejące zdania (unikanie duplikowania identycznych zdań) oraz liczniki na słowo.
  const existingSentences = await db.sentences.toArray();
  const existingSentenceHanzi = new Set(existingSentences.map((s) => s.hanzi.trim()));
  const countPerWordId = new Map<string, number>();
  for (const s of existingSentences) {
    for (const wid of sentenceWordIds(s)) {
      countPerWordId.set(wid, (countPerWordId.get(wid) ?? 0) + 1);
    }
  }

  for (let i = 0; i < preview.sentences.length; i++) {
    const s = preview.sentences[i];
    const hanzi = s.hanzi.trim();
    if (!hanzi) continue;
    if (s.cappedOut) continue;
    if (options.skipDuplicates && existingSentenceHanzi.has(hanzi)) continue;

    const parentHanzis = s.parentWordHanzis && s.parentWordHanzis.length > 0
      ? s.parentWordHanzis
      : (s.parentWordHanzi ? [s.parentWordHanzi] : []);
    const resolvedIds = [...new Set(parentHanzis.map((h) => wordIdByHanzi.get(h.trim())).filter((x): x is string => Boolean(x)))];

    if (resolvedIds.length === 0) {
      errors.push(`Wiersz ${s.rowNumber}: pominięto zdanie „${s.hanzi}” — brak słowa „${s.parentWordHanzi || '?'}”.`);
      continue;
    }

    existingSentenceHanzi.add(hanzi);
    for (const wid of resolvedIds) {
      countPerWordId.set(wid, (countPerWordId.get(wid) ?? 0) + 1);
    }

    sentencesToInsert.push({
      id: newId(),
      wordId: resolvedIds[0],
      wordIds: resolvedIds,
      hanzi,
      pinyin: s.pinyin.trim(),
      translationPl: s.translationPl.trim(),
      notes: s.notes.trim(),
      createdAt: baseNow + wordsToInsert.length + i,
      updatedAt: baseNow + wordsToInsert.length + i,
    });
  }

  await db.transaction('rw', [db.words, db.sentences], async () => {
    if (wordsToInsert.length > 0) await db.words.bulkAdd(wordsToInsert);
    if (sentencesToInsert.length > 0) await db.sentences.bulkAdd(sentencesToInsert);
  });

  let createdDeckName: string | undefined;
  const deckName = options.createDeckName?.trim();
  if (deckName && deckWordIds.length > 0) {
    const deck = await createDeck(db, deckName, 'Zestaw utworzony podczas importu');
    await addWordsToDeck(db, deck.id, deckWordIds);
    createdDeckName = deck.name;
  }

  return {
    addedWords: wordsToInsert.length,
    skippedDuplicates,
    addedSentences: sentencesToInsert.length,
    errors,
    createdDeckName,
  };
}
