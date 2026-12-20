# Tidewright · Segelkampf

Ein Browserspiel, das taktische Top-Down-Segelgefechte mit Handel und Gilden-Wirtschaft verbindet. Das vollständige Konzept steht in [docs/konzept.md](docs/konzept.md).

**Aktueller Stand: Phase 1.** Ein spielbarer Prototyp in schräger 3D-Draufsicht (Three.js): Deine Fregatte gegen ein KI-Schiff, mit Wind, Segeln, trägem Ruder, Breitseiten, Munitionsarten, Reparaturen und Schadensmodell.

## Spiel starten

Das Spiel braucht keinen Build-Schritt, aber einen kleinen lokalen Webserver. Browser laden JavaScript-Module (`import`/`export`) aus Sicherheitsgründen nicht direkt per Doppelklick auf eine Datei (`file://`).

**Variante A: mit Node.js (empfohlen)**

1. [Node.js](https://nodejs.org) ab Version 18 installieren (die LTS-Version passt).
2. Im Projektordner ein Terminal öffnen und starten:
   ```
   npm start
   ```
3. Im Browser **http://localhost:8080** öffnen. Beenden mit `Strg+C` im Terminal.

Für den Einzelspieler werden keine Pakete installiert, `npm install` ist nicht nötig. Der Mehrspieler-Modus braucht es einmalig, siehe unten. Three.js kommt per Import-Map aus dem CDN (Version in `index.html` und `online.html`), dafür braucht der Browser beim ersten Laden Internet.

**2D-Ansicht:** Mit `?2d` hinter der Adresse (z. B. `http://localhost:8080/?2d`, auch im Mehrspieler) läuft der alte 2D-Renderer. Er springt auch automatisch ein, wenn der Browser kein WebGL 2 kann oder Three.js nicht lädt.

**Variante B: mit Python**

```
python -m http.server 8080
```

Danach ebenfalls http://localhost:8080 öffnen.

**Variante C: VS Code**

Mit der Erweiterung *Live Server* auf `index.html` rechtsklicken und *Open with Live Server* wählen.

## Mehrspieler starten

Zwei Browser segeln gegeneinander. Die Simulation läuft auf einem kleinen Node.js-Server, die Browser schicken nur ihre Eingaben und zeigen an, was der Server meldet.

1. Einmalig die Abhängigkeiten installieren (`ws` für WebSockets, `@supabase/supabase-js` für den optionalen Login):
   ```
   npm install
   ```
2. Server starten:
   ```
   npm run server
   ```
3. **http://localhost:8080/online.html** in zwei Browserfenstern öffnen (zum Beispiel einmal normal und einmal im privaten Fenster) und jeweils auf *Lossegeln* klicken.

Ist nur ein Spieler da, segelt die KI das zweite Schiff. Sobald der zweite Spieler beitritt, beginnt ein frisches Gefecht. Weitere Fenster schauen zu und rücken nach, wenn jemand geht. Nach jedem Gefecht startet nach ein paar Sekunden automatisch die nächste Runde. Pause und Neustart gibt es online nicht.

**Mit jemandem im selben WLAN spielen:**

```
HOST=0.0.0.0 npm run server
```

Der Server zeigt dann die Adresse im Heimnetz an (etwa `http://192.168.178.20:8080/online.html`), die dein Mitspieler öffnet. Unter Windows in der PowerShell: `$env:HOST="0.0.0.0"; npm run server`. Eventuell fragt die Firewall einmal nach.

Anderer Port: `PORT=3000 npm run server`.

## Login und Speichern (optional)

Mit einer kostenlosen Supabase-Datenbank können sich Spieler im Mehrspieler registrieren und anmelden. Kapitän, Schiff, Inventar, Gold und Siege bleiben dann gespeichert. Die Schritt-für-Schritt-Anleitung steht in **[docs/supabase.md](docs/supabase.md)**.

Mit Konto gibt es außerdem den **Hafen Port Royal**: Waren kaufen und verkaufen (Preise nach Angebot und Nachfrage), das Schiff in der Werft reparieren, Munition, Proviant und Mannschaft auffüllen. Schäden, Mannschaftsverluste und verschossene Munition aus dem Gefecht bleiben am gespeicherten Schiff. Gäste segeln wie bisher ohne Hafen.

Kurz: Supabase-Projekt anlegen, `supabase/migrations/*.sql` der Reihe nach im SQL Editor ausführen, `.env.example` nach `.env` kopieren und die Schlüssel eintragen, `npm install`, `npm run server`. Ohne `.env` läuft der Server im Gastmodus wie bisher. Die `.env` kommt nie ins Repository.

## Steuerung

| Taste | Aktion |
| --- | --- |
| `W` / `S` | Segel setzen / reffen (0, 50, 100 %) |
| `A` / `D` | Ruder nach Backbord / Steuerbord |
| `Leertaste` | Breitseite zur Seite des Gegners |
| Linksklick oder `Q` | Backbord feuern |
| Rechtsklick oder `E` | Steuerbord feuern |
| Maus | Visier: Abstand des Zeigers zum Schiff = Schussweite |
| `1` `2` `3` | Rundkugel / Kettenkugel / Kartätsche |
| `F` / `G` | Rumpf / Takelage reparieren |
| Mausrad | Zoom (ganz nah senkt sich die Kamera Richtung Horizont) |
| `Umschalt` + Mausrad | Kamera neigen |
| Mittlere Maustaste oder `Umschalt` + Linksklick ziehen | Kamera drehen und neigen |
| `C` | Kamera zurücksetzen |
| `P` · `R` · `M` | Pause · Neustart · Ton (Pause und Neustart nur im Einzelspieler) |

### Touch (Handy und Tablet)

Auf Touch-Geräten blendet das Spiel eigene Bedienelemente ein und füllt den ganzen Bildschirm. Am Desktop bleibt alles wie oben. Mit `?touch` in der Adresse lässt sich die Touch-Oberfläche auch am PC erzwingen.

| Element | Aktion |
| --- | --- |
| Ruder-Feld unten links | Finger nach links oder rechts ziehen, loslassen = Ruder mittschiffs |
| Runde Knöpfe *Backbord* / *Steuerbord* | Breitseite feuern, der Ring zeigt das Nachladen |
| ▲ / ▼ | Segel setzen / reffen |
| Visier-Regler | nach oben schieben = weiter schießen |
| Tippen oder Wischen aufs Meer | Abstand zum Schiff wird die Schussweite |
| Zwei Finger spreizen / ziehen | Zoom / Kamera drehen und neigen |
| Leiste oben | Munition, Reparatur, Pause, Ton, Vollbild, Kamera zurücksetzen |

**Am Handy testen:** PC und Handy ins selbe WLAN, den Server mit `HOST=0.0.0.0 npm run server` starten (Windows-Eingabeaufforderung: `set HOST=0.0.0.0 && npm run server`, PowerShell: `$env:HOST="0.0.0.0"; npm run server`), die IP des PCs nachsehen (`ipconfig` bzw. `ip addr`) und am Handy `http://<IP>:8080/` (Einzelspieler) oder `http://<IP>:8080/online.html` öffnen. Handy quer halten.

## Ordnerstruktur

```
index.html              Einzelspieler: Seite mit Spielfeld und HUD-Gerüst
online.html             Mehrspieler: dieselbe Seite, lädt online.js
src/
  sim/                  Reine Spiellogik: kein DOM, kein Canvas, läuft auch in Node.js
    index.js            Öffentliche Schnittstelle (hier importieren)
    config.js           Alle Balancing-Werte und das Polardiagramm
    util.js             Mathe-Helfer, deterministischer Zufall
    ship.js             Schiff erzeugen, Segeleigenschaften, Rumpfgeometrie
    ballistics.js       Flugbahn, Rohrerhöhung, Einschlagsvorhersage
    combat.js           Breitseiten, Kugeln, Treffer an Rumpf und Takelage
    sim.js              createState() und step(): ein Simulationstakt
    ai.js               KI-Gegner, liefert Kommandos wie ein Spieler
  port/
    rules.js            Hafen-Regeln (Preise, Reparatur, Seetüchtigkeit), gleiche Zahlen wie in der Datenbank
  client/               Alles, was nur im Browser läuft
    main.js             Spielschleife Einzelspieler: Eingabe, Simulation, Darstellung
    online.js           Spielschleife Mehrspieler: Eingabe an Server, Snapshots anzeigen
    account.js          Anmelden/Registrieren über Supabase, Profil und Inventar im Startfenster
    port.js             Hafen-Fenster: Markt, Werft, Ausrüstung, Auslaufen (nur mit Konto)
    net.js              WebSocket-Verbindung und Umrechnung in die eigene Sicht
    input.js            Tastatur und Maus -> Kommandos
    touch.js            Touch-Bedienelemente und Gesten (nur auf Touch-Geräten)
    renderer.js         Wählt 3D oder 2D (?2d, Rückfall ohne WebGL 2)
    renderer3d.js       Three.js-Darstellung: schräge Draufsicht, zoom-, neig- und drehbare Kamera
    renderer2d.js       Canvas-2D-Darstellung (Rückfall und ?2d)
    hud.js              DOM-Anzeigen: Kompass, Schiffszustand, Steuerstand
    sound.js            Synthetische Geräusche per Web Audio
    style.css           Layout und HUD-Styles
server/
  index.mjs             Mehrspieler-Server: HTTP + WebSocket, fester Takt, Snapshots
  world.mjs             Autoritative Welt: Plätze, Eingaben prüfen, KI, Runden
  accounts.mjs          Anmeldung prüfen, Spielerdaten in Supabase lesen und schreiben
  env.mjs               Liest die .env (Supabase-Schlüssel)
supabase/migrations/    Datenbank-Schema als SQL, der Reihe nach einspielen
docs/supabase.md        Anleitung: Supabase einrichten
.env.example            Vorlage für die .env
docs/konzept.md         Spielkonzept, Architektur, Datenmodell, Phasenplan
test/sim.test.js        Tests der Spiellogik in Node.js
test/server.test.js     Tests von Welt und Server (inkl. zwei echter WebSocket-Clients)
test/accounts.test.js   Tests für Anmeldung und Belohnungen (ohne echtes Supabase)
test/port.test.js       Tests für Markt, Werft, Ausrüstung und Ausfahrten
scripts/serve.mjs       Mini-Webserver für npm start (auch vom Server genutzt)
```

## Architektur: Logik und Darstellung getrennt

Die Simulation arbeitet nur mit einem State-Objekt aus reinem JSON (Positionen X/Y, Kurs, Geschwindigkeit, Wind, Nachladezeiten, Trefferpunkte) und rückt ihn in festen Zeitschritten vor:

```js
import * as Sim from './src/sim/index.js';

const state = Sim.createState(seed);
const events = Sim.step(state, {
  player: { rudder: 1, sailSet: 1, fire: 'port' },
  enemy: Sim.think(state, 'enemy', 'player', 1 / 60),
}, 1 / 60);
```

- **Eingaben** sind Kommandos (`rudder`, `sailSet`, `fire`, `aim`, `ammo`, `repair`). Spieler und KI liefern dasselbe Format, später kommen sie per WebSocket vom Server.
- **Ereignisse** (`shot`, `hit`, `splash`, `mastFall`, ...) gibt `step()` zurück. Renderer und Sound machen daraus Effekte, ohne den State zu verändern.
- **Zufall** ist deterministisch (Seed im State). Gleicher Seed und gleiche Eingaben ergeben exakt denselben Verlauf, das ist die Grundlage für Server und Vorhersage im Browser.
- **Renderer** brauchen nur vier Methoden: `resize()`, `onEvents(events, state)`, `render(state, dt, live)` und `screenToWorld(x, y)`. `renderer3d.js` (Three.js) und `renderer2d.js` erfüllen beide diese Schnittstelle, `renderer.js` wählt einen davon aus, für Einzel- und Mehrspieler gleich. An `src/sim/` ändert sich dadurch nichts.

Der Mehrspieler-Server importiert `src/sim/` direkt in Node.js.

## Mehrspieler: so funktioniert es

- **Der Server entscheidet.** `server/world.mjs` rechnet die Simulation mit 60 Takten pro Sekunde. Browser schicken nur Kommandos (`{ type: 'input', cmd }`), der Server prüft sie streng (`sanitizeCommand`) und wendet sie an. Treffer, Schaden und Sieg kann ein Browser nicht fälschen.
- **Snapshots.** 20-mal pro Sekunde schickt der Server jedem Browser den kompletten State plus die Ereignisse seit dem letzten Snapshot (`{ type: 'snapshot', you, state, events, slots }`). Grafik- und Soundeffekte entstehen nur aus diesen Ereignissen.
- **Flüssige Darstellung.** Zwischen zwei Snapshots rechnet der Browser die Bewegung mit derselben Simulation selbst weiter (ohne Schüsse). Der nächste Snapshot ersetzt das Ergebnis. Weil die Schiffe träge sind, fallen die Korrekturen nicht auf.
- **Eigene Sicht.** Renderer, HUD und Sound zeigen immer das Schiff `player` als eigenes. `toView()` in `net.js` benennt die Schiffe im Snapshot entsprechend um, daher brauchen diese Module keine Mehrspieler-Sonderfälle.

**Bewusst noch nicht gebaut** (kommt mit der offenen Welt aus dem Konzept):

- Interessengebiete: Heute bekommt jeder Browser alles. Der Ansatzpunkt ist `broadcast()` in `server/index.mjs`, dort wird später pro Spieler nach Entfernung gefiltert und entfernte Schiffe seltener geschickt.
- Mehr als zwei Schiffe, freies Kommen und Gehen statt fester Plätze, Zonen über mehrere Server.
- Kleinere Snapshots (nur Änderungen statt des ganzen States) und Eingabe-Abgleich für spürbar weniger Verzögerung bei hohem Ping. Im Heimnetz ist das nicht nötig.
- Speichern der Positionen auf See (kommt mit der offenen Welt). Login und Spielerdaten gibt es schon, siehe [docs/supabase.md](docs/supabase.md).

## Tests

```
npm test
```

Die Tests laufen ohne Browser und prüfen unter anderem, dass `src/sim/` keine Browser-APIs nutzt, dass der State reines JSON bleibt und dass die Simulation deterministisch ist.
