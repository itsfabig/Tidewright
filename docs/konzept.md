# Segelkampf: Spielkonzept, Architektur und Datenmodell

Stand: 20.12.2026 · Kopie des Konzept-Dokuments aus dem Projekt. Änderungen am Konzept bitte hier per Pull Request pflegen.

## Vision und Spielidee

Segelkampf ist ein Multiplayer-Browserspiel, das taktische Segelkämpfe im Stil von Naval Action mit einer spielergetriebenen Handels- und Handwerkswirtschaft wie in Die Gilde verbindet. Alles spielt in einer einzigen, nahtlosen Welt ohne Instanzen.

Der Kern ist ein Kreislauf wie bei Albion Online: Im PvP gehen Schiffe und Ausrüstung dauerhaft verloren. Dadurch entsteht ständig Nachfrage nach Kanonen, Segeln, Proviant und ganzen Schiffen, die Spieler in den Häfen herstellen und handeln.

**Leitlinien**

- **Niedrigschwellig:** Läuft im Browser ohne Installation, auch auf schwächeren Rechnern.
- **Verlust hat Gewicht, aber strandet niemanden:** Full Loot im PvP, dazu ein Sicherheitsnetz, damit jeder wieder in See stechen kann.
- **Spieler machen die Wirtschaft:** Fast alles, was auf See genutzt wird, wurde von Spielern gebaut.
- **Eine Welt:** Kämpfe sind öffentlich. Andere können eingreifen, fliehen oder Gegner am Horizont umfahren.
- **Darstellung austauschbar:** Heute 2D-Canvas, später eine Top-Down-3D-Ansicht im Stil von Port Royale 4. Die Spiellogik bleibt dabei 2D bzw. 2,5D.

## Kernmechaniken

Fünf Systeme greifen ineinander: Segelkampf, Verlust mit Sicherheitsnetz, Handel, Handwerk und Besitz in den Städten.

### Segelkampf

Der Prototyp aus Phase 1 legt die Grundlage und wird in der Welt weiterverwendet.

- **Wind:** Eine globale Windrichtung. In der offenen Welt hält sie drei bis sechs Minuten und dreht dann sanft um höchstens 35 Grad um Nordost, im Duell wechselt sie alle 25 bis 50 Sekunden. Die Geschwindigkeit hängt vom Kurs zum Wind ab, mit Halbwind und raumschots am schnellsten und „im Eisen“ fast Stillstand.
- **Wetter:** Stürme in drei Stufen (raue See, Sturm, Orkan) und Flauten ziehen als Gebiete über die Karte. Sie sind angekündigt, örtlich begrenzt und schaffen Entscheidungen: Volle Segel im Sturm sind schnell, kosten aber Tuch und nach hörbarer Vorwarnung einen Mast. In der Flaute wird gerudert, das hilft kleinen Schiffen. Wetter allein versenkt niemanden. Ein Sturm vor einem Hafen hält Lieferungen auf, dadurch steigen dort die Preise. Später: Seenebel, Gewitter, Rückenwind-Strömungen und häufigere Orkane im tiefen Nebel.
- **Steuerung:** Segelstufen 0, 50 und 100 Prozent. Träges Ruder mit Wendekreis abhängig von der Fahrt.
- **Breitseiten:** Salven je Schiffsseite mit Nachladezeit und Streuung.
- **Schaden:** Rumpf-Trefferpunkte und Segelschaden, der die Höchstgeschwindigkeit senkt. Später kommen Besatzung, Lecks und Entern hinzu.

### Verlust und Sicherheitsnetz

- Ein versenktes Schiff ist weg. Der Laderaum und ein Teil der Ausrüstung bleiben als Wrack zum Plündern zurück, der Rest ist zerstört.
- Jeder Spieler bekommt im Heimathafen jederzeit kostenlos ein schwaches Starterschiff. Es ist nicht handelbar und lohnt sich nicht als Beute.
- Optionale Versicherung zahlt einen Teil des Schiffswerts in Gold zurück, nie die Ausrüstung oder Ladung.
- Schutzzonen um Starterhäfen verhindern, dass neue Spieler direkt vor dem Hafen versenkt werden.

### Handel

- Jeder Hafen hat einen eigenen Markt mit Kauf- und Verkaufsaufträgen. Waren liegen physisch in einem Hafen und müssen per Schiff bewegt werden.
- Preisunterschiede zwischen Häfen machen Handelsrouten lohnend und riskant, denn beladene Handelsschiffe sind Beute.
- Niemand kennt alle Preise. Jeder Spieler führt ein Handelsbuch mit den Preisen, die er selbst gesehen, von eigenen Leuten gehört oder in der Taverne gekauft hat, und sieht, wie alt sie sind. Wissen ist damit selbst etwas wert: Wer viel unterwegs ist oder eigene Leute verteilt, handelt besser.

### Handwerk

- Rohstoffe wie Holz, Eisen, Hanf und Nahrung werden zu Bauteilen verarbeitet, etwa Planken, Kanonen, Segeltuch und Proviant.
- Aus Bauteilen entstehen Ausrüstung und ganze Schiffe in Werften.
- Rezepte sind reine Daten: Eingänge, Ausgang, Dauer und benötigte Werkstatt.

### Besitz in den Städten

- Spieler können Werkstätten, Häuser und Kontore in Häfen besetzen oder pachten.
- **Werkstatt:** Stellt Waren her, oft mit Bonus auf eine Warengruppe.
- **Haus:** Lager und Wohnsitz, legt den Heimathafen fest.
- **Kontor:** Handelsniederlassung mit mehr Marktaufträgen und geringeren Gebühren.
- Gilden bündeln Besitz, teilen Lager und organisieren Konvois.

## Offene Welt ohne Instanzen

Die ganze Welt ist ein zusammenhängendes Seegebiet. Ein Kampf ist kein eigener Raum, sondern entsteht, wenn sich Schiffe nahe kommen.

- **Eingreifen:** Wer in der Nähe ist, kann einem Kampf beitreten, auf beiden Seiten.
- **Flucht:** Ein schnelleres oder besser zum Wind stehendes Schiff kann entkommen. Wind und Segelschaden entscheiden über Verfolgungen.
- **Sicht:** Schiffe sind am Horizont erkennbar, zuerst nur als Silhouette, aus der Nähe mit Typ und Flagge. So lassen sich Gegner früh umfahren.
- **Häfen:** Feste Orte in der Welt. Einlaufen beendet die Seereise, im Hafen ist man vor Angriffen sicher.
- **Kampf-Ausloggen:** Wer sich im oder kurz nach einem Kampf abmeldet, bleibt eine Weile als Schiff in der Welt. Sonst wäre Ausloggen eine Fluchtmöglichkeit.

Wie der Server das technisch stemmt, beschreibt der nächste Abschnitt.

## Technische Architektur

Der Server ist die einzige Wahrheit. Der Browser sendet nur Eingaben und zeigt an, was der Server schickt. Nur so lassen sich echter Schiffsverlust und Handel gegen Schummeln absichern.

**Der Server entscheidet, der Browser zeigt nur an**

```mermaid
flowchart TB
  subgraph Browser["Browser des Spielers"]
    BI["Eingabe<br/>Tastatur und Maus<br/>Ruder, Segel, Feuern"]
    BS["<b>Simulation</b><br/>sagt eigene Bewegung voraus<br/>gleicher Code wie Server"]
    BR["Renderer<br/>heute 2D-Canvas<br/>später Three.js-3D"]
  end
  subgraph Server["Weltserver (Node.js, WebSockets)"]
    SS["<b>Simulation</b><br/>autoritativ, fester Takt<br/>entscheidet über Treffer"]
    SA["Interessengebiete<br/>Gitterzellen finden Nachbarn<br/>nah oft, fern selten"]
    SM["Hafen- und Markt-API<br/>Handel, Handwerk, Besitz<br/>prüft jede Aktion"]
  end
  subgraph DB["Supabase"]
    DA["Login<br/>Konten und Anmeldung"]
    DP["PostgreSQL<br/>Spieler, Schiffe, Items<br/>Markt, Gilden, Protokoll"]
    DR["Echtzeit-Kanäle<br/>Chat, Gildennachrichten<br/>Marktupdates"]
  end
  Browser -- "Eingaben über WebSocket" --> Server
  Server -- "Zustand der Schiffe in Sichtweite" --> Browser
  Server -- "Handel und Verluste als Transaktion" --> DB
  Server -- "Positionen alle paar Sekunden" --> DB
```

Die hervorgehobene Simulation ist derselbe Code an zwei Orten: Der Server rechnet verbindlich, der Browser nur zur flüssigen Vorhersage.

### Trennung von Logik und Darstellung

- Die Simulation ist reiner Code ohne Zugriff auf Canvas, DOM oder Three.js. Sie arbeitet mit Zuständen: Position X/Y, Kurs, Geschwindigkeit, Wind, Nachladezeiten, Trefferpunkte.
- Pro Takt gilt: `neuerZustand = simuliere(alterZustand, Eingaben, dt)`. Feste Taktlänge, damit Server und Browser gleich rechnen.
- Der Renderer liest den Zustand nur. Heute zeichnet ihn ein 2D-Canvas, später eine Three.js-Szene im Port-Royale-4-Stil.
- Dieselbe Simulation läuft auf dem Server (autoritativ) und im Browser (Vorhersage der eigenen Bewegung, damit die Steuerung ohne Verzögerung wirkt).
- Die Logik bleibt 2D bzw. 2,5D. Höhe, Wellen und Schräglage sind reine Darstellung.

### Weltserver

- Ein Node.js-Prozess hält alle Schiffe auf See im Arbeitsspeicher und verbindet die Spieler über WebSockets.
- **Interessengebiete:** Jeder Spieler bekommt nur Updates zu Schiffen in seiner Umgebung. Nahe Schiffe kommen oft und genau, ferne seltener und gröber.
- **Räumliches Gitter:** Die Karte ist in Zellen geteilt. So findet der Server Nachbarn schnell, ohne alle Schiffe zu vergleichen.
- **Taktraten:** Auf offener See etwa 5 Updates pro Sekunde, in Kampfnähe 10 bis 20. Träge Segelschiffe vertragen niedrige Raten gut.
- **Speichern:** Positionen werden nur alle paar Sekunden in die Datenbank geschrieben. Verluste, Beute und Handel werden sofort als Transaktion gespeichert.

### Skalierung in Zonen

1. Anfangs reicht ein Weltserver für die ganze Karte.
2. Wird es voll, übernehmen mehrere Server je einen Kartenbereich.
3. An Zonengrenzen sehen sich benachbarte Server gegenseitig und übergeben Schiffe, die die Grenze überqueren. Für den Spieler bleibt die Welt nahtlos.

### Dienste

- **Supabase:** Login, PostgreSQL-Datenbank und Echtzeit-Kanäle für Chat und Marktupdates.
- **Hafen- und Markt-API:** Handel, Handwerk und Besitz laufen über normale Anfragen an den Server, nicht über den Echtzeittakt.
- **Code-Ablage:** Ein GitHub-Repository mit getrennten Ordnern für Simulation, Renderer, Server und Spieldaten.

## Datenmodell

Die dauerhafte Welt liegt in PostgreSQL. Grundregel: Jeder Gegenstand ist ein eigener Datensatz mit genau einem Besitzer und genau einem Ort. Spielinhalte wie Schiffstypen, Waren und Rezepte sind reine Daten (JSON bzw. Tabellen), keine Programmlogik.

### Zwei Arten von Daten

- **Flüchtig (nur im Weltserver):** Position, Kurs, Geschwindigkeit, Segelstellung, Nachladezeiten, Kugeln im Flug, Wind. Wird nur periodisch gesichert.
- **Dauerhaft (Datenbank):** Spieler, Schiffe, Gegenstände, Häfen, Markt, Besitz, Gilden, Ereignisprotokoll.

### Stammdaten (vom Spieldesign gepflegt)

| Tabelle | Inhalt |
| --- | --- |
| ship_types | Name, Rumpf- und Segel-HP, Geschwindigkeitskurve zum Wind, Wendigkeit, Kanonenplätze je Seite, Laderaum |
| item_types | Name, Kategorie (Rohstoff, Bauteil, Kanone, Segel, Proviant), Gewicht, stapelbar ja/nein |
| recipes | Eingänge (item_type + Menge), Ausgang, Dauer, benötigter Gebäudetyp |
| ports | Name, Position X/Y, Region, Schutzzone ja/nein |
| building_types | Werkstatt, Haus, Kontor, Werft mit ihren Boni |

### Spielerdaten

| Tabelle | Wichtige Felder |
| --- | --- |
| players | id, Name, Gold, Heimathafen, Gilde |
| guilds | id, Name, Anführer, Gildenkasse |
| guild_members | Gilde, Spieler, Rang |
| ships | id, ship_type, Besitzer, Zustand (Rumpf-HP, Segel-HP), Status (im Hafen, auf See, versenkt), Hafen oder letzte Position, versichert |
| items | id, item_type, Menge, Qualität, Besitzer, Ort |
| buildings | id, building_type, Hafen, Besitzer (Spieler oder Gilde), Pacht bis |
| crafting_jobs | Gebäude, Rezept, Start, Fertig um |
| market_orders | Hafen, item_type, Kauf oder Verkauf, Preis, Restmenge, Ersteller |
| wrecks | Position, Ablaufzeit, enthaltene Items |
| event_log | Zeit, Art (Versenkt, Handel, Beute, Handwerk), Beteiligte, Details |

### Orte von Gegenständen

Das Feld Ort in items hat genau einen von vier Typen: Lager eines Spielers in Hafen X, Laderaum oder Ausrüstung von Schiff Y, Lager von Gebäude Z, oder Wrack W. Ein Gegenstand bewegt sich nur, indem dieser Ort in einer Transaktion geändert wird.

### Transaktionen

Handel, Handwerk, Beute und Versenken laufen als Datenbank-Transaktionen. Entweder gelingt alles oder nichts, damit nichts doppelt entsteht oder verschwindet.

- **Kauf:** Gold vom Käufer abziehen, Auftrag reduzieren, Gold an Verkäufer, Items in das Hafenlager des Käufers verschieben.
- **Handwerk:** Eingänge löschen und Auftrag anlegen. Bei Fertigstellung den Ausgang erzeugen.
- **Versenken:** Schiff auf versenkt setzen, einen Teil der Items ins Wrack verschieben, den Rest löschen, Versicherung auszahlen, Eintrag ins Protokoll.
- Das Ereignisprotokoll macht Verluste nachvollziehbar und hilft bei Supportfällen und gegen Betrug.

## Phasenplan

Das Spiel wächst in sechs Phasen. Jede endet mit etwas Spielbarem, und erst wenn der Kampf sich gut anfühlt, kommt die Wirtschaft dazu.

**Erst der Kampf, dann die Welt, dann die Wirtschaft**

```mermaid
flowchart TB
  P1["<b>Phase 1 · Segelkampf-Prototyp (fertig)</b><br/>Spieler gegen ein KI-Schiff: Wind, Segel, Ruder, Breitseiten, Schaden.<br/>Simulation und Canvas-Darstellung strikt getrennt."]
  P2["<b>Phase 2 · Server und Duell (fertig)</b><br/>Simulation auf einem Node.js-Server, zwei Spieler über WebSockets.<br/>Browser sagt die eigene Bewegung voraus, der Server entscheidet über Treffer."]
  P3["<b>Phase 3 · Offene See (erste Fassung)</b><br/>Weltserver mit Interessengebieten, viele Schiffe, Häfen als feste Orte.<br/>Login über Supabase, Spieler und Schiffe dauerhaft gespeichert, Starterschiff."]
  P4["<b>Phase 4 · Häfen, Markt und Verlust (teilweise)</b><br/>Lager, Laderaum und Marktaufträge je Hafen, Handel als Transaktion.<br/>Full Loot mit Wracks, Versicherung und Schutzzonen."]
  P5["<b>Phase 5 · Handwerk, Besitz und Gilden</b><br/>Rezepte, Werkstätten und Werften bis zum Bau ganzer Schiffe.<br/>Häuser und Kontore, Gilden mit gemeinsamem Lager und Konvois."]
  P6["<b>Phase 6 · 3D-Ansicht und Skalierung</b><br/>Three.js-Renderer im Stil von Port Royale 4 auf derselben Simulation.<br/>Mehrere Weltserver je Kartenzone."]
  P1 -- "weiter, wenn sich der Kampf gut anfühlt" --> P2
  P2 -- "weiter, wenn PvP trotz Latenz fair wirkt" --> P3
  P3 -- "weiter, wenn viele Schiffe gleichzeitig flüssig laufen" --> P4
  P4 -- "weiter, wenn Handel und Verluste einen Kreislauf bilden" --> P5
  P5 -- "weiter, wenn die Wirtschaft trägt" --> P6
```

**Stand der offenen Welt:** Zwei Reiche mit je fünf Häfen und ein neutraler Freihafen, Schutzzonen und eigener Wirtschaft (Lager, Produktionsketten, Bevölkerung), Laderaum, Anlegen durch Einsegeln, NPC-Händler und Piraten, Beutekisten, Interessengebiete und KI-Kapitäne über das Netzwerk (`npm run bots`). Noch offen aus Phase 4: Marktaufträge zwischen Spielern.

**Stand Verlust:** Besiegte Schiffe sind weg, mit allem an Bord. Versicherung (60 % des Werts, nicht für die geschenkte Schaluppe vom Start), kostenlose Schaluppe im Heimathafen und vier Schiffstypen in der Werft sind eingebaut. Noch offen: Teile der Ausrüstung als Beute.

**Stand Schiffbau:** Neubauten und Reparaturen verbrauchen echtes Material aus dem Bestand des Spielers oder dem Lager der Insel. Schiffbauwaren verschwinden nur noch, wenn wirklich jemand baut, flickt oder etwas daraus herstellt. Einen festen Verbrauch durch die Inseln gibt es dafür nicht mehr.

**Stand Zwei Reiche:** Die Karte ist 12,9 km breit (vorher 8,2). Krone und Freie Häfen haben je fünf Häfen, 15 Handelsschiffe und drei Kriegsschiffe, bauen nur in eigenen Häfen und leben in Frieden. Die Seewege sind im Mittel gleich lang (Abweichung unter 8 %, geprüft in `test/welt.test.js`). Schwerpunkte statt Monopole: Jeden Rohstoff gibt es in mindestens zwei Häfen. Weggelassen ist der Übergang von einem Kartenrand zum gegenüberliegenden, die Karte hat feste Ränder. Noch offen: Beitritt zu einem Reich, Ruf und Krieg.

**Stand Piratenfestung und verborgene Orte:** Auf dem Galgenberg steht eine feste Piratenfestung. Zwei ihrer Schiffe lauern im Nadelöhr. Wer sie mit Truppen erobert, macht die Durchfahrt für alle drei Stunden lang ruhiger. Geheime Bucht, alter Leuchtturm und Geisterschiff erscheinen erst auf der Seekarte, wenn der Kapitän sie selbst gefunden hat. Vorher schickt der Server nichts davon.

**Stand Reich (gemessen auf der alten Karte mit einem Reich):** Dem Reich gehören die NPC-Handelsschiffe und drei Kriegsschiffe. Jeder Verlust wird aus echtem Material neu gebaut (`server/empire.mjs`, Zahlen in `src/config/reich.js`). Die Baustellen stehen im Hafen unter *Aufträge*, Lieferungen bringen 20 % mehr als der Markt. Weil der alte Inselverbrauch wegfällt, stellen Eichenholm, Eisenfels und Fischerhuk weniger Schiffbauware her. In der Simulation (drei Läufe, 24 Stunden, 20 KI-Spieler) baut das Reich 63 bis 78 Schiffe am Tag, die mittlere Bauzeit beträgt 23 Minuten. Handelsschiffe schießen auf Spieler erst nach einem Treffer, und Kriegsschiffe meiden den Kartenrand. Vorher verlor das Reich 101 bis 136 Schiffe am Tag, viele davon an friedliche Spieler, die sich nur gewehrt haben.

| Preis in % des Grundpreises | mit festem Verbrauch (ein Lauf) | mit Reich (Mittel, Spanne) |
| --- | --- | --- |
| Rumpfteile | 222 | 107 (89 bis 122) |
| Kanonen | 132 | 125 (117 bis 139) |
| Eisen | 68 | 74 (70 bis 77) |
| Planken | 91 | 72 (67 bis 76) |
| Segeltuch | 64 | 67 (65 bis 71) |
| Tauwerk | 67 | 66 (61 bis 73) |
| Holz | 76 | 66 (66 bis 67) |

Segeltuch und Tauwerk bleiben billig, weil die Webereien der KI-Spieler viel davon herstellen.

**Stand Aufträge:** Stadtaufträge zahlen bei Mangel einen Bonus auf den Marktpreis, Postfahrten sichern ein kleines Einkommen ohne Startgeld. Eine kurze Einführung zeigt neuen Kapitänen die ersten Schritte. Noch offen: Handelsaufträge zwischen Spielern (Auktionshaus).

**Stand Handelsbuch:** Vorher zeigte der Markt jederzeit die aktuellen Preise aller Häfen, die beste Fahrt ließ sich einfach ablesen. Jetzt kommt ein Preis nur auf vier Wegen ins Buch: selbst dort anlegen, eigene Leute vor Ort (Werkstatt, Kaserne oder angestellter Kapitän im Hafen, dort bleibt er laufend aktuell), ein Gerücht in der Taverne für 25 Gold oder der Aushang in Windrose, der alle Häfen mit 15 bis 30 Minuten alten Preisen zeigt. Neue Kapitäne kennen zum Start die Preise ihres eigenen Reichs. Was ein Hafen herstellt, bleibt immer sichtbar, ebenso Stadtaufträge und Baustellen, damit man auch ohne Preise eine Idee hat, wohin es sich lohnt. Das Buch merkt sich Lagerbestände statt fertiger Preise, deshalb stimmt auch die Schätzung für große Mengen. Angestellte Handelskapitäne entscheiden beim Ablegen weiter nach den echten Preisen, sonst lägen sie bei alten Preisen fest. Der Spieler sieht davon nur, was in seinem Buch steht. Freie Kapitäne kaufen für die Rückfahrt in jedem Hafen ein, auch in unbekannten: Der Spieler gibt einen Höchstpreis je Stück vor, und was teurer ist, bleibt liegen. Zahlen stehen in `src/config/handelsbuch.js`. Noch offen: Preise mit anderen Spielern oder in einer Gilde teilen.

**Stand Handwerk (Phase 5, zweite Fassung):** 25 Waren in drei Produktionsketten, alle Werte in `src/config/wirtschaft.js`. Jeder Spieler führt bis zu drei spezialisierte Werkstätten (Sägewerk, Schmiede, Weberei, Brennerei, Tabakstube) in Häfen seiner Wahl. Sie produzieren in Schleife, ein Verwalter kauft und verkauft nach Preisgrenzen aus einer eigenen Kasse. Jede Werkstatt hat sechs Grundlinien mit fünf Stufen (18 von 30 passen hinein), Wege auf Stufe 3 und 5, Fachlinien, die durch Herstellen steigen, und einen eigenen Bildschirm.

**Balance der Automatik:** Was jeder nebenbei laufen lassen kann, darf kein Geld drucken. Der Lohn frisst zum Grundpreis fast die ganze Spanne, die Automatik läuft mit halbem Tempo, und jede verkaufte Ware drückt den Preis auf der Insel. In der Simulation (`npm run simulation`) verdient eine reine Verwalter-Werkstatt fast nichts, senkt aber hohe Preise. Gewinn bringen Standort und eigene Fahrten. Als Engpass ist später eine tägliche **Meisterzeit** gedacht (ähnlich wie Fokus in Albion), sie setzt in `batchOf()` in `src/craft/workshop.js` an.

**Später sinnvoll:** Segelmacherei, Werft, Pulvermühle, Räucherei oder Bäckerei, Köhlerei, Kartografenstube.

**Stand Autopilot:** Auf der Seekarte setzt man einen Kurs, ein einfacher Steuermann segelt ihn ab und umfährt Inseln. Er ist mit Absicht 15 bis 20 % langsamer als ein guter Spieler, kämpft nicht und schlägt nur Alarm. Damit niemand nebenbei stundenlang Handelsrouten abfährt, gilt jeder Kurs für eine Fahrt, ohne Schleifen und ohne automatischen Handel. Ein angestellter Steuermann segelt besser und warnt früher (siehe Mannschaft). Noch offen: Nebel auf der großen Karte (`fog` in `src/world/map.js` ist vorbereitet).

**Stand Entdeckungen:** Zwischen den fünf Hafeninseln liegen sechs kleine Inseln und vier Riffe. Riffe sind Abkürzung und Fluchtweg für Schaluppen und gefährlich für alles Größere. Wracks lassen sich bergen, wenn man die Segel streicht und so lange angreifbar ist, manche enthalten eine Schatzkarte zu einer der kleinen Inseln. Es gibt nur Ware, nie Gold: Ein Testschiff, das nichts anderes tat, holte im Mittel rund 650 Gold Warenwert je Stunde (acht Läufe zu je zwei Stunden), Händler verdienen etwa 1.000. Noch offen: die große Weltkarte mit Regionen und Nebel.

**Stand freie Kapitäne:** In der Taverne heuert man Kapitäne mit eigenem Schiff für eine einzelne Frachtfahrt an, einfach oder hin und zurück. Sie rüsten sich aus dem echten Hafenlager aus und segeln je nach Können besser oder schlechter. Noch offen: Geleitschutz als Auftrag und Spieler, die ihre Dienste in derselben Liste anbieten.

**Stand Mannschaft:** Jeder Spieler hat sich selbst und bis zu zwei Angestellte, jeder macht genau eine Sache: Verwalter, Handelskapitän, Kriegskapitän oder Steuermann. Eine Werkstatt läuft nur mit einem Verwalter oder solange der Spieler in ihrem Hafen liegt. So muss man wählen, ob man Handwerker, Händler oder Krieger ist. Handelskapitäne fahren eine feste Route auch offline, Kriegskapitäne bilden mit dem Spieler eine Flotte von höchstens drei Schiffen. Fünf Stufen durch Dienstzeit, Perks auf Stufe 3 und 5, der Lohn steigt mit. Damit sich Boni nicht aufschaukeln, gilt je Wert eine gemeinsame Obergrenze über Werkstatt, Angestellte und später den eigenen Charakter (`BONUS_CAPS` in `src/config/mannschaft.js`). In der Stadt eines Verwalters handelt der Spieler auch aus der Ferne, solange sein Schiff in einem Hafen liegt. Bewegt wird dabei nur das Hafenlager dort, der Weg zwischen den Städten bleibt also Sache der Schiffe. Noch offen: Fähigkeiten des eigenen Kapitäns.

**Balance der Mannschaft:** Ein Handelskapitän soll nebenbei etwa 100 (Stufe 1) bis 200 Gold (Stufe 5) je Stunde bringen, also deutlich weniger als eigenes Segeln (500 bis 1.000). In der Simulation ohne andere Spieler sind es 112 und 207, bei viel Konkurrenz eher weniger. Er handelt deshalb etwas schlechter als der Spieler und rechnet Verschleiß und Überfälle mit ein. Eine Flotte aus drei Schiffen je Mitglied macht eine Raubgilde kaum gefährlicher (Einzelspieler verlieren durch sie 1,57 statt 1,39 Schiffe je Stunde, Mittel aus vier Läufen mit fünf Räubern auf zehn Spieler), kostet sie aber ihren Gewinn: Statt knapp 290 Gold je Stunde macht sie knapp 80 Verlust, neue Schiffe nicht mitgerechnet.

**Stand Rum und Zigarren:** Jede laufende Werkstatt erhöht den Bedarf ihrer Insel an Rum und Zigarren. Die knappere der beiden Waren bestimmt die Stimmung, und die Stimmung macht alle Werkstätten der Insel bis zu 10 % schneller oder bis zu 20 % langsamer. Brennerei und Tabakstube sind vom Malus ausgenommen, damit sich ein Mangel beheben lässt. Selbst gesegelte Schiffe trinken Rum aus dem Laderaum und fahren damit 5 % schneller. Einen unverkäuflichen Notvorrat gibt es bewusst nicht: Eine Gilde darf eine Insel leer kaufen, das macht Schmuggel lohnend.

**Stand Armee (erster Schritt):** Jeder Spieler wählt einen Heimathafen, baut dort eine Kaserne und bildet Truppen in drei Stufen aus (Landratten, Musketiere, Seesoldaten). Stufe 2 heißt nicht Matrosen, weil so schon die Leute heißen, die das Schiff segeln. Truppen verbrauchen Proviant, Rum und ab Stufe 3 Waffen, eine neue Ware der Schmiede. Damit bekommen Handwerker neue Kunden. Reisen können sie nur auf Schiffen, und mit dem Schiff gehen sie unter. Sie können angeschlagene Schiffe entern und Piratennester auf den kleinen Inseln plündern. Entern bringt die ganze Ladung, versenken nur einen Teil. Das Schiff selbst ist zunächst ein Wrack: Herrichten kostet etwa 60 % eines Neubaus an Material und Lohn, Zerlegen bringt ein paar Bauteile. In der ersten Fassung gehörte es sofort dem Sieger, eine Fregatte für 3.500 Gold kostete dann nur 30 Landratten für etwa 400 Gold, und niemand hätte mehr eine Werft gebraucht. Jede Truppenstufe hat ihr Ziel: Landratten für Schaluppen und Händler, Musketiere für Briggs, Seesoldaten für Fregatten. Schiffe von Spielern lassen sich auch entern: Der Besitzer verliert sein Schiff wie beim Versenken, und bei einem versicherten Schiff bekommt der Sieger nur einen Bergelohn, damit niemand Schiffe an Freunde verschiebt und die Versicherung kassiert. Alle Zahlen stehen in `src/config/truppen.js` und sind erste Werte. Noch offen: Stufe 4 und 5, Forschung, Linienschiff, Fraktionen, Hafeneroberung, Saisons und KI-Spieler mit Truppen in der Simulation.

**Balance von Rum und Zigarren:** In der Simulation mit 20 Spielern (24 Stunden, zwei Läufe) steigt der Rumpreis vom 0,7- bis 0,95-Fachen auf das 1,5- bis 1,6-Fache des Grundpreises, eine Brennerei bringt 340 bis 830 Gold je Stunde statt vorher gut 110. Die Stimmung pendelt um normal. Zigarren schwanken zwischen dem 0,8- und 1,2-Fachen und lohnen sich ohne Blockade nur mäßig. Mit vier Spielern gibt es keinen Mangel. Kaufen fünf Gildenspieler mit je 20.000 Gold zusätzlich den Rum weg, arbeiten die meisten Inseln anfangs mit vollem Malus und sind nach 8 bis 14 Stunden wieder normal. Die Gilde macht dabei Verlust. Die Zahlen streuen stark, weil es je Fall nur ein bis zwei Läufe sind. Zusammen mit dem Schiffbau aus echtem Material und dem langsameren Nachladen lag der Rumpreis in zwei weiteren Läufen beim 2,1- und 1,2-Fachen. Im ersten gab es nur eine Brennerei (1.110 Gold je Stunde), und vier der fünf Inseln arbeiteten am Ende 12 bis 18 % langsamer. Im zweiten gab es drei Brennereien, und die Stimmung war am Ende überall gut.

**Ideen für Phase 5 (Gilden), bewusst noch nicht gebaut:** Werkstätten, die Rohstoffe einer Insel weiterverarbeiten (z. B. Rumbrennerei, Seilerei), Kontore mit eigenem Lager in fremden Häfen, gemeinsames Gildenlager, Konvois mit Geleitschutz, Kapitäne als angeheuerte NPCs.

Phase 6 ist nicht an eine feste Stelle gebunden: Der 3D-Renderer kann jederzeit entstehen, weil er nur den Zustand der Simulation liest. Zonen-Server werden erst nötig, wenn ein einzelner Weltserver voll ist.

## Offene Fragen und Risiken

**Zu entscheiden**

- [ ] Wie viel Ausrüstung bleibt im Wrack, wie viel wird zerstört? Davon hängt ab, wie stark die Nachfrage wächst.
- [x] Gibt es Nationen oder Fraktionen wie in Naval Action, oder nur Gilden? Zwei Reiche, Krone und Freie Häfen. Wie Spieler beitreten, ist noch offen.
- [x] Wie groß ist die Karte, und wie lange dauert eine typische Handelsfahrt? Seit den zwei Reichen: 6 Minuten zwischen eigenen Häfen, 9 zum anderen Reich, knapp 20 Minuten von Rand zu Rand. Die erste Karte hatte fünf Inseln, gut 10 Minuten von Rand zu Rand, eine Handelsfahrt dauert 4 bis 8 Minuten (am Anfang waren es 2 bis 4, damit verdiente man zu schnell).
- [ ] Werden Gebäude gekauft, gepachtet oder erobert?
- [x] Soll es NPC-Händler oder Piraten geben, damit die Welt bei wenigen Spielern belebt ist? Ja: 18 NPC-Händler mit echter Ladung und fünf Piraten in vier Stufen, von der Schaluppe bis zur schweren Fregatte.
- [ ] Welche Teile des GitHub-Repositorys und welches Supabase-Konto werden genutzt?

**Risiken**

- **Leere Welt:** Eine offene Welt wirkt mit wenigen Spielern öde. Gegenmaßnahme: kleine Startkarte, NPC-Verkehr, später erweitern.
- **Frust durch Verlust:** Full Loot schreckt Einsteiger ab. Gegenmaßnahme: Schutzzonen, Starterschiff, Versicherung.
- **Netzwerk-Latenz:** Treffer müssen fair wirken. Gegenmaßnahme: Server entscheidet, Browser sagt nur die eigene Bewegung voraus; träge Kugeln und Schiffe verzeihen Verzögerung.
- **Betrug:** Jede Aktion prüft der Server. Der Browser kann keine Gegenstände oder Gold erzeugen.
- **Wirtschafts-Inflation:** Gold und Waren müssen auch wieder verschwinden, etwa durch Gebühren, Pacht, Reparaturen und Verluste.
