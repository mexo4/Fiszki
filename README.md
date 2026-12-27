# Fiszki 中文

Lokalna aplikacja do nauki chińskich słów i powiązanych z nimi zdań. Działa w przeglądarce, dane trzyma w IndexedDB (na tym urządzeniu).

## Uruchomienie

```powershell
npm install        # tylko za pierwszym razem
npm run dev        # serwer deweloperski: http://localhost:5173
npm test           # testy automatyczne (Vitest)
npm run build      # sprawdzenie typów + wersja produkcyjna w folderze dist/
```

## Struktura

| Folder | Zawartość |
|---|---|
| `src/model/` | typy danych i czyste reguły (stan opanowania, wyszukiwanie) |
| `src/db/` | baza danych (Dexie/IndexedDB) i operacje: biblioteka, zestawy, postępy, dane przykładowe |
| `src/ui/` | widoki React (`pages/`) i komponenty wielokrotnego użytku (`components/`) |
| `src/test/` | konfiguracja testów |
| `docs/PLAN.md` | architektura, model danych, ryzyka, etapy |

Testy leżą obok testowanego kodu (`*.test.ts`).
