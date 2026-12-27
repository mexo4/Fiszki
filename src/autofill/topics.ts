/**
 * AUTOMATYCZNA KLASYFIKACJA TEMATÓW (100% offline)
 * -----------------------------------------------
 * Wykrywa tematy po polsku na podstawie:
 *  1) słownika bezpośredniego dla częstych znaków/słów (np. 学 → szkoła, 谢谢 → grzeczności),
 *  2) dopasowania słów kluczowych (pełnych wyrazów!) w angielskich definicjach z HSK.
 *
 * Jeśli nie uda się pewnie przypisać tematu, zwraca pustą tablicę –
 * użytkownik może zawsze dodać lub poprawić tematy ręcznie.
 */

const EXACT_TOPICS: Record<string, string[]> = {
  '学': ['szkoła'],
  '学习': ['szkoła'],
  '学生': ['szkoła'],
  '老师': ['szkoła', 'praca'],
  '学校': ['szkoła', 'miejsca'],
  '谢': ['grzeczności'],
  '谢谢': ['grzeczności'],
  '你好': ['grzeczności'],
  '再见': ['grzeczności'],
  '对不起': ['grzeczności'],
  '请': ['grzeczności'],
  '不客气': ['grzeczności'],
  '没关系': ['grzeczności'],
  '是': ['podstawowe', 'czasowniki'],
  '有': ['podstawowe', 'czasowniki'],
  '在': ['podstawowe'],
  '不': ['podstawowe'],
  '没': ['podstawowe'],
  '的': ['podstawowe'],
  '了': ['podstawowe'],
  '吗': ['podstawowe'],
  '我': ['podstawowe', 'ludzie'],
  '你': ['podstawowe', 'ludzie'],
  '他': ['podstawowe', 'ludzie'],
  '她': ['podstawowe', 'ludzie'],
  '们': ['podstawowe', 'ludzie'],
  '人': ['ludzie'],
  '男': ['ludzie'],
  '女': ['ludzie'],
  '好': ['podstawowe'],
  '给': ['czasowniki'],
  '机场': ['podróże', 'miejsca'],
  '火车': ['transport', 'podróże'],
  '火车站': ['transport', 'miejsca'],
  '飞机': ['transport', 'podróże'],
  '作': ['czasowniki'],
  '做': ['czasowniki'],
};

const KEYWORD_RULES: Array<{ topic: string; pattern: RegExp }> = [
  { topic: 'szkoła', pattern: /\b(learn|study|student|school|schoolchild|teacher|teach|class|classroom|lesson|exam|test|homework|university|college|education|subject|science|textbook|read|write|pen|book|library|dictionary)\b/i },
  { topic: 'rodzina', pattern: /\b(mother|father|mom|dad|parent|son|daughter|brother|sister|husband|wife|spouse|grandfather|grandmother|grandma|grandpa|family|uncle|aunt|cousin|child|baby|relative|elder|younger brother|younger sister)\b/i },
  { topic: 'jedzenie', pattern: /\b(eat|food|meal|rice|noodle|dumpling|bread|meat|pork|beef|chicken|fish|egg|vegetable|fruit|apple|banana|orange|cake|soup|sugar|salt|cook|dish|restaurant|breakfast|lunch|dinner|hungry|delicious|tasty|sweet|spicy|sour|bitter)\b/i },
  { topic: 'napoje', pattern: /\b(drink|water|tea|coffee|milk|juice|beer|wine|alcohol|beverage|cup|thirsty)\b/i },
  { topic: 'zwierzęta', pattern: /\b(animal|panda|cat|dog|bird|horse|cow|pig|sheep|goat|tiger|lion|bear|rabbit|monkey|chicken|duck|snake|mouse|rat|elephant|insect|bug|pet|zoo|wolf|deer)\b/i },
  { topic: 'transport', pattern: /\b(train|bus|car|taxi|airplane|plane|flight|bicycle|bike|subway|metro|ship|boat|drive|ride|traffic|ticket|station|highway|road|street)\b/i },
  { topic: 'podróże', pattern: /\b(travel|trip|tour|tourist|airport|hotel|passport|luggage|suitcase|visa|map|vacation|holiday|journey|sightseeing|abroad|foreign)\b/i },
  { topic: 'miejsca', pattern: /\b(place|city|country|town|village|park|hospital|bank|store|shop|market|supermarket|company|office|building|room|station|square|center|north|south|east|west|here|there|china|beijing|shanghai)\b/i },
  { topic: 'dom', pattern: /\b(home|house|apartment|flat|room|bedroom|kitchen|bathroom|door|window|wall|floor|table|chair|bed|sofa|lamp|live|clean|furniture|key)\b/i },
  { topic: 'czas', pattern: /\b(time|day|today|tomorrow|yesterday|year|month|week|hour|minute|second|morning|afternoon|evening|night|noon|spring|summer|autumn|fall|winter|season|clock|watch|early|late|now|before|after|often|always|sometimes|never|date|birthday)\b/i },
  { topic: 'pogoda', pattern: /\b(weather|rain|snow|wind|cloud|sunny|sun|hot|cold|warm|cool|temperature|storm|fog|sky|umbrella)\b/i },
  { topic: 'natura', pattern: /\b(nature|mountain|river|sea|ocean|lake|forest|tree|flower|grass|earth|ground|moon|star|island|beach|rock|stone|air|fire|light)\b/i },
  { topic: 'praca', pattern: /\b(work|job|career|office|boss|manager|employee|colleague|doctor|nurse|engineer|lawyer|driver|chef|worker|salary|money|meeting|business|company|profession|occupation)\b/i },
  { topic: 'zakupy', pattern: /\b(buy|sell|shop|store|price|cost|expensive|cheap|pay|money|yuan|dollar|coin|cash|bill|change|discount|market|supermarket|order)\b/i },
  { topic: 'zdrowie', pattern: /\b(health|healthy|sick|ill|disease|doctor|hospital|medicine|pain|hurt|headache|fever|cough|tired|rest|sleep|exercise)\b/i },
  { topic: 'ciało', pattern: /\b(body|head|face|eye|ear|nose|mouth|tooth|teeth|hand|foot|feet|leg|arm|finger|hair|heart|back|stomach|skin|neck)\b/i },
  { topic: 'ubrania', pattern: /\b(clothes|clothing|shirt|pants|trousers|dress|skirt|coat|jacket|shoe|hat|cap|sock|wear|glasses|scarf)\b/i },
  { topic: 'kolory', pattern: /\b(color|colour|red|blue|green|yellow|black|white|purple|orange|pink|brown|gray|grey|golden|silver)\b/i },
  { topic: 'liczby', pattern: /\b(number|zero|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million|first|second|third|half|count|math|calculate)\b/i },
  { topic: 'uczucia', pattern: /\b(happy|glad|sad|angry|afraid|scared|fear|love|like|hate|worry|nervous|excited|surprise|lonely|proud|sorry|feel|feeling|emotion|smile|cry|laugh)\b/i },
  { topic: 'sport', pattern: /\b(sport|ball|football|soccer|basketball|tennis|swim|run|walk|jump|climb|match|game|team|win|lose|play|athlete|race)\b/i },
  { topic: 'sztuka', pattern: /\b(music|song|sing|dance|movie|film|paint|draw|art|picture|photo|photograph|guitar|piano|concert|theater|theatre|story|novel|poem)\b/i },
  { topic: 'technologia', pattern: /\b(computer|phone|mobile|internet|email|software|app|website|program|screen|keyboard|camera|television|tv|radio|electricity|machine|technology)\b/i },
  { topic: 'język', pattern: /\b(language|chinese|english|polish|word|sentence|speak|talk|say|tell|ask|answer|grammar|pronunciation|translate|meaning|name|call|voice|sound)\b/i },
  { topic: 'grzeczności', pattern: /\b(thank|thanks|sorry|excuse me|please|welcome|goodbye|bye|hello|hi|polite|congratulations)\b/i },
];

/**
 * Sugeruje do 2 najbardziej trafnych tematów dla słowa.
 * Jeśli słownik i reguły nic nie trafią, zwraca pustą tablicę.
 */
export function detectTopics(hanzi: string, meaningsEn: string[] = []): string[] {
  const clean = hanzi.trim();
  if (EXACT_TOPICS[clean]) {
    return EXACT_TOPICS[clean].slice(0, 2);
  }

  const haystack = meaningsEn.join(' ; ');
  if (haystack.trim()) {
    const matched: string[] = [];
    for (const rule of KEYWORD_RULES) {
      if (rule.pattern.test(haystack)) {
        matched.push(rule.topic);
        if (matched.length >= 2) break;
      }
    }
    if (matched.length > 0) return matched;
  }

  // Fallback po pojedynczym znanym znaku (np. złożenie z 学 → szkoła, 车 → transport).
  if (clean.includes('学')) return ['szkoła'];
  if (clean.includes('吃') || clean.includes('饭') || clean.includes('菜')) return ['jedzenie'];
  if (clean.includes('茶') || clean.includes('水') || clean.includes('酒')) return ['napoje'];
  if (clean.includes('车') || clean.includes('机') && clean.includes('飞')) return ['transport'];
  if (clean.includes('店') || clean.includes('院') || clean.includes('场') || clean.includes('馆')) return ['miejsca'];
  if (clean.includes('色')) return ['kolory'];
  if (clean.includes('衣') || clean.includes('鞋') || clean.includes('裤')) return ['ubrania'];

  return [];
}
