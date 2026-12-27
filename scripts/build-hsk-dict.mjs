/**
 * Skrypt pomocniczy: pobiera otwartą listę słownictwa HSK (complete-hsk-vocabulary)
 * i zapisuje kompaktowy słownik offline w `public/data/hsk.json`.
 *
 * Uruchomienie: node scripts/build-hsk-dict.mjs
 */
import { writeFileSync, mkdirSync } from 'node:fs';

const SOURCE_URL = 'https://raw.githubusercontent.com/drkameleon/complete-hsk-vocabulary/main/complete.json';

function parseHsk(levels) {
  for (const prefix of ['new-', 'newest-', 'old-']) {
    const match = levels.find((l) => l.startsWith(prefix));
    if (match) {
      const n = parseInt(match.slice(prefix.length), 10);
      if (n >= 1 && n <= 9) return n;
    }
  }
  return null;
}

const res = await fetch(SOURCE_URL);
if (!res.ok) throw new Error(`HTTP ${res.status} from ${SOURCE_URL}`);
const data = await res.json();

const dict = {};
for (const item of data) {
  const hanzi = item.simplified;
  const form = item.forms?.[0];
  if (!hanzi || !form) continue;
  const pinyin = form.transcriptions?.pinyin ?? '';
  const hsk = parseHsk(item.level ?? []);
  const meanings = (form.meanings ?? [])
    .filter((m) => !/^variant of |^old variant of |^CL:/i.test(m))
    .slice(0, 4);
  dict[hanzi] = [pinyin, hsk, meanings];
}

mkdirSync('public/data', { recursive: true });
writeFileSync('public/data/hsk.json', JSON.stringify(dict));
console.log(`Zapisano ${Object.keys(dict).length} haseł do public/data/hsk.json`);
