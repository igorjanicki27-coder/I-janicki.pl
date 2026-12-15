# Zdjęcia wpisów w Wizytówkach Google

Worker przyjmuje zdjęcia z panelu Firma po sprawdzeniu sesji administratora w Firebase. Każda wizytówka ma prywatną bibliotekę paczek, a nazwy plików w jednej bibliotece są unikalne. Dodanie zdjęcia z biblioteki do wpisu tworzy osobny publiczny plik JPEG dla Google. Usunięcie paczki usuwa jej pliki z biblioteki i zachowuje adresy użyte przy wysyłaniu wpisów.

## Wdrożenie

Z katalogu głównego repozytorium wykonaj poniższe polecenie po zalogowaniu Wranglera na konto Cloudflare przypisane do subdomeny `kontakt-b52.workers.dev`.

```sh
npx wrangler deploy --config workers/google-post-photos/wrangler.jsonc
```

Worker korzysta z Durable Objects z SQLite, dostępnych w Workers Free. Jeśli adres przypisany przez Wrangler się różni, ustaw go w `firma/google-post-images.mjs` i zaktualizuj wersję importu w panelu. Przy zmianie administratora zaktualizuj też `PANEL_ADMIN_UID` w konfiguracji Workera. Klucz Firebase w konfiguracji jest publicznym kluczem aplikacji webowej.

[Limity Workers i Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/)
