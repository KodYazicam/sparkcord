<p align="center">
  <strong>Dateibasiertes Discord.js-v14-Framework.</strong><br/>
  Legen Sie eine Datei in <code>commands/</code> ab. Slash, Prefix, Cooldowns, Berechtigungen und Options-Parsing sind bereits enthalten.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/discord.js-v14-5865F2?style=flat-square&logo=discord&logoColor=white" alt="discord.js">
  <img src="https://img.shields.io/badge/node-%3E%3D20-339933?style=flat-square" alt="Node">
  <img src="https://img.shields.io/badge/license-Apache--2.0-2ea44f?style=flat-square" alt="License">
  <img src="https://img.shields.io/badge/author-KodYazicam-0D0D0D?style=flat-square" alt="Author">
</p>

> Diese Seite ist eine Übersetzung der englischen [README](./README.md). Bei
> Abweichungen gilt immer die englische Fassung; diese Übersetzung kann hinterherhinken.

<p align="center">
  <strong>README in Ihrer Sprache lesen</strong><br/>
  <a href="./README.md">English</a> ·
  <a href="./README.tr.md">Türkçe</a> ·
  <a href="./README.de.md">Deutsch</a>
</p>

---

sparkcord ist eine dünne Schicht über Discord.js. Sie schreiben Command-Module; das Framework lädt sie, registriert Slash-Befehle und leitet sowohl `/ping` als auch `!ping` weiter. Tests laufen **ohne Discord-Token**.

## Voraussetzungen

| Bestandteil | Version |
| --- | --- |
| sparkcord **Bibliothek** | Node **20+**, kompilierte `.js`-Command-Dateien oder Node mit TypeScript-Strip |
| Starter aus `sparkcord init` | Node **22.6+** (`--experimental-strip-types`) |
| discord.js | **v14** (erforderliche Peer-Dependency) |

Das Bot-Token erhalten Sie im [Discord Developer Portal](https://discord.com/developers/applications). Aktivieren Sie **Message Content Intent**, wenn Sie Prefix-Befehle nutzen. `discord.js` ist eine **erforderliche** Peer-Dependency.

## Bot-Gerüst erzeugen (empfohlen)

Das Paket ist nicht auf npm verfügbar. Klonen Sie dieses Repo, dann:

```bash
git clone https://github.com/KodYazicam/sparkcord.git
cd sparkcord
npm ci
npm run build
node dist/cli.js init ../my-bot
cd ../my-bot
cp .env.example .env
# put DISCORD_TOKEN=... in .env
npm install
npm start
```

`init` überschreibt eine vorhandene `package.json` nur mit `--force`. Vorhandene Dateien bleiben erhalten, durch Symlinks wird nie geschrieben, und das sparkcord-Checkout selbst wird als Ziel abgelehnt. Die erzeugte `package.json` verweist mit einem relativen `file:`-Pfad auf dieses Checkout, sodass `npm install` ohne manuelle Anpassung funktioniert. Der erzeugte Bot verbindet in `src/index.ts` `Client` + `createSparkBot` + `attach` + `login`; `.env` lädt `src/load-env.ts`, unter Node 22.6+ sind `dotenv` und `tsx` nicht nötig.

Lieber pures JavaScript? [`examples/basic-bot`](./examples/basic-bot) ist ein lauffähiger Node-20+-Bot mit einem Slash- und einem Prefix-Befehl und ohne Build-Schritt.

Sie haben bereits einen Bot mit discord.js geschrieben? Die [Migrationsanleitung](./docs/MIGRATION.md) (auf Englisch) beschreibt Schritt für Schritt den Umzug von Command-Routing, Berechtigungen, Cooldowns und Interaktionen.

Einladungslink (`CLIENT_ID` durch Ihre Anwendungs-ID ersetzen). **Verwenden Sie nicht Administrator (`permissions=8`).**

```text
https://discord.com/oauth2/authorize?client_id=CLIENT_ID&scope=bot%20applications.commands&permissions=2147568640
```

Dieses Bitfeld umfasst View Channel + Send Messages + Embed Links + Read Message History + Use Application Commands. Beginnen Sie mit einer **Dev-Guild** (`DEV_GUILD_ID`), damit Slash-Befehle in Sekunden statt global erst nach bis zu einer Stunde aktualisiert werden.

## Als Bibliothek installieren

```bash
# in your bot, after cloning sparkcord next to it:
npm install discord.js
npm install ../sparkcord

# or install straight from git:
npm install github:KodYazicam/sparkcord
```

`dist/` ist in Git ignoriert. Installationen aus einem Git-Ref oder einem lokalen Pfad führen daher das `prepare`-Skript des Pakets aus. Git-Installationen installieren auch die Dev-Abhängigkeiten (`typescript`), sodass `dist/` kompiliert wird, bevor Ihr Bot startet. Eine lokale `file:`-Installation installiert die Dev-Abhängigkeiten des Pakets jedoch nicht: Führen Sie zuerst `npm install` im sparkcord-Checkout aus. Wurde sparkcord selbst aus einem Tarball installiert, bleibt das mitgelieferte `dist/` erhalten, statt neu gebaut zu werden. Das hält Build-Ausgaben aus Git und kostet pro Installation einige Sekunden Build-Zeit. Eine veröffentlichte npm-Version wird stattdessen ein vorgebautes Tarball ausliefern.

Das vollständige `createSparkBot({ client, commandsDir, eventsDir, prefix, owners, devGuildId })`-Beispiel und die Pfadregeln stehen in der englischen [README](./README.md#install-as-a-library). `commandsDir` / `eventsDir` müssen **Dateisystempfade** sein, keine `file://`-URLs.

## Command-Module

Eine Datei exportiert genau einen Default. Unterordner werden geladen. Danebenliegende Tests und Deklarationen werden übersprungen: `*.test.js`, `*.test.mjs`, `*.test.cjs`, `*.test.ts`, `*.test.mts`, `*.test.cts`, die entsprechenden `*.spec.*`-Formen und `*.d.ts` / `*.d.mts` / `*.d.cts`. Ein Befehl namens `latest.js` oder `contest.js` wird weiterhin geladen.

```ts
import type { CommandDefinition } from "sparkcord";

const ping: CommandDefinition = {
  name: "ping",
  description: "Pong with latency.",
  kind: "both",          // "slash" | "prefix" | "both" (default both)
  cooldown: 3,           // seconds per user
  cooldownScope: "user", // "guild" shares one window per server
  guildOnly: false,
  ownerOnly: false,
  nsfw: false,           // age-restricted; chat-input commands only
  permissions: [],       // Discord permission names, e.g. "BanMembers"
  aliases: ["p"],        // prefix only
  options: [
    { name: "user", description: "Target", type: "user", required: true },
    { name: "reason", description: "Why", type: "string" },
  ],
  async run(ctx) {
    const who = ctx.options.user;
    return ctx.reply(`Pong${who ? ` ${who}` : ""}`);
  },
};

export default ping;
```

Werte für den Options-`type`: `string` (Standard), `integer`, `boolean`, `user`, `channel`, `role`, `mentionable`, `number`, `attachment`. Mit `autocomplete: true` auf einem `string`-, `integer`- oder `number`-Feld öffnet Discord die Autovervollständigung; der registrierte `onAutocomplete`-Handler erhält das fokussierte Feld. Zusammen mit `choices` lehnt Discord das Flag ab. `kind: "slash"` antwortet **nicht** auf `!name`; `kind: "prefix"` wird nicht als Slash-Befehl registriert. Der registrierte Handler läuft nur, wenn dieselben `ownerOnly`-, `guildOnly`- und `permissions`-Prüfungen wie bei `run` bestanden sind.

Prefix-Argumente werden **der Reihe nach** auf `command.options` abgebildet (`!ban 123 spam` → `{ user: "123", reason: "spam" }`). Integer und Booleans werden umgewandelt; überschüssige Wörter bleiben in `ctx.args`. Bei Slash wird `ctx.options` aus `interaction.options.data` gefüllt.

Pflichtoptionen, `choices`-Listen und Zahlen-/Boolean-Typen werden auch bei Prefix-Aufrufen geprüft: eine fehlende Pflichtoption, ein Wert außerhalb der erlaubten Auswahl, eine nicht-numerische Zahl oder ein falsch geschriebenes Subcommand wird mit einer gesammelten Nutzungsmeldung beantwortet und startet **keinen** Cooldown. Mit `denyReplies: false` unterdrückst du die Antwort; der Aufruf liefert trotzdem `{ ok: false, reason: "usage" }`.

## Kontextmenü-Befehle

Discord kennt außerdem Rechtsklick-Befehle auf einem Mitglied oder einer Nachricht. Setzen Sie `type`, um statt eines Chat-Input-Befehls einen solchen zu registrieren:

```ts
import type { CommandDefinition } from "sparkcord";

const banUser: CommandDefinition = {
  name: "Ban User", // context menu names may keep spaces and capitals
  type: "user",     // "user" -> right-click a member, "message" -> right-click a message
  guildOnly: true,
  permissions: ["BanMembers"],
  async run(ctx) {
    return ctx.reply(`Target: <@${ctx.targetId}>`);
  },
};
```

`ctx.commandType` ist `"user"` oder `"message"`, und `ctx.targetId` enthält die ID des Ziels (Benutzer-ID oder Nachrichten-ID). Kontextmenü-Befehle laufen nur als Interaktionen: Sie werden nie über das Prefix aufgerufen, können keine Optionen oder Aliase deklarieren, und `description` ist optional, weil Discord sie nicht anzeigt. `ownerOnly`, `guildOnly`, `permissions`, Cooldowns, `dm_permission` und `default_member_permissions` verhalten sich genau wie bei Slash-Befehlen, und `renderHelp()` kennzeichnet sie als Menü-Befehle. Discord begrenzt jeden Typ einzeln (pro Geltungsbereich 100 CHAT_INPUT-, 15 USER- und 15 MESSAGE-Befehle), und sparkcord prüft das Payload pro Typ; auch Namen sind pro Typ eindeutig, sodass `/report` und ein "Report"-Menübefehl nebeneinander existieren können.

## Berechtigungen und Cooldowns

Prüfreihenfolge:

1. `ownerOnly` gegen `options.owners`
2. `guildOnly`
3. `permissions` (nur in Guilds; Namen wie `BanMembers`, `ManageMessages`)
4. Cooldown (`command:userId`, mit `cooldownScope: "guild"` als `command:guild:guildId`, mit `"channel"` als `command:channel:channelId`)

`Administrator` erfüllt jeden Eintrag in `permissions` — das ist Discords eigene Regel. discord.js meldet für den Serverinhaber genau dieses Flag, daher werden Inhaber und vollberechtigte Rollen bei Moderationsbefehlen nicht abgelehnt. `Administrator` erfüllt `ownerOnly` **nicht** und macht einen Guild-only-Befehl nicht in DMs nutzbar; importiere `isAdministrator` aus `sparkcord`, wenn du dieselbe Prüfung in eigenem Code brauchst.

Für eigene Button-, Select-, Modal- und Autocomplete-Handler sind `hasPermission` und `isOwner` exportiert; sie folgen denselben Administrator- und Groß-/Kleinschreibungsregeln wie die Befehlsprüfung. Baue den Kontext im Handler aus der rohen Interaktion: `hasPermission({ inGuild: Boolean(raw.guildId), memberPermissions: new Set(raw.member?.permissions?.toArray?.() ?? []) }, "BanMembers")`.

Bei Commands mit `permissions` setzt `toSlashPayload` zusätzlich `default_member_permissions` auf die OR-Verknüpfung dieser Discord-Flags. Discord blendet den Befehl dann für Mitglieder ohne die Berechtigung aus; `Administrator` sieht ihn weiterhin. Ein unbekannter Berechtigungsname löst beim Erzeugen des Payloads einen Fehler aus und wird von `sparkcord validate` gemeldet.

Abgelehnte Aufrufe führen `run` **nicht** aus. Mit `denyReplies: true` (Standard) sendet sparkcord eine ephemere Antwort für Slash und eine Kanalantwort für Prefix. Autovervollständigungs-Handler durchlaufen dieselben `ownerOnly`-, `guildOnly`- und `permissions`-Prüfungen: Ein unberechtigtes Mitglied erhält keine Vorschläge und der Handler wird nicht ausgeführt. Der Store entfernt abgelaufene Cooldowns, sobald er 500 Schlüssel erreicht.

## Kategorien und Hilfe

Setze `category` in einer Command-Definition und rendere daraus eine gruppierte Hilfe-Nachricht aus der Registry. Befehle ohne Kategorie landen unter `general`; Abschnitte und Befehlsnamen werden sortiert, Aliase stehen neben jedem Befehl. Mit `categoryOrder` lässt sich die Reihenfolge festlegen, mit `fallbackCategory` der unkategorisierte Bereich umbenennen.

```ts
import { renderHelp, type CommandContext, type SparkBot } from "sparkcord";

export default {
  name: "help",
  description: "List every command by category.",
  run(ctx: CommandContext) {
    const bot = ctx.bot as SparkBot;
    return ctx.reply(renderHelp(bot.commands.all(), { prefix: bot.options.prefix }));
  },
};
```

`groupCommandsByCategory()` liefert dieselbe Gruppierung als strukturierte Abschnitte, wenn du statt Text ein Embed bauen willst.

## Plugins

Ein Plugin erweitert einen Bot, ohne das Framework zu forken. Registriere Plugin-Objekte mit `plugins` oder lege ein Modul pro Datei in ein Verzeichnis und gib `pluginsDir` an:

```ts
// src/plugins/audit.ts
import type { SparkPlugin } from "sparkcord";

export default {
  name: "audit",
  setup(bot) {
    bot.interactions.onComponent({ customId: "audit", run: () => "ok" });
  },
  onCommand(result, info) {
    console.log(`[audit] ${info.kind} ${info.name}: ${result.ok}`);
  },
} satisfies SparkPlugin;
```

```ts
const bot = await createSparkBot({
  commandsDir: "./src/commands",
  plugins: [metricsPlugin],
  pluginsDir: "./src/plugins",
});
```

Hooks laufen in Registrierungsreihenfolge. `setup` läuft einmal während `load()` und kann Befehle oder Interaktions-Handler am Bot registrieren; `onReady` läuft einmal pro Client, wenn er bereit ist; `onInteraction` und `onMessage` laufen vor dem Routing und können `false` zurückgeben, um die Verarbeitung abzulehnen; `onCommand` beobachtet das Ergebnis jedes Aufrufs. Ein Laufzeitfehler in einem Hook wird protokolliert und wie ein Event-Fehler eingegrenzt, ein fehlschlagendes `setup` lässt `load()` scheitern. Plugin-Namen sind unabhängig von Groß-/Kleinschreibung eindeutig, und `bot.use(plugin)` registriert eines nach der Konstruktion.

## Intents

| Funktion | Intent |
| --- | --- |
| Slash-Befehle | `Guilds` |
| Prefix-Befehle | `Guilds` + `GuildMessages` + **Message Content** (privilegiert) |
| Member-Cache | `GuildMembers` (für sparkcord selbst nicht nötig) |

Wenn Prefix-Befehle stillschweigend nichts tun, ist Message Content im Portal deaktiviert.

## Fehlerbehebung

| Symptom | Lösung |
| --- | --- |
| `Missing DISCORD_TOKEN` | `.env.example` nach `.env` kopieren. Unter Node 22.6+ lädt `npm start` die Datei. |
| Slash-Befehle fehlen | `DEV_GUILD_ID` setzen. Auf globale Registrierung warten oder mit dem Scope `applications.commands` erneut einladen. |
| Andere Befehle verschwunden | `commands.set` hat die Liste ersetzt. `autoRegister: false` nutzen oder einen eigenen Bot verwenden. |
| Prefix wird ignoriert | Message Content Intent aktivieren; `GatewayIntentBits.MessageContent` einbinden. |
| `Duplicate command` | Zwei Dateien exportieren denselben `name`. |
| Starter scheitert unter Node 20 | Node 22.6+ verwenden oder `tsx` ergänzen. Die Bibliothek unterstützt Node 20 weiterhin mit `.js`-Dateien. |
| `Cannot import TypeScript command` | Kompilieren oder mit `--experimental-strip-types` starten. |
| `refusing to overwrite` | Das Verzeichnis enthält bereits eine `package.json`. `--force` nutzen oder ein anderes Verzeichnis wählen. |
| Befehl schlägt fehl, Log leer | Fehlgeschlagene Befehle protokollieren `[sparkcord] command <name> failed (<kind>):`; fehlt die Zeile, sparkcord aktualisieren. |

## Beitragen, Sicherheit und Lizenz

Beitragsregeln stehen in [CONTRIBUTING.md](./CONTRIBUTING.md), Hinweise zu Sicherheitslücken in [SECURITY.md](./SECURITY.md).

Apache-2.0. Kommerzielle Nutzung, Änderung und Weitergabe sind unter der [LICENSE](./LICENSE) erlaubt; der Lizenztext muss bei verteilten Kopien erhalten bleiben.

<p align="center"><sub>Entwickelt von <a href="https://github.com/KodYazicam">KodYazicam</a></sub></p>
