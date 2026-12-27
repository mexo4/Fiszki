import { useState } from 'react';
import { Link } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { listLibraries } from '../../db/libraries';
import { loadSampleData } from '../../db/seed';
import { clearActiveSession, loadActiveSession } from '../../session/activeSession';
import { stripDuplicatedPinyin } from '../../model/search';
import { wordLibraryId } from '../../model/types';
import { SpeakButton } from '../components/SpeakButton';

function pluralDecks(n: number): string {
  if (n === 1) return '1 zestaw';
  const last = n % 10;
  const lastTwo = n % 100;
  if (last >= 2 && last <= 4 && !(lastTwo >= 12 && lastTwo <= 14)) return `${n} zestawy`;
  return `${n} zestawów`;
}

/**
 * Strona główna:
 *  - przycisk wznowienia ostatniej sesji (jeśli przerwana po wyjściu),
 *  - podgląd fiszki w karuzeli 3D,
 *  - szybki wybór biblioteki (Wszystkie / Prywatna / Anki / własne) przed startem nauki.
 */
export function HomePage() {
  const data = useLiveQuery(async () => {
    const [libraries, words, sentences, decks] = await Promise.all([
      listLibraries(db),
      db.words.orderBy('createdAt').toArray(),
      db.sentences.count(),
      db.decks.count(),
    ]);
    return { libraries, words, sentences, decks };
  });
  const [selectedLibId, setSelectedLibId] = useState<'all' | string>('all');
  const [previewIdx, setPreviewIdx] = useState(0);
  const [previewFlipped, setPreviewFlipped] = useState(false);
  const [message, setMessage] = useState('');
  const [savedSession, setSavedSession] = useState(() => loadActiveSession());

  async function handleLoadSample() {
    try {
      const r = await loadSampleData(db);
      setMessage(`Wczytano ${r.words} słów i ${r.sentences} zdań.`);
    } catch (e) {
      setMessage((e as Error).message);
    }
  }

  if (!data) return <p className="muted">Ładowanie…</p>;

  const scopedByLib = selectedLibId === 'all'
    ? data.words
    : data.words.filter((w) => wordLibraryId(w) === selectedLibId);
  const activeWords = scopedByLib.filter((w) => !w.hidden);
  const hiddenCount = scopedByLib.length - activeWords.length;
  const previewList = (activeWords.length > 0 ? activeWords : scopedByLib).slice(0, 10);
  const safeIdx = previewList.length ? previewIdx % previewList.length : 0;
  const previewWord = previewList[safeIdx];

  const studyStartUrl = selectedLibId === 'all' ? '/nauka?start=both' : `/nauka?start=both&bib=${selectedLibId}`;
  const studyConfigUrl = selectedLibId === 'all' ? '/nauka' : `/nauka?bib=${selectedLibId}`;

  function movePreview(delta: number) {
    if (previewList.length === 0) return;
    setPreviewFlipped(false);
    setPreviewIdx((i) => (i + delta + previewList.length) % previewList.length);
  }

  return (
    <section className="home-wrap">
      {savedSession && (
        <div className="card resume-card">
          <div className="deck-row">
            <div className="grow">
              <strong>Niedokończona sesja</strong>
              <div className="small muted">
                Karta {savedSession.index + 1} / {savedSession.queueKeys.length} · Runda {savedSession.round} · Umiem: {savedSession.masteredKeys.length}
              </div>
            </div>
            <div className="actions tight">
              <Link className="btn primary small" to="/nauka?wznow=1">Wznów</Link>
              <button
                type="button"
                className="btn small"
                onClick={() => { clearActiveSession(); setSavedSession(null); }}
                title="Odrzuć zapisaną sesję"
              >
                ✕
              </button>
            </div>
          </div>
        </div>
      )}

      {previewWord ? (
        <div className="preview-section">
          <div
            key={previewWord.id}
            className={`preview-scene ${previewFlipped ? 'is-flipped' : ''}`}
            role="button"
            tabIndex={0}
            aria-label="Podgląd fiszki — kliknij, aby odwrócić"
            onClick={() => setPreviewFlipped((f) => !f)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPreviewFlipped((f) => !f); } }}
          >
            <div className="flip-inner">
              <div className="preview-card flip-face flip-front">
                <div className="preview-card-top">
                  <SpeakButton text={previewWord.hanzi} label="" className="icon-btn" title="Odtwórz wymowę" />
                  <Link
                    to={studyStartUrl}
                    className="icon-btn"
                    title="Ucz się na pełnym ekranie"
                    aria-label="Ucz się na pełnym ekranie"
                    onClick={(e) => e.stopPropagation()}
                  >
                    ⛶
                  </Link>
                </div>
                <div className="preview-card-body">
                  <div className="preview-hanzi" lang="zh-CN">{previewWord.hanzi}</div>
                </div>
                {previewList.length > 1 && (
                  <div className="preview-arrows" onClick={(e) => e.stopPropagation()}>
                    <button type="button" className="icon-btn sm" aria-label="Poprzednie słowo" onClick={() => movePreview(-1)}>‹</button>
                    <button type="button" className="icon-btn sm" aria-label="Następne słowo" onClick={() => movePreview(1)}>›</button>
                  </div>
                )}
              </div>
              <div className="preview-card flip-face flip-back">
                <div className="preview-card-top">
                  <SpeakButton text={previewWord.hanzi} label="" className="icon-btn" title="Odtwórz wymowę" />
                  <Link
                    to={studyStartUrl}
                    className="icon-btn"
                    title="Ucz się na pełnym ekranie"
                    aria-label="Ucz się na pełnym ekranie"
                    onClick={(e) => e.stopPropagation()}
                  >
                    ⛶
                  </Link>
                </div>
                <div className="preview-card-body">
                  <div className="pinyin big">{previewWord.pinyin || '—'}</div>
                  <div className="preview-meaning">{stripDuplicatedPinyin(previewWord.pinyin, previewWord.meaningPl) || '—'}</div>
                </div>
                {previewList.length > 1 && (
                  <div className="preview-arrows" onClick={(e) => e.stopPropagation()}>
                    <button type="button" className="icon-btn sm" aria-label="Poprzednie słowo" onClick={() => movePreview(-1)}>‹</button>
                    <button type="button" className="icon-btn sm" aria-label="Następne słowo" onClick={() => movePreview(1)}>›</button>
                  </div>
                )}
              </div>
            </div>
          </div>
          {previewList.length > 1 && (
            <div className="dots" aria-hidden="true">
              {previewList.map((w, i) => (
                <button
                  key={w.id}
                  type="button"
                  className={`dot ${i === safeIdx ? 'active' : ''}`}
                  onClick={() => { setPreviewFlipped(false); setPreviewIdx(i); }}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="preview-card empty-preview">
          <div className="preview-hanzi" lang="zh-CN">学</div>
          <p className="muted small">
            {data.words.length === 0
              ? 'Dodaj pierwsze słowo lub wczytaj przykłady, aby rozpocząć naukę.'
              : 'W wybranej bibliotece nie ma jeszcze słów.'}
          </p>
          <div className="actions">
            <Link className="btn primary" to="/slowo/nowe">+ Dodaj słowo</Link>
            {data.words.length === 0 && (
              <button className="btn" type="button" onClick={() => void handleLoadSample()}>Przykładowe dane</button>
            )}
          </div>
        </div>
      )}

      {message && <p className="notice" role="status">{message}</p>}

      <div className="home-heading">
        <h1>Fiszki 中文</h1>
        <p className="home-meta">
          {activeWords.length} słów{hiddenCount > 0 ? ` (${hiddenCount} ukrytych)` : ''} <span className="sep">|</span> {data.sentences} zdań <span className="sep">|</span> {pluralDecks(data.decks)}
        </p>
      </div>

      {/* Szybki przełącznik bibliotek */}
      <div className="lib-pills" role="group" aria-label="Wybierz bibliotekę">
        <button
          type="button"
          className={`chip-btn ${selectedLibId === 'all' ? 'active' : ''}`}
          onClick={() => { setSelectedLibId('all'); setPreviewIdx(0); setPreviewFlipped(false); }}
        >
          Wszystkie ({data.words.length})
        </button>
        {data.libraries.map((lib) => {
          const cnt = data.words.filter((w) => wordLibraryId(w) === lib.id).length;
          return (
            <button
              key={lib.id}
              type="button"
              className={`chip-btn ${selectedLibId === lib.id ? 'active' : ''}`}
              onClick={() => { setSelectedLibId(lib.id); setPreviewIdx(0); setPreviewFlipped(false); }}
            >
              {lib.name} ({cnt})
            </button>
          );
        })}
      </div>

      <div className="mode-list">
        <Link className="mode-card" to={studyStartUrl}>
          <span className="mode-icon ic-blue" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none">
              <rect x="3" y="6" width="13" height="11" rx="2" fill="#4255ff" />
              <rect x="8" y="9" width="13" height="11" rx="2" fill="#63d2ff" />
            </svg>
          </span>
          <span className="mode-label">Fiszki</span>
          <span className="mode-sub">słowa i zdania</span>
        </Link>

        <Link className="mode-card" to="/tryby">
          <span className="mode-icon ic-cyan" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#37d687" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="7" height="7" rx="1.5" />
              <rect x="14" y="3" width="7" height="7" rx="1.5" />
              <rect x="3" y="14" width="7" height="7" rx="1.5" />
              <rect x="14" y="14" width="7" height="7" rx="1.5" />
            </svg>
          </span>
          <span className="mode-label">Tryby (mniejsze porcje)</span>
          <span className="mode-sub">paczki, 100 najnowszych, sprint</span>
        </Link>

        <Link className="mode-card" to={studyConfigUrl}>
          <span className="mode-icon ic-cyan" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#63d2ff" strokeWidth="2.2" strokeLinecap="round">
              <circle cx="12" cy="12" r="7" strokeDasharray="3 3.5" />
              <circle cx="12" cy="5" r="2" fill="#4255ff" stroke="none" />
            </svg>
          </span>
          <span className="mode-label">Ucz się</span>
          <span className="mode-sub">wybierz biblioteki i tryb</span>
        </Link>

        <Link className="mode-card" to="/biblioteka">
          <span className="mode-icon ic-indigo" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none">
              <rect x="5" y="4" width="14" height="16" rx="2" fill="#4255ff" />
              <path d="M8 9h8M8 13h8M8 17h5" stroke="#cfe8ff" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </span>
          <span className="mode-label">Biblioteka</span>
          <span className="mode-sub">szukaj, ukrywaj, edytuj</span>
        </Link>

        <Link className="mode-card" to="/zestawy">
          <span className="mode-icon ic-teal" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none">
              <rect x="3" y="6" width="10" height="6" rx="1.5" fill="#4255ff" />
              <rect x="11" y="12" width="10" height="6" rx="1.5" fill="#63d2ff" />
            </svg>
          </span>
          <span className="mode-label">Zestawy</span>
          <span className="mode-sub">grupy i auto-podział</span>
        </Link>

        <Link className="mode-card" to="/slowo/nowe">
          <span className="mode-icon ic-mint" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#37d687" strokeWidth="2.4" strokeLinecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </span>
          <span className="mode-label">Dodaj słowo</span>
          <span className="mode-sub">auto-uzupełnianie</span>
        </Link>

        <Link className="mode-card" to="/import">
          <span className="mode-icon ic-violet" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#9aa8ff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 4v11m0 0-4-4m4 4 4-4" />
              <path d="M5 18h14" />
            </svg>
          </span>
          <span className="mode-label">Import .apkg / CSV</span>
          <span className="mode-sub">do biblioteki Anki lub własnej</span>
        </Link>

        <Link className="mode-card" to="/statystyki">
          <span className="mode-icon ic-orange" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none">
              <rect x="4" y="13" width="4" height="7" rx="1" fill="#ff9852" />
              <rect x="10" y="9" width="4" height="11" rx="1" fill="#ffcd1f" />
              <rect x="16" y="5" width="4" height="15" rx="1" fill="#37d687" />
            </svg>
          </span>
          <span className="mode-label">Statystyki i trudne</span>
          <span className="mode-sub">postępy i powtórki</span>
        </Link>

        <Link className="mode-card" to="/ustawienia">
          <span className="mode-icon ic-slate" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#a8b2d1" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
            </svg>
          </span>
          <span className="mode-label">Ustawienia</span>
          <span className="mode-sub">synchronizacja i TTS</span>
        </Link>
      </div>
    </section>
  );
}
