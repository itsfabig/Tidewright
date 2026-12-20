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

Es werden keine Pakete installiert, `npm install` ist nicht nötig. Three.js kommt per Import-Map aus dem CDN (Version in `index.html`), dafür braucht der Browser beim ersten Laden Internet.

**2D-Ansicht:** Mit `http://localhost:8080/?2d` läuft der alte 2D-Renderer. Er springt auch automatisch ein, wenn der Browser kein WebGL 2 kann oder Three.js nicht lädt.

**Variante B: mit Python**

```
python -m http.server 8080
```

Danach ebenfalls http://localhost:8080 öffnen.

**Variante C: VS Code**

Mit der Erweiterung *Live Server* auf `index.html` rechtsklicken und *Open with Live Server* wählen.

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
| `P` · `R` · `M` | Pause · Neustart · Ton |

## Ordnerstruktur

```
index.html              Seite mit Spielfeld und HUD-Gerüst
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
  client/               Alles, was nur im Browser läuft
    main.js             Spielschleife: verbindet Eingabe, Simulation, Darstellung
    input.js            Tastatur und Maus -> Kommandos
    renderer3d.js       Three.js-Darstellung: schräge Draufsicht, zoom-, neig- und drehbare Kamera
    renderer2d.js       Canvas-2D-Darstellung (Rückfall und ?2d)
    hud.js              DOM-Anzeigen: Kompass, Schiffszustand, Steuerstand
    sound.js            Synthetische Geräusche per Web Audio
    style.css           Layout und HUD-Styles
docs/konzept.md         Spielkonzept, Architektur, Datenmodell, Phasenplan
test/sim.test.js        Tests der Spiellogik in Node.js
scripts/serve.mjs       Mini-Webserver für npm start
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
- **Renderer** brauchen nur vier Methoden: `resize()`, `onEvents(events, state)`, `render(state, dt, live)` und `screenToWorld(x, y)`. `renderer3d.js` (Three.js) und `renderer2d.js` erfüllen beide diese Schnittstelle, `main.js` wählt einen davon aus. An `src/sim/` ändert sich dadurch nichts.

Der Weltserver aus Phase 2 importiert `src/sim/` direkt in Node.js.

## Tests

```
npm test
```

Die Tests laufen ohne Browser und prüfen unter anderem, dass `src/sim/` keine Browser-APIs nutzt, dass der State reines JSON bleibt und dass die Simulation deterministisch ist.
