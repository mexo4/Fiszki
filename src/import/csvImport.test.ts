import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FiszkiDB } from '../db/database';
import { addWord } from '../db/library';
import { setHskDictForTest } from '../autofill/dict';
import { buildImportPreview, executeImport, guessMapping, parseDelimitedText } from './csvImport';
import { freshDb } from '../test/helpers';

let db: FiszkiDB;
beforeEach(() => { db = freshDb(); });
afterEach(async () => { await db.delete(); });

describe('import CSV/TSV', () => {
  it('parsuje TSV z cudzysłowami, BOM i czyści prosty HTML z Anki', async () => {
    const raw = '\uFEFFhanzi\tpinyin\tznaczenie\tzdanie\ttłumaczenie\n<b>学</b>\txué\t"uczyć się, studiować"\t他是学生。\tOn jest uczniem.\n';
    const table = parseDelimitedText(raw);
    expect(table.delimiter).toBe('\t');
    const mapping = guessMapping(table);
    expect(mapping.hasHeader).toBe(true);
    const preview = buildImportPreview(table, mapping, []);
    expect(preview.words).toHaveLength(1);
    expect(preview.words[0].hanzi).toBe('学');
    expect(preview.words[0].meaningPl).toBe('uczyć się, studiować');
    expect(preview.sentences).toHaveLength(1);
    expect(preview.sentences[0].missingParent).toBe(false);
  });

  it('wykrywa duplikaty i nie nadpisuje istniejących danych przy pomijaniu duplikatów', async () => {
    await addWord(db, { hanzi: '学', pinyin: 'xué', meaningPl: 'MOJE ZNACZENIE' });
    const raw = 'hanzi;pinyin;znaczenie;zdanie\n学;xue;inne znaczenie;我在学中文。\n吃;chī;jeść;我想吃饺子。\n';
    const table = parseDelimitedText(raw);
    expect(table.delimiter).toBe(';');
    const mapping = guessMapping(table);
    const preview = buildImportPreview(table, mapping, await db.words.toArray());

    expect(preview.words.find((w) => w.hanzi === '学')?.isDuplicate).toBe(true);
    expect(preview.words.find((w) => w.hanzi === '吃')?.isDuplicate).toBe(false);

    const res = await executeImport(db, preview, { skipDuplicates: true });
    expect(res.addedWords).toBe(1);
    expect(res.skippedDuplicates).toBe(1);
    expect(res.addedSentences).toBe(2); // zdanie podpięte do istniejącego 学 oraz nowego 吃

    const existing = await db.words.where('hanzi').equals('学').first();
    expect(existing?.meaningPl).toBe('MOJE ZNACZENIE'); // nienadpisane!
  });

  it('raportuje wiersze z brakującym powiązanym słowem i niekompletne zdania', () => {
    const raw = 'typ,hanzi,zdanie\nsentence,BRAK,你好。\n';
    const table = parseDelimitedText(raw);
    const mapping = guessMapping(table);
    const preview = buildImportPreview(table, mapping, []);
    expect(preview.sentences[0].missingParent).toBe(true);
    expect(preview.sentences[0].warnings.some((w) => /nie znaleziono słowa/.test(w))).toBe(true);
    expect(preview.sentences[0].pinyin).toContain('nǐ'); // pinyin uzupełniony automatycznie offline!
    expect(preview.sentences[0].warnings).toContain('brak tłumaczenia');
  });

  it('pomija dyrektywy nagłówka Anki (#separator:tab, #html:true) i czyści [sound:...] oraz ♦', () => {
    const raw = '#separator:tab\n#html:true\n我\twǒ\t♦ I ♦ we [sound:abc.mp3]\ttrad: <b>我</b>是老師。<br />hans: <b>我</b>是老师。\tWǒ shì lǎoshī.\tI\'m a teacher.\n';
    const table = parseDelimitedText(raw);
    expect(table.delimiter).toBe('\t');
    expect(table.rows).toHaveLength(1);
    const mapping = guessMapping(table);
    const preview = buildImportPreview(table, mapping, []);
    expect(preview.words).toHaveLength(1);
    expect(preview.words[0].hanzi).toBe('我');
    expect(preview.words[0].meaningPl).toBe('I; we');
    expect(preview.sentences[0].hanzi).toBe('我是老师。');
  });

  it('wklejenie kart Anki pomija Listen./odwrotne i łączy zdanie z wieloma słowami z limitem 2 na słowo', async () => {
    const raw = [
      '#separator:tab',
      '#html:true',
      'Listen.[sound:a.mp3]\t我 ♦ I',
      '♦ I ♦ we\t我 [sound:a.mp3]',
      '我\t♦ I ♦ we [sound:a.mp3]',
      '是\t♦ to be',
      '老师\t♦ teacher',
      'trad: 我是老師。 hans: 我是老师。\tWǒ shì lǎoshī. I\'m a teacher. 我 -- ♦ I [sound:b.mp3]',
      '我是学生。\tWǒ shì xuésheng. I\'m a student.',
      '我爱老师。\tWǒ ài lǎoshī. I love teachers.',
    ].join('\n');

    const table = parseDelimitedText(raw);
    const mapping = guessMapping(table);
    const preview = buildImportPreview(table, mapping, []);

    expect(preview.words.map((w) => w.hanzi)).toEqual(['我', '是', '老师']);
    expect(preview.sentences).toHaveLength(3);
    // Zdanie „我是老师。” łączy się ze wszystkimi 3 słowami (我 jako jawny rodzic, potem dłuższe 老师, potem 是)!
    expect(preview.sentences[0].parentWordHanzis).toEqual(['我', '老师', '是']);
    // Limit 2 zdań na słowo: „我” ma zdanie 1 i zdanie 2, więc zdanie 3 nie przekracza limitu dla „我” (łączy się tylko z „老师”).
    expect(preview.sentences[1].parentWordHanzis).toContain('我');
    expect(preview.sentences[2].parentWordHanzis).not.toContain('我');
    expect(preview.sentences[2].parentWordHanzis).toEqual(['老师']);

    const res = await executeImport(db, preview, { skipDuplicates: true });
    expect(res.addedWords).toBe(3);
    expect(res.addedSentences).toBe(3);
  });

  it('naprawia błędy ze zrzutów: 当作 (sam pinyin), zdania bez kropki (她把我当作好朋友), 真 (zhēn - really) i notatki PL', () => {
    const hsk = JSON.parse(fs.readFileSync('public/data/hsk.json', 'utf8'));
    setHskDictForTest(hsk);
    try {
      const raw = [
        '当作\tdàng zuò',
        '她把我当作好朋友\tShe thinks of me as her best friend.',
        '真\tzhēn - really',
        '懂\tdǒng - to understand',
        '2. le (na końcu zdania) - Zmiana stanu / „już”: 下雨了。(Zaczęło padać / Już pada.) 3. le - Wzmocnienie\tnotatka',
      ].join('\n');

      const table = parseDelimitedText(raw);
      const mapping = guessMapping(table);
      const preview = buildImportPreview(table, mapping, []);

      // Polska notatka gramatyczna została pominięta, a „她把我当作好朋友” (7 znaków bez kropki) trafiło do zdań!
      expect(preview.words.map((w) => w.hanzi)).toEqual(['当作', '真', '懂']);
      expect(preview.sentences).toHaveLength(1);
      expect(preview.sentences[0].hanzi).toBe('她把我当作好朋友');
      expect(preview.sentences[0].parentWordHanzis).toContain('当作');
      expect(preview.sentences[0].translationPl).toBe('She thinks of me as her best friend.');

      // 当作 nie ma zdublowanego pinyinu ani automatycznie wstawionego tłumaczenia ze słownika (import zachowuje tylko dane z pliku):
      const dangzuo = preview.words.find((w) => w.hanzi === '当作')!;
      expect(dangzuo.pinyin).toBe('dàng zuò');
      expect(dangzuo.meaningPl).toBe('');

      // 真 i 懂 mają wyczyszczony zdublowany prefiks pinyinu, zachowując własne tłumaczenie z pliku:
      expect(preview.words.find((w) => w.hanzi === '真')?.meaningPl).toBe('really');
      expect(preview.words.find((w) => w.hanzi === '懂')?.meaningPl).toBe('to understand');
    } finally {
      setHskDictForTest(null);
    }
  });
});
