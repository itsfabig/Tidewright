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
5. Du siehst deinen Kapitän mit 500 Gold, deiner Fregatte *Möwe* und dem Inventar. Klick auf **Lossegeln**.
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

### So spielt sich der Hafen

- Nach dem Anmelden führt **Zum Hafen** in den Hafen von Port Royal. Von dort aus läufst du mit **Auslaufen** ins Gefecht.
- **Markt:** Waren kaufen und verkaufen. Gekauftes liegt im Hafenlager. Wird eine Ware knapp, steigt ihr Preis, die Händler füllen ihre Bestände über einige Stunden wieder auf. Kaufen kostet 10 % über, Verkaufen bringt 10 % unter dem Marktpreis.
- **Werft:** Je 10 % Rumpf braucht es 1 Planke, je 10 % Takelage 1 Segeltuch, dazu 1 Gold Lohn pro Prozent. Material aus deinem Lager wird zuerst verbraucht, der Rest wird gekauft.
- **Ausrüstung:** Munition (400 Kugeln Platz) und Proviant (20) an Bord nehmen, Matrosen anheuern (1 Gold pro Kopf, höchstens 220).
- **Auslaufen** geht mit mindestens 10 % Rumpf und Takelage, 66 Mann und genug Proviant. Jede Ausfahrt isst 1 Proviant pro angefangene 50 Mann.
- **Munition:** Jede Kanone verschießt pro Breitseite eine Kugel, eine volle Breitseite also 8. Ist eine Sorte alle, laden die Kanonen automatisch die Sorte mit dem größten Vorrat nach. Im Hafen warnt das Spiel, wenn weniger als 120 Kugeln an Bord sind.
- **Nach dem Gefecht** bleiben Schaden, Verluste an Mannschaft und verschossene Munition am gespeicherten Schiff. Ein versenktes Starterschiff wird vorerst in den Hafen geschleppt (Wracks und Versicherung kommen später). Wer mitten im Gefecht geht, behält den Schaden bis dahin, es zählt aber nicht als Niederlage.
- **Belohnung:** 150 Gold für einen Sieg gegen einen Mitspieler, 60 gegen die KI, 10 bei einer Niederlage.
- **Notversorgung:** Wer weniger als 50 Gold hat und nicht auslaufen kann, bekommt bei der Hafenbehörde kostenlos Rumpf und Takelage bis 25 %, Mindestbesatzung und Proviant für eine Fahrt.
- Ohne Konto (Gastmodus) gibt es keinen Hafen, Gäste segeln wie bisher mit voller Munition.

Im **Table Editor** siehst du unter `market` die Bestände der Händler und unter `event_log` jeden Kauf, jede Reparatur und jede Ausfahrt.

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
| `ships` | Schiffe mit Typ, Name, Rumpf, Takelage, Mannschaft, Status (im Hafen, auf See, versenkt), Ort |
| `market` | Händler je Hafen und Ware: Bestand, Zielbestand, Preisfaktor |
| `items` | Gegenstände mit Typ und Menge, jeweils genau an einem Ort: Hafenlager oder Schiff |
| `ports`, `ship_types`, `item_types` | Stammdaten: Häfen, Schiffstypen, Warentypen |
| `event_log` | Protokoll: neuer Spieler, Käufe, Verkäufe, Reparaturen, Ausfahrten, Siege, Niederlagen |

Neue Spieler starten in **Port Royal** mit 500 Gold, der Fregatte *Möwe*, 320 Kugeln und 20 Proviant an Bord sowie Planken und Segeltuch im Hafenlager.

### Bewusst noch nicht gebaut

- Echter Verlust von Schiffen mit Wracks, Beute und Versicherung (Phase 4, kommt mit der offenen Seekarte). Bis dahin werden versenkte Schiffe abgeschleppt.
- Handel zwischen mehreren Häfen und Laderaum für Handelswaren (kommt mit der Seekarte).
- Passwort vergessen, Login mit Google oder Discord, Kapitänsnamen ändern.
- Eigener Mail-Versand (SMTP) für die E-Mail-Bestätigung.
