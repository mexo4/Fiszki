import { useMemo, useState, type ChangeEvent } from 'react';
import { Link } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import {
  buildImportPreview,
  executeImport,
  guessMapping,
  parseDelimitedText,
  type Delimiter,
  type ImportField,
  type ImportMapping,
  type ImportResult,
} from '../../import/csvImport';

const FIELD_LABELS: Array<{ value: ImportField; label: string }> = [
  { value: 'ignore', label: '— pomiń —' },
  { value: 'kind', label: 'Typ wiersza (słowo/zdanie)' },
  { value: 'wordHanzi', label: 'Słowo: hanzi' },
  { value: 'wordPinyin', label: 'Słowo: pinyin' },
  { value: 'wordMeaningPl', label: 'Słowo: znaczenie PL' },
  { value: 'wordExtraMeanings', label: 'Słowo: dodatkowe znaczenia' },
  { value: 'wordHsk', label: 'Słowo: poziom HSK' },
  { value: 'wordTopics', label: 'Słowo: tematy' },
  { value: 'wordNotes', label: 'Słowo: notatki' },
  { value: 'sentenceHanzi', label: 'Zdanie: chiński' },
  { value: 'sentencePinyin', label: 'Zdanie: pinyin' },
  { value: 'sentenceTranslationPl', label: 'Zdanie: tłumaczenie PL' },
  { value: 'sentenceNotes', label: 'Zdanie: notatki' },
];

/**
 * Widok 9: import z pliku CSV/TSV (np. eksport „Notes in Plain Text” z Anki).
 * Zapewnia mapowanie kolumn, podgląd duplikatów i błędów przed zapisem.
 */
export function ImportPage() {
  const existingWords = useLiveQuery(() => db.words.toArray(), []);
  const [rawText, setRawText] = useState('');
  const [delimiter, setDelimiter] = useState<'auto' | Delimiter>('auto');
  const [mapping, setMapping] = useState<ImportMapping | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  const table = useMemo(() => {
    if (!rawText.trim()) return null;
    return parseDelimitedText(rawText, delimiter === 'auto' ? undefined : delimiter);
  }, [rawText, delimiter]);

  const effectiveMapping = useMemo(() => {
    if (!table) return null;
    if (mapping && mapping.columns.length === table.columnCount) return mapping;
    return guessMapping(table);
  }, [table, mapping]);

  const preview = useMemo(() => {
    if (!table || !effectiveMapping || !existingWords) return null;
    return buildImportPreview(table, effectiveMapping, existingWords);
  }, [table, effectiveMapping, existingWords]);

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (/\.apkg$/i.test(file.name)) {
      setResult({
        addedWords: 0,
        skippedDuplicates: 0,
        addedSentences: 0,
        errors: ['Bezpośredni import .apkg nie jest jeszcze obsługiwany. Wyeksportuj talię z Anki jako „Notes in Plain Text” (TSV/CSV).'],
      });
      return;
    }
    const text = await file.text();
    setRawText(text);
    setMapping(null);
    setResult(null);
  }

  function updateColumn(idx: number, field: ImportField) {
    if (!effectiveMapping) return;
    const cols = [...effectiveMapping.columns];
    cols[idx] = field;
    setMapping({ ...effectiveMapping, columns: cols });
  }

  async function handleConfirmImport() {
    if (!preview || !effectiveMapping) return;
    const res = await executeImport(db, preview, { skipDuplicates: effectiveMapping.skipDuplicates });
    setResult(res);
  }

  return (
    <section>
      <h1>Import danych (CSV / TSV)</h1>
      <p className="muted small">
        Obsługuje pliki eksportowane z Anki (<em>Notes in Plain Text</em>) oraz arkusze CSV/TSV.
        Dane nigdy nie nadpisują istniejącej biblioteki bez potwierdzenia.
        <br />
        Architektura importera jest przygotowana pod późniejsze dołożenie plików <code>.apkg</code>.
      </p>

      <div className="card form">
        <label>Wgraj plik CSV / TSV / TXT
          <input type="file" accept=".csv,.tsv,.txt,.apkg" onChange={(e) => void handleFileChange(e)} />
        </label>
        <label>…albo wklej zawartość poniżej
          <textarea
            rows={5}
            value={rawText}
            placeholder={"hanzi\tpinyin\tznaczenie\tzdanie\ttłumaczenie\n学\txué\tuczyć się\t他是学生。\tOn jest uczniem."}
            onChange={(e) => { setRawText(e.target.value); setMapping(null); setResult(null); }}
          />
        </label>
        <label>Separator
          <select value={delimiter} onChange={(e) => { setDelimiter(e.target.value as 'auto' | Delimiter); setMapping(null); }}>
            <option value="auto">Wykryj automatycznie</option>
            <option value={'\t'}>Tabulator (TSV / Anki)</option>
            <option value=";">Średnik (;)</option>
            <option value=",">Przecinek (,)</option>
          </select>
        </label>
      </div>

      {result && (
        <div className="notice" role="status">
          <strong>Zakończono import:</strong> dodano {result.addedWords} słów, {result.addedSentences} zdań
          {result.skippedDuplicates > 0 ? `, pominięto ${result.skippedDuplicates} duplikatów` : ''}.
          {result.errors.length > 0 && (
            <ul className="small error">
              {result.errors.slice(0, 10).map((err, i) => <li key={i}>{err}</li>)}
            </ul>
          )}
          <div className="actions">
            <Link className="btn small" to="/biblioteka">Przejdź do biblioteki</Link>
          </div>
        </div>
      )}

      {table && effectiveMapping && preview && (
        <>
          <div className="card form">
            <h2>Mapowanie kolumn</h2>
            <label className="chip-check">
              <input
                type="checkbox"
                checked={effectiveMapping.hasHeader}
                onChange={(e) => setMapping({ ...effectiveMapping, hasHeader: e.target.checked })}
              />
              <span>Pierwszy wiersz to nagłówki</span>
            </label>
            <label className="chip-check">
              <input
                type="checkbox"
                checked={effectiveMapping.skipDuplicates}
                onChange={(e) => setMapping({ ...effectiveMapping, skipDuplicates: e.target.checked })}
              />
              <span>Pomijaj potencjalne duplikaty (te same hanzi)</span>
            </label>
            <label>Rodzaj wierszy
              <select
                value={effectiveMapping.defaultRowKind}
                onChange={(e) => setMapping({ ...effectiveMapping, defaultRowKind: e.target.value as ImportMapping['defaultRowKind'] })}
              >
                <option value="auto">Automatycznie (słowo i opcjonalne zdanie w wierszu, albo kolumna Typ)</option>
                <option value="word">Wszystkie wiersze jako słowa</option>
                <option value="sentence">Wszystkie wiersze jako zdania (powiązane z kolumną Słowo: hanzi)</option>
              </select>
            </label>

            <div className="mapping-grid">
              {effectiveMapping.columns.map((field, idx) => (
                <div key={idx} className="mapping-item">
                  <div className="small muted">Kolumna {idx + 1}: <strong>{table.rows[0]?.[idx] || '—'}</strong></div>
                  <select value={field} onChange={(e) => updateColumn(idx, e.target.value as ImportField)}>
                    {FIELD_LABELS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                  </select>
                </div>
              ))}
            </div>
          </div>

          <div className="card">
            <h2>Podgląd przed importem</h2>
            <p className="small">
              Słowa: <strong>{preview.words.length}</strong> (duplikatów: {preview.words.filter((w) => w.isDuplicate).length}) ·
              Zdania: <strong>{preview.sentences.length}</strong> (bez pasującego słowa: {preview.sentences.filter((s) => s.missingParent).length}) ·
              Błędy: <strong>{preview.errors.length}</strong>
            </p>

            {preview.errors.length > 0 && (
              <div className="notice warn small">
                {preview.errors.slice(0, 8).map((err, i) => <div key={i}>{err}</div>)}
              </div>
            )}

            {preview.words.length > 0 && (
              <>
                <h3>Słowa (pierwsze 15)</h3>
                <ul className="list small">
                  {preview.words.slice(0, 15).map((w) => (
                    <li key={`w-${w.rowNumber}`} className="list-item">
                      <span className="hanzi-line" lang="zh-CN">{w.hanzi}</span>
                      <span className="grow">
                        {w.pinyin} {w.meaningPl}
                        {w.isDuplicate && <span className="badge warn ml">duplikat</span>}
                        {w.warnings.map((warn) => <span key={warn} className="badge warn ml">{warn}</span>)}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}

            {preview.sentences.length > 0 && (
              <>
                <h3>Zdania (pierwsze 15)</h3>
                <ul className="list small">
                  {preview.sentences.slice(0, 15).map((s) => (
                    <li key={`s-${s.rowNumber}`} className="list-item">
                      <span className="grow">
                        <span lang="zh-CN">{s.hanzi}</span> → <span className="muted">{s.parentWordHanzi || '?'}</span>
                        {s.warnings.map((warn) => <span key={warn} className="badge warn ml">{warn}</span>)}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}

            <div className="actions">
              <button
                className="btn primary"
                type="button"
                onClick={() => void handleConfirmImport()}
                disabled={preview.words.length === 0 && preview.sentences.length === 0}
              >
                Potwierdź import
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
