import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FiszkiDB } from './database';
import {
  addSentence, addWord, applyHiddenCutoffRule, autoLinkSentencesToWords, deleteSentence, deleteWord,
  findPotentialDuplicates, getWordWithSentences, missingSentenceFields, missingWordFields,
  sentencesOfWord, setWordsHidden, unhideNextWords, updateSentence, ValidationError,
} from './library';
import { setHskDictForTest } from '../autofill/dict';
import { addWordsToDeck, createDeck, decksOfWord, deleteDeck, removeWordFromDeck, wordIdsInDeck } from './decks';
import { getProgress, recordAnswer, setDifficult } from './progress';
import { loadSampleData } from './seed';
import { sentenceKey, wordKey } from '../model/types';
import { masteryOf } from '../model/mastery';
import { freshDb } from '../test/helpers';

let db: FiszkiDB;
beforeEach(() => { db = freshDb(); });
afterEach(async () => { await db.delete(); });

describe('słowa i zdania – relacje', () => {
  it('słowo może mieć wiele przypisanych zdań, każde z własnym id', async () => {
    const word = await addWord(db, { hanzi: '学', pinyin: 'xué', meaningPl: 'uczyć się' });
    const s1 = await addSentence(db, word.id, { hanzi: '他是学生。' });
    const s2 = await addSentence(db, word.id, { hanzi: '我在学中文。' });
    const s3 = await addSentence(db, word.id, { hanzi: '你想学什么？' });

    const result = await getWordWithSentences(db, word.id);
    expect(result?.sentences).toHaveLength(3);
    expect(new Set([s1.id, s2.id, s3.id, word.id]).size).toBe(4); // wszystkie id różne
    expect(result?.sentences.every((s) => s.wordId === word.id)).toBe(true);
  });

  it('zdanie przechowuje tylko odnośnik do słowa, nie kopię jego treści', async () => {
    const word = await addWord(db, { hanzi: '学', meaningPl: 'uczyć się' });
    const s = await addSentence(db, word.id, { hanzi: '他是学生。' });
    expect(Object.keys(s)).not.toContain('meaningPl');
    expect(s.wordId).toBe(word.id);
  });

  it('słowo bez zdań jest poprawne', async () => {
    const word = await addWord(db, { hanzi: '谢谢' });
    expect((await getWordWithSentences(db, word.id))?.sentences).toEqual([]);
  });

  it('nie można dodać zdania do nieistniejącego słowa', async () => {
    await expect(addSentence(db, 'brak', { hanzi: '你好。' })).rejects.toBeInstanceOf(ValidationError);
  });

  it('wymagane jest hanzi; reszta pól może być pusta', async () => {
    await expect(addWord(db, { hanzi: '   ' })).rejects.toBeInstanceOf(ValidationError);
    const w = await addWord(db, { hanzi: '熊猫' });
    expect(missingWordFields(w)).toEqual(['pinyin', 'znaczenie', 'HSK', 'temat']);
  });

  it('zdanie bez tłumaczenia można zapisać i później uzupełnić', async () => {
    const w = await addWord(db, { hanzi: '老师' });
    const s = await addSentence(db, w.id, { hanzi: '老师今天不在。' });
    expect(missingSentenceFields(s)).toEqual(['pinyin', 'tłumaczenie']);
    const fixed = await updateSentence(db, s.id, { translationPl: 'Nauczyciela dziś nie ma.' });
    expect(missingSentenceFields(fixed)).toEqual(['pinyin']);
  });

  it('nieprawidłowy poziom HSK jest odrzucany, brak poziomu to null (nie zgadujemy)', async () => {
    await expect(addWord(db, { hanzi: '学', hskLevel: 12 })).rejects.toBeInstanceOf(ValidationError);
    expect((await addWord(db, { hanzi: '学' })).hskLevel).toBeNull();
  });

  it('usunięcie słowa usuwa jego zdania, postępy i członkostwo w zestawach, ale nic więcej', async () => {
    const a = await addWord(db, { hanzi: '学' });
    const b = await addWord(db, { hanzi: '吃' });
    const sa = await addSentence(db, a.id, { hanzi: '他是学生。' });
    const sb = await addSentence(db, b.id, { hanzi: '我想吃饺子。' });
    const deck = await createDeck(db, 'Test');
    await addWordsToDeck(db, deck.id, [a.id, b.id]);
    await recordAnswer(db, sentenceKey(sa.id), 'known', 'x');

    await deleteWord(db, a.id);

    expect(await db.sentences.get(sa.id)).toBeUndefined();
    expect(await db.progress.get(sentenceKey(sa.id))).toBeUndefined();
    expect(await wordIdsInDeck(db, deck.id)).toEqual([b.id]);
    expect(await db.sentences.get(sb.id)).toBeDefined();
  });

  it('usunięcie zdania nie usuwa słowa', async () => {
    const w = await addWord(db, { hanzi: '学' });
    const s = await addSentence(db, w.id, { hanzi: '他是学生。' });
    await deleteSentence(db, s.id);
    expect(await db.words.get(w.id)).toBeDefined();
  });

  it('wykrywa potencjalne duplikaty po hanzi i pinyinie', async () => {
    await addWord(db, { hanzi: '行', pinyin: 'xíng' });
    expect(await findPotentialDuplicates(db, '行', 'xíng')).toHaveLength(1);
    expect(await findPotentialDuplicates(db, '行', 'háng')).toHaveLength(0); // inne czytanie
  });
});

describe('niezależne postępy', () => {
  it('ocena zdania nie zmienia postępu słowa ani innych zdań', async () => {
    const w = await addWord(db, { hanzi: '学' });
    const s1 = await addSentence(db, w.id, { hanzi: '他是学生。' });
    const s2 = await addSentence(db, w.id, { hanzi: '我在学中文。' });

    await recordAnswer(db, sentenceKey(s1.id), 'unknown', 'sesja');

    expect((await getProgress(db, wordKey(w.id))).unknownCount).toBe(0);
    expect((await getProgress(db, sentenceKey(s2.id))).unknownCount).toBe(0);
    expect((await getProgress(db, sentenceKey(s1.id))).unknownCount).toBe(1);
  });

  it('ocena słowa nie zmienia postępu zdań (przykład z treści: 学 umiem, 1 umiem, 2 i 3 nie)', async () => {
    const w = await addWord(db, { hanzi: '学' });
    const [s1, s2, s3] = await Promise.all(
      ['他是学生。', '我在学中文。', '你想学什么？'].map((h, i) => addSentence(db, w.id, { hanzi: h }, i)),
    );
    await recordAnswer(db, wordKey(w.id), 'known', 'x');
    await recordAnswer(db, sentenceKey(s1.id), 'known', 'x');
    await recordAnswer(db, sentenceKey(s2.id), 'unknown', 'x');
    await recordAnswer(db, sentenceKey(s3.id), 'unknown', 'x');

    const p = await Promise.all([wordKey(w.id), sentenceKey(s1.id), sentenceKey(s2.id), sentenceKey(s3.id)]
      .map((k) => getProgress(db, k)));
    expect(p.map((x) => [x.knownCount, x.unknownCount])).toEqual([[1, 0], [1, 0], [0, 1], [0, 1]]);
    expect(await db.progress.count()).toBe(4); // cztery osobne rekordy
    expect(await db.reviews.count()).toBe(4); // historia każdej oceny
  });

  it('jedna poprawna odpowiedź nie oznacza fiszki jako opanowanej', async () => {
    const w = await addWord(db, { hanzi: '学' });
    const k = wordKey(w.id);
    expect(masteryOf(await getProgress(db, k))).toBe('new');
    await recordAnswer(db, k, 'known', 'x');
    expect(masteryOf(await getProgress(db, k))).toBe('learning');
    await recordAnswer(db, k, 'known', 'x');
    await recordAnswer(db, k, 'known', 'x');
    expect(masteryOf(await getProgress(db, k))).toBe('mastered');
    await recordAnswer(db, k, 'unknown', 'x');
    expect(masteryOf(await getProgress(db, k))).toBe('struggling');
  });

  it('oznaczenie jako trudna nie zmienia liczników', async () => {
    const w = await addWord(db, { hanzi: '学' });
    await recordAnswer(db, wordKey(w.id), 'known', 'x');
    await setDifficult(db, wordKey(w.id), true);
    const p = await getProgress(db, wordKey(w.id));
    expect(p).toMatchObject({ difficult: true, knownCount: 1, unknownCount: 0 });
  });
});

describe('zestawy', () => {
  it('to samo słowo w wielu zestawach bez duplikowania fiszek', async () => {
    const w = await addWord(db, { hanzi: '学' });
    const d1 = await createDeck(db, 'Szkoła');
    const d2 = await createDeck(db, 'HSK 1');
    await addWordsToDeck(db, d1.id, [w.id]);
    await addWordsToDeck(db, d2.id, [w.id]);
    expect(await addWordsToDeck(db, d1.id, [w.id, w.id])).toBe(0); // ponowne dodanie nic nie zmienia

    expect(await db.words.count()).toBe(1);
    expect((await decksOfWord(db, w.id)).map((d) => d.name).sort()).toEqual(['HSK 1', 'Szkoła']);
    expect(await wordIdsInDeck(db, d1.id)).toEqual([w.id]);
  });

  it('usunięcie słowa z zestawu nie usuwa go z biblioteki ani z innych zestawów', async () => {
    const w = await addWord(db, { hanzi: '学' });
    const d1 = await createDeck(db, 'A');
    const d2 = await createDeck(db, 'B');
    await addWordsToDeck(db, d1.id, [w.id]);
    await addWordsToDeck(db, d2.id, [w.id]);
    await removeWordFromDeck(db, d1.id, w.id);
    expect(await db.words.get(w.id)).toBeDefined();
    expect(await wordIdsInDeck(db, d2.id)).toEqual([w.id]);
  });

  it('usunięcie zestawu nie usuwa fiszek używanych w innych zestawach', async () => {
    const w = await addWord(db, { hanzi: '学' });
    const s = await addSentence(db, w.id, { hanzi: '他是学生。' });
    const d1 = await createDeck(db, 'A');
    const d2 = await createDeck(db, 'B');
    await addWordsToDeck(db, d1.id, [w.id]);
    await addWordsToDeck(db, d2.id, [w.id]);
    await deleteDeck(db, d1.id);
    expect(await db.words.get(w.id)).toBeDefined();
    expect(await db.sentences.get(s.id)).toBeDefined();
    expect(await wordIdsInDeck(db, d2.id)).toEqual([w.id]);
  });

  it('zestaw musi mieć nazwę', async () => {
    await expect(createDeck(db, '  ')).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('trwałość danych', () => {
  it('dane i postępy pozostają po zamknięciu i ponownym otwarciu bazy', async () => {
    const w = await addWord(db, { hanzi: '学', pinyin: 'xué' });
    const s = await addSentence(db, w.id, { hanzi: '他是学生。' });
    await recordAnswer(db, sentenceKey(s.id), 'known', 'x');
    const name = db.name;
    db.close();

    // „Ponowne uruchomienie”: nowa instancja otwiera bazę o tej samej nazwie.
    const reopened = new FiszkiDB(name);
    expect((await reopened.words.get(w.id))?.pinyin).toBe('xué');
    expect((await getProgress(reopened, sentenceKey(s.id))).knownCount).toBe(1);
    db = reopened; // afterEach posprząta
  });
});

describe('dane przykładowe', () => {
  it('wczytują się do pustej biblioteki i odmawiają nadpisania niepustej', async () => {
    const r = await loadSampleData(db);
    expect(r.words).toBe(10);
    expect(r.sentences).toBeGreaterThan(10);
    await expect(loadSampleData(db)).rejects.toThrow(/nie jest pusta/);
    expect(await db.words.count()).toBe(10);
  });

  it('pusta biblioteka: zapytania zwracają puste wyniki bez błędów', async () => {
    expect(await db.words.toArray()).toEqual([]);
    expect(await getWordWithSentences(db, 'cokolwiek')).toBeNull();
  });
});

describe('ukrywanie słów – ogólna reguła', () => {
  it('ukrywa słowa PO lub PRZED dowolnym słowem granicznym i pozwala odkrywać kolejne', async () => {
    const w1 = await addWord(db, { hanzi: '中' }, 1);
    const w2 = await addWord(db, { hanzi: '国' }, 2);
    const w3 = await addWord(db, { hanzi: '上' }, 3);
    const w4 = await addWord(db, { hanzi: '下' }, 4);

    // Ukryj wszystko po 国 (w1, w2 widoczne; w3, w4 ukryte)
    const r1 = await applyHiddenCutoffRule(db, w2.id, 'after', true);
    expect(r1).toEqual({ visibleTotal: 2, hiddenTotal: 2 });
    expect((await db.words.get(w1.id))?.hidden).toBeFalsy();
    expect((await db.words.get(w2.id))?.hidden).toBeFalsy();
    expect((await db.words.get(w3.id))?.hidden).toBe(true);
    expect((await db.words.get(w4.id))?.hidden).toBe(true);

    // Odkryj kolejne 1 słowo (w3 wraca, w4 dalej ukryte)
    expect(await unhideNextWords(db, 1)).toBe(1);
    expect((await db.words.get(w3.id))?.hidden).toBe(false);
    expect((await db.words.get(w4.id))?.hidden).toBe(true);

    // Ukryj wszystko przed w2 bez odkrywania w4 (resetOpposite=false)
    const r2 = await applyHiddenCutoffRule(db, w2.id, 'before', false);
    expect(r2).toEqual({ visibleTotal: 2, hiddenTotal: 2 });
    expect((await db.words.get(w1.id))?.hidden).toBe(true);
    expect((await db.words.get(w4.id))?.hidden).toBe(true);

    // Pojedyncze odkrycie
    await setWordsHidden(db, [w1.id, w4.id], false);
    expect((await db.words.get(w1.id))?.hidden).toBe(false);
    expect((await db.words.get(w4.id))?.hidden).toBe(false);
  });
});

describe('wielokrotne powiązania zdań i limit 2 na słowo', () => {
  it('autoLinkSentencesToWords łączy zdania z kilkoma słowami, pilnując limitu 2 zdań na słowo', async () => {
    const w1 = await addWord(db, { hanzi: '我' }, 1);
    const w2 = await addWord(db, { hanzi: '是' }, 2);
    const s1 = await addSentence(db, w1.id, { hanzi: '我是学生。' }, 10);
    await addSentence(db, w1.id, { hanzi: '我是老师。' }, 20);
    await addSentence(db, w1.id, { hanzi: '我是医生。' }, 30);

    await autoLinkSentencesToWords(db, 2);
    // w2 („是”) miało 0 zdań → dostało dokładnie 2 zdania (nie 3!), bo limit to 2!
    expect(await sentencesOfWord(db, w2.id)).toHaveLength(2);
    // Usunięcie w1 nie usuwa zdania s1, bo s1 jest nadal powiązane z w2!
    await deleteWord(db, w1.id);
    expect(await db.sentences.get(s1.id)).toBeDefined();
    expect((await db.sentences.get(s1.id))?.wordId).toBe(w2.id);
  });

  it('autoLinkSentencesToWords naprawia też wcześniej źle zaimportowane zdania-jako-słowa i pinyinowe znaczenia', async () => {
    const hsk = JSON.parse(fs.readFileSync('public/data/hsk.json', 'utf8'));
    setHskDictForTest(hsk);
    try {
      const dangzuo = await addWord(db, { hanzi: '当作', pinyin: 'dàng zuò', meaningPl: 'dàng zuò' });
      const zhen = await addWord(db, { hanzi: '真', pinyin: 'zhēn', meaningPl: 'zhēn - really' });
      // Zdanie bez kropki wcześniej błędnie zapisane jako słowo:
      const misclassified = await addWord(db, {
        hanzi: '她把我当作好朋友',
        pinyin: 'tā bǎ wǒ dàng zuò hǎo péng yǒu',
        meaningPl: 'She thinks of me as her best friend.',
      });

      const res = await autoLinkSentencesToWords(db, 2);
      expect(res.convertedToSentences).toBe(1);
      expect(res.fixedMeanings).toBe(2);

      // Błędne „słowo” zostało zamienione w zdanie podpięte do 当作:
      expect(await db.words.get(misclassified.id)).toBeUndefined();
      const sents = await sentencesOfWord(db, dangzuo.id);
      expect(sents).toHaveLength(1);
      expect(sents[0].hanzi).toBe('她把我当作好朋友');
      expect(sents[0].translationPl).toBe('She thinks of me as her best friend.');

      // Znaczenia 当作 i 真 zostały naprawione:
      expect((await db.words.get(dangzuo.id))?.meaningPl).not.toBe('dàng zuò');
      expect((await db.words.get(dangzuo.id))?.meaningPl.length).toBeGreaterThan(3);
      expect((await db.words.get(zhen.id))?.meaningPl).toBe('really');
    } finally {
      setHskDictForTest(null);
    }
  });
});
