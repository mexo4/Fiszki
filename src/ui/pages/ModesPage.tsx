import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { listLibraries } from '../../db/libraries';
import { progressMap } from '../../db/progress';
import { masteryOf } from '../../model/mastery';
import { sentenceKey, sentenceWordIds, wordKey, wordLibraryId } from '../../model/types';
import type { StudyMode } from '../../session/buildSession';

const CHUNK_SIZES = [15, 25, 50, 100] as const;

/**
 * Zakładka TRYBY (/tryby) — nauka w mniejszych, sensownych porcjach zamiast 555 fiszek naraz.
 *
 * Tryby do wyboru i oceny:
 *  1. Najnowsze (20 / 50 / 100 najnowszych dodanych słów i ich zdań)
 *  2. Szybki sprint (losowe 10 / 20 / 30 nieopanowanych fiszek)
 *  3. Kolejna porcja nieopanowanych (następne 20 / 30 / 50 kart po kolei)
 *  4. Ratunkowy (trudne ★ i najczęściej mylone)
 *  5. Powtórka opanowanych (odświeżanie kart, które już umiesz)
 *  6. Paczki (automatyczny podział całej biblioteki na małe etapy po 15 / 25 / 50 / 100 słów z paskiem postępu)
 */
export function ModesPage() {
  const [selectedLibId, setSelectedLibId] = useState<'all' | string>('all');
  const [cardMode, setCardMode] = useState<StudyMode>('both');
  const [chunkSize, setChunkSize] = useState<number>(25);
  const [skipMasteredInChunks, setSkipMasteredInChunks] = useState(true);

  const data = useLiveQuery(async () => {
    const [libraries, words, sentences, pMap] = await Promise.all([
      listLibraries(db),
      db.words.orderBy('createdAt').toArray(),
      db.sentences.orderBy('createdAt').toArray(),
      progressMap(db),
    ]);
    return { libraries, words, sentences, pMap };
  });

  const stats = useMemo(() => {
    if (!data) return null;
    const hiddenWordIds = new Set<string>();
    const hiddenHanzis = new Set<string>();
    for (const w of data.words) {
      if (w.hidden) {
        hiddenWordIds.add(w.id);
        if (w.hanzi.trim()) hiddenHanzis.add(w.hanzi.trim());
      }
    }

    const scopedWords = data.words.filter((w) => {
      if (w.hidden || hiddenHanzis.has(w.hanzi.trim())) return false;
      if (selectedLibId !== 'all' && wordLibraryId(w) !== selectedLibId) return false;
      return true;
    });
    const wordIdSet = new Set(scopedWords.map((w) => w.id));
    const scopedSentences = data.sentences.filter((s) => {
      const linked = sentenceWordIds(s);
      if (hiddenWordIds.has(s.wordId) || linked.some((wid) => hiddenWordIds.has(wid))) return false;
      return linked.some((wid) => wordIdSet.has(wid));
    });

    const cardKeys: Array<{ key: ReturnType<typeof wordKey> | ReturnType<typeof sentenceKey>; wordId: string }> = [];
    if (cardMode !== 'sentences') {
      for (const w of scopedWords) cardKeys.push({ key: wordKey(w.id), wordId: w.id });
    }
    if (cardMode !== 'words') {
      for (const s of scopedSentences) {
        const wid = sentenceWordIds(s).find((id) => wordIdSet.has(id)) ?? s.wordId;
        cardKeys.push({ key: sentenceKey(s.id), wordId: wid });
      }
    }

    let mastered = 0;
    let struggling = 0;
    for (const c of cardKeys) {
      const p = data.pMap.get(c.key);
      if (masteryOf(p) === 'mastered') mastered++;
      if (p?.difficult || masteryOf(p) === 'struggling' || (p?.unknownCount ?? 0) > 0) struggling++;
    }
    const remaining = cardKeys.length - mastered;

    // Podział na paczki po `chunkSize` słów (wg kolejności dodania)
    const sentencesByWordId = new Map<string, string[]>();
    for (const s of scopedSentences) {
      const wid = sentenceWordIds(s).find((id) => wordIdSet.has(id));
      if (!wid) continue;
      const list = sentencesByWordId.get(wid) ?? [];
      list.push(s.id);
      sentencesByWordId.set(wid, list);
    }

    const chunks: Array<{
      index: number;
      start: number;
      end: number;
      wordCount: number;
      totalCards: number;
      masteredCards: number;
      remainingCards: number;
      firstHanzi: string;
      lastHanzi: string;
    }> = [];

    for (let i = 0; i < scopedWords.length; i += chunkSize) {
      const slice = scopedWords.slice(i, i + chunkSize);
      let totalCards = 0;
      let masteredCards = 0;
      for (const w of slice) {
        if (cardMode !== 'sentences') {
          totalCards++;
          if (masteryOf(data.pMap.get(wordKey(w.id))) === 'mastered') masteredCards++;
        }
        if (cardMode !== 'words') {
          for (const sid of sentencesByWordId.get(w.id) ?? []) {
            totalCards++;
            if (masteryOf(data.pMap.get(sentenceKey(sid))) === 'mastered') masteredCards++;
          }
        }
      }
      chunks.push({
        index: chunks.length + 1,
        start: i + 1,
        end: i + slice.length,
        wordCount: slice.length,
        totalCards,
        masteredCards,
        remainingCards: totalCards - masteredCards,
        firstHanzi: slice[0]?.hanzi ?? '',
        lastHanzi: slice[slice.length - 1]?.hanzi ?? '',
      });
    }

    const hiddenCount = data.words.filter(
      (w) => w.hidden && (selectedLibId === 'all' || wordLibraryId(w) === selectedLibId),
    ).length;

    return {
      wordsCount: scopedWords.length,
      sentencesCount: scopedSentences.length,
      totalCards: cardKeys.length,
      mastered,
      remaining,
      struggling,
      hiddenCount,
      chunks,
    };
  }, [data, selectedLibId, cardMode, chunkSize]);

  if (!data || !stats) return <p className="muted">Ładowanie…</p>;

  function buildUrl(extra: Record<string, string | number | boolean>): string {
    const sp = new URLSearchParams();
    sp.set('mode', cardMode);
    if (selectedLibId !== 'all') sp.set('bib', selectedLibId);
    for (const [k, v] of Object.entries(extra)) {
      if (v === false) continue;
      sp.set(k, v === true ? '1' : String(v));
    }
    return `/nauka?${sp.toString()}`;
  }

  return (
    <section className="modes-page">
      <div className="modes-hero">
        <h1>Tryby nauki</h1>
        <p className="muted small">
          Ucz się w mniejszych porcjach zamiast przerabiać wszystko naraz.
        </p>

        <div className="lib-pills" role="group" aria-label="Wybierz bibliotekę">
          <button
            type="button"
            className={`chip-btn ${selectedLibId === 'all' ? 'active' : ''}`}
            onClick={() => setSelectedLibId('all')}
          >
            Wszystkie ({data.words.filter((w) => !w.hidden && !data.words.some((h) => h.hidden && h.hanzi.trim() === w.hanzi.trim())).length})
          </button>
          {data.libraries.map((lib) => {
            const cnt = data.words.filter(
              (w) => !w.hidden && wordLibraryId(w) === lib.id && !data.words.some((h) => h.hidden && h.hanzi.trim() === w.hanzi.trim()),
            ).length;
            return (
              <button
                key={lib.id}
                type="button"
                className={`chip-btn ${selectedLibId === lib.id ? 'active' : ''}`}
                onClick={() => setSelectedLibId(lib.id)}
              >
                {lib.name} ({cnt})
              </button>
            );
          })}
        </div>

        <div className="tabs modes-tabs" role="group" aria-label="Typ fiszek">
          <button type="button" className={cardMode === 'both' ? 'active' : ''} onClick={() => setCardMode('both')}>
            Słowa i zdania
          </button>
          <button type="button" className={cardMode === 'words' ? 'active' : ''} onClick={() => setCardMode('words')}>
            Same słowa
          </button>
          <button type="button" className={cardMode === 'sentences' ? 'active' : ''} onClick={() => setCardMode('sentences')}>
            Same zdania
          </button>
        </div>

        <div className="stat-row">
          <div className="stat stat-orange"><strong>{stats.remaining}</strong><span>do zrobienia</span></div>
          <div className="stat stat-green"><strong>{stats.mastered}</strong><span>opanowanych</span></div>
          <div className="stat"><strong>{stats.hiddenCount}</strong><span>ukrytych</span></div>
        </div>
      </div>

      {stats.totalCards === 0 ? (
        <div className="card">
          <p className="muted">Brak aktywnych fiszek w wybranej bibliotece i trybie.</p>
          <div className="actions">
            <Link className="btn primary" to="/import">Importuj</Link>
            <Link className="btn" to="/biblioteka">Biblioteka</Link>
          </div>
        </div>
      ) : (
        <>
          <h2>Szybkie tryby</h2>
          <div className="modes-grid">
            {/* 1. Najnowsze */}
            <div className="card mode-tile">
              <div className="mode-tile-head">
                <span className="mode-badge">NOWE</span>
                <h3>Najnowsze fiszki</h3>
              </div>
              <p className="small muted">
                Ostatnio dodane lub zaimportowane słowa (i ich zdania) — idealne po wrzuceniu nowej partii.
              </p>
              <div className="mode-tile-btns">
                {[20, 50, 100].map((n) => (
                  <Link
                    key={n}
                    className="btn primary small"
                    to={buildUrl({ preset: 'newest', count: n })}
                  >
                    {n} najnowszych
                  </Link>
                ))}
              </div>
            </div>

            {/* 2. Szybki sprint */}
            <div className="card mode-tile">
              <div className="mode-tile-head">
                <span className="mode-badge sprint">SPRINT</span>
                <h3>Szybki losowy sprint</h3>
              </div>
              <p className="small muted">
                Krótka, losowa sesja z nieopanowanych fiszek — na 3–5 minut w autobusie albo przerwie.
              </p>
              <div className="mode-tile-btns">
                {[10, 20, 30].map((n) => (
                  <Link
                    key={n}
                    className="btn primary small"
                    to={buildUrl({ preset: 'sprint', count: n, onlyNew: true })}
                  >
                    Losowe {n}
                  </Link>
                ))}
              </div>
            </div>

            {/* 3. Kolejna porcja nieopanowanych */}
            <div className="card mode-tile">
              <div className="mode-tile-head">
                <span className="mode-badge queue">KOLEJKA</span>
                <h3>Kolejna porcja nieopanowanych</h3>
              </div>
              <p className="small muted">
                Bierze najbliższe nieopanowane fiszki po kolei (pomija już umiane), żeby systematycznie schodzić z {stats.remaining}.
              </p>
              <div className="mode-tile-btns">
                {[20, 30, 50].map((n) => (
                  <Link
                    key={n}
                    className="btn primary small"
                    to={buildUrl({ preset: 'unmastered', count: n, onlyNew: true })}
                  >
                    Kolejne {n}
                  </Link>
                ))}
              </div>
            </div>

            {/* 4. Ratunkowy (trudne i mylone) */}
            <div className="card mode-tile">
              <div className="mode-tile-head">
                <span className="mode-badge rescue">RATUNKOWY</span>
                <h3>Trudne i mylone ({stats.struggling})</h3>
              </div>
              <p className="small muted">
                Tylko fiszki oznaczone gwiazdką ★ lub te, przy których zdarzyło się „Nie umiem”.
              </p>
              <div className="mode-tile-btns">
                {stats.struggling > 0 ? (
                  <Link className="btn primary small" to={buildUrl({ preset: 'struggling' })}>
                    Ćwicz trudne ({stats.struggling})
                  </Link>
                ) : (
                  <span className="small muted">Brak mylonych lub oznaczonych ★</span>
                )}
              </div>
            </div>

            {/* 5. Powtórka opanowanych */}
            <div className="card mode-tile">
              <div className="mode-tile-head">
                <span className="mode-badge review">POWTÓRKA</span>
                <h3>Odśwież opanowane ({stats.mastered})</h3>
              </div>
              <p className="small muted">
                Szybkie przypomnienie kart, które już zaliczyłeś — żeby nie wyleciały z głowy.
              </p>
              <div className="mode-tile-btns">
                {stats.mastered > 0 ? (
                  <Link className="btn small" to={buildUrl({ preset: 'mastered' })}>
                    Powtórz ({stats.mastered})
                  </Link>
                ) : (
                  <span className="small muted">Najpierw opanuj kilka fiszek</span>
                )}
              </div>
            </div>
          </div>

          {/* 6. Nauka paczkami */}
          <div className="section-head" style={{ marginTop: '1.25rem' }}>
            <h2>Nauka paczkami ({stats.chunks.length})</h2>
            <div className="actions tight">
              {CHUNK_SIZES.map((sz) => (
                <button
                  key={sz}
                  type="button"
                  className={`chip-btn ${chunkSize === sz ? 'active' : ''}`}
                  onClick={() => setChunkSize(sz)}
                >
                  Po {sz}
                </button>
              ))}
            </div>
          </div>

          <label className="chip-check" style={{ marginBottom: '0.75rem' }}>
            <input
              type="checkbox"
              checked={skipMasteredInChunks}
              onChange={(e) => setSkipMasteredInChunks(e.target.checked)}
            />
            <span className="small muted">W paczce pokazuj tylko nieopanowane fiszki</span>
          </label>

          <div className="chunk-grid">
            {stats.chunks.map((c) => {
              const pct = c.totalCards > 0 ? Math.round((c.masteredCards / c.totalCards) * 100) : 0;
              const isDone = c.totalCards > 0 && c.remainingCards === 0;
              return (
                <Link
                  key={c.index}
                  className={`chunk-card ${isDone ? 'done' : ''}`}
                  to={buildUrl({
                    preset: 'chunk',
                    start: c.start,
                    end: c.end,
                    onlyNew: skipMasteredInChunks && !isDone,
                  })}
                >
                  <div className="chunk-card-top">
                    <strong>Paczka {c.index}</strong>
                    <span className="small muted">#{c.start}–{c.end}</span>
                  </div>
                  <div className="small muted chunk-sample" lang="zh-CN">
                    {c.firstHanzi} … {c.lastHanzi}
                  </div>
                  <div className="small">
                    {isDone ? (
                      <span style={{ color: 'var(--green)' }}>✓ Wszystko opanowane ({c.totalCards})</span>
                    ) : (
                      <span>Do zrobienia: <strong>{c.remainingCards}</strong> / {c.totalCards}</span>
                    )}
                  </div>
                  <div className="progress-bar">
                    <div style={{ width: `${pct}%` }} />
                  </div>
                </Link>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
