import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FiszkiDB } from './database';
import { addSentence, addWord } from './library';
import { addWordsToDeck, createDeck } from './decks';
import { recordAnswer, setDifficult } from './progress';
import { applyGroupProposals, proposeHskGroups, proposeOrderGroups, proposeTopicGroups } from './grouping';
import { computeStats } from './stats';
import { clearAllData, exportBackup, restoreBackup, validateBackup } from './backup';
import { sentenceKey, wordKey } from '../model/types';
import { freshDb } from '../test/helpers';

let db: FiszkiDB;
beforeEach(() => { db = freshDb(); });
afterEach(async () => { await db.delete(); });

describe('automatyczne grupowanie', () => {
  it('proponuje grupy wg kolejności, tematu i HSK, zgłaszając braki danych', async () => {
    await addWord(db, { hanzi: '学', hskLevel: 1, topics: ['szkoła'] }, 1);
    await addWord(db, { hanzi: '吃', hskLevel: 1, topics: ['jedzenie'] }, 2);
    await addWord(db, { hanzi: '熊猫', hskLevel: null, topics: [] }, 3);
    const words = await db.words.toArray();

    const byOrder = proposeOrderGroups(words, 5);
    expect(byOrder.groups).toHaveLength(1);
    expect(byOrder.unclassified).toHaveLength(0);

    const byTopic = proposeTopicGroups(words);
    expect(byTopic.groups.map((g) => g.name)).toEqual(['Temat: jedzenie', 'Temat: szkoła']);
    expect(byTopic.unclassified.map((w) => w.hanzi)).toEqual(['熊猫']);

    const byHsk = proposeHskGroups(words);
    expect(byHsk.groups.map((g) => g.name)).toEqual(['HSK 1']);
    expect(byHsk.unclassified.map((w) => w.hanzi)).toEqual(['熊猫']);

    await applyGroupProposals(db, byHsk.groups);
    expect(await db.decks.count()).toBe(1);
    expect(await db.words.count()).toBe(3); // brak duplikatów
  });
});

describe('statystyki', () => {
  it('rozróżnia liczbę prób od unikalnych opanowanych fiszek', async () => {
    const w = await addWord(db, { hanzi: '学' });
    const s = await addSentence(db, w.id, { hanzi: '他是学生。' });
    const d = await createDeck(db, 'Test');
    await addWordsToDeck(db, d.id, [w.id]);

    // 4 odpowiedzi dla słowa (opanowane), 1 dla zdania (trudne, nieopanowane)
    await recordAnswer(db, wordKey(w.id), 'known', '1');
    await recordAnswer(db, wordKey(w.id), 'known', '1');
    await recordAnswer(db, wordKey(w.id), 'known', '1');
    await recordAnswer(db, wordKey(w.id), 'known', '1');
    await recordAnswer(db, sentenceKey(s.id), 'unknown', '1');
    await setDifficult(db, sentenceKey(s.id), true);

    const stats = computeStats(
      await db.words.toArray(),
      await db.sentences.toArray(),
      await db.progress.toArray(),
      await db.decks.toArray(),
      await db.deckItems.toArray(),
    );

    expect(stats.totalReviews).toBe(5);
    expect(stats.practicedUniqueCards).toBe(2);
    expect(stats.masteredUniqueCards).toBe(1);
    expect(stats.difficultCount).toBe(1);
    expect(stats.accuracy).toBeCloseTo(0.8);
    expect(stats.deckStats[0]).toMatchObject({ wordCount: 1, sentenceCount: 1, masteredCards: 1, totalCards: 2 });
  });
});

describe('kopia zapasowa', () => {
  it('eksportuje, waliduje i odtwarza całą bibliotekę z postępami', async () => {
    const w = await addWord(db, { hanzi: '学', pinyin: 'xué' });
    const s = await addSentence(db, w.id, { hanzi: '他是学生。' });
    const d = await createDeck(db, 'Szkoła');
    await addWordsToDeck(db, d.id, [w.id]);
    await recordAnswer(db, sentenceKey(s.id), 'known', 'x');

    const backup = validateBackup(JSON.parse(JSON.stringify(await exportBackup(db))));
    await clearAllData(db);
    expect(await db.words.count()).toBe(0);

    await restoreBackup(db, backup, 'replace');
    expect(await db.words.count()).toBe(1);
    expect(await db.sentences.count()).toBe(1);
    expect(await db.decks.count()).toBe(1);
    expect((await db.progress.get(sentenceKey(s.id)))?.knownCount).toBe(1);
  });

  it('odrzuca niepoprawny plik kopii', () => {
    expect(() => validateBackup({ foo: 'bar' })).toThrow();
  });
});
