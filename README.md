# Kanal-Server + PenguinMod-Erweiterung

Ein kleiner Node.js-WebSocket-Server mit Kanälen und eine passende PenguinMod-Erweiterung.

- **Signale**: kurze Impulse (mit optionalem Wert) an alle anderen im Kanal
- **Live-Daten**: Werte, die alle im Kanal sehen (neue Nutzer bekommen den aktuellen Stand)
- **Speichern**: dauerhaft auf dem Server pro Kanal (`data.json`)
- **Status**: `nicht verbunden`, `startet`, `Kanal benötigt`, `verbunden`

## 1. Lokal testen

```bash
npm install
npm start
```

Der Server läuft dann auf `ws://localhost:3000`.

## 2. Auf GitHub hochladen

Lade diese Dateien in ein Repository: `server.js`, `package.json`, `extension.js`, `README.md`, `.gitignore`

```bash
git init
git add .
git commit -m "Kanal-Server"
git branch -M main
git remote add origin https://github.com/DEIN-NAME/DEIN-REPO.git
git push -u origin main
```

## 3. Server hosten (Beispiel Render.com)

1. Auf render.com **New → Web Service** und das GitHub-Repo auswählen
2. Build Command: `npm install`
3. Start Command: `npm start`
4. Optional unter *Environment*: `ACCESS_KEY` = dein geheimer Schlüssel
5. Nach dem Deploy bekommst du eine URL wie `https://mein-server.onrender.com`

In PenguinMod nutzt du dann: `wss://mein-server.onrender.com`

Hinweise:
- PenguinMod läuft über HTTPS, deshalb brauchst du für fremde Server **`wss://`** (nicht `ws://`). Nur `ws://localhost` funktioniert zum Testen.
- Kostenlose Hoster löschen oft das Dateisystem bei jedem Neustart. Dann gehen gespeicherte Daten verloren. Nutze dafür einen Hoster mit dauerhaftem Speicher (Persistent Disk/Volume) und setze `DATA_FILE` auf dessen Pfad.
- Kostenlose Hoster schlafen nach Inaktivität ein, die erste Verbindung dauert dann etwas (Status zeigt „startet“).

## 4. Erweiterung in PenguinMod laden

1. In PenguinMod unten links auf **Erweiterung hinzufügen** → **Benutzerdefinierte Erweiterung**
2. Entweder die Datei `extension.js` hochladen oder die Raw-URL einfügen:
   `https://raw.githubusercontent.com/DEIN-NAME/DEIN-REPO/main/extension.js`
3. **Unsandboxed / „Run without sandbox“ aktivieren** (wird zwingend benötigt)

## 5. Beispiel-Skript

```
Wenn grüne Flagge angeklickt
  Server-Adresse auf [wss://mein-server.onrender.com] setzen
  Kanal auf [raum1] einstellen        ← verbindet automatisch
  warte bis <Status ist [verbunden]?>
  setze Daten [punkte] auf [10] für alle
  Signal [start] senden

Wenn Signal [start] empfangen
  sage [Los geht's!]
```

## Blockübersicht

| Block | Funktion |
|---|---|
| Status / Status ist … / wenn Status … wird | Zeigt, was der Server gerade macht |
| Server-Adresse / Zugangsschlüssel setzen | Verbindungsdaten |
| mit Server verbinden / Verbindung trennen | Manuell steuern |
| Kanal einstellen | Tritt einem Kanal bei (verbindet bei Bedarf automatisch) |
| Signal senden / empfangen | Impulse mit optionalem Wert |
| Daten setzen / Daten lesen / wenn Daten geändert | Live-Daten für alle im Kanal |
| speichern / laden / löschen / alle Schlüssel | Dauerhafter Speicher pro Kanal |

## Schutz

- `ACCESS_KEY` verhindert fremde Verbindungen
- Rate-Limit (30 Nachrichten/Sekunde), Größenlimits für Kanalnamen, Schlüssel und Werte
- Kanalnamen: nur Buchstaben, Zahlen, `_`, `-` und Leerzeichen
