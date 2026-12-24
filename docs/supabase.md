# Login und Datenbank mit Supabase einrichten

Diese Anleitung verbindet das Spiel mit einer kostenlosen Supabase-Datenbank. Danach kannst du dich im Mehrspieler-Modus registrieren und anmelden. Dein Kapitän, dein Schiff, dein Inventar, dein Gold und deine Siege bleiben gespeichert.

Du brauchst dafür etwa 15 Minuten. Ohne diese Einrichtung läuft das Spiel weiter wie bisher im **Gastmodus**, es wird dann nur nichts gespeichert.

> **Wichtig zu den Schlüsseln:** Supabase gibt dir einen öffentlichen und einen geheimen Schlüssel. Beide gehören nur in die Datei `.env` auf deinem Rechner. Poste sie nirgends, auch nicht im Chat mit Claude, in Screenshots oder auf GitHub. Die `.env` ist so eingestellt, dass Git und GitHub Desktop sie ignorieren.

## Schritt 1: Konto anlegen

1. Öffne [supabase.com](https://supabase.com) und klicke auf **Start your project**.
2. Melde dich am einfachsten mit **Continue with GitHub** an (dein GitHub-Konto hast du ja schon).
3. Falls Supabase nach einer Organisation fragt: Name egal (z. B. dein Name), Plan **Free**.

## Schritt 2: Projekt anlegen

1. Klicke auf **New project**.
2. Fülle aus:
   - **Project name:** `tidewright`
   - **Database password:** Lass dir eins erzeugen (**Generate a password**) und speichere es in deinem Passwort-Manager. Das Spiel braucht es nicht, aber du willst es später vielleicht.
   - **Region:** **Central EU (Frankfurt)**, das ist am nächsten.
3. **Create new project** klicken und ein, zwei Minuten warten, bis das Projekt fertig ist.

Gut zu wissen: Kostenlose Projekte werden nach etwa einer Woche ohne Nutzung pausiert. Im Dashboard kannst du sie mit einem Klick wieder starten, die Daten bleiben erhalten.

## Schritt 3: Tabellen anlegen (Migration einspielen)

Die Tabellen für Spieler, Schiffe und Inventar stehen fertig im Repository, du musst sie nur einmal ausführen.

1. Öffne im Projektordner die Datei `supabase/migrations/20261220000000_spieler_schiffe_inventar.sql` (z. B. in VS Code oder dem Editor) und kopiere den **gesamten** Inhalt (`Strg+A`, `Strg+C`).
2. Im Supabase-Dashboard links auf **SQL Editor** klicken.
3. Mit **+** bzw. **New query** eine neue Abfrage öffnen, den Inhalt einfügen (`Strg+V`) und unten rechts auf **Run** klicken.
4. Unten sollte **Success. No rows returned** stehen. Ein paar Hinweise mit „NOTICE“ sind normal.

Zur Kontrolle: Links unter **Table Editor** gibt es jetzt die Tabellen `players`, `ships`, `items`, `ports`, `ship_types`, `item_types` und `event_log`.

Die Datei darf mehrfach laufen. Wenn du unsicher bist, ob es geklappt hat, führ sie einfach noch einmal aus.

## Schritt 4: Anmeldung per E-Mail einstellen

1. Links auf **Authentication** klicken, dann auf **Sign In / Providers** (je nach Version auch unter **Providers**).
2. **Email** muss eingeschaltet sein (ist es normalerweise schon).
3. **Für den Anfang empfohlen:** Schalte **Confirm email** aus und speichere. Dann ist man nach dem Registrieren sofort angemeldet.
   Warum: Der eingebaute E-Mail-Versand von Supabase ist nur zum Ausprobieren gedacht. Er schickt nur sehr wenige Mails pro Stunde und oft nur an Mitglieder deines Supabase-Teams. Für echte Mitspieler richten wir später einen eigenen Mail-Versand (SMTP) ein und schalten die Bestätigung wieder ein.
4. Unter **Authentication → URL Configuration**:
   - **Site URL:** `http://localhost:8080`
   - Bei **Redirect URLs** mit **Add URL** eintragen: `http://localhost:8080/**`

   Das braucht man erst, wenn **Confirm email** eingeschaltet ist, schadet aber nicht.

## Schritt 5: Schlüssel holen

1. Links unten auf das Zahnrad **Project Settings**, dann **API Keys**.
2. Dort findest du:
   - den **Publishable key**, er beginnt mit `sb_publishable_`. Der ist öffentlich, der Browser bekommt ihn.
   - unter **Secret keys** einen geheimen Schlüssel, er beginnt mit `sb_secret_`. Falls dort noch keiner ist, leg mit **Add new secret key** einen an. Zum Kopieren musst du ihn erst sichtbar machen (Auge-Symbol) oder auf das Kopieren-Symbol klicken.
3. Die **Project URL** (sieht aus wie `https://abcdefghijklmnop.supabase.co`) findest du oben im Dashboard über den Knopf **Connect** oder unter **Project Settings → Data API**.

Falls du irgendwo lange Schlüssel siehst, die mit `eyJ` beginnen: Das sind die alten Schlüssel (`anon` und `service_role`). Die funktionieren auch, nimm aber lieber die neuen.

## Schritt 6: Schlüssel in die `.env` eintragen

1. Im Projektordner liegt die Datei `.env.example`. Kopiere sie und nenne die Kopie genau **`.env`** (mit Punkt am Anfang, ohne `.example`, ohne `.txt`).
   - **Windows:** Am einfachsten in VS Code: Rechtsklick auf `.env.example` → Kopieren → Einfügen → Umbenennen in `.env`. Im Explorer versteckt Windows sonst gern die Dateiendung, und die Datei heißt dann heimlich `.env.txt`.
   - **Terminal (Mac/Linux oder Git Bash):** `cp .env.example .env`
2. Öffne die `.env` und trage die drei Werte direkt hinter das `=` ein, ohne Leerzeichen und ohne Anführungszeichen:
   ```
   SUPABASE_URL=https://abcdefghijklmnop.supabase.co
   SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
   SUPABASE_SECRET_KEY=sb_secret_...
   ```
3. Speichern. In GitHub Desktop darf die `.env` **nicht** unter „Changes“ auftauchen. Taucht sie doch auf, nichts committen und kurz Bescheid geben.

## Schritt 7: Starten und ausprobieren

1. Im Projektordner einmal `npm install` ausführen (holt das neue Paket `@supabase/supabase-js`).
2. Server starten:
   ```
   npm run server
   ```
   Im Terminal sollte jetzt stehen: **Supabase verbunden (…): Anmeldung und Speichern aktiv.**
3. **http://localhost:8080/online.html** öffnen. Im Startfenster gibt es jetzt **Anmelden** und **Registrieren**.
4. Auf **Registrieren** klicken, Kapitänsname, E-Mail und Passwort (mindestens 6 Zeichen) eingeben, **Konto anlegen**.
5. Du siehst deinen Kapitän mit 500 Gold, deiner Schaluppe *Möwe* und dem Inventar. Klick auf **Lossegeln**.
6. Nach einem Gefecht bekommst du Gold gutgeschrieben: 100 für einen Sieg gegen einen Mitspieler, 25 gegen die KI, 5 als Trost bei einer Niederlage.

Im Supabase-Dashboard unter **Table Editor → players** siehst du deinen Spieler mit Gold und Siegen, unter **event_log** jedes Gefecht.

## Wenn etwas nicht klappt

| Meldung im Terminal | Lösung |
| --- | --- |
| `Keine .env im Projektordner` | Die `.env` wird nicht gefunden. Liegt sie direkt im Projektordner (neben `package.json`) und heißt wirklich `.env`, nicht `.env.txt`? |
| `.env gefunden, aber … leer` | Die Werte sind nicht gespeichert (in VS Code zeigt ein weißer Punkt im Tab ungespeicherte Änderungen, dann `Strg+S`). Prüfen ohne die Schlüssel zu zeigen: `dir /a .env*` muss die `.env` größer als die `.env.example` zeigen. |
| `Supabase unvollständig eingerichtet, es fehlt: …` | Einer der drei Werte ist leer. |
| `… dort steht der öffentliche Schlüssel` | Publishable und Secret key sind vertauscht. |
| `Die Tabellen fehlen` | Schritt 3 nachholen. |
| `Der Hafen ist noch nicht eingerichtet` | Die zweite Migration einspielen, siehe „Neue Migration einspielen“. |
| `Der Schlüssel wird abgelehnt` | Secret key neu kopieren, auf Leerzeichen am Anfang oder Ende achten. |
| `Supabase nicht erreichbar` | Project URL prüfen. Ist das Projekt im Dashboard pausiert? |
| `Supabase konnte nicht geladen werden … npm install` | `npm install` ausführen. |

| Meldung im Spiel | Lösung |
| --- | --- |
| „Bitte bestätige zuerst den Link in der E-Mail“ | **Confirm email** in Schritt 4 ausschalten, oder den Link in der Mail anklicken. |
| „E-Mail oder Passwort stimmt nicht“ | Tippfehler, oder das Konto gibt es noch nicht: **Registrieren**. |
| „Die Datenbank antwortet gerade nicht“ | Terminal ansehen, dort steht der genaue Fehler. |

**Wenn der geheime Schlüssel doch einmal irgendwo gelandet ist** (Chat, Screenshot, GitHub): Unter **Project Settings → API Keys** einen neuen Secret key anlegen, den alten löschen und den neuen in die `.env` eintragen.

## Neue Migration einspielen: Hafen mit Markt

Für den Hafen (Markt, Werft, Ausrüstung) braucht die Datenbank eine zweite Migration. Das machst du **einmal**, genau wie in Schritt 3. Deine Spieler, Schiffe und dein Gold bleiben dabei erhalten.

1. In GitHub Desktop auf **Fetch origin** bzw. **Pull origin** klicken, damit du die neue Datei hast.
2. Öffne im Projektordner die Datei `supabase/migrations/20261221000000_hafen_markt.sql` und kopiere den **gesamten** Inhalt (`Strg+A`, `Strg+C`).
3. Im Supabase-Dashboard links auf **SQL Editor**, dann **+** bzw. **New query**.
4. Einfügen (`Strg+V`) und unten rechts auf **Run** klicken.
5. Unten sollte **Success. No rows returned** stehen. Hinweise mit „NOTICE“ sind normal.
6. Zur Kontrolle: Unter **Table Editor** gibt es jetzt zusätzlich die Tabelle `market`.
7. Den Spielserver neu starten (`Strg+C`, dann `npm run server`). Steht dort **„Achtung: Der Hafen ist noch nicht eingerichtet“**, hat Schritt 4 nicht geklappt: einfach noch einmal ausführen.

Danach genauso die Datei `supabase/migrations/20261221010000_mehr_munition.sql` ausführen: Sie vergrößert den Munitionsraum auf 400 Kugeln und füllt dein Schiff einmalig auf 200 Rund-, 60 Ketten- und 60 Kartätschenkugeln sowie 20 Proviant auf. Neue Spieler starten mit diesem Vorrat.

Die Dateien dürfen mehrfach laufen. **Wichtig:** Falls du irgendwann die erste Migration noch einmal ausführst, danach auch diese zweite noch einmal, sonst fehlen im Profil die neuen Angaben (Mannschaft, Laderaum).

## Migration 4 einspielen: offene Welt mit fünf Inseln

Für die offene Welt (fünf Häfen, Laderaum, Inselwirtschaft) braucht die Datenbank eine vierte Migration. Auch hier bleiben deine Spieler, Schiffe und dein Gold erhalten.

1. In GitHub Desktop auf **Fetch origin** bzw. **Pull origin** klicken, damit du die neue Datei hast.
2. Öffne im Projektordner die Datei `supabase/migrations/20261222000000_offene_welt.sql` und kopiere den **gesamten** Inhalt (`Strg+A`, `Strg+C`).
3. Im Supabase-Dashboard links auf **SQL Editor**, dann **+** bzw. **New query**.
4. Einfügen (`Strg+V`) und unten rechts auf **Run** klicken.
5. Unten sollte **Success. No rows returned** stehen. Hinweise mit „NOTICE“ sind normal.
6. Zur Kontrolle im **Table Editor**:
   - Tabelle `ports` hat jetzt fünf Zeilen (Port Royal, Eichenholm, Eisenfels, Zuckerbucht, Fischerhuk).
   - Es gibt die neue Tabelle `world_state`. Sie ist noch leer, der Spielserver schreibt beim ersten Speichern (spätestens nach einer Minute) eine Zeile `karibik` hinein.
7. Den Spielserver neu starten (`Strg+C`, dann `npm run server`).

Die Reihenfolge ist wichtig: Migration 1, 2, 3, dann 4. Falls du eine ältere Migration noch einmal ausführst, danach auch alle späteren noch einmal ausführen.

## Migration 5 einspielen: neue Waren und Werkstätten

Für die 24 Waren in drei Produktionsketten und die eigene Werkstatt braucht die Datenbank eine fünfte Migration. Spieler, Schiffe und Gold bleiben erhalten.

1. Neueste Dateien holen (**Fetch origin** bzw. **Pull origin**).
2. Inhalt von `supabase/migrations/20261223000000_werkstaetten.sql` komplett kopieren.
3. Im Supabase-Dashboard **SQL Editor** → **New query**, einfügen, **Run**.
4. Unten sollte **Success. No rows returned** stehen.
5. Kontrolle im **Table Editor**: `item_types` hat jetzt 24 Zeilen, und es gibt die neue Tabelle `workshops` (noch leer).
6. Den Spielserver neu starten.

Ohne diese Migration läuft das Spiel weiter, aber angemeldete Spieler können die neuen Waren nicht kaufen und keine Werkstatt bauen (Meldung „Der Hafen ist noch nicht eingerichtet“).

## Migration 6 einspielen: Schiffsverlust und neue Schiffe

Damit besiegte Schiffe wirklich verloren gehen und die Werft neue Schiffe verkauft, braucht die Datenbank eine sechste Migration. Spieler, Schiffe und Gold bleiben erhalten.

1. Neueste Dateien holen (**Fetch origin** bzw. **Pull origin**).
2. Inhalt von `supabase/migrations/20261224000000_schiffsverlust.sql` komplett kopieren.
3. Im Supabase-Dashboard **SQL Editor** → **New query**, einfügen, **Run**.
4. Unten sollte **Success. No rows returned** stehen.
5. Kontrolle im **Table Editor**: `ship_types` hat jetzt vier Zeilen (Fregatte, Schaluppe, Brigg, Schwere Fregatte).
6. Den Spielserver neu starten.

Ohne diese Migration läuft das Spiel weiter: Schiffe angemeldeter Spieler werden dann wie früher abgeschleppt, und die Werft zeigt keine neuen Schiffe. Gäste haben alles sofort.

## Migration 7 einspielen: Werkstätten mit Dauerproduktion

Damit angemeldete Spieler mehrere Werkstätten führen können, die auch ohne sie weiterlaufen, braucht die Datenbank eine siebte Migration. Spieler, Schiffe, Gold und vorhandene Werkstätten bleiben erhalten.

1. Neueste Dateien holen (**Fetch origin** bzw. **Pull origin**).
2. Inhalt von `supabase/migrations/20261225000000_dauerproduktion.sql` komplett kopieren.
3. Im Supabase-Dashboard **SQL Editor** → **New query**, einfügen, **Run**.
4. Unten sollte **Success. No rows returned** stehen.
5. Den Spielserver neu starten.

Wer schon eine Werkstatt hat, wählt beim nächsten Besuch einmal kostenlos ein Handwerk dafür. Ausbauten und Ware bleiben, laufende Aufträge gelten als fertig.

Ohne diese Migration läuft das Spiel weiter, nur die Werkstätten angemeldeter Spieler sind gesperrt (Meldung „Die Werkstätten brauchen die Datenbank-Migration 7“). Gäste haben alles sofort. Nach dem ersten Speichern mit der neuen Version kann der alte Server die Werkstätten nicht mehr lesen.

## Migration 8 einspielen: freie Kapitäne

Damit angemeldete Spieler in der Taverne freie Kapitäne anheuern können, braucht die Datenbank eine achte Migration. Spieler, Schiffe, Gold und Werkstätten bleiben erhalten.

1. Neueste Dateien holen (**Fetch origin** bzw. **Pull origin**).
2. Inhalt von `supabase/migrations/20261226000000_freie_kapitaene.sql` komplett kopieren.
3. Im Supabase-Dashboard **SQL Editor** → **New query**, einfügen, **Run**.
4. Unten sollte **Success. No rows returned** stehen.
5. Den Spielserver neu starten.

Ohne diese Migration läuft das Spiel weiter, nur die Taverne ist für angemeldete Spieler geschlossen (Meldung „Freie Kapitäne brauchen die Datenbank-Migration 8“). Gäste haben alles sofort.

Startet der Server neu, während ein Kapitän unterwegs ist, läuft er mit derselben Ladung noch einmal aus dem Starthafen aus.

## Migration 9 einspielen: Mannschaft

Damit angemeldete Spieler ihren Kapitänen Schiffe geben können, braucht die Datenbank eine neunte Migration. Spieler, Schiffe, Gold und Werkstätten bleiben erhalten.

1. Neueste Dateien holen (**Fetch origin** bzw. **Pull origin**).
2. Inhalt von `supabase/migrations/20261227000000_mannschaft.sql` komplett kopieren.
3. Im Supabase-Dashboard **SQL Editor** → **New query**, einfügen, **Run**.
4. Unten sollte **Success. No rows returned** stehen.
5. Den Spielserver neu starten.

Spiel sie am besten ein, bevor der neue Spielserver startet. Ohne sie läuft das Spiel weiter, und Verwalter und Steuermann arbeiten auch. Kapitäne bekommen aber kein Schiff, und die Fahrten für den ersten Platz zählen nur bei Spielern, die schon eine Werkstatt haben. Gäste haben alles sofort.

Startet der Server neu, während ein Handelskapitän unterwegs ist, läuft er mit derselben Ladung noch einmal aus dem letzten Hafen aus.

## Migration 11 einspielen: Städte aus der Ferne

Damit angemeldete Spieler in der Stadt ihres Verwalters aus der Ferne handeln können, braucht die Datenbank eine weitere Migration. Sie legt nur eine neue Funktion an, Spielstände bleiben unverändert. Voraussetzung sind die Migrationen 1 bis 9.

1. Neueste Dateien holen (**Fetch origin** bzw. **Pull origin**).
2. Inhalt von `supabase/migrations/20261229000000_fernzugriff.sql` komplett kopieren.
3. Im Supabase-Dashboard **SQL Editor** → **New query**, einfügen, **Run**.
4. Unten sollte **Success. No rows returned** stehen.
5. Den Spielserver neu starten.

Ohne sie läuft das Spiel weiter. Die Stadt lässt sich dann ansehen, beim Handeln dort kommt aber ein Hinweis auf diese Migration. Gäste haben alles sofort.

## Migration 12 einspielen: Schiffe aus echtem Material

Die Migration bucht eigenes Baumaterial und den Schiffskauf angemeldeter Spieler in einem Schritt, damit auch bei einem Absturz nichts verloren geht. Außerdem brauchen große Schiffe damit bei der Reparatur mehr Planken und Segeltuch. Spielstände bleiben unverändert. Voraussetzung sind die Migrationen 1 bis 9.

1. Neueste Dateien holen (**Fetch origin** bzw. **Pull origin**).
2. Inhalt von `supabase/migrations/20261230000000_schiffbau.sql` komplett kopieren.
3. Im Supabase-Dashboard **SQL Editor** → **New query**, einfügen, **Run**.
4. Unten sollte **Success. No rows returned** stehen.
5. Den Spielserver neu starten.

Ohne sie läuft das Spiel weiter. Eigenes Baumaterial bucht der Server dann in mehreren Schritten statt in einem ab, und Reparaturen verbrauchen so viel wie früher. Gäste haben alles sofort.

## Migration 13 einspielen: Armee

Die Migration bringt die neue Ware Waffen in die Datenbank und bucht geenterte Schiffe angemeldeter Spieler samt Ladung in einem Schritt. Kaserne und Truppen selbst brauchen keine neue Tabelle, sie liegen beim Spielstand der Werkstätten. Spielstände bleiben unverändert. Voraussetzung sind die Migrationen 1 bis 9 und 11.

1. Neueste Dateien holen (**Fetch origin** bzw. **Pull origin**).
2. Inhalt von `supabase/migrations/20261231000000_truppen.sql` komplett kopieren.
3. Im Supabase-Dashboard **SQL Editor** → **New query**, einfügen, **Run**.
4. Unten sollte **Success. No rows returned** stehen.
5. Den Spielserver neu starten.

Ohne sie laufen Kaserne, Landratten, Musketiere und Piratennester trotzdem. Waffen lassen sich dann aber nicht lagern, und eine hergerichtete Prise kommt nicht in die Flotte, die Werft kauft sie dann zum üblichen Preis ab. Gäste haben alles sofort.

## Migration 14 einspielen: zwei Reiche und Neustart der Welt

Die neue Karte hat elf statt fünf Häfen. Ohne die Migration kann niemand mit Konto in den sechs neuen Häfen anlegen, der Server warnt dann beim Start.

**Teil 1: Häfen anlegen** (löscht nichts)

1. Den Spielserver beenden (`Strg+C`).
2. Neueste Dateien holen (**Fetch origin** bzw. **Pull origin**).
3. Inhalt von `supabase/migrations/20270101000000_zwei_reiche.sql` komplett kopieren.
4. Im Supabase-Dashboard **SQL Editor** → **New query**, einfügen, **Run**.
5. Unten sollte **Success. No rows returned** stehen. Die Tabelle `ports` hat danach elf Zeilen.

**Teil 2: Alle Spielstände leeren** (lässt sich nicht rückgängig machen)

Die alten Spielstände passen nicht mehr zur neuen Karte: Werkstätten, Schiffe und Preise stammen aus der alten Welt. Für den vereinbarten Neustart löschst du sie. Die Anmeldungen (E-Mail und Passwort) bleiben, jeder beginnt beim nächsten Login mit 500 Gold und der Schaluppe *Möwe* in Port Royal. **Nach dem Ausführen sind Gold, Schiffe, Waren, Werkstätten und Mannschaft aller Spieler weg.**

1. Der Spielserver muss beendet sein. Sonst speichert er die alte Welt gleich wieder.
2. Im **SQL Editor** eine neue Abfrage öffnen, das hier einfügen und **Run** drücken. Supabase fragt bei löschenden Befehlen noch einmal nach.

   ```sql
   begin;
   delete from public.players;      -- löscht auch Schiffe, Waren, Werkstätten und laufende Aufträge
   delete from public.event_log;
   delete from public.world_state;  -- Lager und Einwohner der Inseln
   commit;
   ```

3. Den Spielserver wieder starten (`npm run server`). Die Welt beginnt mit frischen Lagern.

Überspringst du Teil 2, läuft das Spiel trotzdem: Alte Häfen behalten ihre Lager, neue starten frisch, und eure Schiffe liegen in denselben Häfen wie vorher, nur an anderer Stelle der Karte.

## Migration 15 einspielen: Schoner, Fleute und Korvette

Damit angemeldete Spieler die drei neuen Schiffe bauen oder als Prise behalten können, muss die Datenbank sie kennen. Alle Daten bleiben erhalten.

1. Neueste Dateien holen (**Fetch origin** bzw. **Pull origin**).
2. Inhalt von `supabase/migrations/20270102000000_schiffstypen.sql` komplett kopieren.
3. Im Supabase-Dashboard **SQL Editor** → **New query**, einfügen, **Run**.
4. Unten sollte **Success. No rows returned** stehen. Die Tabelle `ship_types` hat danach sieben Zeilen.
5. Den Spielserver neu starten.

Ohne diese Migration läuft alles weiter, auch das neue Fahrverhalten. Nur der Bau der drei neuen Schiffe wird dann mit „Diesen Schiffstyp gibt es nicht“ abgelehnt, ohne dass Gold oder Material verloren geht. Gäste haben alles sofort.

### So spielt sich die offene Welt

- **Zwei Reiche mit je fünf Häfen:** Die *Krone* im Nordwesten mit Port Royal (Hauptstadt: Kleidung, Waffen, Werkzeug), Kornfelde (Getreide, Tuch, Proviant), Eichenholm (Holz, Planken, Hanf, Rumpfteile), Eisenfels (Erz, Eisen, Kanonen) und Ankerwacht (Munition, Tauwerk, Segeltuch). Die *Freien Häfen* im Südosten mit Rabennest (Hauptstadt: Rum, Zigarren, Kleidung), Zuckerbucht (Zucker, Baumwolle, Getreide), Goldblatt (Tabak, Zigarren), Schmugglerbucht (Holz, Hanf, Rum, Zucker) und Fischerhuk (Fisch, Segeltuch, Tuch, etwas Eisen). Dazwischen liegt der neutrale Freihafen Windrose. Zwischen den Häfen eines Reichs segelt man im Mittel 6 Minuten, zum anderen Reich etwa 9.
- **Echte Lager:** Jede Insel hat Bestände, die sie selbst herstellt und verbraucht. Der Preis ergibt sich aus dem Bestand. Waren kommen nur an, wenn Schiffe sie hinbringen. Werden Händler auf einer Route abgefangen, steigt am Ziel der Preis. Nur Kugeln und Proviant füllt der Hafen bei vielen Spielern selbst nach, höchstens bis zum halben Normalbestand.
- **Bevölkerung:** Fisch und Getreide sind Grundbedarf, Zucker, Rum und Tabak Luxus. Satte Inseln wachsen, hungernde schrumpfen (mit Ober- und Untergrenze). Den Zustand zeigt das Hafenfenster.
- **Anlegen und Ablegen** passiert in der Welt: Segle in die Hafeneinfahrt (der kleine innere Ring), dann öffnet sich das Hafenfenster. **Auslaufen** setzt dich vor den Hafen.
- **Schutzzone:** Der große Ring um jeden Hafen. Dort kann niemand schießen und es gibt keine Zusammenstöße. Wer draußen geschossen hat, ist erst nach 20 Sekunden wieder geschützt.
- **Markt:** Handelswaren (Nahrung, Rohstoffe, Bauteile, Luxus) kommen in den **Laderaum** (60 Stück bei der Schaluppe, 160 bei der Brigg). Munition und Proviant kommen ins Hafenlager und von dort mit **Ausrüstung** an Bord. Das **Handelsbuch** zeigt die Preise, die du schon erfahren hast. Es wird zusammen mit den Werkstätten gespeichert und braucht keine eigene Migration.
- **NPC-Händler** fahren Waren nach Gewinn, auch Kugeln und Proviant, fliehen vor Gefahr in die Schutzzonen, werfen notfalls Ladung über Bord und streichen die Flagge. Kleine **Piraten** kreuzen an den Handelswegen, starke in den rot umrandeten Gewässern der Seekarte.
- **Beute:** Ein besiegtes Schiff hinterlässt Kisten mit einem Teil seiner Ladung (gestrichene Flagge mehr, versenkt weniger). Segle darüber, um sie einzusammeln. Für Piraten gibt es je nach Stufe 110 bis 820 Gold Kopfgeld.
- **Werft und Ausrüstung** gibt es in jedem Hafen. Neue Schiffe entstehen aus Rumpfteilen, Segeltuch, Tauwerk und Kanonen: Du bringst sie mit, oder die Werft kauft sie mit 15 % Aufschlag auf dem Markt. Auch für Reparaturen wird Fehlendes am Markt gekauft.
- **Niederlage:** Dein Schiff ist verloren, mit allem an Bord. War es versichert, bekommst du 60 % seines Werts. Ohne weiteres Schiff wartet in Port Royal kostenlos eine Schaluppe. Wer mitten im Gefecht das Spiel verlässt, lässt sein Schiff noch 30 Sekunden in der Welt.
- **Notversorgung:** Wer weniger als 50 Gold hat und nicht auslaufen kann, bekommt bei der Hafenbehörde kostenlos Rumpf und Takelage bis 25 %, Mindestbesatzung und Proviant für eine Fahrt.
- **Notration:** Ist im Hafen zu wenig Proviant da und hast du selbst nicht genug, kannst du mit einer Notration auslaufen. Sie kostet 12 Gold pro fehlendem Proviant (wer weniger hat, zahlt, was er hat), reicht nur für diese eine Ausfahrt und lässt sich weder einlagern noch verkaufen. Preis: `rationPrice` in `src/port/rules.js`.
- **Gäste** (ohne Konto) spielen genauso, nur wird nichts gespeichert.

Im **Table Editor** siehst du unter `event_log` jeden Kauf, jede Reparatur und jede Fahrt, und unter `world_state` den gespeicherten Zustand der Inseln.

## Migration 10 einspielen: Rückfahrt für freie Kapitäne

Damit freie Kapitäne für angemeldete Spieler auch hin und zurück fahren können, braucht die Datenbank eine zehnte Migration. Vorher müssen die Migrationen 8 und 9 gelaufen sein. Alle Daten bleiben erhalten.

1. Neueste Dateien holen (**Fetch origin** bzw. **Pull origin**).
2. Inhalt von `supabase/migrations/20261228000000_rueckfahrt.sql` komplett kopieren.
3. Im Supabase-Dashboard **SQL Editor** → **New query**, einfügen, **Run**.
4. Unten sollte **Success. No rows returned** stehen.
5. Den Spielserver neu starten.

Ohne diese Migration läuft alles weiter, in der Taverne fehlt angemeldeten Spielern nur die Auswahl „Hin und zurück“. Gäste haben alles sofort.

## Wie es technisch funktioniert

- Der **Browser** meldet sich direkt bei Supabase an (E-Mail und Passwort gehen nie über unseren Spielserver). Er bekommt dafür ein Zugangs-Token.
- Der Browser schickt das Token per WebSocket an den **Spielserver** (`{ type: 'auth', token }`). Der Server fragt Supabase, wem es gehört, und lädt oder erstellt den Spieler.
- **Nur der Server schreibt** in die Datenbank, mit dem geheimen Schlüssel. Für Browser sind alle Tabellen schreibgeschützt (Row Level Security), sie dürfen höchstens ihre eigenen Daten lesen. Gold oder Gegenstände kann man sich so nicht selbst geben.
- Alles, was mehrere Tabellen ändert (neuen Spieler mit Schiff und Inventar anlegen, Gefecht verbuchen), läuft in einer SQL-Funktion und damit als **eine Transaktion**: ganz oder gar nicht.
- Neue Datenbank-Änderungen kommen als weitere Dateien nach `supabase/migrations/`, mit Datum vorne im Namen. Sie werden der Reihe nach eingespielt, entweder im SQL Editor wie oben oder später mit der Supabase-CLI (`supabase db push`).

### Was gespeichert wird

| Tabelle | Inhalt |
| --- | --- |
| `players` | Kapitänsname, Gold, Heimathafen, Siege, Niederlagen, aktives Schiff |
| `ships` | Schiffe mit Typ, Name, Rumpf, Takelage, Mannschaft, Status (im Hafen, auf See, versenkt), Hafen und welcher Angestellte es führt |
| `market` | Reserve aus Migration 2 (die Preise macht jetzt der Spielserver aus `world_state`) |
| `world_state` | Inselwirtschaft als JSON: Lager und Bevölkerung aller Inseln (nur der Spielserver liest und schreibt) |
| `items` | Gegenstände mit Typ und Menge, jeweils genau an einem Ort: Hafenlager oder Schiff |
| `workshops` | Werkstätten eines Spielers als JSON: Handwerk, Ausbauten, Lager, Kasse und Regeln des Verwalters. Dazu die Mannschaft: Angestellte, Können, Kasse, Route und der Zustand ihrer Schiffe |
| `charters` | Laufende Aufträge an freie Kapitäne: Ziel, Ladung, Bezahlung und der Kapitän (Gold und Ware sind schon abgebucht) |
| `ports`, `ship_types`, `item_types` | Stammdaten: Häfen, Schiffstypen, Warentypen |
| `event_log` | Protokoll: neuer Spieler, Käufe, Verkäufe, Reparaturen, Ausfahrten, Siege, Niederlagen |

Neue Spieler starten in **Port Royal** mit 500 Gold, der Schaluppe *Möwe*, 140 Kugeln und 8 Proviant an Bord sowie Planken und Segeltuch im Hafenlager.

### Bewusst noch nicht gebaut

- Positionen auf See werden nicht gespeichert: Wer das Spiel verlässt, liegt wieder im Hafen, aus dem er ausgelaufen ist.
- Gilden und Kontore (Phase 5).
- Passwort vergessen, Login mit Google oder Discord, Kapitänsnamen ändern.
- Eigener Mail-Versand (SMTP) für die E-Mail-Bestätigung.
