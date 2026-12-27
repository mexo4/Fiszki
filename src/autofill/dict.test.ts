import { afterEach, describe, expect, it } from 'vitest';
import { cleanEnglishMeaning, generatePinyin, lookupWordSync, setHskDictForTest } from './dict';

afterEach(() => setHskDictForTest(null));

describe('słownik offline i automatyczny pinyin', () => {
  it('generuje pinyin z tonami offline dla słowa i zdania', () => {
    expect(generatePinyin('是')).toBe('shì');
    expect(generatePinyin('他是学生。')).toContain('xué');
    expect(generatePinyin('hello')).toBe('');
  });

  it('zwraca HSK i definicje ze słownika, gdy słowo istnieje', () => {
    setHskDictForTest({
      '是': ['shì', 1, ['to be (followed by substantives only)', 'correct; right; true']],
    });
    const hit = lookupWordSync('是');
    expect(hit.fromHskDict).toBe(true);
    expect(hit.pinyin).toBe('shì');
    expect(hit.hskLevel).toBe(1);
    expect(cleanEnglishMeaning(hit.meaningsEn[0])).toBe('to be');
  });

  it('nie zgaduje poziomu HSK dla nieznanego słowa', () => {
    setHskDictForTest({});
    const hit = lookupWordSync('熊猫');
    expect(hit.fromHskDict).toBe(false);
    expect(hit.hskLevel).toBeNull();
    expect(hit.pinyin).toBe('xióng māo');
  });
});
