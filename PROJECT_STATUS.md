# PROJECT_STATUS – Neon Downloader

- **Version:** 1.4.7
- **Stand:** 2027-01-01 – Release 1.4.5 (Setup + Portable), Icon-Fix und Verlauf-Layout-Fixes enthalten
- **Stack:** Electron 45, yt-dlp (Binary, Auto-Download), ffmpeg-static, Vanilla JS/CSS

## Umgesetzt

- [x] Electron-App, frameless, Single-Instance, Custom Titlebar, Tabs Downloaden/Verlauf/Einstellungen
- [x] URL-Vorschau Einzelvideo + Playlist (`--flat-playlist`, chunked Rendering für 1000+)
- [x] Audio/Video-Formate, Metadaten/Thumbnail/Info-JSON/SponsorBlock-Optionen
- [x] Download-Queue (1–3 parallel), Progress/Speed/ETA, Cancel/Retry, History
- [x] Settings persistiert (userData/settings.json), History (history.json)
- [x] yt-dlp/FFmpeg-Auflösung + Auto-Install/Aktualisierung (Einstellungen + Status-Punkt)
- [x] Unit-Tests 8/8, Syntax-Check OK
- [x] Live-Tests: Einzelvideo-Metadaten, MP3 mit Tags+Cover, Playlist-Vorschau, Playlist-Download (Album/Track-Nr.)

## Geprüfte Fehler & Fixes

- `--playlist-end 0` ungültig → entfernt (Standard = alle Einträge)
- `--parse-metadata` Syntax ist `FROM:TO` → vertauschte Flags korrigiert, `artist`/`album`/`track_number` verifiziert

## Installer

- `dist/Neon Downloader Setup 1.0.0.exe` (182 MB, NSIS, unsigned; `sign`/`signAndEditExecutable` aus, da winCodeSign-Symlinks ohne Admin/Developer Mode scheitern)
- `dist/win-unpacked/` enthält `resources/bin/yt-dlp.exe` + `ffmpeg.exe`

## Nächste Schritte

- [ ] Installer-Testinstallation (optional)
- [ ] Desktop-Verknüpfung nur auf Wunsch des Nutzers
- [ ] Optional: Suche, Drag-&-Drop von Playlist-URLs, Tray-Icon

## Start

`npm start` – App ist nach der Übergabe laufend.

## Änderung 2026-12-26 (Feedback)

- `.info.json` komplett entfernt: `--write-info-json` + beide Schalter raus, nur noch die Mediendatei wird geschrieben (live verifiziert: nur `.mp3` im Zielordner).
- **„▶ Öffnen“** bei fertigen Downloads (Warteschlange + Verlauf, öffnet die Datei direkt) neben „📂 Ordner“. Ursache vorher: `parseDestination()` erkannte `[ExtractAudio] Destination:` nicht → `outputFile` leer → kein Button. Jetzt werden ExtractAudio/Metadata/EmbedThumbnail als finale Datei erkannt (Unit-Tests).
- Installer neu gebaut.

## Änderung 2026-12-26 (Feedback 2)

- Playlist-Dateinamen ohne `01 - `-Präfix: Template jetzt `%(playlist_title)s/%(title)s.%(ext)s`. Die Titelnummer bleibt nur als eingebettetes `track_number`-Tag (Explorer-Spalte „Titelnummer"), live verifiziert.
- Installer neu gebaut.

## Fehleranalyse & Fix 2026-12-26: HTTP 403

- **Ursache:** yt-dlp brauchte eine JS-Runtime, um YouTube-PO-Token-Challenges zu lösen. Debug zeigte: „PO Token Providers: none“, alle JS-Runtimes (deno/bun/quickjs/node) unavailable → YouTube lehnt die Medien-URLs vieler Videos mit 403 ab (Format 251/140, u. a. „Hanging By a Thread (Flowidus Remix)“, rm_tUHfhYH8). Rick Astley etc. gingen deshalb weiter.
- **Fix:** yt-dlp bekommt jetzt `--js-runtimes node:<Electron-EXE>` + `ELECTRON_RUN_AS_NODE=1` (Electron enthält Node – keine separate Installation nötig), für Vorschau und Download. Zusätzlich: Audio wählt m4a (140) vor webm (251), bei 403 automatischer Retry mit `web,ios`-Client und verständliche Fehlermeldung.
- **Verifiziert:** E2E über die echte `DownloadEngine` mit dem betroffenen Video → `done`, nur die MP3. Unit-Tests 9/9. Installer neu gebaut.

## Änderung 2026-12-30: Öffnen-Button fehlte trotz `done`

- **Ursache:** Buttons waren im Renderer schon vorhanden, aber `outputFile` war `null` (z. B. „Do I Like You Like That?“). Die Enddatei wurde nicht zuverlässig erkannt (nur Stdout, letzter Puffer-Rest verworfen, Zwischendatei `.webm` gelöscht).
- **Fix (engine.js):** Zieldateien auch aus Stderr parsen, Stdout-Rest beim Prozessende auswerten, Fallback `resolveFinalFile()` sucht die neueste passende Datei im Zielordner (inkl. Playlist-Subordner). Titelabgleich normalisiert Fullwidth-Zeichen, die yt-dlp für ungültige Zeichen wie `?` -> `？` nutzt.
- **Fix (main.js):** `historyGet()` repariert ältere Verlaufseinträge ohne `outputFile` per Titel-Suche und persistiert das Ergebnis.
- **Verifiziert:** `npm run check` + Tests 9/9; neu gebaut (`npm run pack`); nach App-Neustart ist der alte Verlaufseintrag repariert (`outputFile` gesetzt) – Öffnen-/Ordner-Buttons erscheinen in Warteschlange und Verlauf.

## Änderung 2026-12-30: Buttons vertikal mittig + verbessert

- Thumbnail steht jetzt in derselben Flex-Zeile (`.q-top`) wie Titel und Buttons – Buttons sind damit relativ zur ganzen Karte vertikal mittig (vorher nur gegen den Textblock).
- Buttons: einheitliche Höhe 34 px, `inline-flex` zentriert, „Öffnen“ als primärer Cyan-Stil, „✕“ als quadratischer Icon-Button, Hover-/Focus-/Active-Zustände. Betrifft Warteschlange und Verlauf. Neu gebaut (`npm run pack`), Tests 9/9.

## Veröffentlichung 2026-12-30

- GitHub-Repo (public): https://github.com/EmberOsu/Neon-Downloader – initialer Commit `a1155e4`, Branch `main`.
- Release `v1.0.0` veröffentlicht: https://github.com/EmberOsu/Neon-Downloader/releases/tag/v1.0.0
- Asset: `Neon.Downloader.Setup.1.0.0.exe` (182.427.065 Bytes, NSIS, unsigned – SmartScreen-Hinweis in den Release-Notes).

## Fix 1.0.1 (2026-12-30): WAV/WebM + Thumbnail-Einbettung

- **Fehler:** Download als WAV (bzw. WebM) schlug mit `ERROR: Postprocessing: Supported filetypes for thumbnail embedding are: mp3, mkv/mka, ogg/opus/flac, m4a/mp4/m4v/mov` fehl, weil `--embed-thumbnail` für diese Container nicht unterstützt wird.
- **Fix:** `supportsThumbnailEmbed()` in `src/downloader.js` – `--embed-thumbnail` nur für unterstützte Container (Audio außer WAV, Video nur MP4). Metadaten-Einbettung bleibt für alle Formate aktiv. Regressionstest ergänzt (Tests 10/10).

## Feature 1.0.2 (2026-12-30): GitHub-Updates

- `src/update.js` (Versionsvergleich + Installer-Asset-Auswahl, Unit-Tests 12/12).
- Main-Process prüft `api.github.com/repos/EmberOsu/Neon-Downloader/releases/latest` beim Start (3 s) und manuell; Download des Setup-Installers mit Fortschritt, stille Installation via `/S` + App-Neustart. Installer-Pfad wird auf `userData/updates` validiert.
- UI: gelber „Update“-Badge am Einstellungen-Tab + Toast; Updates-Karte in den Einstellungen (aktuelle Version, Prüfen, Herunterladen/Aktualisieren, Fortschrittsbalken).
- Release v1.0.2 veröffentlicht (182.429.659 Bytes). Hinweis: 1.0.0/1.0.1 haben noch keine Update-Funktion – einmal manuell auf 1.0.2 installieren, danach automatische Updates.

## Fehler-Sweep (noch nicht veröffentlicht)

- Engine: `runningCount`-Leak behoben, wenn yt-dlp fehlt; `enqueue` validiert URL/Kind/outputDir; leere Playlists werfen klaren Fehler; ENOENT-Meldung freundlich.
- downloader: Progress-Parsing für „Unknown speed/ETA“; Playlist-Einträge per youtu.be-ID + größtes Thumbnail; Format-Guards (Datum/Dauer/Zähler).
- Renderer: Playlist-Auswahl per Position statt Video-ID (Duplikate); Format-Karten kleben jetzt; Double-Click-Schutz + try/catch beim Enqueue.
- main: Update-Installer erst nach vollständigem Download umbenennen; `shell:open-path` prüft Existenz.
- Tests: 23/23 Unit-Tests; E2E (`scripts/e2e-smoke.js`) mit echtem yt-dlp: Preview, MP3/WAV/M4A/FLAC/Opus/MP4-360 inkl. Extensions-Prüfung, Cancel, History – alles grün. Playlist-E2E weiterhin Best-Effort (YouTube API 400 ohne Cookies in dieser Umgebung), per Unit-Tests abgedeckt.

## Release 1.0.3

- Release v1.0.3 veröffentlicht: `Neon.Downloader.Setup.1.0.3.exe` (182.430.196 Bytes), unsigned NSIS.
- Enthält den Fehler-Sweep (Warteschlange, Playlist-Auswahl, Formate, Fortschritt, Update-Atomizität). Bestehende Installationen ab 1.0.2 aktualisieren sich automatisch.

## Release 1.1.0

- Release v1.1.0 veröffentlicht mit zwei Assets: `Neon.Downloader.Setup.1.1.0.exe` (182.432.887 Bytes) und `Neon.Downloader.Portable.1.1.0.exe` (168.205.746 Bytes).
- Neu: Zielordner pro Typ (Audio/Video), Windows-Benachrichtigungen, Warteschlange persistent (queue.json + restoreJobs), Debug-Log (userData/debug.log), Statistik im Verlauf, Autostart + Tray/Hintergrund-Start, Portable-Build (`npm run dist:portable`).
- Tests: 26/26 Unit-Tests; E2E-Smoke mit echtem yt-dlp grün (alle Formate, Cancel, History).

## Release 1.1.5

- Release v1.1.5 veröffentlicht mit zwei Assets: `Neon.Downloader.Setup.1.1.5.exe` (182.433.066 Bytes) und `Neon.Downloader.Portable.1.1.5.exe` (168.205.071 Bytes).
- UI-Politur: Karten-Schatten, aktiver Tab mit Gradient/Glow, Hover-Zustände (Format-Karten, Playlist, Queue, Settings), `queued`-Status, gestrichelte Leerzustände, Focus-Ringe, `prefers-reduced-motion`.
- Einstellungen: mehr Abstand unter der Überschrift, Update-Bereich nur noch „Aktuelle Version" (Status-Zeile nur bei Update/Fehler).
- Tests: 26/26 Unit-Tests.

## Feature 1.2.0 (2026-12-30): Batch-URLs, Dateiname-Templates, URL-Übernahme

- **Mehrere URLs auf einmal:** Batch-Karte mit Mehrzeilen-Feld + Datei-Import (`.txt`/`.csv`/`.log`/`.md`, max. 1 MB, via `file:read-text`). `parseUrlList()` in `src/downloader.js` extrahiert URLs aus Zeilen/Text, deduped, überspringt `#`-Kommentare. Neuer IPC `download:enqueue-batch` → `engine.enqueueBatch()`: Vorschau pro URL, Job mit echtem Titel/Thumbnail; fehlgeschlagene URLs bleiben im Feld zur Wiederholung.
- **Bearbeitbares Dateiname-Template:** Einstellungen → „Dateinamen (Template)“: getrennt für Einzel-/Playlist-Downloads, Variablen-Chips (Klick = Einfügen an Cursor), Presets (Nur Titel / Künstler – Titel / Datum / Titel). `sanitizeOutputTemplate()` validiert (Placeholder Pflicht, `%(ext)s` wird ergänzt, `..`/Drive-Präfix abgelehnt); `buildDownloadArgs()` nutzt die Templates statt hartkodierter Werte.
- **URL-Übernahme ohne Copy-Paste:** Deep Link `neon-downloader://download?url=<kodiert>` (Protokoll in `package.json` build + `setAsDefaultProtocolClient`, `second-instance`/`open-url`, Pending-Queue bis `did-finish-load`, Test-Button in den Einstellungen) sowie Clipboard-Überwachung (2 s-Polling im Main-Prozess, `clipboardWatch`-Schalter, `clipboard:url`-Event; Renderer überspringt, wenn der Nutzer gerade tippt).
- Version auf 1.2.0 angehoben. Tests: 31/31 (5 neue in `tests/features.test.js`), `npm run check` OK.

## Release 1.4.0 (2026-12-31)

- Download-Ansicht im Verlauf-Stil aufgehübscht (erhöhte Karten, vertiefte Felder, Pill-Segmented-Control, Thumbnail-Schatten, Warteschlange).
- Fix: Keine Update-Meldung mehr beim Öffnen der Einstellungen – Prüfung nur noch per „Nach Updates suchen“.
- Version auf 1.4.0 angehoben. Tests: 31/31, `npm run check` OK.

## Untersuchung 2027-01-01: WAV-Metadaten im Windows Explorer

- **Problem:** WAV-Downloads zeigten in Explorer-Eigenschaften nur Länge/Bitrate – keine Tags, obwohl INFO-Chunks und vorangestellte ID3v2-Tags eingebettet waren.
- **Ursache (verifiziert):** Windows nutzt für `.wav` den „MF WAV Property Handler" (`mfsrcsnk.dll`), der keine Tags liest. Getestet und jeweils leer: RIFF INFO, INAM-Subchunk, ID3v2.3 (UTF-16 + Latin-1), ID3v2.4 (UTF-8), LIST vor `fmt `. FFmpeg dekodiert alle Varianten fehlerfrei; die App schreibt ID3v2.3 voran (`src/main/wav-tags.js`, best-effort) – für Player wie VLC/foobar2000, nicht für den Explorer.
- **Alternative (verifiziert, End-to-End mit gebündeltem yt-dlp + App-Argumenten):** FLAC zeigt nativ Titel/Interpret/Album/Jahr/Genre im Explorer (MF FLAC Media Property Handler, Vorbis-Comments). yt-dlp `--embed-metadata --add-metadata` schreibt sie bereits. Empfehlung für verlustfreie Downloads: **FLAC statt WAV** (UI-Hinweis `#wavNote` nennt FLAC bereits). TagLib-Property-Handler (2009, unsigniert, Adminrechte, überschreibt ggf. MP3-Handler) wurde geprüft und **nicht** installiert.

## Release 1.4.5 (2027-01-01)

- Release v1.4.5 veröffentlicht mit zwei Assets: `Neon Downloader Setup 1.4.5.exe` und `Neon.Downloader.Portable.1.4.5.exe` (unsigned NSIS).
- Enthält alle Änderungen seit v1.1.5: Batch-URLs, Dateiname-Templates, Deep Link + Clipboard-Überwachung (1.2.0), UI-Politur der Download-Ansicht (1.4.0), WAV-ID3v2-Header-Fix.
- Fix: Eigenes Icon im gepackten Build – `assets/` per `asarUnpack` aus dem ASAR entpackt, `assetPath()` für Fenster/Tray, Icon per `rcedit` in die EXE eingebettet (auch Installer/Portable).
- Fix: Verlauf-Layout bei langen Namen – Pfad-Chip als Block mit Ellipsis (statt inline-block), Lieblingsformate als unbrechbare Chips; Grid-Spalte `minmax(0, 1fr)` + `min-width: 0` auf Karten, damit schmale Fenster nicht mehr überlaufen (auch Warteschlange).
- Version auf 1.4.5 angehoben. Tests: 35/35, `npm run check` OK.

## Änderung 2027-01-01: Portable-Updates bleiben portable

- Portable-Erkennung über `PORTABLE_EXECUTABLE_DIR`/`PORTABLE_EXECUTABLE_FILE` (electron-builder setzt sie nur bei Portable-Launches).
- `pickInstallerAsset(assets, preferPortable)` wählt bei Portable das Portable-Asset, sonst wie bisher das Setup (Fallback: erste `.exe`).
- Portable-Installation: detached PowerShell-Helper wartet auf das Beenden des laufenden Prozesses, ersetzt `process.execPath` durch das heruntergeladene Portable-Build (mit Retries) und startet neu; bei scheiterndem Kopieren startet die alte Version wieder. Download/Helper räumen sich danach selbst auf.
- Update-UI zeigt bei Portable „Portable-Update …“ statt Installer-Texte.
- Tests: neuer Fall `preferPortable` (36/36 grün). Helper-Logik per Sandbox-Test verifiziert (Ersetzung + Cleanup).

## Änderung 2027-01-01: URL-Feld und Batch-Feld gleich breit

- Ursache: `.url-row input` hatte kein `min-width: 0` – bei schmalen Fenstern schrumpfte das Eingabefeld nicht unter ~206 px, die Buttons ragten aus der Karte und das Feld war breiter als das Batch-Textarea.
- Fix in `styles.css`: `flex: 1 1 160px; min-width: 0` für das Input, Buttons `flex: 0 0 auto`, `.url-row` mit `flex-wrap: wrap` (Buttons umbrechen statt zu überlaufen).
- Verifiziert per Playwright-DOM-Messung bei 480/600/800/1000 px: linke und rechte Kante von `#urlInput`/`#batchInput` identisch, Buttons bleiben in der Karte.

## Änderung 2027-01-01: Überschriften „URL“ / „Mehrere URLs“ vereinheitlicht (noch nicht released)

- `.batch-head h3` erbt die generische `h3`-Regel (14 px, `.04em`) statt des URL-Labels (12 px, `.08em`).
- Fix in `styles.css`: `.batch-head h3 { font-size: 12px; letter-spacing: .08em; margin: 0; }` – per Playwright gemessen: beide Überschriften identisch (12 px / 700 / 0,96 px / uppercase / gleiche Farbe).
- Lokal gebaut + Installation synchronisiert. Kein Release – Sammelrelease beim nächsten großen Patch.

## Korrektur 2027-01-01: „URL“-Schrift auf die größere Größe

- Richtige Ausrichtung: `.field-label` (URL) von 12 px/`.08em` auf 14 px/`.04em` angehoben – exakt wie die `h3`-Überschrift „Mehrere URLs auf einmal“. Die vorherige Angleichung der Batch-Überschrift an 12 px wurde zurückgenommen (`.batch-head h3` nur noch `margin: 0`).
- Per Playwright gemessen: beide Überschriften identisch (14 px / 700 / 0,56 px / uppercase / gleiche Farbe). Lokal gebaut + Installation synchronisiert, noch kein Release.

## Änderung 2027-01-01: 6 Features (noch nicht veröffentlicht, Version bleibt 1.4.7)

- **Untertitel (VTT/SRT):** `sanitizeSubtitleLangs` / `normalizeSubtitleFormat` in `src/downloader.js`; `--write-subs`/`--sub-langs`/`--sub-format` nur für Video, `--embed-subs` nur MP4. UI in Vorschau + Einstellungen (`subtitles`, `subtitleLangs`, `subtitleFormat`, `embedSubtitles`).
- **Verlauf:** Suche, Filter (alle/erfolgreich/Fehler/Favoriten/Audio/Video) und Sortierung (neu/alt/Titel/Format) über neue UMD `src/history.js` (`filterHistory`); Favoriten-Stern (`history:favorite`, Flag wird bei Neu-Download erhalten); Fehler-Einträge (`status:'error'`) werden bei `job:error` persistiert und können erneut gestartet werden; Stats zählen nur erfolgreiche Einträge; Abgebrochene Jobs haben ebenfalls „Erneut“-Button.
- **Drag-&-Drop:** URLs (Text/URI-List) und Textdateien (.txt/.csv/.log/.md, ≤ 1 MB) auf die App ziehen → eine URL lädt Vorschau, mehrere gehen in die Batch-Liste. `util:parse-url-list` im Main.
- **Tray-Statusmenü:** zeigt aktive/wartende/abgeschlossene/fehlerhafte Jobs + letztes Ergebnis; nur bei Minimieren-ins-Tray/Start-minimiert.
- **Light Mode:** `theme: 'light'` als Option (Standard bleibt Dark), persistiert; CSS-Overrides in `styles.css`, Fenster-`backgroundColor` je Theme.
- **Verifiziert:** `npm run check` OK, Tests 43/43; Playwright-Smoke mit Stub (Light-Theme, Verlauf-Filter, Untertitel-Felder, Favoriten/Retry – ein `$$`-Typo im Verlauf-Binding gefunden und behoben). Pack + rcedit (gecachte `rcedit-x64.exe`) + Sync nach `E:\Neon-AI\Neon-Downloader\Neon` + Neustart geprüft. Kein Release erstellt.
