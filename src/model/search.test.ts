import { describe, expect, it } from 'vitest';
import { sentenceMatches, stripDuplicatedPinyin, stripTones, wordMatches } from './search';
import type { Sentence, Word } from './types';

const word: Word = {
  id: '1', hanzi: '老师', pinyin: 'lǎoshī', meaningPl: 'nauczyciel', extraMeanings: 'mistrz',
  hskLevel: 1, topics: ['szkoła'], notes: '', createdAt: 0, updatedAt: 0,
};

const sentence: Sentence = {
  id: 's1', wordId: '1', hanzi: '她是我的老师。', pinyin: 'Tā shì wǒ de lǎoshī.',
  translationPl: 'Ona jest moją nauczycielką.', notes: '', createdAt: 0, updatedAt: 0,
};

describe('wyszukiwanie', () => {
  it('usuwa tony z pinyinu', () => {
    expect(stripTones('lǎoshī')).toBe('laoshi');
    expect(stripTones('Nǐ hǎo')).toBe('nihao');
    expect(stripTones('nǚ')).toBe('nu');
  });

  it('znajduje słowo po hanzi, pinyinie (z tonami i bez), polskim znaczeniu i temacie', () => {
    expect(wordMatches(word, '老')).toBe(true);
    expect(wordMatches(word, 'laoshi')).toBe(true);
    expect(wordMatches(word, 'lǎo')).toBe(true);
    expect(wordMatches(word, 'Nauczy')).toBe(true);
    expect(wordMatches(word, 'mistrz')).toBe(true);
    expect(wordMatches(word, 'szkoła')).toBe(true);
    expect(wordMatches(word, 'SZK')).toBe(true);
    expect(wordMatches(word, 'jeść')).toBe(false);
    expect(wordMatches(word, '   ')).toBe(true); // puste zapytanie = wszystko
  });

  it('znajduje zdanie po hanzi, pinyinie bez tonów i tłumaczeniu', () => {
    expect(sentenceMatches(sentence, '老师')).toBe(true);
    expect(sentenceMatches(sentence, 'tashiwode')).toBe(true);
    expect(sentenceMatches(sentence, 'nauczycielk')).toBe(true);
    expect(sentenceMatches(sentence, 'pociąg')).toBe(false);
  });

  it('stripDuplicatedPinyin czyści zdublowany pinyin ze znaczenia bez fałszywych trafień', () => {
    expect(stripDuplicatedPinyin('ài', 'ài - to love')).toBe('to love');
    expect(stripDuplicatedPinyin('zǒu', 'zǒu -; walk, go on foot; leave, depart')).toBe('walk, go on foot; leave, depart');
    expect(stripDuplicatedPinyin('gān jìng', 'clean (gānjìng)')).toBe('clean');
    expect(stripDuplicatedPinyin('zhēn', 'zhēn - really')).toBe('really');
    expect(stripDuplicatedPinyin('dǒng', 'dǒng – to understand')).toBe('to understand');
    expect(stripDuplicatedPinyin('dàng zuò', 'dàng zuò')).toBe('');
    expect(stripDuplicatedPinyin('ne', '(ne) how about...?')).toBe('how about...?');
    expect(stripDuplicatedPinyin('líng', 'zero (líng)')).toBe('zero');
    expect(stripDuplicatedPinyin('èr liǎng', 'two (èr/liǎng)')).toBe('two');
    expect(stripDuplicatedPinyin('ài', 'ài to love')).toBe('to love');
    expect(stripDuplicatedPinyin('a', 'a book')).toBe('a book');
  });
});
