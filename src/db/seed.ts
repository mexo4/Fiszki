import type { FiszkiDB } from './database';
import { addSentence, addWord, type SentenceInput, type WordInput } from './library';
import { addWordsToDeck, createDeck } from './decks';

/**
 * PRZYKŁADOWE DANE – wczytywane tylko na żądanie użytkownika (przycisk na stronie głównej),
 * i tylko do pustej biblioteki. Celowo zawierają przypadki brzegowe:
 *  - słowo bez zdań (谢谢),
 *  - słowo bez poziomu HSK i tematu (熊猫),
 *  - zdanie bez tłumaczenia i pinyinu.
 */
const SAMPLE: Array<WordInput & { sentences: SentenceInput[] }> = [
  {
    hanzi: '学', pinyin: 'xué', meaningPl: 'uczyć się', extraMeanings: 'nauka; szkoła (w złożeniach)',
    hskLevel: 1, topics: ['szkoła'],
    sentences: [
      { hanzi: '他是学生。', pinyin: 'Tā shì xuésheng.', translationPl: 'On jest uczniem.' },
      { hanzi: '我在学中文。', pinyin: 'Wǒ zài xué Zhōngwén.', translationPl: 'Uczę się chińskiego.' },
      { hanzi: '你想学什么？', pinyin: 'Nǐ xiǎng xué shénme?', translationPl: 'Czego chcesz się uczyć?' },
    ],
  },
  {
    hanzi: '老师', pinyin: 'lǎoshī', meaningPl: 'nauczyciel', hskLevel: 1, topics: ['szkoła'],
    sentences: [
      { hanzi: '她是我的老师。', pinyin: 'Tā shì wǒ de lǎoshī.', translationPl: 'Ona jest moją nauczycielką.' },
      { hanzi: '老师今天不在。' }, // brak pinyinu i tłumaczenia – do uzupełnienia
    ],
  },
  {
    hanzi: '吃', pinyin: 'chī', meaningPl: 'jeść', hskLevel: 1, topics: ['jedzenie'],
    sentences: [
      { hanzi: '我想吃饺子。', pinyin: 'Wǒ xiǎng chī jiǎozi.', translationPl: 'Chcę zjeść pierogi.' },
      { hanzi: '你吃饭了吗？', pinyin: 'Nǐ chī fàn le ma?', translationPl: 'Jadłeś już?' },
    ],
  },
  {
    hanzi: '米饭', pinyin: 'mǐfàn', meaningPl: 'ryż (gotowany)', hskLevel: 1, topics: ['jedzenie'],
    sentences: [{ hanzi: '我每天吃米饭。', pinyin: 'Wǒ měitiān chī mǐfàn.', translationPl: 'Codziennie jem ryż.' }],
  },
  {
    hanzi: '妈妈', pinyin: 'māma', meaningPl: 'mama', hskLevel: 1, topics: ['rodzina'],
    sentences: [{ hanzi: '我妈妈是医生。', pinyin: 'Wǒ māma shì yīshēng.', translationPl: 'Moja mama jest lekarką.' }],
  },
  {
    hanzi: '哥哥', pinyin: 'gēge', meaningPl: 'starszy brat', hskLevel: 1, topics: ['rodzina'],
    sentences: [{ hanzi: '我哥哥比我高。', pinyin: 'Wǒ gēge bǐ wǒ gāo.', translationPl: 'Mój starszy brat jest wyższy ode mnie.' }],
  },
  {
    hanzi: '火车', pinyin: 'huǒchē', meaningPl: 'pociąg', hskLevel: 2, topics: ['podróże'],
    sentences: [{ hanzi: '我们坐火车去北京。', pinyin: 'Wǒmen zuò huǒchē qù Běijīng.', translationPl: 'Jedziemy pociągiem do Pekinu.' }],
  },
  {
    hanzi: '旅游', pinyin: 'lǚyóu', meaningPl: 'podróżować (turystycznie)', hskLevel: 2, topics: ['podróże'],
    sentences: [{ hanzi: '我喜欢去中国旅游。', pinyin: 'Wǒ xǐhuan qù Zhōngguó lǚyóu.', translationPl: 'Lubię jeździć na wycieczki do Chin.' }],
  },
  { hanzi: '谢谢', pinyin: 'xièxie', meaningPl: 'dziękuję', hskLevel: 1, topics: ['grzeczności'], sentences: [] },
  {
    hanzi: '熊猫', pinyin: 'xióngmāo', meaningPl: 'panda', // brak HSK i tematu – do uzupełnienia
    sentences: [{ hanzi: '熊猫很可爱。', pinyin: 'Xióngmāo hěn kě\'ài.', translationPl: 'Pandy są bardzo urocze.' }],
  },
];

/** Wczytuje dane przykładowe. Odmawia, jeśli biblioteka nie jest pusta (ochrona danych). */
export async function loadSampleData(db: FiszkiDB): Promise<{ words: number; sentences: number }> {
  if ((await db.words.count()) > 0) {
    throw new Error('Biblioteka nie jest pusta – przykładowe dane można wczytać tylko do pustej biblioteki.');
  }
  let words = 0;
  let sentences = 0;
  const schoolIds: string[] = [];
  const base = Date.now();
  for (const [i, { sentences: sents, ...wordInput }] of SAMPLE.entries()) {
    // Kolejne znaczniki czasu, żeby kolejność dodania była jednoznaczna.
    const word = await addWord(db, wordInput, base + i * 10);
    words++;
    if (word.topics.includes('szkoła')) schoolIds.push(word.id);
    for (const [j, s] of sents.entries()) {
      await addSentence(db, word.id, s, base + i * 10 + j + 1);
      sentences++;
    }
  }
  const deck = await createDeck(db, 'Przykład: szkoła', 'Zestaw przykładowy');
  await addWordsToDeck(db, deck.id, schoolIds);
  return { words, sentences };
}
