import type { GuideTranslation } from './AppGuide.types';

export const GUIDE_DE: GuideTranslation = {
  around: {
    title: 'Zurechtfinden',
    intro: 'Der Rahmen, den alle Bildschirme teilen.',
    items: {
      Sidebar: {
        name: 'Seitenleiste',
        text: 'Die Spalte links zeigt deine Arbeitsbereiche, ihre Chats, den Aufgabenbaum und die festen Ziele am unteren Rand. Das Bedienelement oben klappt sie zu einer Leiste aus Symbolen zusammen; dieselben Zeilen bleiben in derselben Reihenfolge, ihre Namen stehen in einem Tooltip.',
      },
      'New chat': {
        name: 'Neuer Chat',
        text: 'Startet eine leere Unterhaltung im aktuellen Arbeitsbereich. Sie erscheint in der Liste unter diesem Arbeitsbereich, sobald sie eine Nachricht hat, und ihr Titel stammt aus deiner Frage.',
      },
      'Search chats': {
        name: 'Chats durchsuchen',
        text: 'Das Lupensymbol neben Arbeitsbereiche öffnet ein Feld, das die Chat-Liste beim Tippen nach Titel filtert. Das × schließt das Feld und bringt die Liste zurück; Escape tut dasselbe.',
      },
      'Workspace name': {
        name: 'Name des Arbeitsbereichs',
        text: 'Klicke auf einen Arbeitsbereich, um seine Chats ein- oder auszuklappen. Das ⋯ daneben benennt den Arbeitsbereich um, startet dort einen Chat, öffnet seine Projekteinstellungen, teilt seine Chats als Markdown, verbindet ein Git-Remote, archiviert ihn, legt eine Farbe fest oder entfernt ihn aus der Seitenleiste. Entfernen löscht nie den Ordner oder seine Dateien.',
      },
      'Chat rows': {
        name: 'Chat-Zeilen',
        text: 'Klicke auf eine Zeile, um die Unterhaltung zu öffnen. Rechtsklick oder das ⋯ öffnet Umbenennen, Anheften, Archivieren oder Löschen. Eine fokussierte Zeile reagiert auch auf die Entf-Taste mit derselben Bestätigung. Archivierte Chats bleiben über Archivierte Chats anzeigen auffindbar und lassen sich im selben Menü wiederherstellen.',
      },
      'Task tree': {
        name: 'Aufgabenbaum',
        text: 'Unter Arbeitsbereiche, Aufgabenboard und jede geplante Aufgabe. Der Stift öffnet eine Aufgabe zum Bearbeiten, der Papierkorb löscht sie, und eine Uhr neben einem Namen bedeutet, dass die Aufgabe ausgeschaltet ist. Ein Punkt bedeutet, dass sie Aufmerksamkeit braucht.',
      },
      'Fixed destinations': {
        name: 'Feste Ziele',
        text: 'Monitor, Modelle, Workbench, Verlauf, Einstellungen, das aktuelle Profil und Beenden sitzen am unteren Rand der Seitenleiste und bleiben dort, während die Chats darüber scrollen. Jedes öffnet seinen Bildschirm oder, bei Workbench, das Dock rechts; Verlauf öffnet die Hinweise, die schon verschwunden sind. Skills, Profile und diese Anleitung sind Bereiche in den Einstellungen.',
      },
      'Model chip': {
        name: 'Modell-Chip',
        text: 'Die letzte Zeile zeigt den Zustand der Engine: Punkt und Zeile sagen, ob das Modell bereit, lädt, beschäftigt oder nicht geladen ist, welche Version und Grafikkarte es nutzt und welcher Chat anderswo arbeitet. Die Modellauswahl im Nachrichtenfeld nennt das aktive Modell; klicke hier, um Modelle zu öffnen. Die Auswurftaste neben der Zeile, Modell entladen, entlädt das geladene Modell aus dem Speicher.',
      },
      'Command palette': {
        name: 'Befehlspalette',
        text: 'Strg+K (Cmd+K auf einem Mac) öffnet ein Feld über deinen Chats, Bildschirmen und Aktionen. Beginne eine Zeile mit >, um nur Befehle zu suchen, # für Unterhaltungen oder @ für Arbeitsbereiche. Enter führt die markierte Zeile aus.',
      },
      History: {
        name: 'Verlauf',
        text: 'Hinweise erscheinen einzeln über der Unterhaltung und verdecken sie oder das Eingabefeld nie. Wenn ein Hinweis verschwindet, öffnet die Zeile Verlauf unten in der Seitenleiste die Liste, damit du ihn noch einmal lesen kannst. Die Zeile erscheint, sobald es einen Hinweis zum Aufbewahren gibt, und die Zahl daneben zeigt, wie viele gespeichert sind. Verlauf löschen entfernt die gespeicherten Hinweise und schließt den Dialog.',
      },
      'Focus mode': {
        name: 'Fokusmodus',
        text: 'Strg+Umschalt+F (Cmd+Umschalt+F) blendet Seitenleiste, Leisten und Messwerte aus, sodass nur die Unterhaltung und das Nachrichtenfeld bleiben. Escape oder die Schaltfläche in der Ecke holt den Rest zurück.',
      },
      'Keyboard shortcuts': {
        name: 'Tastenkürzel',
        text: 'Strg+/ (Cmd+/) listet alle Tastenbelegungen auf. Dieselbe Liste lässt sich in den Einstellungen unter Tastenkürzel bearbeiten, sodass eine Kombination, die mit einer anderen App kollidiert, geändert werden kann.',
      },
      'Tour with Nono': {
        name: 'Tour mit Nono',
        text: 'Spielt die Tour beim ersten Start erneut ab. Nono zeigt jeden Bereich der App, und du kannst sie jederzeit überspringen. Sie öffnet sich auch über Einstellungen → App-Anleitung.',
      },
    },
  },
  chat: {
    title: 'Chat',
    intro: 'Die Unterhaltung, das Feld zum Schreiben und was die Antwort enthalten kann.',
    items: {
      'Message box': {
        name: 'Nachrichtenfeld',
        text: 'Tippe deine Nachricht; Enter sendet sie, Umschalt+Enter beginnt eine neue Zeile. Was Enter tut, während noch eine Antwort geschrieben wird, wählst du in den Einstellungen unter Während eine Antwort geschrieben wird.',
      },
      '+ (Add or open)': {
        name: '+ (Hinzufügen oder öffnen)',
        text: 'Ein Menü für alles, was du neben eine Nachricht legen kannst: Dateien oder Fotos, einen Ordner als Projekt, in dem gearbeitet wird, eine Datei zur Vorschau und die Liste der Slash-Befehle. Anhänge erscheinen als Chips über dem Feld und werden mit deiner nächsten Nachricht gesendet; das × an einem Chip entfernt ihn.',
      },
      Microphone: {
        name: 'Mikrofon',
        text: 'Diktiert in das Nachrichtenfeld (Strg+Umschalt+D). Es stoppt, wenn du aufhörst zu sprechen oder erneut drückst; der Text landet an der Stelle des Cursors.',
      },
      Mode: {
        name: 'Modus',
        text: 'Bauen führt die Werkzeuge aus, die der Assistent braucht. Planen verlangt zuerst einen schriftlichen Plan, den du genehmigst, bevor etwas läuft. Mission gibt vollen Zugriff ohne Nachfrage, und die Nachricht startet ein Ziel, das weiterarbeitet, bis es erreicht ist. Berechtigungen umgehen führt verbundene Werkzeuge aus, ohne bei jedem Schritt zu fragen — nutze es, wenn du der Aufgabe vertraust und sie unbeaufsichtigt zu Ende laufen soll.',
      },
      'Coding agent runtime': {
        name: 'Laufzeit des Coding-Agenten',
        text: 'Neue Chats nutzen Nostromas eigenen Coding-Loop. Der Installer enthält die optionale DeepSeek-Harness nicht; um sie zu nutzen, baue den Installer mit dem Harness-Overlay (oder installiere die Komponente separat), setze NOSTROMA_AGENT=harness und starte Nostroma neu. Ohne diese Variable (oder mit NOSTROMA_AGENT=own) und nach einem Neustart nutzen neue Chats wieder den eigenen Loop. Bestehende Chats behalten die für sie gespeicherte Laufzeit.',
      },
      Skills: {
        name: 'Skills',
        text: 'Welche Skills für die automatische Nutzung eingeschaltet sind. Die Zahl neben dem Namen zeigt, wie viele an sind; beim Öffnen erscheint jeder Skill mit eigenem Schalter, sodass du einen Skill für einen Arbeitsabschnitt ausschalten kannst, ohne den Chat zu verlassen.',
      },
      'Reasoning effort': {
        name: 'Denkaufwand',
        text: 'Wie lange das Modell vor der Antwort nachdenken darf und wie viel Budget dieses Nachdenken hat. Aus antwortet sofort; höhere Stufen passen zu schwierigem Code und langen Plänen. Bei einem API-Modell gilt stattdessen der Standard des Anbieters.',
      },
      'Model picker': {
        name: 'Modellauswahl',
        text: 'Zeigt, wer antwortet: ein lokales Modell (Lokal) oder ein API-Modell. Hier wird das aktive Modell genannt; der Chip in der Seitenleiste zeigt nur Engine-Zustand und Version. Beim Öffnen erscheinen die Modelle, die jetzt antworten können, ein Weg zu Modelle für die übrigen und, solange ein lokales Modell geladen ist, Modell entladen, um seinen Speicher zu leeren, ohne die Datei zu löschen. Ein Wechsel mitten im Chat ändert, wer die nächste Nachricht beantwortet; frühere Antworten bleiben, wie sie waren. Jede Antwort des Assistenten zeigt oben das Modell, das sie geschrieben hat.',
      },
      'Model summary': {
        name: 'Modellübersicht',
        text: 'Das Feld oben in einem leeren Chat zeigt den Zustand der Engine, die Engine, die das Modell bedient, und sein Kontextfenster; die Modellauswahl im Nachrichtenfeld nennt und wechselt das aktive Modell. Ohne geladenes Modell bietet es „Modell auswählen“ an, das die Seite Modelle öffnet.',
      },
      'Nono': {
        name: 'Nono',
        text: 'Der Assistent neben dem Eingabefeld: Seine Augen folgen dem, was der Chat gerade tut, er dreht sich, während eine Antwort eintrifft, und nickt grün, wenn die Antwort endet. Klicke ihn für den nächsten Tipp an; ziehe ihn, um ihn zu verschieben; klicke mit der rechten Maustaste, um ihn zu verstecken. Halo und Glühbirne zeigen, dass er etwas zu sagen hat. Jeder Tipp lässt sich mit Rückgängig ausblenden, und seine Einstellungen sind unter Darstellung → Lesen & Fokus → Nono-Einstellungen.',
      },
      'End-of-turn summary': {
        name: 'Zusammenfassung am Antwortende',
        text: 'Wenn eine Antwort endet, fasst eine kleine Karte am Ende der Antwort zusammen, was sie getan hat: die Aktionen, die berührten Dateien, jede Projektprüfung als bestanden oder fehlgeschlagen und die Helfer, die sie gestartet hat, mit dem Ende jedes Helfers. Sie bleibt mit der Antwort im Chat; die Dateikarten und Prüfkarten öffnen weiterhin ihre Details.',
      },
      'While you were away': {
        name: 'Während du weg warst',
        text: 'Wenn du in einen Chat zurückkehrst, nachdem sein Fenster ausgeblendet war, sagt Nono in einer Zeile, was die inzwischen fertige Antwort hinterlassen hat: geänderte Dateien, bestandene oder fehlgeschlagene Projektprüfungen, fehlgeschlagene Schritte und fertig gewordene Helfer. Die Worte der Antwort fasst es nicht zusammen. Auch Chats, die außer Sicht fertig wurden, werden gezählt.',
      },
      'Send and Stop': {
        name: 'Senden und Stoppen',
        text: 'Senden zeigt nur sein Symbol; sein Name steht in einem Tooltip. Es sendet die Nachricht und ihre Anhänge. Während eine Antwort geschrieben wird, ist dieselbe Schaltfläche Stopp: Sie beendet die Antwort an der aktuellen Stelle und behält, was angekommen ist. In einem schmalen Fenster zeigt Stopp ebenfalls nur sein Symbol.',
      },
      'Slash commands': {
        name: 'Slash-Befehle',
        text: 'Wenn du / in das Nachrichtenfeld tippst, öffnen sich die Befehle, die die App versteht, etwa /compact zum Zusammenfassen einer alten Unterhaltung und /time-skip, um eine Änderung an einer Kopie zu testen. Die Liste filtert beim Tippen; Enter führt den markierten Befehl aus.',
      },
      'Message actions': {
        name: 'Nachrichtenaktionen',
        text: 'Fahre über eine Nachricht, um ihre Aktionen zu sehen. Kopieren nimmt den ganzen Text. Erneut fragen führt die letzte Antwort erneut aus und ersetzt sie. Fortsetzen verlangt eine weitere Runde aus der neuesten Antwort. Zitieren trägt eine Nachricht in deinen nächsten Prompt. Von hier abzweigen kopiert die Unterhaltung bis zu diesem Punkt in einen neuen Chat und lässt das Original unberührt. Bei deiner eigenen Nachricht setzen Bearbeiten und erneut fragen den Text zurück ins Feld und senden ihn erneut.',
      },
      'Tool cards': {
        name: 'Tool-Karten',
        text: 'Jeder Aufruf des Assistenten erscheint im Verlauf mit dem, was ausgeführt wurde, und dem, was zurückkam. Im manuellen Modus wartet ein Aufruf, der etwas ändert, auf Genehmigen oder Ablehnen; die Karte zeigt das Ergebnis dann an derselben Stelle, sodass die Unterhaltung in der richtigen Reihenfolge bleibt.',
      },
      'Plan cards': {
        name: 'Plankarten',
        text: 'Eine Antwort, die einen Plan vorgeschlagen hat, zeigt ihn als Karte: die Schritte, was jeder berührt, und eine Schaltfläche zum Starten. Beim Start werden die Schritte nacheinander an dieselbe Unterhaltung übergeben.',
      },
      'Chat tabs': {
        name: 'Chat-Tabs',
        text: 'Geöffnete Chats bleiben als Tabs oben. Das ⋯ listet alle offenen Tabs, und das × an einem Tab schließt den Tab, nicht den Chat: Die Unterhaltung bleibt in der Seitenleiste.',
      },
      'Workbench toggle': {
        name: 'Workbench-Schalter',
        text: 'Öffnet das Dock rechts. Das Abzeichen daran zählt Fehler, auf die die Seite im Dock gestoßen ist, sodass eine kaputte Vorschau sichtbar ist, ohne dass du sie beobachten musst.',
      },
      'Theme switch': {
        name: 'Design-Schalter',
        text: 'Wechselt für das ganze Fenster zwischen hell und dunkel. Die vollständige Auswahl der Designs, darunter Matrix, Solarized und E-Ink, findest du in den Einstellungen unter Darstellung.',
      },
      'Chat options': {
        name: 'Chat-Optionen',
        text: 'Das ⋯ rechts in der Leiste öffnet Antwort-Einstellungen, dieselbe Ablage für Sampling wie Temperatur und Verwandte des Modells, und Sitzungsprotokoll herunterladen, das die ganze Unterhaltung als Textdatei speichert.',
      },
      'Learn a skill': {
        name: 'Eine Fähigkeit lernen',
        text: 'Verwandle diese Unterhaltung in eine gespeicherte Fähigkeit',
      },
      'Restore files': {
        name: 'Dateien wiederherstellen',
        text: 'Stelle eine Datei wieder her, die der Assistent geändert hat, oder öffne bei einer Runde Änderungen ansehen, um jeden Block ihres Diffs zu behalten oder abzulehnen',
      },
      'Not copied for undo': {
        name: 'Nicht für Rückgängig kopiert',
        text: 'Eine Kopie für Rückgängig kann bis zu 64 MB belegen. Eine einzelne Datei über 8 MB wird in der Kopie aufgeführt, aber nicht kopiert, sodass diese Datei nicht rückgängig gemacht werden kann.',
      },
      'Some files were not saved.': {
        name: 'Einige Dateien wurden nicht gespeichert.',
        text: 'Ein Wiederherstellungspunkt kann eine Datei aufführen, die er nicht gespeichert hat. Der Dialog nennt die Dateien, die nicht zurückgelegt werden können; die anderen Dateien werden trotzdem zurückgelegt. Der Punkt wird als unvollständig markiert.',
      },
      'Jump to latest': {
        name: 'Zum Neuesten springen',
        text: 'Wenn du durch eine lange Antwort nach oben scrollst, erscheint unten eine kleine Schaltfläche; sie bringt dich zur neuesten Nachricht zurück. Sie zeigt auch an, wenn eine Antwort fertig wurde, während du weiter oben gelesen hast.',
      },
      'Readings under the box': {
        name: 'Messwerte unter dem Feld',
        text: 'Ein Chip, der für Details geöffnet wird: wie voll das Kontextfenster ist, was dieser Chat hinein und hinaus verbraucht hat und wohin die Zeit ging — Denken, Schreiben und Werkzeuge. Wenn das Fenster fast voll ist, bietet er Unterhaltung komprimieren an. Er erscheint nach der ersten Antwort, wenn es etwas zu messen gibt.',
      },
      Subagents: {
        name: 'Subagenten',
        text: 'Die Schaltfläche neben den Messwerten listet die Helfer, die diese Unterhaltung gestartet hat, und ihren jeweiligen Zustand. Beim Öffnen erscheint eine Zeile pro Helfer; ein fehlgeschlagener öffnet die Details, die der Host aufgezeichnet hat.',
      },
      'Helper work in the chat': {
        name: 'Helferarbeit im Chat',
        text: 'Jeder Helfer, der in dieser Unterhaltung gestartet wurde, erscheint als eigene Zeile unter der Antwort, die ihn gestartet hat. Die geschlossene Zeile zeigt Name, Zustand, aktuelle Tätigkeit und Messwerte; geöffnet zeigt sie die Aufgabe, was er getan hat, seinen Zweig und wie er endete. Die Schaltfläche Subagenten neben den Messwerten listet weiterhin alle an einem Ort auf.',
      },
      'Mission bar at the top': {
        name: 'Missionsleiste oben',
        text: 'Solange ein Ziel oder ein Plan läuft, bleibt eine schmale Leiste oben im Chat, über den Nachrichten und außerhalb des Scrollbereichs: das Ziel und sein Zustand, der Plan und sein Fortschritt und der Schritt, an dem gearbeitet wird. Drücke die Planzeile, um den Plan zu öffnen. Die Zielsteuerung (Pausieren, Fortsetzen, Bearbeiten und Entfernen) wechselt währenddessen dorthin; ist das Ziel abgeschlossen, kehrt seine Leiste über das Eingabefeld zurück.',
      },
      'Project actions': {
        name: 'Projektaktionen',
        text: 'Die Schaltfläche neben den Messwerten öffnet die Aktionen für das Projekt, in dem dieser Chat ist. Allgemeine Prüfung fordert den Assistenten auf, das Projekt zu prüfen, seine Tests, Typprüfungen, den Linter und den Build auszuführen, echte Fehler zu beheben und zu berichten, was er gefunden und geändert hat; er erstellt keinen Commit und pusht nicht. Änderungen speichern listet die ausstehenden Dateien auf, zeigt ihre Änderungen und speichert die ausgewählten in einem Commit mit deiner Nachricht. Änderungen pushen sendet die gespeicherten Commits des aktuellen Branches nach deiner Bestätigung an Origin. Nichts läuft, bis du die jeweilige Schaltfläche drückst.',
      },
      Vitals: {
        name: 'Systemwerte',
        text: 'Drei Prozentwerte für diesen Computer — Prozessorlast, Grafikkartennutzung und Arbeitsspeicher. Während ein Modell läuft, stammen sie von der Engine; wenn keines geladen ist, kommen Prozessor- und Speicherwerte aus der eigenen Messung des Hosts und der Grafikkartenwert vom Treiber, wenn er antwortet. Ein Wert, den der Treiber nicht liefert, zeigt einen Strich, keine Null. Das Caret klappt die Zeile auf ein Wort zusammen.',
      },
    },
  },
  workbench: {
    title: 'Workbench',
    intro: 'Das Dock rechts, mit seinen Werkzeugen auf einer Leiste, geöffnet über die Seitenleiste oder den Schalter im Chat.',
    items: {
      Live: {
        name: 'Live',
        text: 'Die Seite oder Website, die die Unterhaltung baut, aus dem Projektordner ausgeliefert. Neu laden zeichnet sie neu, und Projekt folgen hält sie an der Datei, die du gerade bearbeitest.',
      },
      Run: {
        name: 'Ausführung',
        text: 'Das Sampling, mit dem das Modell antwortet: Temperatur, Top-p und maximale Ausgabetokens. Speichern schreibt sie in die Engine, und die nächste Anfrage nutzt sie; Zurücksetzen stellt die empfohlenen Werte wieder her.',
      },
      'Start dev server': {
        name: 'Entwicklungsserver starten',
        text: 'Die Schaltfläche Entwicklungsserver starten erscheint, wenn die package.json des Projekts ein Skript dev hat, und beim Öffnen der Workbench startet der Server von selbst. Er führt dieses Skript aus, zeigt seine Ausgabe unter der Vorschau, wartet, bis die lokale Adresse antwortet, und richtet die Vorschau auf diese Adresse. Entwicklungsserver stoppen beendet ihn; ein Projektwechsel oder das Schließen der Workbench beendet ihn ebenfalls.',
      },
      'Project bar': {
        name: 'Projektleiste',
        text: 'Die Zeile über der Vorschau: lädt die Seite neu, zeigt oder verbirgt ihren Code, exportiert das ganze Projekt als ZIP-Datei und veröffentlicht das Projekt auf GitHub. Veröffentlichen legt das Repository an und lädt den Ordner hoch.',
      },
      'Preview size': {
        name: 'Vorschaugröße',
        text: 'Desktop, Tablet oder Telefon. Die Seite wird mit der Breite dieses Geräts gesetzt und verkleinert, damit sie in das Dock passt, sodass die ganze Seite sichtbar ist.',
      },
      Terminal: {
        name: 'Terminal',
        text: 'Eine Shell, die im Projektordner startet. Befehle laufen dort im Arbeitsbereich, nicht im Ordner der App, sodass Build-Ausgaben und Protokolle beim Projekt bleiben.',
      },
      Browser: {
        name: 'Browser',
        text: 'Ein Browser im Fenster: Adresse eingeben, vor- und zurückgehen und die Seite außerhalb öffnen, wenn sie einen vollständigen Browser braucht. Nützlich, um eine lokale Vorschau unter der Adresse zu prüfen, die das Projekt ausgibt.',
      },
      Files: {
        name: 'Dateien',
        text: 'Der Arbeitsbereich als Baum. Klicke auf eine Datei, um sie neben dem Chat in der Vorschau zu sehen, Dateien aktualisieren liest den Ordner erneut, und Ordner hinzufügen oder Von GitHub hinzufügen bringt ein weiteres Projekt herein. Der Baum markiert auch Dateien, die der Assistent geändert hat.',
      },
      'Resize and close': {
        name: 'Größe ändern und schließen',
        text: 'Ziehe die linke Kante des Docks, um es breiter zu machen; die Breite wird gemerkt. Das Schließen oben legt es weg, und derselbe Schalter im Chat holt es zurück.',
      },
    },
  },
  models: {
    title: 'Modelle',
    intro: 'Was antworten kann und wie es hierher kommt.',
    items: {
      'Otros modelos GGUF': {
        name: "Andere GGUF-Modelle",
        text: "Die Schaltfläche Otros modelos GGUF in Modelle öffnet weitere GGUF-Modelle, die mit ihrer eigenen optionalen Engine laufen. Ohne Vision-Projektor nutzen sie nur Text; wähle vor dem Herunterladen „Vision projector (optional)“ oder lege eine mmproj-Datei neben ein lokales Modell, damit das Modell Bilder im Chat und über die API lesen kann. Strukturierte Ausgabe wird nie angeboten. Fehlt eine passende Engine, zeigt der Bereich „Not available on this computer yet“ und bietet weder Herunterladen noch Laden an. Suche oder füge ein Repository ein, um Lizenz und Dateien zu sehen, oder wähle „Use a local GGUF file…“, um vorhandene Dateien hinzuzufügen. Mit „not verified for text chat“ markierte Dateien werden nicht empfohlen. Jedes installierte Modell hat Laden oder Entladen, Einstellungen und Entfernen; in den Einstellungen stehen Kontext, CPU oder GPU und „Engine version“ mit „Newest (automatic)“, der aufbewahrten vorherigen Version und einer vom Modell festgehaltenen Version. Auswählen oder Laden aktualisiert nie die Engine. Scheitert das Laden an einer neueren Engine-Version, wird die Version genannt; um ohne Download zurückzugehen, wähle die vorherige Version oder drücke „Use newest (clear pin)“, wenn die festgehaltene Version für das gewählte Backend fehlt. Ein geladenes generisches Modell erscheint im Monitor nur mit seinen echten Werten; fehlende Werte zeigen „—“; Bilder werden im Chat nur angeboten, wenn sein Vision-Projektor geladen ist. Oben zeigt Recommended GGUF-Modelle, die Nostroma ausgewählt und geprüft hat, jeweils mit einer Schaltfläche Herunterladen; die Suche auf Hugging Face bleibt darunter. Die Notiz jedes Modells folgt der Sprache der Oberfläche. Über der Liste filtert der Selektor Tag (Alle Tags oder ein Tag des Modells: chat, code, small, vision, reasoning) die Liste, und der Selektor Reihenfolge (Empfohlen, Zuerst die, die auf diesen PC passen, Kleinste zuerst) sortiert sie. Wenn der Hardware-Bericht bekannt ist, sagt jede Zeile außerdem Passt in den Speicher oder Braucht mehr Speicher.",
      },
      'Model family': {
        name: 'Modellfamilie',
        text: 'Der Titel oben in Modelle öffnet die Liste der Modellfamilien. Wenn du eine auswählst, zeigt die Tabelle ihre Versionen. Ein Modell aus dem Update-Feed steht nach den eingebauten Familien; kann der installierte Motor es nicht ausführen, listet das Menü es mit dem schlichten Grund auf und bietet es nicht an.',
      },
      'Model search': {
        name: 'Modelle suchen',
        text: 'Das Suchfeld über der Versionstabelle durchsucht alle Modelle und Versionen nach Name, Familie, Größe oder genauer Modell-ID. Die Listen filtern nach Größe, Familie und Status (heruntergeladen, passt auf diesen PC oder läuft möglicherweise langsamer) und sortieren nach Katalogreihenfolge, Downloadgröße oder Name. Wähle ein Ergebnis, um das Modell und die Version in der Tabelle zu öffnen; Filter zurücksetzen bringt die einfache Liste zurück. Der Modellkatalog enthält keine Erstellungsdaten, daher gibt es keinen Datumsfilter.',
      },
      'Version table': {
        name: 'Versionstabelle',
        text: 'Die Versionen der gewählten Modellfamilie stehen in einer Tabelle mit vier Spalten: Version, Größe, Speicher und Passend. Größe ist der Download; Speicher ist der RAM und Grafikspeicher, den die Version braucht; Passend sagt Passt oder kann langsamer laufen, mit der Angabe, wie viel von der SSD gelesen wird. Empfohlene und heruntergeladene Versionen stehen oben, Weitere Versionen öffnet den Rest, und die gewählte Zeile ist markiert. Unter dem Versionsnamen zeigt jede Zeile das Basismodell und seine genaue Modell-ID. Eigene GGUF-Datei verwenden… unter der Tabelle wählt stattdessen eine lokale Datei. Fahre mit dem Zeiger über eine Version oder fokussiere sie mit der Tastatur, um einen Tooltip zu sehen, der sagt, wofür sie gut ist und was ihre Vor- und Nachteile sind.',
      },
      'Conversation context': {
        name: 'Gesprächskontext',
        text: 'Das Menü Gesprächskontext unter der Versionstabelle legt fest, wie viel Text das Modell auf einmal sehen kann. Die meisten Familien bieten 8K bis 512K und öffnen mit 128K. Ein Modell mit eigenem Kontextlimit bietet nur diese Größe: Nostra1-Tiny bietet 4K.',
      },
      Load: {
        name: 'Laden',
        text: 'Liest das Modell in die Grafikkarte und macht es zu dem, das antwortet. Laden ersetzt das bisher Geladene; die App fragt zuerst, wenn das Modell größer als die Karte ist und in den Arbeitsspeicher ausweichen würde.',
      },
      Unload: {
        name: 'Entladen',
        text: 'Gibt die Karte frei, ohne die Datei zu löschen. Tu es, wenn ein anderes Programm den Speicher braucht; das Modell bleibt in der Liste und lädt in Sekunden wieder.',
      },
      'Too large': {
        name: 'Zu groß',
        text: 'Ein Modell, das selbst mit seinem Reserve-Speicher nicht auf diese Karte passt. Die Zeile bietet trotzdem ein Laden an, damit nichts verborgen bleibt, fragt aber zuerst und nennt die Kosten, weil die Antwort langsam statt unmöglich wird.',
      },
      Downloads: {
        name: 'Downloads',
        text: 'Jeder Download nennt seine Größe und ungefähr, wie lange er mit dieser Verbindung dauert. Ein Download lässt sich pausieren und fortsetzen; die Datei wird am Ende geprüft, und eine unvollständige Datei wird nicht als Modell angeboten.',
      },
      'API models': {
        name: 'API-Modelle',
        text: 'Anbieter, die du unter Modellanbieter hinzugefügt hast, erscheinen hier als Modelle mit einer API-Markierung. Sie antworten, ohne etwas in die Karte zu laden, und rechnen über das Konto des Anbieters ab, nicht über diesen Computer.',
      },
      'Model folder': {
        name: 'Modellordner',
        text: 'Wo Modelldateien liegen. Der Ordner lässt sich in den Einstellungen unter Speicher verschieben; die Liste folgt dem Ordner, sodass ein externes Laufwerk die Modelle halten kann und die App sie weiterhin sieht.',
      },
      'Qwen4 35B A3B': {
        name: 'Qwen4 35B A3B',
        text: 'Ein Modell mit eigenem Motor, nach den anderen eingebauten Familien aufgeführt. Alle 22 Quantisierungen von Unsloth werden angeboten, von UD-IQ1_S (21,3 GB) bis UD-Q8_K_XL (62,3 GB); UD-Q4_K_XL und Q8_0 sind die gemessenen Größen. Beim Installieren lädt es seinen eigenen Motor für diesen Computer aus dem signierten Feed. Es läuft nur mit Text, ohne Entwurfsschicht, bis 128K Kontext.',
      },
    },
  },
  engine: {
    title: 'Engine und Feinabstimmung',
    intro: 'Das Programm, das das Modell ausführt, und die Einstellungen, mit denen es startet.',
    items: {
      'Tune model': {
        name: 'Modell abstimmen',
        text: 'Misst Engine-Einstellungen auf diesem Computer und behält die schnellsten. Es steht auf der Seite Modelle für ein heruntergeladenes Modell. Ein Modell mit eigener Engine für seine Modellform, wie Nostra1-Tiny, hat keine Einstellungen zum Abstimmen: Modell abstimmen sagt das, misst nichts und ändert nichts.',
      },
      'Native engine settings': {
        name: 'Native Engine-Einstellungen',
        text: 'Die Parameter, die die Engine dieser Maschine versteht, gruppiert nach ihrer Wirkung (Antworten, GPU und Speicher, Bereitstellung, Bildlesen, Werkzeuge, Wiederherstellung). Leere Werte nutzen die Standardwerte der Engine, und die vom empfohlenen Satz abweichenden werden oben gezählt. Es steht auf der Seite Modelle außerhalb des Expertenmodus: Modell abstimmen liefert einen schnellen Satz, und in diesem Panel änderst du die Parameter selbst.',
      },
      'Parameters, JSON, MCP tools': {
        name: 'Parameter, JSON, MCP-Tools',
        text: 'Drei Wege zu denselben Einstellungen: die beschrifteten Felder, das rohe JSON für Flags ohne Feld und die Liste lokaler Programme und HTTP-Werkzeugserver, die die Engine aufrufen darf. Alle drei bearbeiten eine Konfiguration, sodass eine Änderung in einem auch in den anderen erscheint.',
      },
      'Search parameters': {
        name: 'Parameter suchen',
        text: 'Filtert die beschrifteten Felder nach Name oder Gruppe. Es verengt die Anzeige, nie das Gespeicherte.',
      },
      'Context size': {
        name: 'Kontextgröße',
        text: 'Wie viel von der Unterhaltung das Modell gleichzeitig halten kann. Ein größeres Fenster passt zu längeren Chats und braucht mehr Speicher; ein kleineres lässt Speicher für das Modell selbst. Der Kontext-Chip im Chat bezieht sich auf diese Zahl.',
      },
      'GPU layers': {
        name: 'GPU-Schichten',
        text: 'Wie viel des Modells auf der Grafikkarte läuft. Alles ist am schnellsten; weniger Schichten verlagern einen Teil der Arbeit auf den Prozessor und verlangsamen sie, was der Weg ist, ein etwas zu großes Modell unterzubringen.',
      },
      'Saved settings': {
        name: 'Gespeicherte Einstellungen',
        text: 'Ein benannter Satz von Engine-Einstellungen lässt sich speichern und erneut anwenden, sodass eine schnelle Konfiguration für die eine Arbeit und eine sorgfältige für eine andere nicht neu getippt werden müssen.',
      },
      'Restart engine': {
        name: 'Engine neu starten',
        text: 'Stoppt und startet die Engine mit den aktuellen Einstellungen. Ein geladenes Modell wird danach erneut geladen; die Unterhaltung bleibt unberührt.',
      },
      'Engine install and update': {
        name: 'Engine installieren und aktualisieren',
        text: 'Die Engine wird für die Grafikkarte dieser Maschine installiert, und Updates werden angeboten, wenn ein neuerer Build existiert. Bis eine Engine installiert ist, läuft die App mit einer simulierten Engine, die überall entsprechend gekennzeichnet ist.',
      },
    },
  },
  skills: {
    title: 'Skills',
    intro: 'Anweisungen, die der Assistent von selbst anwendet, wenn deine Nachricht passt. Du verwaltest sie in den Einstellungen → Skills.',
    items: {
      'The list': {
        name: 'Die Liste',
        text: 'Eine Zeile pro Skill mit Name, Beschreibung und dem Arbeitsbereich, auf den er begrenzt ist, unter Gruppenüberschriften: Empfohlen, Integriert, Hinzugefügt und Was Nono sich merkt. Ein Skill, der nie gelaufen ist, zeigt Nicht verwendet, was der schnellste Weg ist, einen mit zu engen Auslösern zu erkennen.',
      },
      'Search skills': {
        name: 'Skills suchen',
        text: 'Filtert die Liste beim Tippen nach Name und Beschreibung. Es ist nur ein Filter: Die Skills selbst ändern sich durch die Suche nicht.',
      },
      'Available in (All workspaces / one)': {
        name: 'Verfügbar in (Alle Arbeitsbereiche / einer)',
        text: 'Alle Arbeitsbereiche lässt den Skill überall gelten. Ein Arbeitsbereich begrenzt ihn auf dieses Projekt, sodass eine Regel zu seinen Konventionen nicht in ein anderes Projekt mitwandert.',
      },
      'New skill': {
        name: 'Neuer Skill',
        text: 'Schreibt hier einen Skill: einen Namen, eine Beschreibung, die Wörter oder Situationen, die ihn auslösen sollen, und die Anweisungen selbst. Die Anweisungen liest das Modell, wenn es den Skill anwendet, deshalb sind sie als Anweisungen geschrieben, nicht als Zusammenfassung.',
      },
      'About this skill (?)': {
        name: 'Über diesen Skill (?)',
        text: 'Erklärt, was der Skill tut und wann er läuft, mit seinen Auslöseformulierungen. Die Anweisungen selbst stehen im Editor.',
      },
      'Add skill': {
        name: 'Skill hinzufügen',
        text: 'Bringt einen Skill aus einem Ordner oder einer Datei auf diesem Computer herein, für Skills, die anderswo geschrieben wurden. Community listet für Nostroma veröffentlichte Skills und installiert den ausgewählten.',
      },
      'Editing and deleting': {
        name: 'Bearbeiten und löschen',
        text: 'Ein Skill lässt sich jederzeit bearbeiten; die Änderung gilt ab der nächsten Nachricht. Die Liste folgt dem Skills-Ordner, sodass ein dort entfernter Skill aus der Liste verschwindet; die App behält keine zweite Kopie.',
      },
    },
  },
  tasks: {
    title: 'Aufgaben',
    intro: 'Arbeit, die nach Zeitplan läuft, mit oder ohne dein Zusehen.',
    items: {
      'Board and list': {
        name: 'Board und Liste',
        text: 'Das Board gruppiert Aufgaben danach, was sie von dir brauchen; die Liste zeigt dieselben Aufgaben in Zeitplan-Reihenfolge. Beide öffnen denselben Editor, sodass die Ansicht eine Vorliebe ist und keine andere Menge von Aufgaben.',
      },
      'New task': {
        name: 'Neue Aufgabe',
        text: 'Eine Aufgabe ist ein Prompt, der Ordner, in dem sie arbeitet, und wann sie läuft. Sie zu schreiben ist wie eine Nachricht zu schreiben: Sag, wie fertig aussieht, denn niemand wird da sein, um eine Frage zu beantworten.',
      },
      Schedule: {
        name: 'Zeitplan',
        text: 'Wie oft die Aufgabe läuft — einmal, stündlich, täglich oder an ausgewählten Tagen. Die Zusammenfassung neben dem Feld sagt den nächsten Lauf in klaren Worten, sodass eine falsche Zeitzone oder ein versehentliches Jede Minute vor dem Speichern auffällt.',
      },
      'Run now': {
        name: 'Jetzt ausführen',
        text: 'Führt die Aufgabe sofort einmal aus, ohne ihren Zeitplan zu ändern. Nützlich, um eine neue Aufgabe zu prüfen, bevor du sie allein laufen lässt.',
      },
      'Enable, edit, delete': {
        name: 'Aktivieren, bearbeiten, löschen',
        text: 'Eine Uhr neben der Aufgabe bedeutet, dass sie ausgeschaltet ist: Sie bleibt in der Liste, läuft aber nicht. Der Stift öffnet sie zum Bearbeiten, der Papierkorb löscht sie nach einer Bestätigung. Eine laufende Aufgabe muss gestoppt werden, bevor sie bearbeitet oder gelöscht werden kann.',
      },
      'Where results go': {
        name: 'Wohin die Ergebnisse gehen',
        text: 'Jeder Lauf behält sein eigenes Ergebnis: die Antwort, die geänderten Dateien und einen etwaigen Fehler. Öffne das Ergebnis aus der Aufgabe oder setze es in einem neuen Chat fort, damit der Assistent denselben Kontext behält.',
      },
    },
  },
  monitor: {
    title: 'Monitor',
    intro: 'Was die Maschine tut, während sie antwortet.',
    items: {
      Now: {
        name: 'Jetzt',
        text: 'Das obere Band sagt, was die Engine gerade tut: ihre Phase, das geladene Modell und die Karte, auf der es läuft, und die drei Werte, die sich am schnellsten bewegen. Der Balken darunter zeigt, wie viel der Antwort geschrieben ist. Wenn nichts läuft, steht dort, dass sie auf eine Anfrage wartet. Jeder Bereich trägt seinen Namen senkrecht am linken Rand.',
      },
      Speed: {
        name: 'Geschwindigkeit',
        text: 'Generierungs- und Eingabegeschwindigkeit sind die beiden großen Werte. Das Diagramm daneben hält die letzte Minute beider fest, und beim Darüberfahren liest du den Wert in diesem Moment. Erstes Token, wiederverwendeter Cache und die Anzahl der Anfragen stehen unter dem Diagramm, mit der Quelle der Werte neben der Überschrift.',
      },
      'System health': {
        name: 'Systemzustand',
        text: 'Grafikkartennutzung, Speicher, Temperatur, Leistung, Kontext und Cache in einem Bereich. Jede Zeile hat einen Balken und eine Markierung für das Limit der Karte, sodass ein Wert nahe dem Limit auffällt, bevor er zum Problem wird. Einen Wert, den die Karte nicht melden kann, zeigt Nicht verfügbar, keine Null. Details öffnet die Bereiche Modell, Cache und MCP. Zwei Liniendiagramme unter den Zeilen halten die letzte Minute von Grafikkartenlast und -temperatur fest.',
      },
      'Expert routing': {
        name: 'Experten-Routing',
        text: 'Ein Diagramm dazu, woher die gerouteten Experten der letzten Anfragen kamen: Grafikkartenspeicher, PCIe-Verbindung oder Prozessor und Arbeitsspeicher. Die drei Balken zeigen die letzte Anfrage und bewegen sich, während das Modell liest oder schreibt; die kleinen Balken halten je abgeschlossener Anfrage eine Spalte fest, die neueste rechts. Die Werte kommen von der Engine, wenn sie meldet, woher jeder Zugriff bedient wurde.',
      },
      'Recent requests': {
        name: 'Letzte Anfragen',
        text: 'Jede Anfrage ist eine Zeile: Zeit, Zustand, Ausgabe-Token und Geschwindigkeit. Wähle eine Zeile, um sie zu öffnen: Prompt- und Ausgabe-Token, wiederverwendete Token, die Quelle der Werte und bei einem Fehler den Fehler. Alle und Fehler filtern die Liste, und Alle anzeigen ergänzt den Rest.',
      },
      'This computer': {
        name: 'Dieser Computer',
        text: 'Der Streifen unter den Anfragen zeigt Prozessornutzung, Arbeitsspeicher, Datenträgerlesen und die seit dem Start der App verbrauchte Energie. Jeder Wert stammt aus derselben Messung, die der Zustandsbereich verwendet.',
      },
      Cost: {
        name: 'Kosten',
        text: 'Wenn in den Einstellungen ein Strompreis festgelegt ist, ergänzt Details unter Modell, was die Grafikkarte seit dem Start der App gekostet hat. Lass den Preis leer, und die Kosten bleiben verborgen.',
      },
      Screenshot: {
        name: 'Screenshot',
        text: 'Die Kamera oben rechts speichert den Bildschirm als Bild, mit Modell, Uhrzeit und denselben Tabellen und Werten.',
      },
    },
  },
  settings: {
    title: 'Einstellungen',
    intro: 'Jeder Bereich und was seine Felder entscheiden. Einstellungen öffnet sich als ganze Seite über die Seitenleiste, mit einem Index links.',
    items: {
      'Appearance: Reset': {
        name: 'Darstellung: Zurücksetzen',
      },
      GitHub: {
        name: 'GitHub',
      },
      'Appearance → General: Language': {
        name: 'Darstellung → Allgemein: Sprache',
        text: 'Die Sprache der Oberfläche und der Formulierungen des Assistenten. Sie gilt sofort; eine Sprache, deren Katalog noch nicht geladen ist, zeigt Englisch, bis er ankommt.',
      },
      'Appearance → General: While an answer is being written': {
        name: 'Darstellung → Allgemein: Während eine Antwort geschrieben wird',
        text: 'Was Enter tut, wenn du sendest, während eine Antwort noch läuft. Warten lässt deinen Text im Feld; Nach der Antwort senden reiht ihn ein; Unterbrechen stoppt die Antwort und sendet deine sofort.',
      },
      'Appearance → General: Sound when work finishes': {
        name: 'Darstellung → Allgemein: Ton, wenn die Arbeit fertig ist',
        text: 'Ein kurzer Ton, wenn eine lange Antwort oder eine Aufgabe fertig wird, damit eine langsame Arbeit nicht beobachtet werden muss. Eine schnelle Antwort, während du auf das Fenster schaust, bleibt still; lange Arbeit und im Hintergrund beendete Arbeit klingen.',
      },
      'Appearance → General: Retro sounds': {
        name: 'Darstellung → Allgemein: Retro-Töne',
        text: 'Kurze Retro-Töne für Klicks, Menüs, Aktionen und Nonos Ausdrücke. Aus, bis du sie einschaltest.',
      },
      'Appearance → General: Notify me when Nostroma needs an answer': {
        name: 'Darstellung → Allgemein: Benachrichtigen, wenn Nostroma eine Antwort braucht',
        text: 'Eine Desktop-Benachrichtigung, wenn der Assistent auf eine Genehmigung wartet und Nostroma im Hintergrund ist. Sie macht den manuellen Modus nutzbar, während du anderswo arbeitest.',
      },
      'Appearance → General: Minimise to tray': {
        name: 'Darstellung → Allgemein: In den Tray minimieren',
        text: 'Das Schließen des Fensters lässt Nostroma neben der Uhr weiterlaufen. Beenden im Tray-Menü stoppt es. Die Einstellung gilt beim nächsten Start der App.',
      },
      'Appearance → General: App port': {
        name: 'Darstellung → Allgemein: App-Port',
        text: 'Der Port, den das Fenster und die lokale Adresse verwenden. Lass ihn leer, damit die App einen freien wählt (47831, wenn frei). Er gilt beim nächsten Start, und eine Änderung verschiebt deine Daten nicht.',
      },
      'Appearance → General: Electricity price': {
        name: 'Darstellung → Allgemein: Strompreis',
        text: 'Der Preis einer Kilowattstunde, mit dem angezeigt wird, was eine Antwort gekostet hat. Lass ihn leer, um die Kosten überall zu verbergen.',
      },
      'Appearance → General: Keyboard shortcuts': {
        name: 'Darstellung → Allgemein: Tastenkürzel',
        text: 'Öffnet den Editor für Tastenbelegungen. Jeder Aktion kann eine andere Kombination gegeben werden, und eine Belegung, die mit einer vorhandenen kollidiert, wird gemeldet, statt still zu gewinnen.',
      },
      'Appearance → General: Start dev server automatically': {
        name: 'Darstellung → Allgemein: Entwicklungsserver automatisch starten',
        text: 'Wenn die Workbench bei einem Projekt mit dev-Skript geöffnet wird, startet sein Server von selbst. Standardmäßig an; schalte es hier aus, um ihn nur mit der Schaltfläche Entwicklungsserver starten zu starten.',
      },
      'Appearance → Reading & focus: Font, Reading size, Spacing': {
        name: 'Darstellung → Lesen & Fokus: Schrift, Lesegröße, Abstand',
        text: 'Die Schriftart, die Größe des Unterhaltungstexts und wie viel Luft zwischen den Zeilen liegt. Diese ändern nur die Unterhaltung; die Oberfläche behält ihre eigene Größe.',
      },
      'Appearance → Reading & focus: Interface size': {
        name: 'Darstellung → Lesen & Fokus: Oberflächengröße',
        text: 'Skaliert alle Bedienelemente, Menüs und Beschriftungen. Nutze es auf einem großen Bildschirm oder wenn das Fenster weit weg ist; die Lesegröße bleibt getrennt, damit das Vergrößern der einen nicht alles vergrößert.',
      },
      'Appearance → Reading & focus: Appearance': {
        name: 'Darstellung → Lesen & Fokus: Darstellung',
        text: 'Das Design. System folgt dem Computer; die benannten Designs (Hell, Dunkel, Matrix, Solarized, Norton Commander, E-Ink) gelten nur für Nostroma.',
      },
      'Appearance → Reading & focus: Background': {
        name: 'Darstellung → Lesen & Fokus: Hintergrund',
        text: 'Die Wand hinter der Unterhaltung: die eigene der App, ein Bild aus dem Wallpaper-Ordner oder eines, das du auswählst. Ein Bild wird in den Ordner der App kopiert, sodass das Verschieben des Originals es nicht bricht.',
      },
      'Appearance → Reading & focus: Motion, Transparency': {
        name: 'Darstellung → Lesen & Fokus: Bewegung, Transparenz',
        text: 'Wie viel sich die Oberfläche bewegt und ob Flächen fest sind oder die Wand durchlassen. Reduzierte Bewegung beruhigt auch die Übergänge des Eingabefelds.',
      },
      'Appearance → Reading & focus: CRT effect': {
        name: 'Darstellung → Lesen & Fokus: CRT-Effekt',
        text: 'Scanlinien und eine weiche Vignette über das ganze Fenster, in jedem Thema. Standardmäßig an.',
      },
      'Appearance → Reading & focus: Focus reading, Show Nono, Quiet Nono': {
        name: 'Darstellung → Lesen & Fokus: Fokuslesen, Nono anzeigen, Nono in Ruhe',
        text: 'Fokuslesen ist das, was der Fokusmodus auf dem Bildschirm lässt. Nono anzeigen blendet den kleinen Begleiter des Assistenten ein oder aus. Nono in Ruhe hält ihn still: kein Blinzeln, kein Umherschauen und kein Atmen, während eine Antwort eintrifft. Es schaltet Tipps nicht stumm; dafür gibt es Eine Stunde still, Ruhezeiten oder Diesen Tipp ausblenden.',
      },
      'Appearance → Reading & focus: Nono settings': {
        name: 'Darstellung → Lesen & Fokus: Nono-Einstellungen',
        text: 'Öffnet einen scrollbaren Dialog mit den Bedienelementen für Nono, jedem Ausdruck, den es machen kann, und jedem Tipp, den es gezeigt hat. Die Bedienelemente unten stehen im Dialog.',
      },
      'Appearance → Reading & focus: Nono: Put Nono back': {
        name: 'Darstellung → Lesen & Fokus: Nono: Nono zurücksetzen (an den Rand)',
        text: 'Schickt Nono an den Rand des Chats zurück, nachdem es an eine andere Stelle gezogen wurde.',
      },
      'Appearance → Reading & focus: Nono: Silence for an hour': {
        name: 'Darstellung → Lesen & Fokus: Nono: Eine Stunde still',
        text: 'Hindert Nono eine Stunde lang daran, Tipps und Kommentare zu sagen, und lässt sein Gesicht sichtbar. Während es still ist, heißt der Knopf Nono wieder zulassen und zeigt die Zeit, zu der es zurückkommt.',
      },
      'Appearance → Reading & focus: Nono: Quiet hours': {
        name: 'Darstellung → Lesen & Fokus: Nono: Ruhezeiten',
        text: 'Hindert Nono zwischen den Zeiten Von und Bis daran, Tipps und Kommentare zu sagen, und lässt sein Gesicht sichtbar. Beide leer lassen, um es auszuschalten.',
      },
      'Appearance → Reading & focus: Nono: Corner': {
        name: 'Darstellung → Lesen & Fokus: Nono: Ecke',
        text: 'Wählt, wo Nono im Chat sitzt: Unten oder Oben.',
      },
      'Appearance → Reading & focus: Nono: Reset Nono': {
        name: 'Darstellung → Lesen & Fokus: Nono: Nono zurücksetzen (Einstellungen)',
        text: 'Vergisst die Tipps, die Nono verborgen oder genutzt hat, was es schon gesagt hat und wo es sitzt, und setzt jede Einstellung auf ihren Anfangswert zurück.',
      },
      'Appearance → Reading & focus: Nono: Every tip': {
        name: 'Darstellung → Lesen & Fokus: Nono: Jeder Tipp',
        text: 'Listet jeden Tipp, den Nono zeigen kann, mit eigenem Schalter Diesen Tipp ausblenden oder Diesen Tipp zeigen. Ein ausgeblendeter Tipp wird nie wieder gezeigt.',
      },
      'Appearance → Reading & focus: Nono: Expressions': {
        name: 'Darstellung → Lesen & Fokus: Nono: Ausdrücke',
        text: 'Jeder Ausdruck, den Nono machen kann: Leerlauf, Neugierig, Denkt nach, Wartet, Fertig, Freudig, Hoppla, Traurig, Verärgert und Hat etwas zu sagen für den Heiligenschein und die Glühbirne, wenn es einen Tipp oder eine Frage hat.',
      },
      'Appearance → Reading & focus: Nono: Moments': {
        name: 'Darstellung → Lesen & Fokus: Nono: Die Momente',
        text: 'Die acht Momente, die Nono von selbst macht: Blinzeln, Schlaf, Zwinkern, Lesen, Schreiben, Prüfen, Suche und Helfer.',
      },
      'Models provider': {
        name: 'Modellanbieter',
        text: 'Die Modellverbindungen und ihre Schlüssel. Jede Verbindung fügt ihre Modelle zur Chat-Auswahl hinzu, in der das Modell für einen Chat gewählt wird. Ein Schlüssel wird auf diesem Computer gespeichert und nie wieder vollständig angezeigt; ihn zu ersetzen heißt, über die Maske zu kleben.',
      },
      Tools: {
        name: 'Tools',
        text: 'Die lokalen Programme und HTTP-Server, die der Assistent als Werkzeuge aufrufen darf, jeweils ein- oder ausgeschaltet. Ein Werkzeug erreicht nur die Ordner und Adressen, die in seiner eigenen Konfiguration genannt sind.',
      },
      'Project checks': {
        name: 'Projektprüfungen',
        text: 'Nachdem der Assistent eine Datei geändert hat, führt er die Prüfungen aus, die dein Projekt bereits definiert, und liest das Ergebnis. Standardmäßig aktiviert; schalte es in Einstellungen → Tools aus. Ein Turn, der Code ändert, kann nicht als geprüft enden, ohne eine frische bestandene Prüfung.',
      },
      'Editor diagnostics': {
        name: 'Editor-Diagnose',
        text: 'Nachdem der Assistent eine TypeScript-, JavaScript- oder Python-Datei geändert hat, prüft der Editor sie und zeigt die Fehler. Für Python verwendet er pylsp oder pyright, wenn eines installiert ist. Jede Prüfung läuft in einer schreibgeschützten Sandbox: Sie kann Dateien lesen, aber nicht schreiben. Standardmäßig aus; schalte es in Einstellungen → Tools ein. Wird kein Editor gefunden, läuft der Turn weiter und sagt es.',
      },
      'Automatic visual check': {
        name: 'Automatische visuelle Prüfung',
        text: 'Nachdem der Assistent eine Stil- oder Seitendatei geändert hat, öffnet Nostroma die Projektseite im Browser und hängt dem Zug ein Vorher-Bild und ein Nachher-Bild an. Es öffnet die index.html im Projektstamm. Standardmäßig aus; schalte es in Einstellungen → Tools ein. Fehlt der Browser oder die Seite, läuft der Turn weiter und sagt es.',
      },
      'Helper worktrees': {
        name: "Helper-Worktrees",
      },
      'Helper commits': {
        name: "Helper-Commits",
      },
      'Recommended coding tools': {
        name: "Empfohlene Programmierwerkzeuge",
        text: "Ein Knopf in den Werkzeugeinstellungen schaltet Editor-Diagnose, automatische visuelle Prüfung, Helper-Worktrees und Helper-Commits ein und lässt die Projektprüfungen eingeschaltet. Nichts wird ausgeschaltet. Jeder Schalter lässt sich weiterhin einzeln ändern.",
      },
      'Structured plans': {
        name: "Strukturierte Pläne",
        text: "Erlaubt dem Assistenten, während der Arbeit einen Plan im gemeinsamen Planbereich zu schreiben und zu aktualisieren. Standardmäßig aus; schalte es in Einstellungen → Tools ein. Manual fragt vor Änderungen am Plan, und der Plan-Modus lehnt es ab.",
      },
      'GitHub: OAuth App client ID': {
        name: 'GitHub: Client-ID der OAuth-App',
        text: 'Die Client-ID der für Nostroma registrierten OAuth-App. Aktiviere in dieser App den Device Flow; das Client-Secret wird nicht verwendet und nie gespeichert. Jedes Profil behält seine eigene Anmeldung.',
      },
      Storage: {
        name: 'Speicher',
        text: 'Wo Modelle, Chats und heruntergeladene Dateien liegen, wie viel Platz sie brauchen und wie du sie in einen anderen Ordner oder auf ein anderes Laufwerk verschiebst. Verzeichnis ändern öffnet das Feld Verzeichnispfad, und Ordner auswählen öffnet den Ordnerdialog des Systems, um ihn zu wählen. Verschieben kopiert zuerst und schaltet um, wenn die Kopie vollständig ist. Unter jedem Namen in der Liste Heruntergeladene Modelle steht die genaue Modell-ID, wie auf der Seite Modelle.',
      },
      'AppContainer toolchain cache': {
        name: 'AppContainer-Toolchain-Cache',
        text: 'Unter Windows zeigt dieser Teil von Speicher die Kopien von Node und Python, die isolierte Befehle nutzen, mit Größe und Dateianzahl. Cache prüfen liest den Cache erneut. Cache leeren fragt nach einer Bestätigung und löscht dann die Kopien; laufende Agent-Befehle müssen zuerst enden, und der nächste isolierte Befehl erstellt den Cache neu. Projekte, Chats und Modelldateien bleiben unverändert.',
      },
      Engine: {
        name: 'Engine',
        text: 'Die installierten Engines, ihre Backends und die Engine-Update-Prüfung. Die Installation für eine andere Grafikkarte oder eine Neuinstallation nach einem Treiberwechsel passiert hier.',
      },
      Server: {
        name: 'Server',
        text: 'Die OpenAI-kompatible Adresse und der Schlüssel, die andere Apps verwenden, der Tunnel, der sie über diesen Computer hinaus freigibt, und die bedienten Anfragen. Die Adresse wird mit einem Klick kopiert; der Schlüssel kann angezeigt und ersetzt werden.',
      },
      Phone: {
        name: 'Telefon',
        text: 'Koppelt diesen Computer mit der Nostroma-App für Android. Starte die Kopplung, um einen QR-Code und einen 6-stelligen Code anzuzeigen; das Telefon kann dann dein geladenes Modell nutzen und deine Chats hier lesen und schreiben. Verbundene Telefone erscheinen in einer Liste und lassen sich im selben Panel widerrufen. Lass die Kopplung an, während du das Telefon benutzt.',
      },
      'App guide': {
        name: 'App-Anleitung',
        text: 'Öffnet dieses Handbuch: eine Zeile für jeden Bildschirm, jede Schaltfläche und jede Option, mit Suche, faltbaren Abschnitten sowie Alle ausklappen oder Alle einklappen. Hier lässt sich auch die Tour mit Nono erneut abspielen.',
      },
      About: {
        name: 'Über Nostroma',
        text: 'Zeigt das Nostroma-Logo, wer die App erstellt hat und wann, die App-Version und die App-Update-Prüfung. Nach Updates suchen fragt GitHub nach der neuesten veröffentlichten Version, und wenn eine neue Version verfügbar ist, erscheint ein Hinweis mit einem Download-Link. Der Datenschutz steht getrennt daneben und hat drei kurze Blöcke: was auf diesem Computer bleibt, was ihn nur bei der Wahl eines API-Modells oder eines Tunnels verlässt, und was Protokolle und Werkzeuge speichern. Eine Zeile im Block Datenschutz weist darauf hin, dass Engine-Updates unter Einstellungen > Engine zu finden sind.',
      },
    },
  },
  profiles: {
    title: 'Profile',
    intro: 'Mehr als eine Person oder mehr als eine Arbeitsweise auf einer Installation. Du verwaltest sie in den Einstellungen → Profile; die Seitenleiste zeigt, wer gerade arbeitet.',
    items: {
      'What a profile holds': {
        name: 'Was ein Profil enthält',
        text: 'Eigene Chats, Arbeitsbereiche, Einstellungen und Modelle in einem eigenen Ordner. Die Arbeit eines Profils ist aus einem anderen nicht sichtbar, was es für einen gemeinsam genutzten Computer oder die Trennung von Arbeit und privaten Projekten nützlich macht.',
      },
      Switching: {
        name: 'Wechseln',
        text: 'Ein anderes Profil zu wählen gilt beim nächsten Start von Nostroma: Die App sagt es beim Auswählen, weil die offenen Fenster noch zum aktuellen Profil gehören.',
      },
      Password: {
        name: 'Passwort',
        text: 'Ein Profil kann mit einem Passwort geschützt werden. Der Host fragt danach, bevor er etwas zeigt, sodass die Sperre kein Bildschirm ist, den die Seite überspringen könnte. Wer es vergisst, kann das Profil nicht mehr öffnen; es gibt keine Wiederherstellung.',
      },
      Delete: {
        name: 'Löschen',
        text: 'Ein Profil zu entfernen löscht seinen Ordner mit allem darin. Die Bestätigung nennt das Profil und was verschwindet, und nur hier erstellte Profile können gelöscht werden; das Standardprofil nicht.',
      },
    },
  },
};
