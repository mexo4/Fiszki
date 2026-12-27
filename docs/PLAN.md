# Fiszki 中文 — plan i architektura (Etap 1)

## 1. Wyniki analizy środowiska (27.12.2026)

| Co sprawdzono | Wynik |
|---|---|
| Folder projektu | pusty – zaczynamy od zera |
| Node.js / npm | v24.19 / 11.17 – wystarczy do nowoczesnego frontendu |
| Python, Git | 3.13, 2.55 – Git użyjemy do historii zmian |
| Przeglądarki | Chrome i Edge zainstalowane |
| Głosy TTS w Windows | **Huihui, Kangkang, Yaoyao (zh-CN)** – chińska synteza mowy działa **offline** |
| Lokalizacja | folder w **OneDrive** z polskim znakiem `ł` w ścieżce (patrz ryzyka) |

## 2. Platforma i stos technologiczny

**Aplikacja webowa (React + TypeScript + Vite), dane w IndexedDB (biblioteka Dexie), testy w Vitest.**

| Kryterium | Uzasadnienie |
|---|---|
| Komputer + telefon | Jedna aplikacja w przeglądarce działa na obu; responsywny CSS. |
| Offline | Po zbudowaniu to statyczne pliki HTML/JS – nie potrzeba serwera. Później: PWA (instalacja na telefonie). |
| Przechowywanie danych | IndexedDB = wbudowana w przeglądarkę baza danych, przetrwa odświeżenie i restart. Dexie upraszcza jej API (zapytania, transakcje, wersje schematu). |
| Chiński TTS | Web Speech API (`speechSynthesis`) – darmowe, wbudowane. Używa głosów systemu (Windows: Huihui/Yaoyao, Android: Google TTS, iOS: Tingting). |
| Koszty | Zero: brak backendu, kont, płatnych usług. Hosting statyczny (np. GitHub Pages) – darmowy. |
| Rozwój | TypeScript pilnuje zgodności typów (np. że zdanie zawsze ma `wordId`). Później: synchronizacja, import `.apkg`, ew. Capacitor (aplikacja mobilna). |

Dlaczego nie Electron/Tauri? Nie działają na telefonie. Dlaczego nie aplikacja natywna? Dwa kody źródłowe i wyższy próg wejścia.

## 3. Architektura – warstwy

```
src/
  model/      typy danych + czyste reguły (np. stan opanowania)   ← bez Reacta, bez bazy
  db/         baza Dexie + operacje: biblioteka, zestawy, postępy  ← jedyne miejsce zapisu
  session/    budowanie kolejki nauki (losowanie z relacjami)      ← czysta logika
  import/     parsowanie CSV/TSV, mapowanie kolumn, walidacja      ← (Etap 6)
  tts/        obsługa syntezy mowy                                 ← (Etap 6)
  ui/         widoki React (strony + komponenty)
```

Zasada: **UI nie pisze bezpośrednio do bazy** – woła funkcje z `db/`. Logika z `model/` i `session/` nie zna bazy ani Reacta, więc łatwo ją testować.

## 4. Model danych

```mermaid
erDiagram
    WORD ||--o{ SENTENCE : "ma 0..n zdań"
    WORD ||--o{ DECK_ITEM : "należy do"
    DECK ||--o{ DECK_ITEM : "zawiera"
    WORD ||--o| PROGRESS : "postęp (w:id)"
    SENTENCE ||--o| PROGRESS : "postęp (s:id)"
    PROGRESS ||--o{ REVIEW : "historia ocen"
```

- **Word** – `id, hanzi, pinyin, meaningPl, extraMeanings, hskLevel (null = nieznany), topics[] (puste = brak), notes, createdAt, updatedAt`
- **Sentence** – `id, wordId, hanzi, pinyin, translationPl, notes, createdAt, updatedAt` (pinyin/tłumaczenie mogą być puste)
- **Progress** – klucz `cardKey` = `w:<id>` lub `s:<id>`; `knownCount, unknownCount, streak, lastReviewedAt, difficult`. Liczba prób = known + unknown (liczona, nie przechowywana – nie może się „rozjechać”).
- **Review** – pojedyncza ocena (historia): `cardKey, result, at, sessionId`.
- **Deck** (zestaw) – `id, name, description, origin (manual/auto-order/auto-topic/auto-hsk)`.
- **DeckItem** – para `[deckId, wordId]`. Fiszka nie jest kopiowana – zestaw zawiera tylko odnośnik.

### Kluczowe decyzje (odwracalne)
1. **Treść oddzielona od postępu.** Reset postępu, import czy edycja treści nie mieszają się ze sobą. Słowo i każde zdanie mają *osobny* rekord postępu → niezależność ocen wynika ze struktury danych.
2. **Zestawy zawierają słowa; zdania „idą” za swoim słowem.** Słowo jest podstawową jednostką nauki, więc w zestawie są słowa, a w trybie „same zdania” bierzemy zdania tych słów. (Można później rozszerzyć DeckItem o pojedyncze zdania.)
3. **Usunięcie słowa usuwa jego zdania** (po potwierdzeniu) – zdanie bez słowa łamałoby relację. Usunięcie zestawu nigdy nie usuwa fiszek.
4. **Stan opanowania** z serii poprawnych odpowiedzi: `nowa` (0 prób) → `do powtórki` (ostatnio „nie umiem”) → `w trakcie` (1–2 razy pod rząd „umiem”) → `opanowana` (≥ 3 razy pod rząd). Jedna odpowiedź nigdy nie daje „opanowanej”.
5. **Kolejność w trybie łączonym:** słowa losowane; każde zdanie dostaje losową pozycję *po* swoim słowie (w odległości kilku kart). Zdanie nie zawsze jest tuż za słowem, ale relacja (`wordId`) pozostaje nienaruszona.

## 5. Ryzyka techniczne

| Ryzyko | Co z tym robimy |
|---|---|
| **Dane są w przeglądarce** – wyczyszczenie danych witryny je usuwa; każde urządzenie ma osobną bazę. | Eksport/kopia zapasowa JSON (Etap 7), prośba `navigator.storage.persist()`. Synchronizacja – później. |
| **Safari (iPhone) kasuje dane** stron nieużywanych 7 dni, jeśli nie dodano ich do ekranu głównego. | Instalacja jako PWA + regularny eksport. |
| **Dostępność głosów zh-CN** zależy od systemu/przeglądarki; niektóre głosy (Chrome „Google 普通话”, Edge „Online (Natural)”) wymagają internetu. | Wykrywanie głosów, wybór w Ustawieniach, czytelny komunikat, gdy brak głosu. |
| **Telefon przez `http://192.168…`** to nie „bezpieczny kontekst” – nie działa `crypto.randomUUID` ani Service Worker. | Własny generator ID; do instalacji PWA – hosting HTTPS. |
| **OneDrive + `node_modules`** (tysiące plików, blokady przy synchronizacji) i `ł` w ścieżce. | Obserwujemy; w razie błędów EPERM – wstrzymać synchronizację lub przenieść projekt. |
| **Import `.apkg`** = zip z bazą SQLite (nowsze wersje dodatkowo kompresowane zstd). | MVP: CSV/TSV (eksport „Notes in Plain Text” z Anki). Importer ma etap „źródło → wiersze”, więc `.apkg` dołożymy jako nowe źródło. |

## 6. Etapy

1. Analiza i plan ✅
2. Szkielet: Vite + React + routing + Dexie, nawigacja po 10 widokach
3. Model: słowa, zdania, zestawy, postępy + dane przykładowe + testy relacji
4. Nauka: konfiguracja sesji, odwracanie, ocena, zapis postępu, losowanie
5. Biblioteka: wyszukiwanie, filtry, szczegóły słowa, zestawy, auto-grupowanie
6. Wymowa (TTS) i import CSV/TSV
7. Statystyki, trudne fiszki, kopia zapasowa, testy na telefonie, PWA
