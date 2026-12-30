# Neon Downloader

Moderner **Electron**-YouTube-Downloader (keine Web-App) mit dunklem NEON-Design.

## Installation

1. Die neueste Version aus den [GitHub Releases](https://github.com/EmberOsu/Neon-Downloader/releases) herunterladen: `Neon Downloader Setup 1.0.0.exe`
2. Installer ausführen und Installationsordner wählen (NSIS-Installer).
3. Die App enthält yt-dlp und FFmpeg bereits – keine weiteren Voraussetzungen nötig.

## Funktionen

- **Einzelvideos & Songs** – Vorschau mit Thumbnail, Titel, Künstler, Dauer, Aufrufe, Datum, Genre
- **Playlists – auch 1.000+ Titel**: Vorschau per `--flat-playlist` (schnell, kein Laden jedes Videos), durchsuchbar, einzeln abwählbar, „Alle / Keine / Sichtbare wählen“
- **Vollständige Metadaten** in der Datei: Titel, Künstler (= Uploader), Album (= Playlist), Track-Nr. (= Position), Datum, Genre, Beschreibung, Aufrufzahl, Thumbnail, Kapitel
- **Formate**: Audio MP3 320 / M4A / Opus / FLAC / WAV; Video MP4 (beste, 1080p–360p) / WebM
- **Warteschlange**: parallele Downloads (1–3), Fortschritt, Speed, ETA, Abbrechen, Erneut versuchen, Verlauf
- **Große Playlists**: ein yt-dlp-Lauf pro Playlist, Unterordner je Playlist, `--continue` (Fortsetzen), Retries, parallele Fragmente
- **Werkzeuge**: yt-dlp wird bei Bedarf automatisch vom offiziellen GitHub-Release geladen/aktualisiert, FFmpeg ist mit der App enthalten

## Start (Entwicklung)

```powershell
cd E:\Neon-AI\Testprojekte\Neon-Downloader
npm install
npm start
```

## Installer bauen

```powershell
npm run dist        # erzeugt dist\Neon Downloader Setup 1.0.0.exe (NSIS)
```

`scripts/fetch-tools.js` lädt vor dem Build automatisch `bin/yt-dlp.exe` und kopiert `ffmpeg.exe` (aus ffmpeg-static) in `bin/`.

## Tests

```powershell
npm test            # Unit-Tests für Format-/Arg-/Parsing-Logik (src/downloader.js)
npm run check       # Syntax-Check aller JS-Dateien
```

Live verifiziert: Metadaten-Vorschau, MP3-Download mit eingebetteten Tags + Cover, Playlist-Vorschau (25 Titel, ~1,6 s), Playlist-Download mit Unterordner/Album/Track-Nr. (yt-dlp 2026.12.12).

## Hinweis

Nur Inhalte herunterladen, zu denen du das Recht hast (z. B. eigene Uploads, CC-Lizenzen, deine Musikbibliothek). Cookies-Datei optional in den Einstellungen (Altersfreigabe/Premium).
