import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseApkgBytes } from './apkgImport';
import { executeImport } from './csvImport';
import { setHskDictForTest } from '../autofill/dict';
import { freshDb } from '../test/helpers';
import { sentencesOfWord } from '../db/library';

const REAL_APKG = 'c:/Users/2029n/Downloads/Mastering Chinese Characters 01 (Listening Sentence & Vocab).apkg';
const WASM_PATH = 'node_modules/sql.js/dist/sql-wasm.wasm';
const HSK_PATH = 'public/data/hsk.json';

describe('import .apkg (Anki 23+ anki21b zstd)', () => {
  it.skipIf(!fs.existsSync(REAL_APKG))('parsuje prawdziwy plik Mastering Chinese Characters 01.apkg (kompletność tłumaczeń i połączeń)', async () => {
    const hsk = JSON.parse(fs.readFileSync(HSK_PATH, 'utf8'));
    setHskDictForTest(hsk);

    const bytes = new Uint8Array(fs.readFileSync(REAL_APKG));
    const wasmBuf = fs.readFileSync(WASM_PATH);
    const wasmArrayBuffer = wasmBuf.buffer.slice(wasmBuf.byteOffset, wasmBuf.byteOffset + wasmBuf.byteLength);

    const preview = await parseApkgBytes(bytes, 'Mastering Chinese Characters 01.apkg', [], wasmArrayBuffer);

    const counts = new Map<string, number>(preview.words.map((w) => [w.hanzi, 0]));
    for (const s of preview.sentences) {
      for (const h of s.parentWordHanzis ?? []) {
        if (counts.has(h)) counts.set(h, (counts.get(h) ?? 0) + 1);
      }
    }
    const zero = [...counts.entries()].filter(([, c]) => c === 0).map(([h]) => h);
    const one = [...counts.entries()].filter(([, c]) => c === 1).map(([h]) => h);
    const two = [...counts.entries()].filter(([, c]) => c === 2).map(([h]) => h);
    const over2 = [...counts.entries()].filter(([, c]) => c > 2);
    const missingWordMeanings = preview.words.filter((w) => !w.meaningPl);
    const missingSentTrans = preview.sentences.filter((s) => !s.translationPl);
    const missingParent = preview.sentences.filter((s) => s.missingParent);
    const cappedOut = preview.sentences.filter((s) => s.cappedOut);

    // Sprawdź także zapis do bazy IndexedDB (executeImport)
    const db = freshDb();
    try {
      const res = await executeImport(db, preview, { skipDuplicates: true });
      const dbWords = await db.words.toArray();
      let dbZero = 0;
      let dbOver2 = 0;
      for (const w of dbWords) {
        const count = (await sentencesOfWord(db, w.id)).length;
        if (count === 0) dbZero++;
        if (count > 2) dbOver2++;
      }

      // Wszystkie słowa i zdania z .apkg mają kompletne znaczenia i tłumaczenia:
      expect(missingWordMeanings).toHaveLength(0);
      expect(missingSentTrans).toHaveLength(0);
      // Zero zdań z nieistniejącym słowem rodzica:
      expect(missingParent).toHaveLength(0);
      // Ścisły limit 2 zdań na słowo — zarówno w podglądzie, jak i po zapisie w bazie!
      expect(over2).toHaveLength(0);
      expect(dbOver2).toBe(0);
      // 6 znaków (卖, 问, 再, 哪, 谁, 呢) fizycznie nie występuje w żadnym zdaniu z tego .apkg; pozostałe 235 ma 1-2 zdania!
      expect(zero.length).toBeLessThanOrEqual(6);
      expect(dbZero).toBe(zero.length);
      expect(one.length + two.length).toBeGreaterThanOrEqual(230);
      expect(cappedOut.length).toBeLessThanOrEqual(15);
      expect(res.addedWords).toBeGreaterThan(200);
      expect(res.addedSentences).toBeGreaterThan(280);
    } finally {
      await db.delete();
      setHskDictForTest(null);
    }
  }, 30_000);
});
