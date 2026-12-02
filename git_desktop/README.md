# Git Desktop

Ein Git-Client als Flutter-Desktop-App für Linux, macOS und Windows. Die App ruft
das installierte `git` auf (kein libgit2). Alles, was sie ausführt, siehst du im
Befehlsprotokoll.

## Funktionen

- **Repositories**: öffnen, klonen, neu anlegen (`git init`), zuletzt geöffnete
  Repositories, direkt starten mit `git_desktop <pfad>`
- **Änderungen**: getrennte Listen für gestagte und nicht gestagte Dateien,
  einzeln oder alle stagen/unstagen, Änderungen verwerfen, Diff mit
  Zeilennummern, Commit und Amend (Strg+Enter)
- **Verlauf**: Commit-Graph mit Branches und Merges, Filter nach Nachricht, Autor
  oder Hash, Commit-Details mit Diff pro Datei.
  Rechtsklick auf einen Commit: Branch oder Tag erstellen, auschecken,
  Cherry-Pick, Revert, Reset (soft/mixed/hard), Hash kopieren
- **Branches**: wechseln, erstellen, umbenennen, löschen, mergen, rebasen;
  Remote-Branches auschecken (mit Tracking) oder auf dem Remote löschen;
  Ahead/Behind-Anzeige
- **Remote**: Fetch, Pull (Merge oder Rebase), Push (setzt den Upstream
  automatisch), Force Push mit Lease, Tags pushen
- **Stashes**: anlegen (inkl. neuer Dateien), anwenden, poppen, verwerfen
- **Merge-Konflikte**: Hinweisbanner und „Merge abbrechen“
- Helles und dunkles Theme (nach Systemeinstellung)

Tastenkürzel: `F5`/`Strg+R` aktualisieren, `Strg+1` Änderungen,
`Strg+2` Verlauf, `Strg+Enter` committen. Kehrt man in das Fenster zurück,
liest die App den Status neu ein.

## Voraussetzungen

- Flutter 3.50 oder neuer (Dart 3.14; die App nutzt das Paket `material_ui`)
- `git` im `PATH`
- Linux: `clang cmake ninja-build pkg-config libgtk-3-dev`

## Starten und bauen

```bash
flutter pub get
flutter run -d linux      # oder: -d macos / -d windows
flutter build linux       # Ergebnis: build/linux/x64/release/bundle/
```

## Tests

```bash
flutter test
```

`test/parsers_test.dart` prüft die Parser und das Graph-Layout,
`test/git_service_test.dart` lässt das echte `git` gegen temporäre Repositories
laufen (stagen, committen, Branches, Merge, Stash, Push auf ein lokales Bare-Repo).

## Aufbau

```
lib/
  git/models.dart          Datenklassen (Status, Commit, Ref, Diff, …)
  git/parsers.dart         Parser für die maschinenlesbare git-Ausgabe (ohne dart:io)
  git/graph.dart           Spurenzuordnung für den Commit-Graphen
  git/git_service.dart     ruft git auf (Process.run), ein Befehl pro Operation
  state/repo_controller.dart  ChangeNotifier mit dem Zustand des offenen Repos
  ui/                      Startseite, Repo-Fenster, Sidebar, Änderungen, Verlauf, Diff
```

## Hinweise

- Auf macOS ist die App-Sandbox ausgeschaltet. Sonst dürfte die App weder `git`
  starten noch auf beliebige Ordner zugreifen. Aus dem Finder gestartete Apps
  sehen nur den System-`PATH`, also `/usr/bin/git` (Xcode Command Line Tools).
- Zugangsdaten fragt die App nicht ab (`GIT_TERMINAL_PROMPT=0`). Für Push und
  Pull über HTTPS braucht es einen Credential Helper, sonst SSH-Schlüssel.
