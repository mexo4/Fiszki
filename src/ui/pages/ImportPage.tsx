import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { Link } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { createLibrary, listLibraries } from '../../db/libraries';
import { loadHskDict } from '../../autofill/dict';
import { ANKI_LIBRARY_ID } from '../../model/types';
import {
  buildImportPreview,
  executeImport,
  guessMapping,
  parseDelimitedText,
  type Delimiter,
  type ImportField,
  type ImportMapping,
  type ImportPreview,
  type ImportResult,
} from '../../import/csvImport';
import { parseApkgBytes } from '../../import/apkgImport';

const FIELD_LABELS: Array<{ value: ImportField; label: string }> = [
  { value: 'ignore', label: '— pomiń —' },
  { value: 'kind', label: 'Typ wiersza (słowo/zdanie)' },
  { value: 'wordHanzi', label: 'Słowo: hanzi' },
  { value: 'wordPinyin', label: 'Słowo: pinyin' },
  { value: 'wordMeaningPl', label: 'Słowo: znaczenie' },
  { value: 'wordExtraMeanings', label: 'Słowo: dodatkowe znaczenia' },
  { value: 'wordHsk', label: 'Słowo: poziom HSK' },
  { value: 'wordTopics', label: 'Słowo: tematy' },
  { value: 'wordNotes', label: 'Słowo: notatki' },
  { value: 'sentenceHanzi', label: 'Zdanie: chiński' },
  { value: 'sentencePinyin', label: 'Zdanie: pinyin' },
  { value: 'sentenceTranslationPl', label: 'Zdanie: tłumaczenie' },
  { value: 'sentenceNotes', label: 'Zdanie: notatki' },
];

/**
 * Widok 9: import z plików Anki `.apkg` (także nowoczesne Anki 23+ z kompresją zstd)
 * oraz CSV / TSV (w tym eksport tekstowy z Anki).
 */
export function ImportPage() {
  const existingWords = useLiveQuery(() => db.words.toArray(), []);
  const libraries = useLiveQuery(() => listLibraries(db), []);
  const [targetLibraryId, setTargetLibraryId] = useState(ANKI_LIBRARY_ID);
  const [newLibName, setNewLibName] = useState('');
  const [rawText, setRawText] = useState('');
  const [delimiter, setDelimiter] = useState<'auto' | Delimiter>('auto');
  const [mapping, setMapping] = useState<ImportMapping | null>(null);
  const [apkgPreview, setApkgPreview] = useState<ImportPreview | null>(null);
  const [apkgSkipDuplicates, setApkgSkipDuplicates] = useState(true);
  const [createDeckName, setCreateDeckName] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  const [dictReady, setDictReady] = useState(false);

  // Ładujemy słownik offline HSK przy otwarciu Importu, żeby CSV/TSV też od razu uzupełniało HSK i tematy.
  useEffect(() => {
    void loadHskDict().then(() => setDictReady(true));
  }, []);

  const table = useMemo(() => {
    if (apkgPreview || !rawText.trim()) return null;
    return parseDelimitedText(rawText, delimiter === 'auto' ? undefined : delimiter);
  }, [rawText, delimiter, apkgPreview]);

  const effectiveMapping = useMemo(() => {
    if (!table) return null;
    if (mapping && mapping.columns.length === table.columnCount) return mapping;
    return guessMapping(table);
  }, [table, mapping]);

  const csvPreview = useMemo(() => {
    if (!table || !effectiveMapping || !existingWords) return null;
    void dictReady;
    return buildImportPreview(table, effectiveMapping, existingWords);
  }, [table, effectiveMapping, existingWords, dictReady]);

  const preview = apkgPreview ?? csvPreview;
  const skipDuplicates = apkgPreview ? apkgSkipDuplicates : (effectiveMapping?.skipDuplicates ?? true);

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setResult(null);
    setErrorMsg('');

    if (/\.apkg$/i.test(file.name)) {
      setBusy(true);
      setRawText('');
      setMapping(null);
      try {
        const buffer = new Uint8Array(await file.arrayBuffer());
        const currentWords = existingWords ?? (await db.words.toArray());
        const parsed = await parseApkgBytes(buffer, file.name, currentWords);
        setApkgPreview(parsed);
        setCreateDeckName(parsed.suggestedDeckName ?? '');
      } catch (err) {
        setApkgPreview(null);
        setErrorMsg(`Nie udało się odczytać pliku .apkg: ${(err as Error).message}`);
      } finally {
        setBusy(false);
      }
      return;
    }

    setApkgPreview(null);
    const text = await file.text();
    setRawText(text);
    setMapping(null);
    setCreateDeckName(file.name.replace(/\.(csv|tsv|txt)$/i, ''));
  }

  function updateColumn(idx: number, field: ImportField) {
    if (!effectiveMapping) return;
    const cols = [...effectiveMapping.columns];
    cols[idx] = field;
    setMapping({ ...effectiveMapping, columns: cols });
  }

  async function handleConfirmImport() {
    if (!preview) return;
    setBusy(true);
    try {
      let libId = targetLibraryId;
      if (targetLibraryId === '__new__') {
        const createdLib = await createLibrary(db, newLibName);
        libId = createdLib.id;
        setTargetLibraryId(libId);
        setNewLibName('');
      }
      const res = await executeImport(db, preview, {
        skipDuplicates,
        createDeckName: createDeckName.trim() || undefined,
        libraryId: libId,
      });
      setResult(res);
      setApkgPreview(null);
      setRawText('');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h1>Import danych (.apkg / CSV / TSV)</h1>
      <p className="muted small">
        Wgraj bezpośrednio plik <strong>.apkg</strong> z Anki albo wklej CSV/TSV.
        Dane nigdy nie nadpisują istniejącej biblioteki bez potwierdzenia.
      </p>

      <div className="card form">
        <label>Wgraj plik .apkg / .csv / .tsv / .txt
          <input type="file" accept=".apkg,.csv,.tsv,.txt" onChange={(e) => void handleFileChange(e)} />
        </label>
        <label>…albo wklej zawartość CSV / TSV poniżej
          <textarea
            rows={5}
            value={rawText}
            placeholder={"hanzi\tpinyin\tznaczenie\tzdanie\ttłumaczenie\n学\txué\tuczyć się\t他是学生。\tOn jest uczniem."}
            onChange={(e) => { setRawText(e.target.value); setApkgPreview(null); setMapping(null); setResult(null); setErrorMsg(''); }}
          />
        </label>
        {!apkgPreview && (
          <label>Separator (dla CSV / TSV)
            <select value={delimiter} onChange={(e) => { setDelimiter(e.target.value as 'auto' | Delimiter); setMapping(null); }}>
              <option value="auto">Wykryj automatycznie</option>
              <option value={'\t'}>Tabulator (TSV / Anki)</option>
              <option value=";">Średnik (;)</option>
              <option value=",">Przecinek (,)</option>
            </select>
          </label>
        )}
      </div>

      {busy && <p className="muted">Przetwarzanie pliku…</p>}
      {errorMsg && <div className="notice warn" role="alert">{errorMsg}</div>}

      {result && (
        <div className="notice" role="status">
          <strong>Zakończono import:</strong> dodano {result.addedWords} słów, {result.addedSentences} zdań
          {result.skippedDuplicates > 0 ? `, pominięto ${result.skippedDuplicates} duplikatów` : ''}
          {result.createdDeckName ? ` · utworzono zestaw „${result.createdDeckName}”` : ''}.
          {result.errors.length > 0 && (
            <ul className="small error">
              {result.errors.slice(0, 10).map((err, i) => <li key={i}>{err}</li>)}
            </ul>
          )}
          <div className="actions">
            <Link className="btn small primary" to="/nauka?start=both">Rozpocznij naukę</Link>
            <Link className="btn small" to="/biblioteka">Przejdź do biblioteki</Link>
          </div>
        </div>
      )}

      {table && effectiveMapping && !apkgPreview && (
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
                <div className="small muted">Kolumna {idx + 1}: <strong>{table.rows[0]?.[idx]?.slice(0, 50) || '—'}</strong></div>
                <select value={field} onChange={(e) => updateColumn(idx, e.target.value as ImportField)}>
                  {FIELD_LABELS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                </select>
              </div>
            ))}
          </div>
        </div>
      )}

      {preview && (
        <div className="card form">
          <h2>Podgląd przed importem{apkgPreview ? ' (.apkg)' : ''}</h2>
          <p className="small">
            Słowa: <strong>{preview.words.length}</strong> (duplikatów: {preview.words.filter((w) => w.isDuplicate).length}) ·
            Zdania: <strong>{preview.sentences.length}</strong> (bez pasującego słowa: {preview.sentences.filter((s) => s.missingParent).length}) ·
            Błędy: <strong>{preview.errors.length}</strong>
          </p>

          <label className="chip-check">
            <input
              type="checkbox"
              checked={skipDuplicates}
              onChange={(e) => {
                if (apkgPreview) setApkgSkipDuplicates(e.target.checked);
                else if (effectiveMapping) setMapping({ ...effectiveMapping, skipDuplicates: e.target.checked });
              }}
            />
            <span>Pomijaj potencjalne duplikaty (te same hanzi)</span>
          </label>

          <label>Docelowa biblioteka
            <select value={targetLibraryId} onChange={(e) => setTargetLibraryId(e.target.value)}>
              {(libraries ?? []).map((lib) => (
                <option key={lib.id} value={lib.id}>{lib.name}</option>
              ))}
              <option value="__new__">+ Utwórz nową bibliotekę…</option>
            </select>
          </label>
          {targetLibraryId === '__new__' && (
            <label>Nazwa nowej biblioteki
              <input
                value={newLibName}
                onChange={(e) => setNewLibName(e.target.value)}
                placeholder="np. Podręcznik HSK 2"
                required
              />
            </label>
          )}

          <label>Utwórz zestaw z zaimportowanych słów (opcjonalnie)
            <input
              value={createDeckName}
              onChange={(e) => setCreateDeckName(e.target.value)}
              placeholder="np. Mastering Chinese 01"
            />
          </label>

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
                      <span className="pinyin">{w.pinyin}</span> {w.meaningPl}
                      {w.hskLevel && <span className="badge ml">HSK {w.hskLevel}</span>}
                      {w.topics.map((t) => <span key={t} className="badge ml">{t}</span>)}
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
                      <span lang="zh-CN">{s.hanzi}</span> →{' '}
                      <span className="muted">
                        {(s.parentWordHanzis && s.parentWordHanzis.length > 0 ? s.parentWordHanzis : [s.parentWordHanzi || '?']).join(', ')}
                      </span>
                      <div className="muted">{s.pinyin} · {s.translationPl}</div>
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
              disabled={busy || (preview.words.length === 0 && preview.sentences.length === 0)}
            >
              Potwierdź import
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
