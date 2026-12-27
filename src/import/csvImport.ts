import type { FiszkiDB } from '../db/database';
import { normalizeTopics } from '../db/library';
import { addWordsToDeck, createDeck } from '../db/decks';
import { generatePinyin, lookupWordSync } from '../autofill/dict';
import { detectTopics } from '../autofill/topics';
import { newId } from '../model/id';
import { ANKI_LIBRARY_ID, PRIVATE_LIBRARY_ID, type Sentence, type Word } from '../model/types';

/**
 * IMPORT DANYCH (CSV / TSV oraz .apkg)
 * ------------------------------------
 * Wspólny typ `ImportPreview` i funkcja `executeImport` obsługują oba źródła:
 *  - pliki/tekst CSV/TSV (w tym eksport Anki „Notes in Plain Text”),
 *  - bezpośredni import archiwów Anki `.apkg` (patrz `apkgImport.ts`).
 */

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
  parentWordHanzi: string;
  hanzi: string;
  pinyin: string;
  translationPl: string;
  notes: string;
  missingParent: boolean;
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

  // Jeśli w polu jest para „trad: ... hans: ...”, zostawiamy uproszczone znaki (hans).
  const hansMatch = s.match(/hans:\s*(.+)$/i);
  if (hansMatch) {
    s = hansMatch[1].trim();
  }
  return s;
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

  // Anki w pierwszej linii podaje np. `#separator:tab`.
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
      // Pomijamy puste wiersze oraz dyrektywy Anki typu `#separator:tab`, `#html:true`.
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
): ImportPreview {
  const existingSet = new Set(existingWords.map((w) => w.hanzi.trim()));
  const seenInImport = new Set<string>();
  const words: PreviewWordItem[] = [];
  const sentences: PreviewSentenceItem[] = [];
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

    const hasSentenceCol = mapping.columns.includes('sentenceHanzi');
    const looksLikeStandaloneSentence =
      mapping.defaultRowKind === 'auto' &&
      !hasSentenceCol &&
      !isMarkedWord &&
      /[。！？!?]/.test(wHanzi) &&
      wHanzi.length > 3;

    if (isMarkedSentence || mapping.defaultRowKind === 'sentence' || looksLikeStandaloneSentence) {
      const hanzi = sHanzi || wHanzi;
      const parent = sHanzi ? wHanzi : '';
      if (!hanzi) { errors.push(`Wiersz ${rowNumber}: brak treści zdania.`); continue; }
      const effectivePinyin = sPinyin || (looksLikeStandaloneSentence ? wPinyin : '') || generatePinyin(hanzi);
      const effectiveTrans = sTrans || (looksLikeStandaloneSentence ? wMeaning : '');
      const warnings: string[] = [];
      if (!effectivePinyin) warnings.push('brak pinyinu');
      if (!effectiveTrans) warnings.push('brak tłumaczenia');
      const allKnown = [...new Set([...existingSet, ...seenInImport])].sort((a, b) => b.length - a.length);
      const resolvedParent = parent || (looksLikeStandaloneSentence ? allKnown.find((w) => hanzi.includes(w)) ?? '' : '');
      const missingParent = !resolvedParent || (!existingSet.has(resolvedParent) && !seenInImport.has(resolvedParent));
      if (missingParent) warnings.push(resolvedParent ? `nie znaleziono słowa „${resolvedParent}”` : 'brak powiązanego słowa');
      sentences.push({
        rowNumber,
        parentWordHanzi: resolvedParent,
        hanzi,
        pinyin: effectivePinyin,
        translationPl: effectiveTrans,
        notes: sNotes,
        missingParent,
        warnings,
      });
      continue;
    }

    if (wHanzi) {
      const warnings: string[] = [];
      const hsk = parseHskCell(wHskRaw);
      if (hsk.warning) warnings.push(hsk.warning);
      // Automatyczne uzupełnianie pinyin, HSK i tematów ze słownika offline podczas importu CSV/TSV!
      const offline = lookupWordSync(wHanzi);
      const finalPinyin = wPinyin || offline.pinyin || generatePinyin(wHanzi);
      const finalHsk = hsk.value ?? offline.hskLevel;
      const parsedTopics = wTopicsRaw ? normalizeTopics(wTopicsRaw.split(/[,;]/)) : [];
      const finalTopics = parsedTopics.length > 0
        ? parsedTopics
        : detectTopics(wHanzi, [...offline.meaningsEn.slice(0, 2), wMeaning]);

      if (!finalPinyin) warnings.push('brak pinyinu');
      if (!wMeaning) warnings.push('brak znaczenia');
      const isDuplicate = existingSet.has(wHanzi) || seenInImport.has(wHanzi);
      seenInImport.add(wHanzi);
      words.push({
        rowNumber,
        hanzi: wHanzi,
        pinyin: finalPinyin,
        meaningPl: wMeaning,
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
      const warnings: string[] = [];
      if (!sPinyin) warnings.push('brak pinyinu');
      if (!sTrans) warnings.push('brak tłumaczenia');
      const missingParent = !wHanzi || (!existingSet.has(wHanzi) && !seenInImport.has(wHanzi));
      if (missingParent) warnings.push('brak powiązanego słowa');
      sentences.push({
        rowNumber,
        parentWordHanzi: wHanzi,
        hanzi: sHanzi,
        pinyin: sPinyin,
        translationPl: sTrans,
        notes: sNotes,
        missingParent,
        warnings,
      });
    }
  }

  return { words, sentences, errors };
}

/**
 * Zapisuje zatwierdzony podgląd do bazy w JEDNEJ zbiorczej transakcji (`bulkAdd`),
 * dzięki czemu import kilkuset fiszek trwa ułamek sekundy.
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

  for (let i = 0; i < preview.sentences.length; i++) {
    const s = preview.sentences[i];
    const parentId = wordIdByHanzi.get(s.parentWordHanzi.trim());
    if (!parentId) {
      errors.push(`Wiersz ${s.rowNumber}: pominięto zdanie „${s.hanzi}” — brak słowa „${s.parentWordHanzi || '?'}”.`);
      continue;
    }
    const hanzi = s.hanzi.trim();
    if (!hanzi) continue;
    sentencesToInsert.push({
      id: newId(),
      wordId: parentId,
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
