import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { addWordsToDeck, createDeck, deleteDeck, removeWordFromDeck, renameDeck } from '../../db/decks';
import {
  applyGroupProposals,
  proposeHskGroups,
  proposeOrderGroups,
  proposeTopicGroups,
  type GroupingPlan,
  type GroupingStrategy,
} from '../../db/grouping';

/**
 * Widok 4: zarządzanie zestawami + propozycje automatycznego grupowania.
 * Usunięcie zestawu albo słowa z zestawu NIGDY nie usuwa fiszek z biblioteki.
 */
export function DecksPage() {
  const data = useLiveQuery(async () => {
    const [decks, deckItems, words] = await Promise.all([
      db.decks.orderBy('createdAt').toArray(),
      db.deckItems.toArray(),
      db.words.orderBy('createdAt').toArray(),
    ]);
    return { decks, deckItems, words };
  });

  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(null);
  const [editingDeckId, setEditingDeckId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [addWordId, setAddWordId] = useState('');
  const [message, setMessage] = useState('');

  // Automatyczne grupowanie
  const [groupSize, setGroupSize] = useState('30');
  const [plan, setPlan] = useState<GroupingPlan | null>(null);
  const [selectedGroupIds, setSelectedGroupIds] = useState<Set<string>>(new Set());

  if (!data) return <p>Ładowanie…</p>;
  const { decks, deckItems, words } = data;
  const wordsById = new Map(words.map((w) => [w.id, w]));

  const countByDeck = new Map<string, number>();
  const wordsInSelected = new Set<string>();
  for (const di of deckItems) {
    countByDeck.set(di.deckId, (countByDeck.get(di.deckId) ?? 0) + 1);
    if (di.deckId === selectedDeckId) wordsInSelected.add(di.wordId);
  }
  const selectedDeck = decks.find((d) => d.id === selectedDeckId) ?? null;

  async function handleCreateDeck(e: FormEvent) {
    e.preventDefault();
    try {
      const created = await createDeck(db, newName, newDesc);
      setNewName(''); setNewDesc('');
      setSelectedDeckId(created.id);
      setMessage(`Utworzono zestaw „${created.name}”.`);
    } catch (err) {
      setMessage((err as Error).message);
    }
  }

  async function handleDeleteDeck(id: string, name: string) {
    if (!window.confirm(`Usunąć zestaw „${name}”? Wszystkie fiszki zostaną w bibliotece i innych zestawach.`)) return;
    await deleteDeck(db, id);
    if (selectedDeckId === id) setSelectedDeckId(null);
    setMessage(`Usunięto zestaw „${name}” (fiszki zachowane).`);
  }

  async function handleSaveRename(id: string) {
    try {
      await renameDeck(db, id, editName);
      setEditingDeckId(null);
    } catch (err) {
      setMessage((err as Error).message);
    }
  }

  async function handleAddWordToSelected() {
    if (!selectedDeckId || !addWordId) return;
    const added = await addWordsToDeck(db, selectedDeckId, [addWordId]);
    setMessage(added ? 'Dodano słowo do zestawu.' : 'To słowo już jest w tym zestawie.');
    setAddWordId('');
  }

  function makeProposal(strategy: GroupingStrategy) {
    const next =
      strategy === 'order'
        ? proposeOrderGroups(words, Number(groupSize) || 30)
        : strategy === 'topic'
          ? proposeTopicGroups(words)
          : proposeHskGroups(words);
    setPlan(next);
    setSelectedGroupIds(new Set(next.groups.map((g) => g.id)));
  }

  async function confirmProposal() {
    if (!plan) return;
    const chosen = plan.groups.filter((g) => selectedGroupIds.has(g.id));
    const count = await applyGroupProposals(db, chosen);
    setPlan(null);
    setMessage(`Utworzono/zaktualizowano ${count} zestawów na podstawie propozycji.`);
  }

  return (
    <section>
      <h1>Zestawy</h1>
      {message && <p className="notice" role="status">{message}</p>}

      <form className="card form" onSubmit={handleCreateDeck}>
        <h3>Nowy zestaw</h3>
        <div className="form-row">
          <input className="grow" placeholder="Nazwa zestawu" value={newName} onChange={(e) => setNewName(e.target.value)} required />
          <input className="grow" placeholder="Opis (opcjonalnie)" value={newDesc} onChange={(e) => setNewDesc(e.target.value)} />
          <button className="btn primary" type="submit">Utwórz</button>
        </div>
      </form>

      <h2>Twoje zestawy ({decks.length})</h2>
      {decks.length === 0 && <p className="muted">Nie masz jeszcze żadnych zestawów.</p>}
      <ul className="list">
        {decks.map((d) => (
          <li key={d.id} className="card">
            {editingDeckId === d.id ? (
              <div className="form-row">
                <input className="grow" value={editName} onChange={(e) => setEditName(e.target.value)} />
                <button className="btn primary small" type="button" onClick={() => void handleSaveRename(d.id)}>Zapisz</button>
                <button className="btn small" type="button" onClick={() => setEditingDeckId(null)}>Anuluj</button>
              </div>
            ) : (
              <div className="deck-row">
                <div className="grow">
                  <strong>{d.name}</strong>{' '}
                  <span className="muted small">({countByDeck.get(d.id) ?? 0} słów)</span>
                  {d.origin !== 'manual' && <span className="badge ml">auto</span>}
                  {d.description && <div className="small muted">{d.description}</div>}
                </div>
                <div className="actions tight">
                  <Link className="btn small primary" to={`/nauka?zakres=deck&zestaw=${d.id}`}>Ucz się</Link>
                  <button className="btn small" type="button" onClick={() => setSelectedDeckId(selectedDeckId === d.id ? null : d.id)}>
                    {selectedDeckId === d.id ? 'Ukryj' : 'Zawartość'}
                  </button>
                  <button className="btn small" type="button" onClick={() => { setEditingDeckId(d.id); setEditName(d.name); }}>Zmień nazwę</button>
                  <button className="btn small danger" type="button" onClick={() => void handleDeleteDeck(d.id, d.name)}>Usuń</button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>

      {selectedDeck && (
        <div className="card">
          <h3>Zawartość zestawu „{selectedDeck.name}”</h3>
          <div className="form-row">
            <select className="grow" value={addWordId} onChange={(e) => setAddWordId(e.target.value)}>
              <option value="">— wybierz słowo do dodania —</option>
              {words.filter((w) => !wordsInSelected.has(w.id)).map((w) => (
                <option key={w.id} value={w.id}>{w.hanzi} — {w.pinyin} ({w.meaningPl || 'bez znaczenia'})</option>
              ))}
            </select>
            <button className="btn" type="button" onClick={() => void handleAddWordToSelected()} disabled={!addWordId}>
              Dodaj do zestawu
            </button>
          </div>
          {wordsInSelected.size === 0 ? (
            <p className="muted small">Ten zestaw jest pusty.</p>
          ) : (
            <ul className="list">
              {[...wordsInSelected].map((wid) => {
                const w = wordsById.get(wid);
                if (!w) return null;
                return (
                  <li key={wid} className="list-row">
                    <Link to={`/slowo/${wid}`} className="list-item grow">
                      <span className="hanzi-sm" lang="zh-CN">{w.hanzi}</span>
                      <span className="grow"><span className="pinyin">{w.pinyin}</span> {w.meaningPl}</span>
                    </Link>
                    <button
                      className="btn small"
                      type="button"
                      onClick={() => void removeWordFromDeck(db, selectedDeck.id, wid)}
                      title="Usuwa tylko z zestawu, nie z biblioteki"
                    >
                      Usuń z zestawu
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <div className="card">
        <h2>Automatyczne propozycje grupowania</h2>
        <p className="muted small">
          Najpierw zobaczysz podgląd propozycji. Żaden zestaw nie powstanie, dopóki tego nie potwierdzisz.
        </p>
        <div className="actions">
          <label className="inline-label small">
            Po ile słów:
            <input type="number" min={5} max={200} value={groupSize} onChange={(e) => setGroupSize(e.target.value)} style={{ width: '4.5rem' }} />
          </label>
          <button className="btn" type="button" onClick={() => makeProposal('order')}>Wg kolejności dodania</button>
          <button className="btn" type="button" onClick={() => makeProposal('topic')}>Wg tematu</button>
          <button className="btn" type="button" onClick={() => makeProposal('hsk')}>Wg poziomu HSK</button>
        </div>

        {plan && (
          <div className="proposal-box">
            <h3>Podgląd propozycji ({plan.groups.length} grup)</h3>
            {plan.groups.length === 0 ? (
              <p className="muted">Brak słów z uzupełnioną daną dla tego kryterium.</p>
            ) : (
              <ul className="list">
                {plan.groups.map((g) => (
                  <li key={g.id} className="list-item">
                    <label className="chip-check grow">
                      <input
                        type="checkbox"
                        checked={selectedGroupIds.has(g.id)}
                        onChange={(e) => {
                          const next = new Set(selectedGroupIds);
                          if (e.target.checked) next.add(g.id); else next.delete(g.id);
                          setSelectedGroupIds(next);
                        }}
                      />
                      <span><strong>{g.name}</strong> — {g.wordIds.length} słów</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}

            {plan.unclassified.length > 0 && (
              <div className="notice warn small">
                <strong>Brakujące dane ({plan.unclassified.length} słów):</strong>{' '}
                {plan.strategy === 'topic' ? 'nie mają przypisanego tematu' : 'nie mają poziomu HSK'}.
                Nie zgadujemy ich po cichu — możesz uzupełnić:{' '}
                {plan.unclassified.slice(0, 10).map((w, i) => (
                  <span key={w.id}>
                    {i > 0 && ', '}
                    <Link to={`/slowo/${w.id}/edytuj`}>{w.hanzi}</Link>
                  </span>
                ))}
                {plan.unclassified.length > 10 && '…'}
              </div>
            )}

            <div className="actions">
              <button className="btn primary" type="button" onClick={() => void confirmProposal()} disabled={selectedGroupIds.size === 0}>
                Utwórz wybrane zestawy
              </button>
              <button className="btn" type="button" onClick={() => setPlan(null)}>Anuluj</button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
