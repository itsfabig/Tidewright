# Tidewright · Segelkampf

Ein Browserspiel, das taktische Top-Down-Segelgefechte mit Handel und Gilden-Wirtschaft verbindet. Das vollständige Konzept steht in [docs/konzept.md](docs/konzept.md).

**Aktueller Stand: Phase 3/4.** Im Einzelspieler segelt deine Fregatte gegen ein KI-Schiff (Wind, Segel, träges Ruder, Breitseiten, Munitionsarten, Schadensmodell). Im Mehrspieler gibt es eine **offene Welt** mit zwei Reichen, elf Häfen, einer Inselwirtschaft mit echten Lagern, NPC-Händlern und Piraten. Darstellung in schräger 3D-Draufsicht (Three.js).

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

**Grafikqualität:** Das Optionsfenster (`Esc`, auf dem Handy ☰ oben) wechselt zwischen *Auto*, *Niedrig*, *Mittel* und *Hoch*. *Auto* schätzt, was das Gerät schafft, und senkt die Auflösung von selbst, wenn es ruckelt. Reicht das nicht, geht *Auto* eine Stufe tiefer. *Hoch* bringt volle Auflösung, feine Schatten und Spiegelungen im Wasser, *Mittel* einfachere Schatten, *Niedrig* hält ältere Handys flüssig. Die Wahl merkt sich der Browser, mit `?grafik=niedrig` in der Adresse lässt sie sich erzwingen. Die Kantenglättung ändert sich erst nach dem Neuladen.

**Grafikstil:** Im Optionsfenster stehen unter *Stil* zwei Looks zur Wahl. *Klassisch* zeigt natürliches Wasser und weiches Licht, *Comic* sieht aus wie gemalt: kräftige Farben, klare Schatten, gezeichnete Wellen und Wolken, dicker Pulverdampf. Der Wechsel wirkt sofort und gilt auf jeder Grafikstufe. Der Browser merkt sich die Wahl, mit `?stil=comic` in der Adresse lässt sie sich erzwingen. Farben und Licht je Stil stehen in `src/client/gfx/comic.js`.

**Variante B: mit Python**

```
python -m http.server 8080
```

Danach ebenfalls http://localhost:8080 öffnen.

**Variante C: VS Code**

Mit der Erweiterung *Live Server* auf `index.html` rechtsklicken und *Open with Live Server* wählen.

## Mehrspieler starten: offene Welt

Alle Spieler segeln in derselben Welt: zwei Reiche mit je fünf Häfen und ein Freihafen dazwischen, Handel und Kämpfe auf offener See. Die Simulation läuft auf einem kleinen Node.js-Server, die Browser schicken nur ihre Eingaben und zeigen an, was der Server meldet.

1. Einmalig die Abhängigkeiten installieren (`ws` für WebSockets, `@supabase/supabase-js` für den optionalen Login):
   ```
   npm install
   ```
2. Server starten:
   ```
   npm run server
   ```
3. **http://localhost:8080/online.html** öffnen und auf *Zum Hafen* klicken. Du liegst in Port Royal: Waren kaufen, dann *Auslaufen*.

So spielt es sich:

- **Zwei Reiche:** Im Nordwesten liegt die *Krone* (Port Royal, Kornfelde, Eichenholm, Eisenfels, Ankerwacht), im Südosten liegen die *Freien Häfen* (Rabennest, Zuckerbucht, Goldblatt, Schmugglerbucht, Fischerhuk), dazwischen der neutrale Freihafen Windrose.
  - **Große Inseln:** Manche tragen mehrere Häfen. Über ihre Berge sieht niemand hinweg, und zwischen ihnen gibt es Passagen, in denen man sich begegnet.
  - **Ausgleich:** Die Seewege sind in beiden Reichen im Mittel gleich lang, etwa 6 Minuten zwischen eigenen Häfen und 9 zum anderen Reich. `test/welt.test.js` prüft das.
  - **Waren:** Nahrung, Holz und Proviant macht jedes Reich selbst. Die Krone ist stark bei Eisen, Waffen und Kleidung, die Freien Häfen bei Zucker, Rum, Tabak und Zigarren. Den Rest kauft man beim anderen.
  - Noch herrscht Frieden, und Spieler gehören zu keinem Reich. Beitritt, Ruf und Krieg kommen später.
- **Anlegen:** In die Hafeneinfahrt einer Insel segeln (der kleine Ring vor dem Hafen). Das Hafenfenster öffnet sich von selbst.
- **Schutzzone:** Im großen Ring um jeden Hafen kann niemand schießen. Draußen wird gekämpft, wo man sich trifft.
- **Handel:** Jede Insel stellt etwas her und braucht anderes. Die Preise ergeben sich aus den echten Lagern, und Ware kommt nur an, wenn ein Schiff sie bringt. Eine frische Welt startet mit Lagern, wie sie sich nach einigen Stunden einspielen, damit Handel ab der ersten Fahrt lohnt (`start` je Insel in `src/config/wirtschaft.js`).
- **Handelsbuch:** Du kennst nur Preise, die du irgendwoher erfahren hast. Sie stehen im Markt unter *Handelsbuch*, mit ihrem Alter. Nach 15 und 60 Minuten werden sie blasser, unbekannte Preise zeigen ein Fragezeichen. Ein Punkt markiert, was ein Hafen herstellt, das siehst du immer.
  - **Selbst besucht:** Beim Anlegen und Auslaufen schreibst du die Preise des Hafens auf. Neue Kapitäne kennen zum Start die Preise ihres eigenen Reichs.
  - **Eigene Leute:** Wo deine Werkstatt oder Kaserne steht oder ein angestellter Kapitän im Hafen liegt, bleiben die Preise laufend aktuell. Freie Kapitäne bringen die Preise ihres Zielhafens mit.
  - **Gerüchte:** In der Taverne verrät dir der Wirt für 25 Gold die aktuellen Preise eines Hafens.
  - **Windrose:** Am Marktplatz des Freihafens hängen die Preise aller Häfen aus, 15 bis 30 Minuten alt. Du liest sie, wenn du dort anlegst.
  - Zahlen stehen in `src/config/handelsbuch.js`.
- **Stadtaufträge:** Fehlt einer Insel eine Ware, zahlt die Stadt einen Bonus auf den Marktpreis, bis die gesuchte Menge da ist. Du findest sie im Hafen unter *Aufträge*. Annehmen musst du nichts, wer zuerst liefert, verdient. So lange verkauft die Stadt diese Ware selbst nicht.
- **Die Reiche bauen:** Den Inseln selbst ist Schiffbauware egal. Holz, Planken, Rumpfteile, Eisen, Kanonen, Segeltuch und Tauwerk verschwinden nur, wenn wirklich jemand baut, flickt oder etwas daraus herstellt: Spieler oder eines der beiden Reiche.
  - **Baustellen:** Geht ein Handels- oder Kriegsschiff unter, legt sein Reich in einem eigenen Hafen Ersatz auf Kiel. Unter *Aufträge* steht, was wo gebaut wird und was noch fehlt.
  - **Liefern:** An der Baustelle bekommst du 20 % mehr als am Markt. Annehmen musst du nichts, wer zuerst liefert, verdient. Nach und nach kauft die Werft auch selbst auf dem Markt ein, sie wartet also nicht nur auf Spieler.
  - **Händler:** Bis der Ersatz fertig ist, fährt ein Händler weniger. Hat ein Reich nur noch neun von 15, kommt sofort Ersatz aus Übersee, damit der Nachschub nicht abreißt.
  - **Kriegsschiffe:** Jedes Reich hat eine Fregatte und zwei Briggs. Sie fahren zwischen seinen Häfen und jagen Piraten. Auf Spieler schießen sie nur zurück. Die Gewässer der starken Piraten meiden sie, und beschädigt laufen sie zur Reparatur ein.
  - Baustellen werden mit der Wirtschaft gespeichert, eine Migration ist nicht nötig. Zahlen stehen in `src/config/reich.js`.
- **Postfahrten:** Unter *Aufträge* nimmst du Post zu einer anderen Insel mit. Das bringt wenig Gold, braucht aber weder Ware noch Startgeld. Bezahlt wird beim Einlaufen am Ziel, nach einer Niederlage ist die Post weg. Aufträge und Post liegen im Speicher des Servers und sind nach einem Neustart weg.
- **Erste Schritte:** Neue Kapitäne sehen im Hafen und auf See immer den nächsten Schritt und im Hafen eine Fuhre, die sich gerade lohnt. Mit *Ausblenden* im Hafen ist die Einführung weg.
- **Notration:** Ist der Proviant im Hafen ausverkauft und hast du selbst nicht genug, kannst du trotzdem auslaufen. Die Hafenbehörde gibt dir für 12 Gold pro Stück genau das Fehlende, teurer als am Markt. Es reicht nur für diese Ausfahrt und lässt sich nicht einlagern oder verkaufen.
- **Schiffsverlust:** Wirst du besiegt, ist dein Schiff mit allem an Bord weg. Du beginnst mit einer geschenkten Schaluppe, die nicht versichert ist. Gekaufte Schiffe versicherst du in der Werft für 15 % des Werts und bekommst beim Verlust 60 % zurück. Wer kein Schiff mehr hat, bekommt in Port Royal kostenlos eine Schaluppe mit etwas Munition und Proviant.
- **Neue Schiffe:** Die Werft baut Schaluppe (Wert 500 Gold), Schoner (1.000, schneller Händler), Brigg (1.500, Allrounder), Fleute (2.200, größter Laderaum), Korvette (2.800, schneller Jäger), Fregatte (3.500) und schwere Fregatte (9.000). Korvetten und Fregatten bauen nur Port Royal, Eichenholm, Rabennest und Schmugglerbucht. Mit Konto brauchen Schoner, Fleute und Korvette Migration 15. Du kannst bis zu fünf Schiffe besitzen und zwischen ihnen wechseln. Zahlen stehen in `src/config/schiffe.js`.
  - **Echtes Material:** Jeder Neubau braucht Rumpfteile, Segeltuch, Tauwerk und Kanonen. Was in deinem Hafenlager oder Laderaum liegt, wird zuerst verbaut. Den Rest kauft die Werft auf dem Markt der Insel, 15 % teurer, und dort fehlt es dann. Der Preis schwankt also mit den Lagern.
  - **Material fehlt:** Hat auch der Markt zu wenig, kann die Werft nicht bauen. Sie zeigt, was fehlt und wo es das gibt.
  - **Reparaturen:** Je 10 % Schaden brauchen Schaluppen und Schoner 1, Briggs, Fleuten, Korvetten und Fregatten 2 und schwere Fregatten 3 Planken (Rumpf) oder Segeltuch (Takelage). Mit Konto braucht das Migration 12.
- **Fahrverhalten:** Jeder Schiffstyp fährt sich anders. Das Höchsttempo liegt absichtlich nah beieinander, damit niemand jeden Kampf bestimmen oder jedem davonfahren kann. Es kommt darauf an, wann ein Schiff schnell ist.
  - **Kurs zum Wind:** Schoner und Schaluppe sind am Wind klar die Schnellsten. Vor dem Wind holen Fleute, Brigg und schwere Fregatte sie ein.
  - **Trägheit:** Kleine Schiffe sind schnell in Fahrt, drehen eng und stehen bald. Fleute und schwere Fregatte brauchen etwa dreimal so lange, um in Fahrt zu kommen, und laufen lange nach.
  - **Ladung:** Ein voller Laderaum kostet eine Fleute nur 5 % Tempo, eine Korvette 20 %.
  - Die Werft zeigt das Tempo auf drei Kursen. Zahlen stehen unter `hulls` in `src/sim/config.js`.
- **Rudern:** Sind die Segel gestrichen, rudert die Mannschaft auf Befehl (noch einmal `S` bzw. ▼) langsam in jede Richtung, kleine Schiffe besser als große. Gegen den Wind geht es nur halb so schnell, im Sturm kaum noch. Kreuzen ist auf jeder längeren Strecke schneller.
- **Sieben Schiffsformen:** Schaluppe (ein Mast mit großem Gaffelsegel, flach), Schoner (zwei Masten mit Gaffelsegeln), Brigg (zwei Masten mit Rahsegeln, bauchig), Fleute (drei Masten, sehr bauchig), Korvette (drei Masten, flach und schlank), Fregatte (drei Masten) und schwere Fregatte (drei Masten, hoher Rumpf) sind schon von Weitem zu unterscheiden, und man sieht so viele Kanonen, wie das Schiff trägt. Treffer rechnen mit der echten Form. Je weniger Masten, desto mehr hält jeder aus und desto mehr fehlt, wenn er fällt: Ohne Mast wird nur noch langsam gerudert.
- **Waren und Ketten:** 25 Waren in drei Produktionsketten: Schiffbau (Holz → Planken → Rumpfteile, Hanf → Tauwerk und Segeltuch), Eisen (Erz und Holzkohle → Eisen → Kanonen, Werkzeug, Waffen, Munition) und Genuss (Baumwolle → Tuch → Kleidung, Zucker → Rum, Tabak → Zigarren). Jede Insel hat Schwerpunkte, jeden Rohstoff gibt es auf mindestens zwei Inseln.
- **Werkstätten:** *Werkstätten* in der Navigation des Hafens zeigt deine Betriebe. Es gibt fünf Handwerke: Sägewerk, Schmiede, Weberei, Brennerei und Tabakstube. Jede Werkstatt kann nur die Rezepte ihres Handwerks und darf in jedem Hafen stehen. Du kannst bis zu drei führen (250, 750 und 2.000 Gold). Ob sich ein Ort lohnt, zeigt die Anzeige „Holz hier: billig, Planken hier: gefragt“.
  - **Dauerproduktion:** Du wählst ein Rezept, und die Werkstatt stellt es in Schleife her. Sie arbeitet aber nur mit einem Verwalter oder solange du selbst in ihrem Hafen liegst, dann in einer Werkstatt gleichzeitig. Sie hält auch an, wenn Rohstoffe fehlen, das Lager voll, die Kasse leer oder dein Stopp-Ziel erreicht ist.
  - **Lager:** In der Ansicht *Lager* tippst du eine Ware an, wählst die Menge und verschiebst sie zwischen Laderaum, Hafenlager und Werkstatt. Ware, die sie gerade nicht verarbeiten kann, ist blasser. Das geht nur in dem Hafen, in dem die Werkstatt steht.
  - **Verwalter:** Ihn stellst du unter *Mannschaft* ein. Mit ihm läuft die Werkstatt auch, wenn du auf See oder abgemeldet bist. Er kauft Rohstoffe bis zu deinem Höchstpreis und verkauft Ware ab deinem Mindestpreis. Löhne und Einkäufe zahlt er nur aus der Kasse der Werkstatt. Reine Automatik wirft mit Absicht kaum Gewinn ab, der kommt durch gute Standorte und eigene Fahrten.
  - **Grundlinien:** Tempo, Ausbeute, Sparsamkeit, Qualität, Lager und Verwalter haben je fünf Stufen. Sie kosten Gold und Material und dauern 30 Minuten, 2 Stunden, 8 Stunden, 1 Tag und 3 Tage. Eine Werkstatt hat nur Platz für 18 der 30 Stufen, du musst dich also entscheiden.
  - **Wege:** Auf Stufe 3 und 5 wählst du je Linie einen von zwei Wegen, zum Beispiel *Massenware* (viel schneller, keine Meisterstücke) oder *Meisterstücke*. Die Wahl ist endgültig.
  - **Meisterstücke:** Mit etwas Qualität gelingt ab und zu ein Meisterstück. Ein Sammler zahlt dafür den Grundpreis des Durchgangs noch einmal in die Kasse, die Ware behältst du.
  - **Fachlinien:** Je länger du etwas herstellst, desto besser wirst du genau darin (fünf Stufen). Sie schalten auch Rezepte frei, etwa Kanonen ab Verhüttung Stufe 2.
  - **Alte Ausbauten** aus dem früheren Forschungsbaum rechnet der Server beim Laden in Stufen um: Ein fertiger Zweig wird zu einer fertigen Linie, freigeschaltete Rezepte bleiben, die Wege darfst du neu wählen. Eine neue Datenbank-Migration ist nicht nötig.
  - **Bericht:** Nach dem Anlegen steht im Hafenfenster, was in deiner Abwesenheit hergestellt, gekauft und verkauft wurde.
  - Produziert wird nur, solange der Server läuft, genau wie auf den Inseln. Mit `ZEITRAFFER=20` läuft alles zwanzigmal so schnell. Alle Zahlen stehen in `src/config/wirtschaft.js`.
- **Hafenlager:** *Lager* im Hafen zeigt deine Ware als Kacheln mit Bild, links das Hafenlager, rechts den Laderaum. Tippe eine Ware an, wähle die Menge und lade sie um oder verkauf sie gleich. Darunter stehen deine Lager in allen anderen Häfen.
  - **Lagerraum:** In jedem Hafen hast du 200 Plätze umsonst und kannst dort einmalig mehr kaufen: 400 (300 Gold), 800 (900), 1.500 (2.500) und 3.000 (7.000). Munition und Proviant brauchen keinen Platz.
  - **Volles Lager:** Was ein Kapitän bringt, Beute und Belohnungen kommen immer an, es geht nichts verloren. Selbst einlagern oder dorthin kaufen geht erst wieder, wenn Platz ist.
  - Gespeichert wird der Lagerraum bei den Werkstätten, eine Migration ist nicht nötig. Zahlen stehen in `src/config/lager.js`.
- **Stimmung der Insel:** Neben der Bevölkerung verbraucht jede laufende Werkstatt Rum (4 pro Stunde) und Zigarren (3 pro Stunde) aus dem Lager ihrer Insel. Je dichter eine Insel besiedelt ist, desto höher der Bedarf und der Preis. Oben im Markt steht, wie voll beide Lager sind.
  - **Wirkung:** Sind beide Lager voll, arbeiten alle Werkstätten dort bis zu 10 % schneller. Fehlt Rum oder fehlen Zigarren, werden sie bis zu 20 % langsamer, es zählt die knappere Ware. Brennerei und Tabakstube bekommen keinen Malus. Bis der volle Malus da ist, vergeht etwa eine Stunde, nach einer Lieferung erholt sich die Stimmung doppelt so schnell.
  - **Blockade:** Wer will, darf einer Insel Rum und Zigarren wegkaufen. Dann steigt der Preis, und die nächste Lieferung lohnt sich für jeden anderen. Zahlen stehen unter `MOOD` in `src/config/wirtschaft.js`.
- **Rum an Bord:** Auf See trinkt die Mannschaft Rum aus dem Laderaum, auch aus der Handelsware, und segelt dafür 5 % schneller. Ein Rum reicht je nach Schiff 6 (Schaluppe) bis 2 Minuten (schwere Fregatte). Ohne Rum gibt es keinen Nachteil. Das gilt nur für Schiffe, die Spieler selbst segeln, Kapitäne und NPCs trinken nicht mit (`SHIP_RUM` in derselben Datei).
- **Mannschaft:** *Mannschaft* im Hafen zeigt deine Angestellten. Du kannst zwei haben, jeder hat genau eine Aufgabe. So entscheidest du, ob du Handwerker, Händler oder Krieger bist.
  - **Verwalter:** führt eine Werkstatt. Seinen Lohn nimmt er aus ihrer Kasse.
  - **Stadt aus der Ferne:** Wo ein Verwalter arbeitet, vertritt er dich. Liegst du in irgendeinem Hafen, öffnest du seine Stadt oben im Hafenfenster. Dort kaufst und verkaufst du über dein Hafenlager in dieser Stadt, heuerst freie Kapitäne an und führst die Werkstatt. Ware springt nie zwischen Städten. Beladen, Reparieren, Werft und Postfahrten gehen nur dort, wo dein Schiff liegt, und auf See ist der Zugriff zu. Während er sich einarbeitet, vertritt er dich noch nicht.
  - **Handelskapitän:** fährt mit einem deiner Schiffe eine feste Route, auch wenn du offline bist. Du wählst zwei Häfen und die Ware für hin und zurück. Er läuft nur aus, wenn sich die Fahrt nach Lohn und Proviant lohnt.
  - **Kriegskapitän:** segelt mit einem deiner Schiffe neben dir her, mit zweien sind es drei Schiffe. Er kämpft gegen jeden, der euch beschießt oder den du angreifst, auf andere Spieler schießt er nie zuerst.
  - **Steuermann:** steuert dein eigenes Schiff auf der Seekarte besser als der einfache Autopilot und warnt früher.
  - **Freischalten:** Platz 1 kostet 200 Gold und drei Fahrten in einen anderen Hafen. Platz 2 kostet 2.500 Gold, 15 Fahrten und einen Angestellten auf Stufe 3.
  - **Können:** Mit den Dienststunden steigt jeder bis Stufe 5, auf Stufe 3 und 5 wählst du einen Perk. Der Lohn steigt mit. Wer die Aufgabe wechselt, arbeitet sich einen Tag lang ein und behält sein altes Können.
  - **Mannschaftskasse:** Daraus kommen Lohn, Ware, Proviant, Kugeln und Reparaturen der Kapitäne, die Erlöse der Handelskapitäne gehen hinein.
  - **Verlust:** Sinkt das Schiff eines Kapitäns, ist es weg (die Versicherung zahlt). Er selbst überlebt und fällt acht Stunden aus.
  - **Umstieg:** Wer schon Werkstätten hatte, bekommt für die zwei am weitesten ausgebauten je einen Verwalter geschenkt.
  - Freie Kapitäne aus der Taverne zählen nicht mit. Alle Zahlen stehen in `src/config/mannschaft.js`.
- **Kleine Inseln und Riffe:** Zwischen den großen Inseln liegen zehn kleinere ohne Hafen und sechs Riffe. Die Seekarte zeigt sie mit Namen.
  - **Riffe:** Schaluppen gleiten einfach darüber, das ist eine Abkürzung und ein guter Fluchtweg. Größere Schiffe laufen auf Grund, werden etwa halb so schnell und verlieren Rumpf, höchstens bis zur Hälfte. Vorher läutet die Glocke.
  - Autopilot, Händler, Piraten und Kapitäne fahren um Inseln und Riffe herum, auch mit einer Schaluppe.
- **Wracks bergen:** Auf See liegen bis zu sechs Wracks, gern an Riffen und kleinen Inseln. Der Ausguck meldet sie ab 2.200 m, dann stehen sie auf der Seekarte. Segle in den gelben Ring und streich die Segel, nach 20 Sekunden ist die Ladung geborgen. Unter Beschuss ruht die Arbeit. Zwei davon liegen in den rot umrandeten Gewässern. Sie bringen doppelt so viel, dort kreuzen aber die starken Piraten.
- **Schatzkarten:** In etwa jedem fünften Wrack liegt eine Karte. Das rote Kreuz auf der Seekarte siehst nur du. Lege vor dem Strand an (Segel streichen, 25 Sekunden graben) und nimm wertvolle Ware mit. Sinkt dein Schiff, ist auch die Karte weg. Sie liegt im Speicher des Servers und ist nach einem Neustart weg.
  - Wracks und Schätze bringen nur Ware, kein Gold. Als Umweg auf einer Handelsfahrt lohnt sich das, wer nur Wracks sucht, verdient weniger als ein Händler. Zahlen stehen in `src/config/entdeckungen.js`, Inseln und Riffe in `src/world/map.js`.
- **Verborgene Orte:** Drei Orte zeigt die Seekarte erst, wenn du selbst dort warst. Segle nah genug heran, dann sind sie entdeckt. Gearbeitet wird wie am Wrack: in den gelben Ring segeln und die Segel streichen.
  - **Geheime Bucht** am Drachenrücken: Schmuggelware, beim ersten Mal mehr, danach alle zwölf Stunden etwas Neues.
  - **Alter Leuchtturm** auf der Alten Warte: Zünde das Feuer an, dann zeigt die Seekarte 20 Minuten lang jedes Wrack. Beim ersten Mal liegt oben eine Schatzkarte.
  - **Geisterschiff** am Nebelkap: Es taucht nur manchmal auf, für 10 bis 15 Minuten. Wer es zuerst ausräumt, bekommt die Ladung, dann ist es weg.
  - Was du entdeckt hast, wird mit deinen Werkstätten gespeichert, eine Migration ist nicht nötig. Zahlen stehen unter `PLACES` in `src/config/entdeckungen.js`.
- **Autopilot:** Auf See öffnet `N` (oder ein Tipp auf die Minikarte) die große Seekarte. Tippe auf einen Hafen oder auf Punkte im Meer und drück *Kurs setzen*, dann segelt dein Steuermann dorthin und umfährt Inseln.
  - Er braucht etwa 15 bis 20 % länger als ein guter Spieler. Selbst segeln lohnt sich also weiter.
  - Er weicht Feinden nicht aus (das kann nur ein angestellter Steuermann mit dem Perk *Ausweicher*) und schießt nicht. Kommt ein Pirat oder ein fremder Spieler in Sicht, läutet die Glocke. Lenken, Segel setzen oder Feuern übernimmt sofort.
  - Er fährt nur eine Fahrt, solange du online bist, ohne Schleifen und ohne Handel. Im Nebel steuert er nicht (den gibt es auf dieser Karte noch nicht).
  - Zahlen zum Nachstellen stehen in `src/world/course.js`.
- **Taverne und freie Kapitäne:** *Taverne* im Hafen zeigt die freien Kapitäne, die gerade dort liegen. Sie haben ein eigenes Schiff und fahren eine einzelne Fracht für dich, auf Wunsch hin und zurück.
  - **Auftrag:** Du wählst Zielhafen und Ladung (aus Laderaum, Hafenlager oder frisch vom Markt) und ob die Ware am Ziel verkauft wird oder in dein Hafenlager kommt. Zwei Fahrten gleichzeitig sind möglich.
  - **Hin und zurück:** Der Kapitän bringt Ware hin und kommt mit anderer Ware in den Starthafen zurück, aus deinem Hafenlager am Ziel oder dort frisch gekauft. Die Hinfahrt darf auch leer sein. Für den Einkauf bekommt er Geld mit und du legst einen Höchstpreis je Stück fest. Teurer kauft er nicht, deshalb geht das auch in Häfen, deren Preise du nicht kennst. Was übrig bleibt, kommt nach dem Einkauf zurück. Ist am Ziel weniger da, bringt er weniger mit. Die zweite Strecke kostet nur 80 % der Heuer. Mit Konto braucht das Migration 10. Es bleibt ein einmaliger Auftrag, feste Routen fahren nur angestellte Handelskapitäne.
  - **Ausrüstung:** Vor der Abfahrt kauft der Kapitän Proviant und fehlende Kugeln aus dem echten Lager der Insel. Ist der Proviant knapp, nimmt er Getreide oder Fisch. Fehlt alles, läuft er nicht aus.
  - **Segelkunst und Kampfkraft:** Billige Kapitäne kreuzen schlecht gegen den Wind, machen Umwege, brauchen länger und geben bei einem Überfall schneller auf. Gute sind teurer, schneller und erkennen Gefahr früher.
  - **Bezahlung:** Der ganze Preis wird sofort fällig. Etwa die Hälfte ist die Anzahlung, den Rest hebt der Wirt bis zur Ankunft auf. Geht das Schiff verloren, bekommst du den Rest zurück, die Ladung ist weg.
  - **Bekannte Gefahren:** Freie Kapitäne und deine angestellten Handelskapitäne fahren um die rot umrandeten Gewässer, das Nadelöhr, die Reviere der kleinen Piraten und die Stellen frischer Überfälle herum, solange der Umweg nicht zu groß wird (im Schnitt etwa 4 %). Ist die Piratenfestung erobert, nehmen sie wieder den kurzen Weg. Ganz sicher ist eine Fahrt trotzdem nie. Lauern Piraten vor dem Hafen, warten sie nach einem Zwischenstopp bis zu drei Minuten. Die Gewichte stehen unter `CAUTION` in `src/config/kapitaene.js`.
  - **Unterwegs:** Das Schiff segelt sichtbar über die Karte (auf der Minikarte grün) und kann überfallen werden. Alle Zahlen stehen in `src/config/kapitaene.js`.
- **Armee:** Wähle im Hafen unter *Kaserne* einen der elf Häfen als Heimathafen und bau dort deine Kaserne. Sie belegt keinen Werkstattplatz.
  - **Ausbilden:** Aus Rekruten werden Landratten (T1), Musketiere (T2) und Seesoldaten (T3). Das kostet Gold, Proviant und Rum, ab T3 auch Waffen aus der Schmiede. Was im Hafenlager fehlt, kauft die Kaserne mit 15 % Aufschlag. Die Ausbildung läuft weiter, wenn du nicht da bist. Rekruten kommen aus der Bevölkerung: Große, satte Inseln schicken mehr.
  - **Ausbau:** Jede der drei Stufen schaltet die nächste Truppenstufe frei und macht Platz für mehr Truppen (40, 80, 150). Ein Umzug kostet 1.500 Gold und 8 Stunden.
  - **An Bord:** Truppen gehen nur im Heimathafen auf deine Schiffe, je nach Typ 10 bis 50. Sinkt das Schiff, sind sie verloren.
  - **Entern:** Schieß Rumpf oder Mannschaft eines Gegners auf unter die Hälfte (Händler: unter 65 %), geh längsseits und gleich seine Fahrt an. Dann erscheint ein Knopf (Taste `T`) mit der Aussicht auf Erfolg. Nach 12 Sekunden Kampf ist entschieden, wer gewinnt. Landratten reichen für Schaluppen und Händler, für Briggs brauchst du Musketiere, für Fregatten Seesoldaten. Schlechter ausgebildete Leute zählen dort nur mit 40 % ihrer Kraft.
  - **Prisen:** Siegst du, segelt das Schiff mit der ganzen Ladung in den nächsten Hafen. Unterwegs kann es wieder verloren gehen. Die Ladung gehört dir, das Schiff liegt schwer beschädigt in der Werft. Herrichten kostet etwa 60 % von Material und Lohn eines Neubaus, danach gehört es zu deiner Flotte. Zerlegen bringt ein paar Bauteile. Höchstens drei Prisen dürfen liegen, weitere werden gleich zerlegt. Für versicherte Schiffe anderer Spieler gibt es nur Bergelohn.
  - **Piratennester:** Acht Nester in drei Größen liegen auf den kleinen Inseln und an abgelegenen Kaps der großen, die stärksten in den rot umrandeten Gewässern, auf der Seekarte mit schwarzer Flagge. Halte im roten Ring an und setz deine Leute an Land. Der Kampf dauert 10 bis 45 Minuten. Bleibt eins deiner Schiffe in der Nähe, geht es doppelt so schnell und es fallen weniger. Danach warten sie mit der Beute am Strand, bis du sie abholst.
  - **Piratenfestung:** Auf dem Galgenberg steht immer eine Festung (Kraft 100). Ihre Schaluppe und ihre Brigg lauern im Nadelöhr, der Durchfahrt zum Drachenrücken. Du brauchst etwa eine schwere Fregatte voller Seesoldaten, der Kampf dauert 60 Minuten, mit Schiff davor 30.
    - **Erobert:** Drei Stunden lang laufen von dort keine Piraten aus, und auch die starken meiden die Galgensee. Die Seekarte zeigt das Gewässer so lange grün. Das gilt für alle Spieler. Danach ist die Festung wieder besetzt.
    - Der Zustand wird mit der Wirtschaft gespeichert, eine Migration ist nicht nötig.
  - Alle Zahlen stehen in `src/config/truppen.js`.
- **Wer ist wer auf See:** Unter jedem Schiffsnamen steht, was es ist. Hellblau bist du mit deinen Leuten, grün ist die Krone, weiß sind die Freien Häfen, jeweils mit Händlern und Kriegsschiffen (Kriegsschiffe sind auf den Karten größere Punkte), gelb freie Kapitäne und Händler anderer Spieler, violett andere Spieler, rot die Piraten. Die Seekarte nutzt dieselben Farben, sie stehen in `src/client/parties.js`.
- **NPCs:** 30 Händler, 15 je Reich, fahren Waren, Kugeln und Proviant zwischen den Inseln, fliehen vor Gefahr in den nächsten Hafen oder zu einem Kriegsschiff, flicken unterwegs und streichen notfalls die Flagge. Wo sie gerade verjagt wurden, fahren sie nicht gleich wieder hin. Kriegsschiffe eilen gejagten Händlern zu Hilfe. Auf Spieler schießen sie erst, wenn sie selbst getroffen wurden. Besiegte Schiffe hinterlassen Kisten mit Beute.
- **Piraten in vier Stufen:** Schaluppe (I, 110 Gold Kopfgeld), Brigg (II, 200), Fregatte (III, 380) und schwere Fregatte (IV, 820). Höhere Stufen haben mehr Kanonen, Mannschaft und Beute. Stufe und Kopfgeld stehen in der Schiffskarte, auf der Minikarte ist der Punkt größer. An den Handelswegen kreuzen nur Stufe I und II. Stufe III und IV lauern in vier Gewässern, die auf den Karten rot umrandet sind, und verfolgen niemanden hinaus. Handelsschiffe sehen die Piraten schon von weitem, dich erst, wenn du auf etwa 900 m heran bist. Stufe III und IV kämpfen wie erfahrene Kapitäne: Sie zielen sauber, zeigen dir weder Bug noch Heck, nutzen Doppelladung, Hartruder und Vollzeug und setzen sich einmal je Gefecht zum Flicken ab. Mit dem Startschiff ist die schwere Fregatte nur mit viel Können zu schlagen (am besten von achtern). Streicht ein Pirat die Flagge (Kartätschen auf die Mannschaft), bleibt mehr Beute übrig als beim Versenken.
- **Treibgut:** Nach einem Sieg über einen Piraten treiben zwei Kisten im Wasser, vier Minuten lang: eine mit geraubter Ware (Rum, Zigarren, Tuch, Kleidung, Werkzeug), eine mit Planken, Segeltuch und Kugeln. Segle darüber, das Wertvollste kommt zuerst in den Laderaum. Kugeln ersetzen nur, was du seit dem Auslaufen verschossen hast. Die Beute ist mehr wert als das Kopfgeld, geht aber verloren, wenn du auf dem Heimweg sinkst.
- **Tagesaufträge:** Jeden Tag hängen im Hafen unter *Aufträge* drei neue, jeder dauert etwa 10 bis 20 Minuten: Piraten jagen, einen Händler begleiten und dazu Treibgut bergen oder einen starken Gegner besiegen. Die Ziele richten sich nach deinem Schiff.
  - Siege und Bergung zählen von selbst. Beim Geleit drückst du *Begleiten*, dann läuft der Händler mit dir aus. Du musst mindestens 60 % der Fahrt in seiner Nähe sein (1.200 m). Klappt es nicht, darfst du es am selben Tag noch einmal versuchen.
  - Die Belohnung (Gold und Ware) holst du in einem beliebigen Hafen ab, auch noch Tage später. Neue Aufträge gibt es um 5 Uhr, im Sommer um 6 Uhr.
  - Mit Konto wird der Fortschritt gespeichert, eine neue Datenbank-Migration ist nicht nötig. Zahlen stehen in `src/config/pve.js`, Kopfgeld und Ladung der Piraten in `server/npc.mjs`.
- **Wetter:** Stürme und Flauten ziehen als Gebiete über die Karte. Die Seekarte zeigt sie schon vorher (gestrichelt), mit Pfeil für die Zugrichtung, und im Hafen steht oben die Vorhersage. In den Schutzzonen vor den Häfen wird es nie schlimmer als Stufe 1.
  - **Stufe 1, raue See:** etwas schneller, Kanonen treffen schlechter.
  - **Stufe 2, Sturm:** Volle Segel sind sehr schnell, reißen aber, und ein Mast kann brechen. Mit halben Segeln passiert fast nichts.
  - **Stufe 3, Orkan:** Volle Segel kosten schnell den Mast und beschädigen den Rumpf. Ohne Segel treibst du ab und nimmst nur leichten Schaden. Orkane sind selten und fünf Minuten vorher angekündigt. Außen ist jeder Sturm schwächer als in der Mitte.
  - **Mastbruch:** Erst knarzt der Mast. Wer in den nächsten 7 Sekunden die Segel verkleinert, rettet ihn. Nach einem Bruch baut *Takelage reparieren* (`G`) aus 6 Planken im Laderaum einen Notmast, der halb so viel Segel trägt. Ganz repariert wird im Hafen.
  - **Einmaster:** Die Schaluppe behält im Sturm ihren Mast, dafür reißt das ganze Segel ab. *Takelage reparieren* setzt neues Tuch, ganz ohne Planken.
  - **Flaute:** Unter Segeln geht fast nichts. Streich sie, dann rudert die Mannschaft in jede Richtung, kleine Schiffe schneller als große.
  - Schlechtes Wetter allein versenkt niemanden, nur wer schon schwer beschädigt ist und trotzdem volle Segel führt. Händler warten einen Sturm vor dem Hafen ab, dann kommt dort weniger Ware an. Zum Ausprobieren: `WETTER=sturm npm run server` (auch `rau`, `orkan`, `flaute`, `aus`; PowerShell: `$env:WETTER="sturm"; npm run server`). Alle Zahlen stehen in `src/config/wetter.js`.
- **Anzeigen auf See:** Oben links stehen Karte und Wind, oben in der Mitte nächster Hafen, laufende Aufträge, Laderaum und Gold, unten dein Schiff. Kanonen, Munition und der Gegner erscheinen erst, wenn ein Pirat oder Spieler näher als 1.300 m kommt (Händler: 500 m), oder sobald du feuerst. Die Tasten wirken immer. Unter *Optionen* → *Kampfanzeigen* bleiben sie auf Wunsch dauerhaft sichtbar.
- **Hafenfenster:** Alle Orte stehen in einer festen Navigation, am PC links, am Handy hochkant unten. Ein roter Punkt zeigt, wo etwas zu tun ist. Das Fragezeichen neben einer Überschrift klappt die Erklärung auf.

Ohne Konto spielst du als Gast: alles funktioniert, nur wird nichts gespeichert.

**Verbindung weg oder Seite neu geladen:** Der Server wartet auf dich, auf See 45 Sekunden. In dieser Zeit holt die Mannschaft die Segel ein (mit Autopilot segelt sie weiter), dein Schiff bleibt aber angreifbar. Kommst du rechtzeitig zurück, geht dieselbe Fahrt weiter. Danach endet sie wie beim Verlassen des Spiels. Im Hafen wartet er auf Gäste zehn Minuten. Die Zeiten stehen in `server/index.mjs` (`RESUME_WAIT`).

**Datenmenge:** Der Server schickt von jedem Schiff nur, was sich geändert hat, und komprimiert (`src/net/snapshot.js`). Eine normale Fahrt braucht so etwa 2 kB pro Sekunde. Skripte und Stile behält der Browser, bis sich eine Datei ändert (`scripts/serve.mjs`).

**Zeitraffer zum Testen der Wirtschaft:** `ZEITRAFFER=5 npm run server` lässt die Inseln fünfmal so schnell produzieren und verbrauchen (PowerShell: `$env:ZEITRAFFER="5"; npm run server`).

### KI-Kapitäne über das Netzwerk

Um die Welt mit mehr Leben zu testen, verbinden sich KI-Kapitäne wie echte Spieler mit dem Server (gleiche Nachrichten, gleiche Regeln). Bei laufendem Server in einem **zweiten** Terminal:

```
npm run bots -- 5
```

Das startet 5 KI-Kapitäne. Händler kaufen nach ihrem Handelsbuch ein und segeln zum besten Hafen, Kaperfahrer jagen Piraten und (wenn sie keine finden) Händler. Optionen:

```
npm run bots -- 6 --kaper 2                         6 Bots, davon 2 Kaperfahrer
npm run bots -- 3 --server ws://192.168.178.20:8080/ws   gegen einen anderen Rechner
```

Jeder Bot schreibt ins Terminal, was er tut (kaufen, auslaufen, fliehen, anlegen, Gold). Beenden mit `Strg+C`.

### Wirtschaft simulieren

```
npm run simulation                                   6 Stunden, 20 Werkstätten (etwa eine Minute)
npm run simulation -- 12 --werkstaetten 50 --ausbau
```

Rechnet die Welt ohne Browser im Schnelldurchlauf, einmal ohne und einmal mit Werkstätten, die nur der Verwalter betreibt. Danach zeigt eine Tabelle Gewinn, Preise und Einwohner im Vergleich.

**Ganze Spielwelt mit KI-Spielern vorspulen:** Hier segeln die Spieler wirklich. Jeder hat ein eigenes Konto, handelt, kämpft, fährt Post, baut Werkstätten, beliefert sie und meldet sich zwischendurch ab. Segeln, Inseln und Werkstätten laufen dabei gleich schnell, je nach Rechner und Spielerzahl etwa 50- bis 200-mal so schnell wie echt.

```
npm run spieler                                24 Stunden Weltzeit, 20 Spieler
npm run spieler -- 48 --spieler 40             mehr Spieler, länger
npm run spieler -- 12 --mix haendler=4,handwerker=6,pirat=2
npm run spieler -- 48 --ausbau nie             Werkstätten ohne Ausbau (oder lohnt, alles)
npm run spieler -- 24 --fertig tief            Werkstätten ab dem Bau ausgebaut (breit: 6 Linien auf 3, tief: 3 auf 5)
npm run spieler -- 24 --gilde 6 --gildenziel blockade     dazu 6 Spieler, die sich absprechen
npm run spieler -- 24 --gilde 6 --gildenziel ueberfall --flotte 2    jeder Räuber hat 2 Kriegskapitäne (0 bis 2)
npm run spieler -- 24 --dienststufe 5          alle Angestellten sind von Anfang an da und auf Stufe 5
npm run spieler -- 24 --ohne-mannschaft        Vergleich: niemand stellt jemanden ein
npm run spieler -- 24 --spieler 0              Vergleich: nur NPCs
npm run spieler -- 1 --tempo 20                genau 20-mal so schnell wie echt
```

Mit `--gilde` kommt eine Gruppe dazu, die zusammen online ist und den anderen schadet. `--gildenziel` bestimmt, wie: `blockade` (Proviant und Munition leer kaufen), `markt` (Waren leer kaufen und teuer zurückverkaufen), `auftrag` (Mangel erzeugen und den Stadtauftrag selbst beliefern), `ueberfall` (im Rudel vor den Häfen jagen), `rum` (Rum und Zigarren wegkaufen und behalten) oder `alles`. `handel` ist der Vergleichslauf: gleich viele Köpfe, aber normale Händler. Mit `--gildengold 20000` ist die Gilde von Anfang an reich. Die Auswertung stellt dann Einzelspieler und Gilde gegenüber.

Spielstile: `haendler` (zwei Handelskapitäne), `geleit` (Händler mit zwei Kriegskapitänen, nur über `--mix`), `handwerker` (zwei Verwalter, baut aus, was sich bezahlt macht), `ausbauer` (baut alles aus), `pirat` (greift auch andere Spieler an), `jaeger` (nur Piraten und Tagesaufträge, über `--mix`), `abend` (wie `jaeger`, aber nur eine Stunde am Tag, über `--mix`) und `cozy` (kurze Sitzungen, Post, eine Werkstatt mit Verwalter). Weitere Optionen: `--startwert 7` für einen anderen Verlauf, `--dauer-online` ohne Pausen, `--json datei.json` für alle Messwerte. Am Ende stehen Verdienst je Spielstil, Goldmenge, Gewinn jeder Werkstatt, Preise, Lager und ob eine Insel stillsteht.

### Beobachter-Modus (God Mode)

Um zu prüfen, ob die Wirtschaft funktioniert, gibt es eine Admin-Ansicht der ganzen Welt. Bei laufendem Server **http://localhost:8080/beobachter.html** öffnen. Du hast dort kein Schiff, bist für alle unsichtbar und siehst:

- **Die ganze Karte in 3D.** `W` `A` `S` `D` fliegen (mit `Umschalt` schneller), linke Maus ziehen schiebt die Karte, rechte Maus ziehen dreht, Mausrad zoomt bis über die ganze Welt. `K` zeigt die ganze Karte.
- **Schiffe:** Klick auf ein Schiff (Karte oder Liste) zeigt Ladung, Zustand, Ziel und was es gerade tut (z. B. „flieht vor Pirat ...“), die Kamera folgt ihm. `Esc` beendet das Folgen. Farben: Spieler blau, Bots lila, Reich grün, andere Händler gold, Piraten rot.
- **Städte:** Lager, Kauf- und Verkaufspreis jeder Ware, Änderung der letzten 10 Minuten und eine Verlaufskurve. Klick auf eine Ware zeigt Lager und Preis als Diagramm und den Vergleich mit allen anderen Häfen.
- **Werkstätten:** In der Ansicht *Städte* steht je Hafen, wer dort welche Werkstatt führt, was sie herstellt und warum sie vielleicht steht.
- **Ereignisse:** wer wo was kauft und verkauft, wer ausläuft und einläuft, Kämpfe und Beute. Klick auf einen Eintrag fliegt die Kamera dorthin.

Der Verlauf liegt nur im Arbeitsspeicher des Servers (die letzten 2 Stunden, alle 15 Sekunden ein Messpunkt) und beginnt nach einem Neustart von vorn. Am meisten sieht man zusammen mit `ZEITRAFFER=10 npm run server` und `npm run bots -- 5`.

**Zugang:** Solange der Server nur auf deinem Rechner läuft (Standard), geht die Seite ohne Passwort. Sobald andere ihn erreichen können (`HOST=0.0.0.0`), ist sie gesperrt, bis du in der `.env` einen eigenen Schlüssel setzt:

```
ADMIN_SCHLUESSEL=ein-langes-geheimes-passwort
```

Dann fragt die Seite einmal nach diesem Schlüssel. Wer ihn nicht kennt, bekommt keine Daten.

**Mit jemandem im selben WLAN spielen:**

```
HOST=0.0.0.0 npm run server
```

Der Server zeigt dann die Adresse im Heimnetz an (etwa `http://192.168.178.20:8080/online.html`), die dein Mitspieler öffnet. Unter Windows in der PowerShell: `$env:HOST="0.0.0.0"; npm run server`. Eventuell fragt die Firewall einmal nach.

Anderer Port: `PORT=3000 npm run server`.

## Login und Speichern (optional)

Mit einer kostenlosen Supabase-Datenbank können sich Spieler im Mehrspieler registrieren und anmelden. Kapitän, Schiff, Inventar, Gold und Siege bleiben dann gespeichert. Die Schritt-für-Schritt-Anleitung steht in **[docs/supabase.md](docs/supabase.md)**.

Mit Konto bleiben Hafen, Ladung, Schäden, Mannschaftsverluste und verschossene Munition am gespeicherten Schiff, und die Inselwirtschaft wird in der Datenbank gesichert. Gäste spielen dasselbe, nur ohne Speichern.

Kurz: Supabase-Projekt anlegen, `supabase/migrations/*.sql` der Reihe nach im SQL Editor ausführen, `.env.example` nach `.env` kopieren und die Schlüssel eintragen, `npm install`, `npm run server`. Ohne `.env` läuft der Server im Gastmodus wie bisher. Die `.env` kommt nie ins Repository.

## Steuerung

| Taste | Aktion |
| --- | --- |
| `W` / `S` | Segel setzen / reffen (0, 50, 100 %). Bei 0 % noch einmal `S`: rudern, `W` hört damit auf |
| `A` / `D` | Ruder nach Backbord / Steuerbord |
| `Leertaste` | Breitseite zur Seite des Gegners |
| Linksklick oder `Q` | Backbord feuern |
| Rechtsklick oder `E` | Steuerbord feuern |
| Maus | Visier: Abstand des Zeigers zum Schiff = Schussweite |
| `1` `2` `3` | Rundkugel / Kettenkugel / Kartätsche |
| `X` | Vollzeug: 8 s lang 35 % schneller, danach 40 s Abklingzeit |
| `V` | Hartruder: 3,5 s lang sehr enge Kurve, kostet Fahrt, danach 25 s Abklingzeit |
| `B` | Doppelladung: die nächste Breitseite macht 60 % mehr Schaden, schlägt auf Distanz aber schlechter durch, danach 35 s Abklingzeit |
| `F` / `G` | Rumpf / Takelage reparieren |
| `T` | Truppen: entern, landen oder abholen, sobald die Leiste es anbietet |
| `K` | Kamera wechseln: hinter dem Schiff mit Blick zum Horizont, oder schräg von oben |
| Maus nach links / rechts | Nur hinter dem Schiff: Die Kamera schwenkt zur Breitseite |
| Mausrad | Zoom (ganz nah senkt sich die Kamera Richtung Horizont) |
| `Umschalt` + Mausrad | Kamera neigen |
| Mittlere Maustaste oder `Umschalt` + Linksklick ziehen | Kamera drehen und neigen |
| `C` | Kamera zurücksetzen |
| `Esc` | Optionen: Kamera, Grafik, Ton, Vollbild und alle Tasten |
| `P` · `R` · `M` | Pause · Neustart · Ton (Pause und Neustart nur im Einzelspieler) |

### Touch (Handy und Tablet)

Auf Touch-Geräten blendet das Spiel eigene Bedienelemente ein und füllt den ganzen Bildschirm. Am Desktop bleibt alles wie oben. Mit `?touch` in der Adresse lässt sich die Touch-Oberfläche auch am PC erzwingen.

| Element | Aktion |
| --- | --- |
| Ruder-Feld unten links | Finger nach links oder rechts ziehen, loslassen = Ruder mittschiffs |
| Runde Knöpfe *Backbord* / *Steuerbord* | Breitseite feuern, der Ring zeigt das Nachladen (7 s je Seite mit voller Mannschaft) |
| *Sprint* / *Wende* / *Doppel* | Fähigkeiten: Vollzeug, Hartruder, Doppelladung |
| ▲ / ▼ | Segel setzen / reffen, ganz unten noch einmal ▼: rudern |
| Visier-Regler | nach oben schieben = weiter schießen |
| Tippen aufs Meer | Abstand zum Schiff wird die Schussweite |
| Wischen übers Meer | Kamera hinten: umsehen. Kamera oben: Schussweite einstellen |
| Zwei Finger spreizen / ziehen | Zoom / Kamera drehen und neigen |
| Leiste oben | Munition, Reparatur, Pause, Ton, Vollbild, Kamera zurücksetzen, ☰ Optionen (Kamera, Grafik) |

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
    rules.js            Hafen-Regeln (Preisformel, Reparatur, Seetüchtigkeit), gleiche Zahlen wie in der Datenbank
    shipyard.js         Schiffbau: eigenes Material, Einkauf der Werft und Preis eines Neubaus
  trade/
    book.js             Handelsbuch: wer welche Preise kennt, Alter, Speicherformat
  world/                Offene Welt, ohne DOM (Server, Browser und Bots nutzen sie)
    map.js              Karte: zwei Reiche, Inseln, Häfen, Ausfahrten, Schutzzonen, Land
    nav.js              Navigation: Kurs um Land und gegen den Wind (Kreuzen), Seeweg um Inseln, Flucht
    course.js           Autopilot: Regeln, Prüfung der Punkte, Fahrtzeit
    weather.js          Wetter: Gebiete, Wirkung an einem Ort, Schäden, Vorhersage, Segelführung der KI
    economy.js          Inselwirtschaft: Lager, Produktion, Verbrauch, Bevölkerung, Preise
  config/
    wirtschaft.js       Konfiguration: Waren, Rezepte, Werkstatttypen, Grund- und Fachlinien, Inseln (zum Nachbalancieren)
    handelsbuch.js      Handelsbuch: Preis eines Gerüchts, Aushang in Windrose, wann Preise verblassen
    kapitaene.js        Freie Kapitäne: wer unterwegs ist, Heuer, Ausrüstung
    mannschaft.js       Angestellte: Aufgaben, Löhne, Stufen, Perks, Freischaltung, Flotte
    truppen.js          Armee: Truppen, Kaserne, Entern, Prisen, Piratennester
    wetter.js           Wetter: Sturmstufen, Flaute, Häufigkeit, Schäden, Notmast
    reich.js            Das Reich: Baumaterial seiner Schiffe, Kriegsflotte, Baustellen, Aufschlag für Lieferungen
    schiffe.js          Schiffe der Spieler: Wert, Baumaterial, Laderaum, Versicherung
  craft/
    workshop.js         Werkstatt-Regeln: Dauerproduktion, Verwalter, Ausbau in Stufen, Standortanzeige
  army/
    troops.js           Armee-Regeln: Rekruten, Ausbildung, Truppen an Bord, Kampf, Landung, Speicherformat
  crew/
    crew.js             Mannschaft-Regeln: Stufen, Lohn, Aufgaben, Handelsroute, Speicherformat, Umstieg
  client/               Alles, was nur im Browser läuft
    main.js             Spielschleife Einzelspieler: Eingabe, Simulation, Darstellung
    online.js           Spielschleife Mehrspieler: Eingabe an Server, Snapshots anzeigen
    account.js          Anmelden/Registrieren über Supabase, Profil und Inventar im Startfenster
    port.js             Hafen-Fenster: Navigation, Markt, Aufträge, Werft, Ausrüstung, Auslaufen (Aufbau: hafen.css)
    see.css             Wo die Anzeigen auf See stehen, am PC und am Handy
    workshop.js         Werkstatt-Bildschirm: Rezepte, Verwalter, Ausbau, Bericht
    workshopart.js      Gezeichnete Szene je Handwerk (SVG)
    werkstatt.css       Aussehen des Werkstatt-Bildschirms
    tavern.js           Taverne: freie Kapitäne, Auftrag, laufende Fahrten
    tavernart.js        Gezeichneter Schankraum und Porträts (SVG)
    taverne.css         Aussehen der Taverne
    mannschaft.js       Mannschaft: Angestellte, Route, Kasse, Hinweis zum Umstieg
    mannschaft.css      Aussehen der Mannschaft
    kaserne.js          Kaserne: Ausbildung, Truppen an Bord, Ausbau, Umzug
    kasernenart.js      Bilder der Kaserne: Hof und Soldaten
    troopbar.js         Leiste auf See: Entern, Landen, Abholen
    kaserne.css         Aussehen der Kaserne und der Leiste
    parties.js          Wem gehört ein Schiff: Farbe und Bezeichnung für Namen, Karten und Beobachter
    minimap.js          Minikarte mit Inseln, Schiffen, Schutzzonen und Postziel
    chart.js            Große Seekarte: Kurs für den Autopiloten, Leiste mit Alarm
    autopilot.css       Aussehen der Seekarte und der Leiste
    guide.js            Erste Schritte: kurze Einführung für neue Kapitäne
    islands3d.js        3D-Inseln: setzt Gelände, Wald, Städte, Tonnen, Möwen und Kisten zusammen
    gfx/                Optik der 3D-Ansicht, alles im Code erzeugt (keine Bild- oder Modelldateien)
      common.js         gemalte Texturen, Sonnenstand, Geometrie-Baukasten
      noise.js          Zufall und Rauschen (ohne Three.js, auch für Tests)
      water.js          Meer, Himmel, Wolkenschatten, Spiegelung
      coast.js          Küstenlinie, Berge und Baugrund aus den Kreisen der Seekarte
      sea.js            Seegang: Richtung und Form der großen Wellen
      nature.js         Boden, Bäume, Palmen
      town.js           Hafenstädte, je Insel mit eigenen Bauten
      ship3d.js         Schiffsmodell nach Maßen, Segel im Shader
      shipform.js       Formen der vier Schiffsklassen: Rumpf, Masten, Segel
      effects.js        Rauch, Feuer, Splitter, Fontänen, Kielwasser
    net.js              WebSocket-Verbindung und Umrechnung in die eigene Sicht
    reconnect.js        Nach einem Verbindungsabbruch zurück ins Hafenfenster
    input.js            Tastatur und Maus -> Kommandos
    touch.js            Touch-Bedienelemente und Gesten (nur auf Touch-Geräten)
    renderer.js         Wählt 3D oder 2D (?2d, Rückfall ohne WebGL 2)
    renderer3d.js       Three.js-Darstellung: schräge Draufsicht, zoom-, neig- und drehbare Kamera
    quality.js          Grafik-Qualitätsstufen und automatische Auflösung
    renderer2d.js       Canvas-2D-Darstellung (Rückfall und ?2d)
    feedback.js         Ergebnis jeder eigenen Breitseite und Bereit-Töne
    hud.js              DOM-Anzeigen: Kompass, Schiffszustand, Steuerstand
    view.js             Kamera-Ansichten: hinter dem Schiff oder von oben
    options.js          Optionsfenster (Esc): Kamera, Grafikstufe, Ton, Vollbild, Tastenliste
    sound.js            Synthetische Geräusche per Web Audio
    style.css           Layout und HUD-Styles
    holz.css            Holz- und Pergamentlook für HUD, Hafen und Menüs, liegt über style.css
server/
  index.mjs             Mehrspieler-Server: HTTP + WebSocket, Hafen-Aktionen, Snapshots, Speichern
  world.mjs             Offene Welt: Schiffe kommen und gehen, Anlegen, Schutzzonen, Beute, Interessengebiete
  empire.mjs            Das Reich: Baustellen, Lieferungen der Spieler und Kriegsschiffe
  npc.mjs               NPC-Händler (Routen nach Gewinn, Flucht, Flagge streichen) und Piraten
  merchant.mjs          Handelsschiffe auf See: Kurs, Flucht, Abwehr (NPC-Händler und freie Kapitäne)
  autopilot.mjs         Steuermann auf dem Schiff eines Spielers: Kurs halten, Feinde melden
  lanes.mjs             Sichere Seewege: Welche Gefahren angeheuerte Kapitäne umfahren
  captains.mjs          Freie Kapitäne in der Welt: Angebot, Ausrüstung, Fahrt, Reparatur
  charters.mjs          Frachtaufträge der Spieler an freie Kapitäne, Buchung und Speichern
  crew.mjs              Mannschaft: Aktionen der Spieler, Geschäft der Kapitäne im Hafen
  troops.mjs            Armee: Aktionen in der Kaserne, Verluste, Landungen, Prisen buchen
  boarding.mjs          Truppen auf See: Entern, Landen, Abholen, Fahrt der Prisen
  nests.mjs             Piratennester auf kleinen Inseln und Kaps, Piratenfestung
  fleet.mjs             Schiffe der angestellten Kapitäne auf See: Handelsfahrt, Geleit, Kampf
  orders.mjs            Stadtaufträge mit Bonus und Postfahrten
  tradebook.mjs         Handelsbuch: Gerüchte kaufen, Aushang in Windrose
  workshops.mjs         Lässt alle Werkstätten laufen, prüft und speichert die Aktionen der Spieler
  accounts.mjs          Anmeldung prüfen, Spielerdaten in Supabase lesen und schreiben
  env.mjs               Liest die .env (Supabase-Schlüssel)
supabase/migrations/    Datenbank-Schema als SQL, der Reihe nach einspielen
docs/supabase.md        Anleitung: Supabase einrichten
.env.example            Vorlage für die .env
docs/konzept.md         Spielkonzept, Architektur, Datenmodell, Phasenplan
test/sim.test.js        Tests der Spiellogik in Node.js
test/server.test.js     Tests der offenen Welt: Anlegen, Schutzzonen, Beute, Interessengebiete, NPCs, WebSocket
test/economy.test.js    Tests der Inselwirtschaft: Verbrauch, Blockade, Bevölkerung, Grenzen
test/quality.test.js    Tests der Grafikstufen und der automatischen Auflösung
test/accounts.test.js   Tests für Anmeldung und Siege (ohne echtes Supabase)
test/fernzugriff.test.js Tests für Städte mit Verwalter: Handel, Kapitäne und Werkstatt aus der Ferne
test/port.test.js       Tests für Markt, Laderaum, Werft, Ausrüstung und Fahrten
test/net.test.js        Tests der Spieluhr: gleichmäßige Fahrt trotz unregelmäßiger Snapshots
test/pirates.test.js    Tests für Rümpfe und Piratenstufen
test/welt.test.js       Tests der Karte: Ausgleich der Seewege, freie Häfen, Landeplätze
test/reich.test.js      Tests für Baustellen, Lieferungen und Kriegsschiffe der Reiche
test/schiffbau.test.js  Tests für Neubau und Reparatur aus echtem Material
test/ships.test.js      Tests für Schiffsverlust, Versicherung und Werft
test/handelsbuch.test.js Tests für Handelsbuch, Gerüchte und Aushang
test/orders.test.js     Tests für Stadtaufträge, Postfahrten und Einführung
test/workshop.test.js   Tests für Warenliste, Rezepte, Werkstatt (Regeln, Speicher-Konto, Server) und Händlerrouten
test/ki.test.js         Tests für die Schiffs-KI: sichere Seewege, Ausweichen, Flucht, Festfahren
test/crew.test.js       Tests für Mannschaft, Handelskapitäne, Geleit und Umstieg
test/troops.test.js     Tests für Kaserne, Truppen, Entern, Prisen, Piratennester und Piratenfestung
test/spieler-sim.test.js Tests der Spieler-Simulation und des Servers ohne eigene Uhr
scripts/serve.mjs       Mini-Webserver für npm start (auch vom Server genutzt)
scripts/bots.mjs        KI-Kapitäne, die sich wie Spieler verbinden (npm run bots)
scripts/wirtschaft-sim.mjs  Was bringen Werkstätten? Simulation ohne Browser (npm run simulation)
scripts/spieler-sim.mjs KI-Spieler in der ganzen Spielwelt, vorgespult (npm run spieler)
scripts/ki/             KI-Spieler: spieler.mjs (Spielstile, Segeln, Handel), gilde.mjs, werkstatt.mjs, mannschaft.mjs, auswertung.mjs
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

- **Der Server entscheidet.** `server/world.mjs` rechnet die Simulation mit 60 Takten pro Sekunde. Browser schicken nur Kommandos (`{ type: 'input', cmd }`), der Server prüft sie streng (`sanitizeCommand`) und wendet sie an. Treffer, Schaden, Beute und Preise kann ein Browser nicht fälschen.
- **Interessengebiete.** Jeder Browser bekommt nur seine Umgebung: Schiffe bis 1600 Einheiten vollständig, bis 5800 nur als Position (für die Minikarte), alles weiter weg gar nicht. Ist niemand in der Nähe, kommen Snapshots 5-mal statt 10-mal pro Sekunde.
- **Flüssige Darstellung.** Zwischen zwei Snapshots rechnet der Browser die Bewegung mit derselben Simulation selbst weiter (ohne Schüsse). Der nächste Snapshot ersetzt das Ergebnis.
- **Eigene Sicht.** Renderer, HUD und Sound zeigen immer das Schiff `player` als eigenes. `toWorldView()` in `net.js` benennt die Schiffe im Snapshot entsprechend um.
- **Wirtschaft.** Lager und Bevölkerung der Inseln liegen im Speicher des Servers (`src/world/economy.js`), werden jede Minute fortgeschrieben und in der Datenbank (`world_state`) gesichert. Kauf und Verkauf rechnet der Server zum Preis aus dem Lager, die Datenbank bucht Gold und Ware in einer Transaktion.

**Bewusst noch nicht gebaut:** mehrere Server je Kartenzone, Speichern der Position auf See, Wracks, Gilden, Fähigkeiten des eigenen Kapitäns, Meisterzeit.

## Tests

```
npm test
```

Die Tests laufen ohne Browser und prüfen unter anderem, dass `src/sim/` keine Browser-APIs nutzt, dass der State reines JSON bleibt und dass die Simulation deterministisch ist.
