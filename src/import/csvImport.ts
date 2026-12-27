import type { FiszkiDB } from '../db/database';
import { addSentence, addWord } from '../db/library';
import type { Word } from '../model/types';

/**
 * IMPORT DANYCH (CSV / TSV)
 * -------------------------
 * Architektura etapowa: źródło → wiersze (string[][]) → podgląd/mapowanie → walidacja → zapis.
 * Dzięki temu w przyszłości można dodać importer `.apkg` jako nowe źródło wierszy,
 * bez zmieniania reszty procesu.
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
}

export interface ImportResult {
  addedWords: number;
  skippedDuplicates: number;
  addedSentences: number;
  errors: string[];
}

/** Automatycznie zgaduje separator (tabulator z Anki, średnik z polskiego Excela albo przecinek). */
export function detectDelimiter(text: string): Delimiter {
  const sample = text.replace(/^\uFEFF/, '').split(/\r?\n/).slice(0, 10).join('\n');
  const tabs = (sample.match(/\t/g) ?? []).length;
  const semis = (sample.match(/;/g) ?? []).length;
  const commas = (sample.match(/,/g) ?? []).length;
  if (tabs >= semis && tabs >= commas && tabs > 0) return '\t';
  if (semis > commas && semis > 0) return ';';
  return ',';
}

/** Prosty, poprawny parser RFC 4180 (cudzysłowy, ucieczki `""`, BOM, CRLF). */
export function parseDelimitedText(raw: string, forcedDelimiter?: Delimiter): ParsedTable {
  const text = raw.replace(/^\uFEFF/, '');
  const delimiter = forcedDelimiter ?? detectDelimiter(text);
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
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== '')) rows.push(row);

  const columnCount = rows.reduce((max, r) => Math.max(max, r.length), 0);
  return { delimiter, rows, columnCount };
}

/** Usuwa proste tagi HTML (częste w eksportach z Anki, np. <b>学</b><br>). */
function stripHtml(value: string): string {
  return value.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').trim();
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
      return idx >= 0 ? stripHtml(rawRow[idx] ?? '') : '';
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

    // Przypadek 1: wiersz oznaczony jako samo zdanie (powiązane ze słowem z kolumny wordHanzi).
    if (isMarkedSentence || (mapping.defaultRowKind === 'sentence')) {
      const hanzi = sHanzi || wHanzi;
      const parent = sHanzi ? wHanzi : '';
      if (!hanzi) { errors.push(`Wiersz ${rowNumber}: brak treści zdania.`); continue; }
      const warnings: string[] = [];
      if (!sPinyin) warnings.push('brak pinyinu');
      if (!sTrans) warnings.push('brak tłumaczenia');
      const missingParent = !parent || (!existingSet.has(parent) && !seenInImport.has(parent));
      if (missingParent) warnings.push(parent ? `nie znaleziono słowa „${parent}”` : 'brak powiązanego słowa');
      sentences.push({
        rowNumber,
        parentWordHanzi: parent,
        hanzi,
        pinyin: sPinyin,
        translationPl: sTrans,
        notes: sNotes,
        missingParent,
        warnings,
      });
      continue;
    }

    // Przypadek 2: słowo (opcjonalnie z powiązanym zdaniem w tym samym wierszu!).
    if (wHanzi) {
      const warnings: string[] = [];
      const hsk = parseHskCell(wHskRaw);
      if (hsk.warning) warnings.push(hsk.warning);
      if (!wPinyin) warnings.push('brak pinyinu');
      if (!wMeaning) warnings.push('brak znaczenia');
      const isDuplicate = existingSet.has(wHanzi) || seenInImport.has(wHanzi);
      seenInImport.add(wHanzi);
      words.push({
        rowNumber,
        hanzi: wHanzi,
        pinyin: wPinyin,
        meaningPl: wMeaning,
        extraMeanings: wExtra,
        hskLevel: hsk.value,
        topics: wTopicsRaw ? wTopicsRaw.split(/[,;]/).map((t) => t.trim().toLowerCase()).filter(Boolean) : [],
        notes: wNotes,
        isDuplicate,
        warnings,
      });
    } else if (!sHanzi) {
      errors.push(`Wiersz ${rowNumber}: brak hanzi słowa i zdania.`);
    }

    // Jeśli wiersz zawiera także zdanie (np. układ: słowo | pinyin | znaczenie | zdanie | pinyin zdania | tłumaczenie)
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

/** Zapisuje zatwierdzony podgląd do bazy. Nie kasuje ani nie nadpisuje istniejących fiszek. */
export async function executeImport(
  db: FiszkiDB,
  preview: ImportPreview,
  options: { skipDuplicates: boolean },
): Promise<ImportResult> {
  const existing = await db.words.toArray();
  const wordIdByHanzi = new Map(existing.map((w) => [w.hanzi.trim(), w.id]));

  let addedWords = 0;
  let skippedDuplicates = 0;
  let addedSentences = 0;
  const errors: string[] = [...preview.errors];

  for (const w of preview.words) {
    if (options.skipDuplicates && wordIdByHanzi.has(w.hanzi)) {
      skippedDuplicates++;
      continue;
    }
    try {
      const created = await addWord(db, {
        hanzi: w.hanzi,
        pinyin: w.pinyin,
        meaningPl: w.meaningPl,
        extraMeanings: w.extraMeanings,
        hskLevel: w.hskLevel,
        topics: w.topics,
        notes: w.notes,
      });
      if (!wordIdByHanzi.has(w.hanzi)) wordIdByHanzi.set(w.hanzi, created.id);
      addedWords++;
    } catch (e) {
      errors.push(`Wiersz ${w.rowNumber} (${w.hanzi}): ${(e as Error).message}`);
    }
  }

  for (const s of preview.sentences) {
    const parentId = wordIdByHanzi.get(s.parentWordHanzi);
    if (!parentId) {
      errors.push(`Wiersz ${s.rowNumber}: pominięto zdanie „${s.hanzi}” — brak słowa „${s.parentWordHanzi || '?'}”.`);
      continue;
    }
    try {
      await addSentence(db, parentId, {
        hanzi: s.hanzi,
        pinyin: s.pinyin,
        translationPl: s.translationPl,
        notes: s.notes,
      });
      addedSentences++;
    } catch (e) {
      errors.push(`Wiersz ${s.rowNumber} (${s.hanzi}): ${(e as Error).message}`);
    }
  }

  return { addedWords, skippedDuplicates, addedSentences, errors };
}
