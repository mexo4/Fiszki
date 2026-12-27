import type { FiszkiDB } from './database';
import type { DeckOrigin, Word } from '../model/types';
import { addWordsToDeck, createDeck } from './decks';

/**
 * AUTOMATYCZNE GRUPOWANIE (propozycje – nigdy nie zmienia biblioteki bez potwierdzenia).
 * Braki tematów i poziomu HSK są jawnie raportowane, nigdy nie wymyślamy ich po cichu.
 */

export type GroupingStrategy = 'order' | 'topic' | 'hsk';

export interface GroupProposal {
  id: string;
  name: string;
  description: string;
  origin: DeckOrigin;
  wordIds: string[];
}

export interface GroupingPlan {
  strategy: GroupingStrategy;
  groups: GroupProposal[];
  unclassified: Word[]; // słowa bez tematu lub bez HSK – do uzupełnienia ręcznie
}

export function proposeOrderGroups(words: Word[], groupSize = 30): GroupingPlan {
  const size = Math.max(5, Math.min(200, Math.floor(groupSize) || 30));
  const sorted = [...words].sort((a, b) => a.createdAt - b.createdAt);
  const groups: GroupProposal[] = [];

  for (let i = 0; i < sorted.length; i += size) {
    const chunk = sorted.slice(i, i + size);
    const from = i + 1;
    const to = i + chunk.length;
    groups.push({
      id: `order-${from}-${to}`,
      name: `Partia ${Math.floor(i / size) + 1} (${from}–${to})`,
      description: `Słowa nr ${from}–${to} według kolejności dodania.`,
      origin: 'auto-order',
      wordIds: chunk.map((w) => w.id),
    });
  }
  return { strategy: 'order', groups, unclassified: [] };
}

export function proposeTopicGroups(words: Word[]): GroupingPlan {
  const buckets = new Map<string, Word[]>();
  const unclassified: Word[] = [];

  for (const w of words) {
    if (w.topics.length === 0) {
      unclassified.push(w);
      continue;
    }
    for (const topic of w.topics) {
      const list = buckets.get(topic) ?? [];
      list.push(w);
      buckets.set(topic, list);
    }
  }

  const groups: GroupProposal[] = [...buckets.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], 'pl'))
    .map(([topic, list]) => ({
      id: `topic-${topic}`,
      name: `Temat: ${topic}`,
      description: `Automatyczna propozycja dla tematu „${topic}”.`,
      origin: 'auto-topic',
      wordIds: list.map((w) => w.id),
    }));

  return { strategy: 'topic', groups, unclassified };
}

export function proposeHskGroups(words: Word[]): GroupingPlan {
  const buckets = new Map<number, Word[]>();
  const unclassified: Word[] = [];

  for (const w of words) {
    if (w.hskLevel === null) {
      unclassified.push(w);
      continue;
    }
    const list = buckets.get(w.hskLevel) ?? [];
    list.push(w);
    buckets.set(w.hskLevel, list);
  }

  const groups: GroupProposal[] = [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([level, list]) => ({
      id: `hsk-${level}`,
      name: `HSK ${level}`,
      description: `Słowa oznaczone jako poziom HSK ${level}.`,
      origin: 'auto-hsk',
      wordIds: list.map((w) => w.id),
    }));

  return { strategy: 'hsk', groups, unclassified };
}

/** Tworzy zestawy z zatwierdzonych propozycji. Nie usuwa ani nie duplikuje żadnych fiszek. */
export async function applyGroupProposals(db: FiszkiDB, proposals: GroupProposal[]): Promise<number> {
  const existingDecks = await db.decks.toArray();
  const byName = new Map(existingDecks.map((d) => [d.name.toLowerCase(), d]));
  let createdOrUpdated = 0;

  for (const g of proposals) {
    if (g.wordIds.length === 0) continue;
    let deck = byName.get(g.name.toLowerCase());
    if (!deck) {
      deck = await createDeck(db, g.name, g.description, g.origin);
      byName.set(deck.name.toLowerCase(), deck);
    }
    await addWordsToDeck(db, deck.id, g.wordIds);
    createdOrUpdated++;
  }
  return createdOrUpdated;
}
