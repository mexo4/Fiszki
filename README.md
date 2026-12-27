# Fiszki 中文

Lokalna aplikacja do nauki chińskich słów i powiązanych z nimi zdań. Działa w przeglądarce (komputer i telefon), dane trzyma w IndexedDB (na tym urządzeniu).

## Uruchomienie

```powershell
npm install        # tylko za pierwszym razem
npm run dev        # serwer deweloperski: http://localhost:5173
npm test           # testy automatyczne (Vitest)
npm run build      # sprawdzenie typów + wersja produkcyjna w folderze dist/
```

Opcjonalne odświeżenie słownika offline HSK:
```powershell
node scripts/build-hsk-dict.mjs
```

## Co działa (MVP)
- **Automatyczne uzupełnianie po wpisaniu hanzi**:
  - pinyin (z tonami) i poziom HSK uzupełniają się **offline** (`pinyin-pro` + `public/data/hsk.json`, 11 470 haseł),
  - znaczenie po polsku, dodatkowe znaczenia oraz tłumaczenia zdań uzupełniają się **online** (MyMemory API, wymagany internet; pola zmienione ręcznie nie są nadpisywane).
- **Biblioteka i relacje**: słowa i zdania jako osobne fiszki powiązane przez `wordId`; wyszukiwanie po hanzi, pinyinie bez tonów, polskim znaczeniu i tematach; filtry (HSK, temat, zestaw, stan, trudne, braki).
- **Zestawy i auto-grupowanie**: wiele zestawów bez duplikowania fiszek; propozycje automatycznego grupowania (kolejność dodania, temat, HSK) z podglądem i jawnym oznaczaniem braków.
- **Nauka**: tryby `Same słowa`, `Same zdania`, `Słowa i zdania`; losowanie z zachowaniem powiązań; odwracanie fiszki; niezależne oceny i postępy; oznaczanie trudnych; skróty klawiaturowe (`Spacja`, `1`, `2`).
- **Wymowa (TTS)**: Web Speech API (`zh-CN`), osobne przyciski dla słowa i zdania, wybór głosu i tempa w Ustawieniach (wykrywa głosy offline vs online).
- **Import CSV/TSV**: podgląd, mapowanie kolumn, wykrywanie duplikatów i braków, brak nadpisywania bez potwierdzenia (architektura gotowa pod późniejsze `.apkg`).
- **Statystyki i kopia zapasowa**: rozróżnienie liczby prób od unikalnych opanowanych fiszek, lista trudnych fiszek, postęp w zestawach, eksport/import JSON i bezpieczne czyszczenie biblioteki.

## Struktura

| Folder | Zawartość |
|---|---|
| `src/model/` | typy danych, reguły opanowania, wyszukiwanie, ustawienia |
| `src/autofill/` | słownik offline HSK + `pinyin-pro` oraz tłumaczenie online (MyMemory) |
| `src/db/` | baza Dexie/IndexedDB: biblioteka, zestawy, postępy, auto-grupowanie, statystyki, kopia zapasowa |
| `src/session/` | budowanie kolejki sesji (tryby, zakresy, losowanie z relacjami) |
| `src/import/` | parser CSV/TSV, mapowanie kolumn, podgląd i walidacja |
| `src/tts/` | synteza mowy `zh-CN` (Web Speech API) |
| `src/ui/` | widoki React (`pages/`) i komponenty (`components/`) |
| `public/data/hsk.json` | kompaktowy słownik HSK offline (11 470 haseł) |
| `scripts/` | skrypt generujący `public/data/hsk.json` |
| `docs/PLAN.md` | plan, architektura i ryzyka |
