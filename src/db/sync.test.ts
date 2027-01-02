import { describe, expect, it } from 'vitest';
import { mergeBackupData, pickBestSyncGist } from './sync';
import type { BackupData } from './backup';
import { wordKey } from '../model/types';

function emptyBackup(): BackupData {
  return {
    format: 'fiszki-chinski-backup',
    version: 1,
    exportedAt: '2026-12-27T00:00:00.000Z',
    words: [],
    sentences: [],
    progress: [],
    reviews: [],
    decks: [],
    deckItems: [],
  };
}

describe('synchronizacja (mergeBackupData)', () => {
  it('łączy słowa z obu urządzeń i wybiera nowszą edycję po updatedAt', () => {
    const local = emptyBackup();
    local.words = [
      { id: '1', hanzi: '学', pinyin: 'xué', meaningPl: 'stare', extraMeanings: '', hskLevel: 1, topics: [], notes: '', createdAt: 1, updatedAt: 10 },
      { id: '2', hanzi: '吃', pinyin: 'chī', meaningPl: 'jeść', extraMeanings: '', hskLevel: 1, topics: [], notes: '', createdAt: 2, updatedAt: 20 },
    ];
    const remote = emptyBackup();
    remote.words = [
      { id: '1', hanzi: '学', pinyin: 'xué', meaningPl: 'uczyć się', extraMeanings: '', hskLevel: 1, topics: ['szkoła'], notes: '', createdAt: 1, updatedAt: 30 },
      { id: '3', hanzi: '是', pinyin: 'shì', meaningPl: 'być', extraMeanings: '', hskLevel: 1, topics: [], notes: '', createdAt: 3, updatedAt: 25 },
    ];

    const merged = mergeBackupData(local, remote);
    expect(merged.words).toHaveLength(3);
    expect(merged.words.find((w) => w.id === '1')?.meaningPl).toBe('uczyć się');
    expect(merged.words.find((w) => w.id === '2')?.hanzi).toBe('吃');
    expect(merged.words.find((w) => w.id === '3')?.hanzi).toBe('是');
  });

  it('wybiera nowszy postęp dla karty i deduplikuje historię ocen', () => {
    const local = emptyBackup();
    local.progress = [
      { cardKey: wordKey('1'), kind: 'word', knownCount: 1, unknownCount: 0, streak: 1, lastReviewedAt: 100, difficult: false },
    ];
    local.reviews = [{ id: 1, cardKey: wordKey('1'), result: 'known', at: 100, sessionId: 's1' }];

    const remote = emptyBackup();
    remote.progress = [
      { cardKey: wordKey('1'), kind: 'word', knownCount: 3, unknownCount: 1, streak: 2, lastReviewedAt: 200, difficult: true },
    ];
    remote.reviews = [
      { id: 9, cardKey: wordKey('1'), result: 'known', at: 100, sessionId: 's1' }, // duplikat
      { id: 10, cardKey: wordKey('1'), result: 'known', at: 200, sessionId: 's2' },
    ];

    const merged = mergeBackupData(local, remote);
    expect(merged.progress[0]).toMatchObject({ knownCount: 3, difficult: true, lastReviewedAt: 200 });
    expect(merged.reviews).toHaveLength(2);
  });

  it('wybiera istniejący Gist z największym plikiem fiszki-sync.json zamiast pustego duplikatu', () => {
    const picked = pickBestSyncGist([
      { id: 'empty-phone', updated_at: '2026-12-27T19:30:43Z', files: { 'fiszki-sync.json': { size: 385 } } },
      { id: 'full-pc', updated_at: '2026-12-27T19:30:04Z', files: { 'fiszki-sync.json': { size: 246150 } } },
      { id: 'other', updated_at: '2026-12-27T20:00:00Z', files: { 'notes.txt': { size: 999999 } } },
    ]);
    expect(picked).toBe('full-pc');
  });

  it('nie przywraca usuniętych/scalonych duplikatów słów i zdań z drugiego urządzenia (tombstones)', () => {
    const local = emptyBackup();
    local.words = [{ id: 'w1', hanzi: '学', pinyin: 'xué', meaningPl: 'uczyć się', extraMeanings: '', hskLevel: 1, topics: [], notes: '', createdAt: 1, updatedAt: 50 }];
    local.deletedWordIds = ['w2_dup'];
    local.deletedSentenceIds = ['s2_dup'];

    const remote = emptyBackup();
    remote.words = [
      { id: 'w1', hanzi: '学', pinyin: 'xué', meaningPl: 'uczyć się', extraMeanings: '', hskLevel: 1, topics: [], notes: '', createdAt: 1, updatedAt: 10 },
      { id: 'w2_dup', hanzi: '学', pinyin: 'xué', meaningPl: 'duplikat', extraMeanings: '', hskLevel: 1, topics: [], notes: '', createdAt: 2, updatedAt: 20 },
    ];
    remote.sentences = [
      { id: 's1', wordId: 'w2_dup', wordIds: ['w2_dup', 'w1'], hanzi: '他是学生。', pinyin: '', translationPl: '', notes: '', createdAt: 1, updatedAt: 10 },
      { id: 's2_dup', wordId: 'w1', wordIds: ['w1'], hanzi: '他是学生。', pinyin: '', translationPl: '', notes: '', createdAt: 2, updatedAt: 10 },
    ];
    remote.progress = [
      { cardKey: wordKey('w2_dup'), kind: 'word', knownCount: 2, unknownCount: 0, streak: 2, lastReviewedAt: 99, difficult: false },
    ];

    const merged = mergeBackupData(local, remote);
    expect(merged.words.map((w) => w.id)).toEqual(['w1']);
    expect(merged.sentences.map((s) => s.id)).toEqual(['s1']);
    expect(merged.sentences[0].wordId).toBe('w1');
    expect(merged.sentences[0].wordIds).toEqual(['w1']);
    expect(merged.progress).toHaveLength(0);
    expect(merged.deletedWordIds).toEqual(['w2_dup']);
    expect(merged.deletedSentenceIds).toEqual(['s2_dup']);
  });
});
