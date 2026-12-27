import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FiszkiDB } from '../db/database';
import { addWord } from '../db/library';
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
});
