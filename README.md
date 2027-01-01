<p align="center">
  <img src="assets/icon.png" alt="Neon Downloader" width="96" height="96">
</p>

<h1 align="center">Neon Downloader</h1>

<p align="center">
  Moderner <strong>Electron</strong>-Media-Downloader & Konverter mit dunklem NEON-Design –<br>
  Einzelvideos und Playlists von YouTube, Vimeo, SoundCloud, Twitch u. v. m. –
  mit über 1.000 Titeln, vollständige Metadaten und Cover direkt in der Datei.
</p>

<p align="center">
  <img src="https://badgen.net/badge/version/v1.4.6/007ec6" alt="Version">
  <img src="https://badgen.net/badge/Electron/45/47848f" alt="Electron">
  <img src="https://badgen.net/badge/Node/20+/339933" alt="Node.js">
  <img src="https://badgen.net/badge/Windows/x64/0078d6" alt="Windows x64">
  <img src="https://badgen.net/badge/License/MIT/4c1" alt="License">
</p>

---

## Überblick

Der Neon Downloader lädt Videos und Musik von über 1.000 Seiten (YouTube,
Vimeo, SoundCloud, Twitch u. v. m.) als Audio oder Video herunter und bettet
die Metadaten direkt in die Datei ein: Titel, Künstler, Album, Tracknummer,
Datum, Genre, Beschreibung, Aufrufzahl und Thumbnail. Playlists werden mit
einem einzigen yt-dlp-Lauf verarbeitet, ohne jeden Titel einzeln abzufragen.
Alles läuft lokal auf deinem Rechner – die Verbindung nach außen sind die
Quellseiten und die GitHub-Releases (für yt-dlp und Updates).

## Funktionen

### Downloaden

- **Einzelvideos & Songs** – Vorschau mit Thumbnail, Titel, Künstler, Dauer, Aufrufe, Datum und Genre
- **Playlists – auch 1.000+ Titel**: Vorschau per `--flat-playlist` (schnell, kein Laden jedes Videos), durchsuchbar, einzeln abwählbar, „Alle / Keine / Sichtbare wählen“
- **Zielordner wählbar** – Standard: `Downloads\Neon Downloader`, Playlists landen in einem eigenen Unterordner je Playlist

### Formate & Metadaten

- **Audio**: MP3 (320 kbps), M4A, Opus, FLAC, WAV – Quellstream bevorzugt M4A (itag 140), da YouTube WebM/Opus-URLs ohne Anmeldung oft mit HTTP 403 ablehnt
- **Video**: MP4 (Beste Qualität, 1080p–360p) und WebM
- **Vollständige Metadaten** in der Datei: Titel, Künstler (= Uploader), Album (= Playlist), Track-Nr. (= Position), Datum, Genre, Beschreibung, Aufrufzahl, Thumbnail und Kapitel – keine `.info.json`-Beifangdateien
- Thumbnail-Einbettung wird automatisch nur für unterstützte Container ausgeführt (kein Fehler bei WAV/WebM)

### Warteschlange

- Parallele Downloads (1–3), Fortschritt, Geschwindigkeit und ETA, Abbrechen und Erneut versuchen
- Verlauf mit „Öffnen“- und „Ordner“-Buttons für fertige Dateien
- `--continue` (Fortsetzen), Retries und parallele Fragmente für große Playlists
- Bei HTTP 403 automatischer Retry mit `web,ios`-Client und verständliche Fehlermeldung

### Updates

- **GitHub-Releases-Prüfung** beim Start: Ist eine neuere Version verfügbar, erscheint ein Badge am Einstellungen-Tab
- Update aus den Einstellungen: Installer wird heruntergeladen (mit Fortschrittsanzeige) und still installiert – die App startet danach neu

### Werkzeuge

- **yt-dlp** wird bei Bedarf automatisch vom offiziellen GitHub-Release geladen/aktualisiert
- **FFmpeg** ist mit der App enthalten (Fallback: System-FFmpeg im PATH)
- Optional: Cookies-Datei in den Einstellungen für Altersfreigabe-/Premium-Inhalte

## Installation

Voraussetzungen: **Windows 10/11 (x64)**. yt-dlp und FFmpeg sind im
Installer enthalten – keine weiteren Voraussetzungen nötig.

### Fertiges Setup (empfohlen)

1. Die neueste Version aus den [GitHub Releases](https://github.com/EmberOsu/Neon-Downloader/releases) herunterladen: `Neon Downloader Setup <version>.exe`
2. Installer ausführen und Installationsordner wählen (NSIS-Installer).
3. Die App startet nach der Installation.

Hinweis: Der Installer ist nicht code-signiert; Windows SmartScreen kann eine
Bestätigung verlangen („Weitere Informationen → Trotzdem ausführen“).
Ab Version 1.0.2 prüft die App auf Updates und aktualisiert sich danach
selbstständig über die Einstellungen.

## Schnellstart

1. App starten und eine Video-URL (z. B. YouTube, Vimeo, SoundCloud) in das Eingabefeld einfügen.
2. „Vorschau laden“ – bei Playlists die gewünschten Titel auswählen.
3. Format und Medientyp wählen und auf „Herunterladen“ klicken.
4. Die fertige Datei erscheint in der Warteschlange und im Verlauf – per „Öffnen“ direkt abspielen.

## Architektur

| Bereich | Datei |
|---|---|
| Main / Fenster / IPC / Updates | `main.js` |
| Download-Engine (yt-dlp-Argumente, Queue, Fortschritt, 403-Retry) | `src/main/engine.js` |
| Reine, getestete Logik (Formate, Argumente, Parsing) | `src/downloader.js` |
| Update-Logik (Versionsvergleich, Asset-Auswahl) | `src/update.js` |
| Sichere Brücke (`contextBridge`) | `preload.js` |
| UI | `src/renderer/` (HTML/CSS/JS, kein Framework) |

```
main.js                 # Electron-Hauptprozess, IPC, GitHub-Updates
preload.js              # Sichere Brücke (contextBridge)
src/
├── downloader.js       # Format-/Arg-/Parsing-Logik (unit-getestet)
├── update.js           # Versionsvergleich & Installer-Auswahl (unit-getestet)
├── main/engine.js      # Download-Engine (yt-dlp, Queue, Fortschritt)
└── renderer/           # UI (Vanilla HTML/CSS/JS)
tests/                  # Node-Test-Runner (12 Tests)
scripts/                # Tool-Download und Icon-Helfer
assets/                 # Icon (.ico / .png)
```

Sicherheit: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`;
es werden nur http(s)-URLs akzeptiert, und beim Update wird der Installer-Pfad
auf den internen `updates`-Ordner beschränkt. Die JS-Runtime für yt-dlp-PO-Tokens
ist die mitgelieferte Electron-Node-Umgebung – keine separate Installation nötig.

## Entwicklung

Voraussetzungen: Node.js 20+, Git.

```powershell
npm install
npm start            # Electron-App starten
npm test             # Unit-Tests (12 Tests)
npm run check        # Syntax-Check aller JS-Dateien
```

Installer bauen:

```powershell
npm run dist         # NSIS-Setup (dist\Neon Downloader Setup <version>.exe)
npm run pack         # nur entpackte Version (dist\win-unpacked)
```

`scripts/fetch-tools.js` lädt vor dem Build automatisch `bin/yt-dlp.exe`
und kopiert `ffmpeg.exe` (aus ffmpeg-static) in `bin/`.

## Daten & Sicherheit

- **Lokal gespeichert** – Einstellungen und Verlauf liegen im `userData`-Ordner der App (`%APPDATA%\neon-downloader`); es gibt keine Cloud oder Telemetrie.
- **Nur eigene / lizenzierte Inhalte** – lade nur herunter, zu denen du das Recht hast (z. B. eigene Uploads, CC-Lizenzen, deine Musikbibliothek).
- **Cookies nur lokal** – die optionale Cookies-Datei wird nur an yt-dlp übergeben und niemals hochgeladen.
