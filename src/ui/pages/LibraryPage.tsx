import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { clearAllData } from '../../db/backup';
import { createLibrary, deleteLibrary, listLibraries, moveWordsToLibrary, renameLibrary } from '../../db/libraries';
import {
  applyHiddenCutoffRule,
  autoLinkSentencesToWords,
  countDuplicateCards,
  deleteSentence,
  deleteSentencesBulk,
  deleteWord,
  deleteWordsBulk,
  mergeDuplicateCards,
  missingSentenceFields,
  missingWordFields,
  setWordsHidden,
  unhideNextWords,
  type HideDirection,
} from '../../db/library';
import { syncWithGist } from '../../db/sync';
import { loadSettings, saveSettings } from '../../model/settings';
import { sentenceMatches, stripDuplicatedPinyin, wordMatches } from '../../model/search';
import { MASTERY_LABELS, masteryOf } from '../../model/mastery';
import { PRIVATE_LIBRARY_ID, sentenceKey, sentenceWordIds, wordKey, wordLibraryId, type CardKey, type Mastery, type Progress } from '../../model/types';
import { MissingBadges } from '../components/MissingBadges';
import { SpeakButton } from '../components/SpeakButton';

type Tab = 'words' | 'sentences';
type VisibilityFilter = 'active' | 'all' | 'hidden';
const PAGE = 100;

/**
 * Biblioteka: wyszukiwanie, filtry, wiele bibliotek (Prywatna, Anki, własne),
 * przenoszenie słów między bibliotekami, szybkie usuwanie oraz reguły ukrywania.
 */
export function LibraryPage() {
  const [tab, setTab] = useState<Tab>('words');
  const [query, setQuery] = useState('');
  const [libraryFilter, setLibraryFilter] = useState('all');
  const [hskFilter, setHskFilter] = useState('all');
  const [topicFilter, setTopicFilter] = useState('all');
  const [deckFilter, setDeckFilter] = useState('all');
  const [masteryFilter, setMasteryFilter] = useState<'all' | Mastery>('all');
  const [visibility, setVisibility] = useState<VisibilityFilter>('active');
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [onlyDifficult, setOnlyDifficult] = useState(false);
  const [limit, setLimit] = useState(PAGE);

  // Zaznaczanie zbiorcze (usuwanie, ukrywanie, przenoszenie do biblioteki)
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [moveTargetLibId, setMoveTargetLibId] = useState('');

  // Panel zarządzania bibliotekami
  const [showLibrariesPanel, setShowLibrariesPanel] = useState(false);
  const [newLibName, setNewLibName] = useState('');
  const [editingLibId, setEditingLibId] = useState<string | null>(null);
  const [editingLibName, setEditingLibName] = useState('');

  // Panel ogólnych reguł ukrywania
  const [showHideRules, setShowHideRules] = useState(false);
  const [cutoffWordId, setCutoffWordId] = useState('');
  const [cutoffDirection, setCutoffDirection] = useState<HideDirection>('after');
  const [resetOpposite, setResetOpposite] = useState(true);
  const [ruleStatus, setRuleStatus] = useState('');

  const data = useLiveQuery(async () => {
    const [libraries, words, sentences, progressList, decks, deckItems] = await Promise.all([
      listLibraries(db),
      db.words.orderBy('createdAt').toArray(),
      db.sentences.orderBy('createdAt').toArray(),
      db.progress.toArray(),
      db.decks.orderBy('name').toArray(),
      db.deckItems.toArray(),
    ]);
    return { libraries, words, sentences, progressList, decks, deckItems };
  });

  const derived = useMemo(() => {
    if (!data) return null;
    const libsById = new Map(data.libraries.map((l) => [l.id, l]));
    const wordsById = new Map(data.words.map((w) => [w.id, w]));
    const pMap = new Map<CardKey, Progress>(data.progressList.map((p) => [p.cardKey, p]));
    const sentenceCount = new Map<string, number>();
    for (const s of data.sentences) {
      for (const wid of sentenceWordIds(s)) {
        sentenceCount.set(wid, (sentenceCount.get(wid) ?? 0) + 1);
      }
    }
    const topicSet = new Set<string>();
    for (const w of data.words) for (const t of w.topics) topicSet.add(t);
    const deckWordIds = new Map<string, Set<string>>();
    for (const di of data.deckItems) {
      const set = deckWordIds.get(di.deckId) ?? new Set<string>();
      set.add(di.wordId);
      deckWordIds.set(di.deckId, set);
    }
    const libWordCounts = new Map<string, number>();
    for (const w of data.words) {
      const lid = wordLibraryId(w);
      libWordCounts.set(lid, (libWordCounts.get(lid) ?? 0) + 1);
    }
    const hiddenCount = data.words.filter(
      (w) => w.hidden && (libraryFilter === 'all' || wordLibraryId(w) === libraryFilter),
    ).length;
    const dupCounts = countDuplicateCards(data.words, data.sentences, libraryFilter);
    const globalDupCounts = libraryFilter === 'all'
      ? dupCounts
      : countDuplicateCards(data.words, data.sentences, 'all');
    return {
      libsById,
      wordsById,
      pMap,
      sentenceCount,
      topics: [...topicSet].sort((a, b) => a.localeCompare(b, 'pl')),
      deckWordIds,
      libWordCounts,
      hiddenCount,
      dupCounts,
      globalDupCounts,
    };
  }, [data, libraryFilter]);

  if (!data || !derived) return <p className="muted">Ładowanie…</p>;

  const { libraries, words, sentences, decks } = data;
  const { libsById, wordsById, pMap, sentenceCount, topics, deckWordIds, libWordCounts, hiddenCount, dupCounts, globalDupCounts } = derived;
  const allowedDeckWords = deckFilter !== 'all' ? deckWordIds.get(deckFilter) ?? new Set<string>() : null;
  const wordsInScope = libraryFilter === 'all' ? words : words.filter((w) => wordLibraryId(w) === libraryFilter);
  const effectiveCutoffId = cutoffWordId && wordsInScope.some((w) => w.id === cutoffWordId) ? cutoffWordId : (wordsInScope[0]?.id ?? '');
  const effectiveMoveLib = moveTargetLibId && libsById.has(moveTargetLibId) ? moveTargetLibId : (libraries[0]?.id ?? PRIVATE_LIBRARY_ID);

  const filteredWords = words.filter((w) => {
    if (libraryFilter !== 'all' && wordLibraryId(w) !== libraryFilter) return false;
    const isHidden = Boolean(w.hidden);
    if (visibility === 'active' && isHidden) return false;
    if (visibility === 'hidden' && !isHidden) return false;
    if (!wordMatches(w, query)) return false;
    if (allowedDeckWords && !allowedDeckWords.has(w.id)) return false;
    if (hskFilter === 'missing' && w.hskLevel !== null) return false;
    if (hskFilter !== 'all' && hskFilter !== 'missing' && w.hskLevel !== Number(hskFilter)) return false;
    if (topicFilter === 'missing' && w.topics.length > 0) return false;
    if (topicFilter !== 'all' && topicFilter !== 'missing' && !w.topics.includes(topicFilter)) return false;
    const p = pMap.get(wordKey(w.id));
    if (masteryFilter !== 'all' && masteryOf(p) !== masteryFilter) return false;
    if (onlyDifficult && !p?.difficult) return false;
    if (onlyMissing && missingWordFields(w).length === 0) return false;
    return true;
  });

  const filteredSentences = sentences.filter((s) => {
    const linkedWords = sentenceWordIds(s).map((wid) => wordsById.get(wid)).filter((w): w is NonNullable<typeof w> => Boolean(w));
    const w = linkedWords[0];
    if (libraryFilter !== 'all' && !linkedWords.some((lw) => wordLibraryId(lw) === libraryFilter)) return false;
    const allHidden = linkedWords.length > 0 && linkedWords.every((lw) => Boolean(lw.hidden));
    if (visibility === 'active' && allHidden) return false;
    if (visibility === 'hidden' && !allHidden) return false;
    if (!sentenceMatches(s, query) && !linkedWords.some((lw) => wordMatches(lw, query))) return false;
    if (allowedDeckWords && !linkedWords.some((lw) => allowedDeckWords.has(lw.id))) return false;
    if (hskFilter === 'missing' && w?.hskLevel !== null) return false;
    if (hskFilter !== 'all' && hskFilter !== 'missing' && !linkedWords.some((lw) => lw.hskLevel === Number(hskFilter))) return false;
    if (topicFilter === 'missing' && (w?.topics.length ?? 0) > 0) return false;
    if (topicFilter !== 'all' && topicFilter !== 'missing' && !linkedWords.some((lw) => lw.topics.includes(topicFilter))) return false;
    const p = pMap.get(sentenceKey(s.id));
    if (masteryFilter !== 'all' && masteryOf(p) !== masteryFilter) return false;
    if (onlyDifficult && !p?.difficult) return false;
    if (onlyMissing && missingSentenceFields(s).length === 0) return false;
    return true;
  });

  const total = tab === 'words' ? filteredWords.length : filteredSentences.length;
  const visibleIds = tab === 'words' ? filteredWords.map((w) => w.id) : filteredSentences.map((s) => s.id);
  const hasFilters = libraryFilter !== 'all' || hskFilter !== 'all' || topicFilter !== 'all' || deckFilter !== 'all' || masteryFilter !== 'all' || visibility !== 'active' || onlyMissing || onlyDifficult;

  function switchTab(next: Tab) {
    setTab(next);
    setSelectedIds(new Set());
  }

  function resetFilters() {
    setQuery(''); setLibraryFilter('all'); setHskFilter('all'); setTopicFilter('all'); setDeckFilter('all');
    setMasteryFilter('all'); setVisibility('active'); setOnlyMissing(false); setOnlyDifficult(false); setLimit(PAGE);
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function toggleSelectMode() {
    setSelectMode((v) => !v);
    setSelectedIds(new Set());
  }

  async function handleQuickDeleteWord(id: string, hanzi: string, sCount: number) {
    const msg = sCount > 0
      ? `Usunąć słowo „${hanzi}” razem z ${sCount} przypisanymi zdaniami?`
      : `Usunąć słowo „${hanzi}”?`;
    if (!window.confirm(msg)) return;
    await deleteWord(db, id);
  }

  async function handleQuickDeleteSentence(id: string, hanzi: string) {
    if (!window.confirm(`Usunąć zdanie „${hanzi}”? Słowo zostanie w bibliotece.`)) return;
    await deleteSentence(db, id);
  }

  async function handleDeleteSelected() {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    const msg = tab === 'words'
      ? `Usunąć ${ids.length} zaznaczonych słów (razem z ich zdaniami i postępami)?`
      : `Usunąć ${ids.length} zaznaczonych zdań? Słowa zostaną w bibliotece.`;
    if (!window.confirm(msg)) return;
    if (tab === 'words') {
      await deleteWordsBulk(db, ids);
    } else {
      await deleteSentencesBulk(db, ids);
    }
    setSelectedIds(new Set());
    setSelectMode(false);
  }

  async function handleHideSelected(hidden: boolean) {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    const changed = await setWordsHidden(db, ids, hidden);
    setRuleStatus(hidden ? `Ukryto ${changed} słów.` : `Odkryto ${changed} słów.`);
    setSelectedIds(new Set());
    setSelectMode(false);
  }

  async function handleMoveSelected() {
    const ids = [...selectedIds];
    if (ids.length === 0 || !effectiveMoveLib) return;
    const moved = await moveWordsToLibrary(db, ids, effectiveMoveLib);
    const libName = libsById.get(effectiveMoveLib)?.name ?? '';
    setRuleStatus(`Przeniesiono ${moved} słów do biblioteki „${libName}”.`);
    setSelectedIds(new Set());
    setSelectMode(false);
  }

  async function handleDeleteAllLibrary() {
    if (words.length === 0 && sentences.length === 0) return;
    if (!window.confirm(`Usunąć WSZYSTKIE fiszki z biblioteki (${words.length} słów i ${sentences.length} zdań)? Tego nie da się cofnąć.`)) return;
    await clearAllData(db);
    setSelectedIds(new Set());
    setSelectMode(false);
  }

  async function handleApplyCutoffRule() {
    if (!effectiveCutoffId) return;
    const cutoffWord = wordsById.get(effectiveCutoffId);
    const scopeLib = libraryFilter !== 'all' ? libraryFilter : undefined;
    const res = await applyHiddenCutoffRule(db, effectiveCutoffId, cutoffDirection, resetOpposite, scopeLib);
    const dirLabel = cutoffDirection === 'after' ? 'po słowie' : 'przed słowem';
    setRuleStatus(`Reguła zastosowana (${dirLabel} „${cutoffWord?.hanzi ?? '?'}”): widocznych ${res.visibleTotal}, ukrytych ${res.hiddenTotal}.`);
  }

  async function handleHideAfterWord(wordId: string, hanzi: string) {
    const scopeLib = libraryFilter !== 'all' ? libraryFilter : undefined;
    const res = await applyHiddenCutoffRule(db, wordId, 'after', true, scopeLib);
    setRuleStatus(`Ukryto słowa po „${hanzi}”: widocznych ${res.visibleTotal}, ukrytych ${res.hiddenTotal}.`);
  }

  async function handleUnhideNext(n: number) {
    const scopeLib = libraryFilter !== 'all' ? libraryFilter : undefined;
    const count = await unhideNextWords(db, n, scopeLib);
    setRuleStatus(count > 0 ? `Odkryto kolejne ${count} słów.` : 'Brak ukrytych słów.');
  }

  async function handleUnhideAll() {
    const hiddenIds = wordsInScope.filter((w) => w.hidden).map((w) => w.id);
    const count = await setWordsHidden(db, hiddenIds, false);
    setRuleStatus(`Odkryto wszystkie ukryte słowa (${count}).`);
  }

  async function handleCreateLibrary(e: FormEvent) {
    e.preventDefault();
    try {
      const created = await createLibrary(db, newLibName);
      setNewLibName('');
      setLibraryFilter(created.id);
      setRuleStatus(`Utworzono bibliotekę „${created.name}”.`);
    } catch (err) {
      setRuleStatus((err as Error).message);
    }
  }

  async function handleSaveLibRename(id: string) {
    try {
      await renameLibrary(db, id, editingLibName);
      setEditingLibId(null);
    } catch (err) {
      setRuleStatus((err as Error).message);
    }
  }

  async function handleDeleteCustomLib(id: string, name: string) {
    const cnt = libWordCounts.get(id) ?? 0;
    const msg = cnt > 0
      ? `Usunąć bibliotekę „${name}”? Jej ${cnt} słów zostanie przeniesionych do biblioteki „Prywatna”.`
      : `Usunąć pustą bibliotekę „${name}”?`;
    if (!window.confirm(msg)) return;
    await deleteLibrary(db, id, PRIVATE_LIBRARY_ID);
    if (libraryFilter === id) setLibraryFilter('all');
    setRuleStatus(`Usunięto bibliotekę „${name}”.`);
  }

  async function handleMergeDuplicates() {
    const res = await mergeDuplicateCards(db, {
      libraryId: libraryFilter !== 'all' ? libraryFilter : undefined,
    });
    const totalRemoved = res.removedWordDuplicates + res.removedSentenceDuplicates;
    if (totalRemoved === 0) {
      if (libraryFilter !== 'all' && globalDupCounts.totalExtraCards > 0) {
        setRuleStatus(
          `W tej bibliotece nie ma duplikatów — przełącz filtr wyżej na „Wszystkie”, aby scalić ${globalDupCounts.totalExtraCards} duplikatów między bibliotekami.`,
        );
      } else {
        setRuleStatus('Brak zduplikowanych słów ani zdań do scalenia.');
      }
      return;
    }

    const parts: string[] = [];
    if (res.removedWordDuplicates > 0) {
      parts.push(`scalono ${res.removedWordDuplicates} zduplikowanych słów`);
    }
    if (res.removedSentenceDuplicates > 0) {
      parts.push(`scalono ${res.removedSentenceDuplicates} zduplikowanych zdań`);
    }
    setRuleStatus(`Gotowe: ${parts.join(' oraz ')} (znaczenia, powiązania i postępy zachowane).`);

    // Jeśli włączona jest auto-synchronizacja, zapisz od razu oczyszczoną bazę w Gist.
    const s = loadSettings();
    if (s.syncAuto && s.syncToken.trim() && navigator.onLine) {
      void syncWithGist(db, s.syncToken, s.syncGistId)
        .then((syncRes) => {
          const latest = loadSettings();
          saveSettings({ ...latest, syncGistId: syncRes.gistId, lastSyncedAt: syncRes.syncedAt });
        })
        .catch(() => {});
    }
  }

  async function handleAutoLinkSentences() {
    const res = await autoLinkSentencesToWords(db, 2);
    const parts: string[] = [];
    if (res.convertedToSentences > 0) parts.push(`zamieniono ${res.convertedToSentences} zdań zapisanych jako słowa`);
    if (res.fixedMeanings > 0) parts.push(`uzupełniono ${res.fixedMeanings} brakujących znaczeń`);
    if (res.linkedPairs > 0) parts.push(`dodano ${res.linkedPairs} powiązań zdań (limit: 2 na słowo)`);
    setRuleStatus(parts.length > 0 ? `Naprawiono: ${parts.join(', ')}.` : 'Wszystkie pasujące zdania i znaczenia są już uzupełnione (limit: 2 zdania na słowo).');
  }

  return (
    <section>
      <div className="section-head">
        <h1>Biblioteka</h1>
        <div className="actions tight">
          <button
            type="button"
            className={`btn small ${showLibrariesPanel ? 'primary' : ''}`}
            onClick={() => setShowLibrariesPanel((v) => !v)}
          >
            Biblioteki ({libraries.length})
          </button>
          {(words.length > 0 || sentences.length > 0) && (
            <button
              type="button"
              className={`btn small ${dupCounts.totalExtraCards > 0 ? 'ok' : ''}`}
              onClick={() => void handleMergeDuplicates()}
              title="Bezstratnie łączy powtarzające się słowa oraz powtarzające się zdania (zachowując znaczenia, powiązania i postępy)"
            >
              Scal duplikaty{dupCounts.totalExtraCards > 0 ? ` (${dupCounts.totalExtraCards})` : ''}
            </button>
          )}
          {words.length > 0 && (
            <button
              type="button"
              className="btn small"
              onClick={() => void handleAutoLinkSentences()}
              title="Zamienia błędnie zaimportowane zdania-słowa, uzupełnia brakujące znaczenia i łączy zdania (max 2 na słowo)"
            >
              Napraw i połącz (max 2)
            </button>
          )}
          {words.length > 0 && (
            <>
              <button
                type="button"
                className={`btn small ${showHideRules ? 'primary' : ''}`}
                onClick={() => setShowHideRules((v) => !v)}
              >
                Ukrywanie{hiddenCount > 0 ? ` (${hiddenCount})` : ''}
              </button>
              <button
                type="button"
                className={`btn small ${selectMode ? 'primary' : ''}`}
                onClick={toggleSelectMode}
              >
                {selectMode ? 'Anuluj' : 'Zaznacz'}
              </button>
              <button
                type="button"
                className="btn small danger"
                onClick={() => void handleDeleteAllLibrary()}
                title="Usuwa całą bibliotekę w jednej transakcji"
              >
                Usuń wszystkie ({words.length})
              </button>
            </>
          )}
          <Link className="btn primary small" to="/slowo/nowe">+ Słowo</Link>
        </div>
      </div>

      {/* Pigułki szybkiego przełączania bibliotek */}
      <div className="lib-pills" role="group" aria-label="Filtr bibliotek">
        <button
          type="button"
          className={`chip-btn ${libraryFilter === 'all' ? 'active' : ''}`}
          onClick={() => { setLibraryFilter('all'); setLimit(PAGE); }}
        >
          Wszystkie ({words.length})
        </button>
        {libraries.map((lib) => (
          <button
            key={lib.id}
            type="button"
            className={`chip-btn ${libraryFilter === lib.id ? 'active' : ''}`}
            onClick={() => { setLibraryFilter(lib.id); setLimit(PAGE); }}
          >
            {lib.name} ({libWordCounts.get(lib.id) ?? 0})
          </button>
        ))}
      </div>

      {showLibrariesPanel && (
        <div className="card form rule-panel">
          <h3>Zarządzaj bibliotekami</h3>
          <form className="form-row" onSubmit={handleCreateLibrary}>
            <input
              className="grow"
              placeholder="Nowa biblioteka, np. HSK 2 / Podręcznik"
              value={newLibName}
              onChange={(e) => setNewLibName(e.target.value)}
              required
            />
            <button className="btn primary small" type="submit">Dodaj bibliotekę</button>
          </form>
          <ul className="list small">
            {libraries.map((lib) => (
              <li key={lib.id} className="list-row">
                {editingLibId === lib.id ? (
                  <div className="form-row grow">
                    <input className="grow" value={editingLibName} onChange={(e) => setEditingLibName(e.target.value)} />
                    <button type="button" className="btn primary small" onClick={() => void handleSaveLibRename(lib.id)}>Zapisz</button>
                    <button type="button" className="btn small" onClick={() => setEditingLibId(null)}>Anuluj</button>
                  </div>
                ) : (
                  <>
                    <span className="grow">
                      <strong>{lib.name}</strong>{' '}
                      <span className="muted">({libWordCounts.get(lib.id) ?? 0} słów)</span>
                    </span>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => { setEditingLibId(lib.id); setEditingLibName(lib.name); }}
                    >
                      Zmień nazwę
                    </button>
                    {!lib.isBuiltin && (
                      <button
                        type="button"
                        className="btn small danger"
                        onClick={() => void handleDeleteCustomLib(lib.id, lib.name)}
                      >
                        Usuń
                      </button>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {showHideRules && wordsInScope.length > 0 && (
        <div className="card form rule-panel">
          <h3>
            Reguły ukrywania słów
            {libraryFilter !== 'all' ? ` (${libsById.get(libraryFilter)?.name ?? ''})` : ''}
          </h3>
          <p className="small muted">
            Ukryte słowa zostają w bibliotece, ale nie pojawiają się w nauce ani w domyślnym widoku.
          </p>
          <div className="form-row">
            <label className="grow">Działanie
              <select value={cutoffDirection} onChange={(e) => setCutoffDirection(e.target.value as HideDirection)}>
                <option value="after">Ukryj wszystkie słowa PO wybranym (zostaw do niego)</option>
                <option value="before">Ukryj wszystkie słowa PRZED wybranym (zostaw od niego)</option>
              </select>
            </label>
            <label className="grow">Słowo graniczne
              <select value={effectiveCutoffId} onChange={(e) => setCutoffWordId(e.target.value)}>
                {wordsInScope.map((w, idx) => (
                  <option key={w.id} value={w.id}>
                    {idx + 1}. {w.hanzi} — {w.pinyin || '—'} ({w.meaningPl || 'bez znaczenia'})
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="chip-check">
            <input type="checkbox" checked={resetOpposite} onChange={(e) => setResetOpposite(e.target.checked)} />
            <span>Odkryj słowa po drugiej stronie granicy</span>
          </label>
          <div className="actions tight">
            <button type="button" className="btn primary small" onClick={() => void handleApplyCutoffRule()}>
              Zastosuj regułę
            </button>
            {hiddenCount > 0 && (
              <>
                <button type="button" className="btn small" onClick={() => void handleUnhideNext(5)}>
                  Odkryj kolejne 5
                </button>
                <button type="button" className="btn small" onClick={() => void handleUnhideAll()}>
                  Odkryj wszystkie ({hiddenCount})
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {ruleStatus && <p className="notice small" role="status">{ruleStatus}</p>}

      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'words'} className={tab === 'words' ? 'active' : ''}
          onClick={() => switchTab('words')}>Słowa ({wordsInScope.length - hiddenCount}{hiddenCount > 0 ? ` / ${wordsInScope.length}` : ''})</button>
        <button role="tab" aria-selected={tab === 'sentences'} className={tab === 'sentences' ? 'active' : ''}
          onClick={() => switchTab('sentences')}>Zdania ({filteredSentences.length})</button>
      </div>

      <input
        className="search" type="search" value={query}
        placeholder="Szukaj: 学, xue, uczyć, szkoła…"
        onChange={(e) => { setQuery(e.target.value); setLimit(PAGE); }}
        aria-label="Szukaj w bibliotece"
      />

      <div className="filters-row">
        <select aria-label="Widoczność" value={visibility} onChange={(e) => setVisibility(e.target.value as VisibilityFilter)}>
          <option value="active">Widoczne: aktywne</option>
          <option value="all">Widoczne: wszystkie</option>
          <option value="hidden">Widoczne: tylko ukryte ({hiddenCount})</option>
        </select>
        <select aria-label="Filtr HSK" value={hskFilter} onChange={(e) => setHskFilter(e.target.value)}>
          <option value="all">HSK: wszystkie</option>
          <option value="missing">HSK: brak</option>
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <option key={n} value={n}>HSK {n}</option>)}
        </select>
        <select aria-label="Filtr tematu" value={topicFilter} onChange={(e) => setTopicFilter(e.target.value)}>
          <option value="all">Temat: wszystkie</option>
          <option value="missing">Temat: brak</option>
          {topics.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select aria-label="Filtr zestawu" value={deckFilter} onChange={(e) => setDeckFilter(e.target.value)}>
          <option value="all">Zestaw: wszystkie</option>
          {decks.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </div>

      <div className="filters-checks small">
        <select
          aria-label="Filtr opanowania"
          className="compact-select"
          value={masteryFilter}
          onChange={(e) => setMasteryFilter(e.target.value as 'all' | Mastery)}
        >
          <option value="all">Stan: wszystkie</option>
          {(Object.keys(MASTERY_LABELS) as Mastery[]).map((m) => (
            <option key={m} value={m}>{MASTERY_LABELS[m]}</option>
          ))}
        </select>
        <label className="chip-check">
          <input type="checkbox" checked={onlyDifficult} onChange={(e) => setOnlyDifficult(e.target.checked)} />
          <span>Tylko trudne</span>
        </label>
        <label className="chip-check">
          <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />
          <span>Tylko z brakami</span>
        </label>
        {hasFilters && <button type="button" className="link-btn small" onClick={resetFilters}>Wyczyść filtry</button>}
        <span className="muted grow right-text">
          Wyniki: {total}{hiddenCount > 0 && visibility === 'active' ? ` (ukrytych: ${hiddenCount})` : ''}
        </span>
      </div>

      {selectMode && (
        <div className="bulk-bar">
          <span className="small">Zaznaczono: <strong>{selectedIds.size}</strong></span>
          <div className="actions tight">
            <button type="button" className="btn small" onClick={() => setSelectedIds(new Set(visibleIds))}>
              Zaznacz wszystkie ({visibleIds.length})
            </button>
            <button type="button" className="btn small" onClick={() => setSelectedIds(new Set())} disabled={selectedIds.size === 0}>
              Odznacz
            </button>
            {tab === 'words' && (
              <>
                <button type="button" className="btn small" onClick={() => void handleHideSelected(true)} disabled={selectedIds.size === 0}>
                  Ukryj ({selectedIds.size})
                </button>
                <button type="button" className="btn small" onClick={() => void handleHideSelected(false)} disabled={selectedIds.size === 0}>
                  Odkryj ({selectedIds.size})
                </button>
                <select
                  aria-label="Docelowa biblioteka przeniesienia"
                  className="compact-select"
                  value={effectiveMoveLib}
                  onChange={(e) => setMoveTargetLibId(e.target.value)}
                >
                  {libraries.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
                <button type="button" className="btn small" onClick={() => void handleMoveSelected()} disabled={selectedIds.size === 0}>
                  Przenieś
                </button>
              </>
            )}
            <button type="button" className="btn small danger" onClick={() => void handleDeleteSelected()} disabled={selectedIds.size === 0}>
              Usuń zaznaczone ({selectedIds.size})
            </button>
          </div>
        </div>
      )}

      {tab === 'words' ? (
        <ul className="list">
          {filteredWords.slice(0, limit).map((w) => {
            const p = pMap.get(wordKey(w.id));
            const sCount = sentenceCount.get(w.id) ?? 0;
            const libName = libsById.get(wordLibraryId(w))?.name;
            return (
              <li key={w.id} className={`list-row ${w.hidden ? 'is-hidden-row' : ''}`}>
                {selectMode && (
                  <input
                    type="checkbox"
                    className="row-check"
                    aria-label={`Zaznacz ${w.hanzi}`}
                    checked={selectedIds.has(w.id)}
                    onChange={() => toggleSelect(w.id)}
                  />
                )}
                <Link to={`/slowo/${w.id}`} className="list-item grow">
                  <span className="hanzi-sm" lang="zh-CN">{w.hanzi}</span>
                  <span className="grow">
                    <span className="pinyin">{w.pinyin}</span> {stripDuplicatedPinyin(w.pinyin, w.meaningPl)}
                    {libraryFilter === 'all' && libName && <span className="badge ml">{libName}</span>}
                    {w.hidden && <span className="badge warn ml">ukryte</span>}
                    {w.topics.map((t) => <span key={t} className="badge ml">{t}</span>)}
                    {p?.difficult && <span className="badge warn ml">trudna</span>}
                    <MissingBadges fields={missingWordFields(w)} />
                  </span>
                  <span className="muted small">{sCount} zd.</span>
                </Link>
                {showHideRules && (
                  <button
                    type="button"
                    className="btn small"
                    title={`Ukryj wszystkie słowa po „${w.hanzi}”`}
                    onClick={() => void handleHideAfterWord(w.id, w.hanzi)}
                  >
                    Ukryj po tym
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn sm eye-btn"
                  title={w.hidden ? `Odkryj słowo ${w.hanzi}` : `Ukryj słowo ${w.hanzi}`}
                  aria-label={w.hidden ? `Odkryj słowo ${w.hanzi}` : `Ukryj słowo ${w.hanzi}`}
                  onClick={() => void setWordsHidden(db, [w.id], !w.hidden)}
                >
                  {w.hidden ? '👁' : '🙈'}
                </button>
                <SpeakButton text={w.hanzi} label="" className="icon-btn sm" title={`Odtwórz wymowę: ${w.hanzi}`} />
                <button
                  type="button"
                  className="icon-btn sm del-btn"
                  title={`Usuń słowo ${w.hanzi}`}
                  aria-label={`Usuń słowo ${w.hanzi}`}
                  onClick={() => void handleQuickDeleteWord(w.id, w.hanzi, sCount)}
                >
                  🗑
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <ul className="list">
          {filteredSentences.slice(0, limit).map((s) => {
            const linkedWords = sentenceWordIds(s)
              .map((wid) => wordsById.get(wid))
              .filter((w): w is NonNullable<typeof w> => Boolean(w));
            const primary = linkedWords[0];
            const p = pMap.get(sentenceKey(s.id));
            return (
              <li key={s.id} className={`list-row ${primary?.hidden ? 'is-hidden-row' : ''}`}>
                {selectMode && (
                  <input
                    type="checkbox"
                    className="row-check"
                    aria-label={`Zaznacz ${s.hanzi}`}
                    checked={selectedIds.has(s.id)}
                    onChange={() => toggleSelect(s.id)}
                  />
                )}
                <Link to={`/slowo/${primary?.id ?? s.wordId}`} className="list-item grow">
                  <span className="grow">
                    <span className="hanzi-line" lang="zh-CN">{s.hanzi}</span>
                    <span className="small"> {s.translationPl}</span>
                    {primary?.hidden && <span className="badge warn ml">słowo ukryte</span>}
                    {p?.difficult && <span className="badge warn ml">trudne</span>}
                    <MissingBadges fields={missingSentenceFields(s)} />
                  </span>
                  <span className="small muted" title="Słowa powiązane ze zdaniem">
                    → {linkedWords.length > 0 ? linkedWords.map((lw) => lw.hanzi).join(', ') : '?'}
                  </span>
                </Link>
                <SpeakButton text={s.hanzi} label="" className="icon-btn sm" title={`Odtwórz wymowę zdania: ${s.hanzi}`} />
                <button
                  type="button"
                  className="icon-btn sm del-btn"
                  title={`Usuń zdanie ${s.hanzi}`}
                  aria-label={`Usuń zdanie ${s.hanzi}`}
                  onClick={() => void handleQuickDeleteSentence(s.id, s.hanzi)}
                >
                  🗑
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {total > limit && (
        <button className="btn" onClick={() => setLimit(limit + PAGE)}>Pokaż więcej ({total - limit})</button>
      )}
      {words.length === 0 && <p>Biblioteka jest pusta. <Link to="/slowo/nowe">Dodaj pierwsze słowo</Link>.</p>}
      {words.length > 0 && total === 0 && <p className="muted">Brak wyników dla wybranych filtrów.</p>}
    </section>
  );
}
