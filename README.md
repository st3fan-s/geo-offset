# GEO Offset

Internes GEO/SEO-Tool der Agentur: Social (YouTube, Instagram, Facebook: Planen, Freigabe, Posten, Posteingang für Kommentare, DMs und Erwähnungen), KI-Sichtbarkeit (ChatGPT, Gemini, Copilot, Claude, Perplexity, AI Mode, AI Overviews), Website-Audit mit KI-Crawler-Check, Google Search Console und **Fixes, die per WordPress-Plugin direkt auf die Kundenseite gehen** (mit Staging, Freigabe, Nachmessung nach 7 Tagen und Rollback). Läuft ohne laufende Kosten auf dem eigenen Server.

## Aufbau

| Teil | Technik |
|---|---|
| Web-App | Next.js 16, React 19, Server Actions, Deutsch |
| Hintergrund-Jobs | BullMQ + Redis (Crawls, KI-Abfragen, Auswertung, Nachmessung, GSC-Abgleich) |
| Datenbank | PostgreSQL 16, Drizzle ORM (`src/db/schema.ts`, Migrationen in `drizzle/`) |
| KI | Gemini API Free-Tier (Abfrage mit Google-Suche, Auswertung, Entwürfe) |
| AI Overviews / AI Mode | SerpApi Free (nur Kern-Prompts) |
| Crawler | fetch + cheerio, Chromium-Stichprobe für JavaScript-Inhalte |
| WordPress-Plugin | `wp-plugin/geo-offset` (PHP 8, WP 6.x) |
| Social | YouTube Data API v3, Meta Graph API (Facebook Login, Seiten-Token), Webhook `/api/meta/webhook` plus Abgleich alle 10 Minuten; Medien im Volume `media`, öffentlich unter `/media/<zufallsname>` |

Wichtige Ordner: `src/lib` (Logik), `src/app` (Seiten), `src/worker` (Jobs), `wp-plugin` (Plugin).

## Betrieb auf dem Server

```bash
git clone https://github.com/st3fan-s/geo-offset && cd geo-offset
cp .env.example .env   # Werte eintragen
docker compose up -d --build
```

Die App lauscht nur auf `127.0.0.1:3100`; der vorhandene Webserver leitet `geo.eatto100.de` per HTTPS dorthin weiter. Danach `https://geo.eatto100.de/einrichten` öffnen und das Agentur-Konto anlegen.

Update: `git pull && docker compose up -d --build`. Sicherungen der Datenbank landen täglich in `./backups` (14 Tage).

Speicher (Obergrenzen): App 512 MB, Worker 1 GB, Postgres 512 MB, Redis 160 MB.

## Entwicklung

```bash
npm install
cp .env.example .env   # DATABASE_URL, REDIS_URL lokal
npm run db:generate    # nach Schemaänderung
npm run build:worker && npm run migrate
npm run dev            # Web-App
node dist/worker/index.js   # Worker
npm test
```

## Sicherheit

* Kein WordPress-Passwort wird gespeichert. Das Plugin koppelt sich per Einmal-Code; danach sind alle Anfragen mit HMAC-SHA256 signiert (Zeitfenster 5 Minuten, Wiederholungsschutz).
* Preise, Buchung, Warenkorb und WooCommerce-Seiten sind im Plugin gesperrt.
* Kunden-Links (Freigabe, Monitoring) sind lange Zufalls-Token und lassen sich jederzeit erneuern.
* Schlüssel stehen nur in der `.env` auf dem Server.
