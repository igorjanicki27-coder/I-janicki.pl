# Zdjęcia wpisów w Wizytówkach Google

Worker przyjmuje zdjęcia z panelu Firma po sprawdzeniu sesji administratora w Firebase. Każda wizytówka ma prywatną bibliotekę paczek, a nazwy plików w jednej bibliotece są unikalne. Dodanie zdjęcia z biblioteki do wpisu tworzy osobny publiczny plik JPEG dla Google. Usunięcie paczki usuwa jej pliki z biblioteki i zachowuje adresy użyte przy wysyłaniu wpisów.

Paczki i ich pliki w bibliotece wygasają po 30 dniach od zapisania paczki. Po wdrożeniu pierwsze otwarcie każdej istniejącej biblioteki usuwa przeterminowane paczki i ustawia terminy usunięcia pozostałych. Kopie publiczne używane w zaplanowanych i opublikowanych wpisach pozostają dostępne. Niedokończone paczki wygasają po 24 godzinach.

Zapisane paczki mają limit 500 MB plików w bibliotece jednej wizytówki. Przy zapisie nowej paczki Worker usuwa tyle najstarszych paczek z tej wizytówki, ile potrzebuje, aby zmieścić się w limicie. Zapis i usuwanie są częścią tej samej transakcji. Limit biblioteki zostawia zapas na przesyłane pliki i metadane. Cloudflare nalicza wykorzystanie miejsca na całym koncie, w tym przez publiczne kopie zdjęć.

## Wdrożenie

Z katalogu głównego repozytorium wykonaj poniższe polecenie po zalogowaniu Wranglera na konto Cloudflare przypisane do subdomeny `kontakt-b52.workers.dev`.

```sh
npx wrangler deploy --config workers/google-post-photos/wrangler.jsonc
```

Worker korzysta z Durable Objects z SQLite, dostępnych w Workers Free. Jeśli adres przypisany przez Wrangler się różni, ustaw go w `firma/google-post-images.mjs` i zaktualizuj wersję importu w panelu. Przy zmianie administratora zaktualizuj też `PANEL_ADMIN_UID` w konfiguracji Workera. Klucz Firebase w konfiguracji jest publicznym kluczem aplikacji webowej.

[Limity Workers i Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/)
