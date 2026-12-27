import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseApkgBytes } from './apkgImport';
import { setHskDictForTest } from '../autofill/dict';

const REAL_APKG = 'c:/Users/2029n/Downloads/Mastering Chinese Characters 01 (Listening Sentence & Vocab).apkg';
const WASM_PATH = 'node_modules/sql.js/dist/sql-wasm.wasm';

describe('import .apkg (Anki 23+ anki21b zstd)', () => {
  it.skipIf(!fs.existsSync(REAL_APKG))('parsuje prawdziwy plik Mastering Chinese Characters 01.apkg', async () => {
    setHskDictForTest({
      '我': ['wǒ', 1, ['I', 'me', 'my']],
      '你': ['nǐ', 1, ['you']],
    });
    const bytes = new Uint8Array(fs.readFileSync(REAL_APKG));
    const wasmBuf = fs.readFileSync(WASM_PATH);
    const wasmArrayBuffer = wasmBuf.buffer.slice(wasmBuf.byteOffset, wasmBuf.byteOffset + wasmBuf.byteLength);

    const preview = await parseApkgBytes(bytes, 'Mastering Chinese Characters 01.apkg', [], wasmArrayBuffer);

    expect(preview.words.length).toBeGreaterThan(200);
    expect(preview.sentences.length).toBeGreaterThan(280);
    // Sprawdź brak tagów [sound:...] i HTML
    expect(preview.words.every((w) => !w.hanzi.includes('[sound:') && !w.meaningPl.includes('<'))).toBe(true);
    expect(preview.sentences.every((s) => !s.hanzi.includes('[sound:') && !s.hanzi.includes('<b>'))).toBe(true);
    // Sprawdź relację 我 → 我是老师。 (uproszczone znaki, nie trad: ...)
    const wo = preview.words.find((w) => w.hanzi === '我');
    expect(wo?.pinyin).toBe('wǒ');
    expect(wo?.hskLevel).toBe(1);
    const sent = preview.sentences.find((s) => s.hanzi.includes('我是老师'));
    expect(sent?.hanzi).toBe('我是老师。');
    expect(sent?.parentWordHanzi).toBe('我');
    expect(sent?.missingParent).toBe(false);
    expect(sent?.pinyin).toBe('Wǒ shì lǎoshī.');
    // Bardzo mała liczba zdań bez dopasowanego słowa
    const missing = preview.sentences.filter((s) => s.missingParent).length;
    console.log(`APKG: ${preview.words.length} słów, ${preview.sentences.length} zdań, bez rodzica: ${missing}`);
    expect(missing).toBeLessThan(15);

    setHskDictForTest(null);
  });
});
