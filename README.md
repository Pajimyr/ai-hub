# ai-hub

Lokální webové rozhraní pro **Claude Code** a **Codex** na jednom místě. Obě CLI běží jako plnohodnotní agenti: spouštějí příkazy, čtou a upravují soubory, používají tvoje nastavení, MCP servery, `CLAUDE.md` / `AGENTS.md` a přihlášení. Frontend používá **Next.js 16 (App Router), React a TypeScript**, backendové rozhraní zůstává stejné. Oxlint pro lintování.

## Spuštění

Potřebuje Node 22.13+ a přihlášené `claude` nebo `codex`. Bez nich jde UI vyzkoušet s providerem **Demo** (zpráva `/tool` ukáže schvalování).

```sh
npm install
npm run dev
```

Web i původní Effect API běží v jednom Next.js procesu na `http://127.0.0.1:4317`. Server vypíše přihlašovací odkaz s tokenem (`http://127.0.0.1:4317/api/login?token=…`). Otevři ho jednou, prohlížeč si token zapamatuje. Žádné samostatné API ani proxy se nenastavuje.

Jinou datovou složku a port nastavíš při spuštění:

```sh
AI_HUB_DATA=/cesta/k/datum PORT=4318 npm run dev
```

Produkční sestavení a spuštění:

```sh
npm run build
npm start
```

Build vytváří samostatný Next.js server v `dist/web`, včetně backendu, statických assetů a jeho závislostí. Pro spuštění mimo repozitář použij `HOSTNAME=127.0.0.1 PORT=4317 node dist/web/server.js`. `npm run dev:web` je alias pro `npm run dev`. Kontrola: `npm run check`.

### Self-hosted instalace

Lokální instalace používá SQLite. Samostatný worker standardně používá také SQLite. Self-hosted server používá MySQL 8+, kterou lze volitelně zapnout i pro worker:

```sh
AI_HUB_INSTALLATION=self-hosted \
AI_HUB_MYSQL_URL='mysql://ai_hub:heslo@mysql:3306/ai_hub' \
npm start
```

Pro worker s MySQL nastav stejné proměnné při `npm run worker`. Server a worker mají oddělené namespace. Chybějící nebo nedostupná MySQL zastaví spuštění, nepoužije se SQLite. Existující SQLite se při přechodu automaticky importuje. Připojení, namespace a migrace popisuje [dokumentace workspaces](docs/workspaces.md#výpadky-a-data).

### Instalace samostatného workeru

Na Linuxu se systemd spusť pod účtem, jehož přihlášení Claude/Codex má worker používat:

```sh
curl -fsSL https://raw.githubusercontent.com/Pajimyr/ai-hub/main/scripts/worker.sh | bash -s -- install
```

Potřebuje Git, npm, Node 22.13+ a běžící uživatelský systemd. Skript stáhne zdrojový kód a nainstaluje npm závislosti. Nabídne výběr `sqlite/mysql`. Enter zvolí SQLite bez další konfigurace, data se ukládají do `~/.local/share/ai-hub-worker/ai-hub.sqlite`. Při volbě MySQL se zeptá na URL připravené MySQL 8+ databáze, při zadávání ji nezobrazuje. Pro automatizaci nastav `AI_HUB_WORKER_DATABASE=sqlite` nebo `mysql`. Token vytvoří automaticky a vypíše ho po instalaci. V AI Hubu otevři **Nastavení → Workery → Připojit zařízení** a zadej síťovou adresu workeru a tento token. AI Hub navazuje spojení na worker; worker adresu AI Hubu nepotřebuje. CLI nainstaluj a přihlas samostatně, potom worker přiřaď k workspace.

Worker běží jako služba `ai-hub-worker` pod aktuálním uživatelem a naslouchá na `0.0.0.0:4318`. Adresa workeru musí být dostupná ze serveru AI Hubu. V soukromé síti může mít tvar `http://192.168.1.20:4318`; pro internet použij HTTPS reverzní proxy. Host a port lze před instalací změnit přes `AI_HUB_WORKER_HOST` a `AI_HUB_WORKER_PORT`.

Kód je v `~/.local/lib/ai-hub-worker`, konfigurace v `~/.config/ai-hub-worker/env` s oprávněním 0600. Povolené adresáře jsou ve výchozím stavu domovská složka a kapacita je 1. Před instalací je můžeš změnit přes `export AI_HUB_WORKER_ROOTS='/srv/ai-hub-work:/home/me/projects'` a `export AI_HUB_CAPACITY=2`. Další proměnné popisuje [konfigurace workeru](docs/workspaces.md#spuštění-workeru). Po změně konfiguračního souboru restartuj službu.

```sh
ai-hub-worker status
ai-hub-worker start
ai-hub-worker stop
ai-hub-worker restart
ai-hub-worker logs
# Spouštění po startu stroje a běh i po odhlášení:
sudo loginctl enable-linger "$USER"
```

Instalátor přidá příkaz `ai-hub-worker` do `~/.local/bin`. Pokud tento adresář nemáš v PATH, spusť `export PATH="$HOME/.local/bin:$PATH"` a přidej tento řádek do konfigurace svého shellu. Nápovědu zobrazíš přes `ai-hub-worker --help`, odinstalaci spustíš přes `ai-hub-worker uninstall`.

U již nainstalovaného workeru doplníš příkaz bez přeinstalace:

```sh
curl -fsSL https://raw.githubusercontent.com/Pajimyr/ai-hub/main/scripts/worker.sh | bash -s -- install-command
```

Odinstalace zastaví službu a odstraní kód, konfiguraci i ovládací příkaz. Pracovní data v `~/.local/share/ai-hub-worker`, MySQL záznamy, projekty a přihlášení CLI ponechá. Registraci workeru odeber zvlášť v AI Hubu.

```sh
curl -fsSL https://raw.githubusercontent.com/Pajimyr/ai-hub/main/scripts/worker.sh | bash -s -- uninstall
```

Před opětovnou instalací nebo změnou verze si bezpečně ulož původní `AI_HUB_WORKER_TOKEN` z konfigurace. Worker odinstaluj a token použij při nové instalaci, aby zůstala zachovaná identita a MySQL namespace. Při změně tokenu worker připoj v AI Hubu jako nové zařízení. Instalace používá větev `main`; jinou větev, tag nebo commit lze zvolit přes `export AI_HUB_WORKER_REF=…`. Skript nespouštěj přes `sudo`.

### Electron

```sh
npm run electron
```

Okno nad stejným Next.js serverem a skutečným backendem (běžící použije, jinak spustí `dist/web/server.js` přes Electron jako Node). Token v lokální SQLite databázi se vytvoří při startu backendu a okno ho použije pro přihlášení. Linuxový AppImage vytvoří `npm run dist:linux`.

Ubuntu navíc chce jednou nastavit sandbox:

```sh
sudo chown root:root node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
```

### Struktura a ověření

- `src/app`: kořenový layout, stránka a samostatné Next.js Route Handlers pro všech 19 původních API endpointů. Interaktivní workspace se načítá v browseru, aby URL hash, uložený sidebar a portály fungovaly stejně jako před migrací.
- `src/web`: původní komponenty, hooky a nezměněné CSS.
- `src/server`: původní backend obnovený z historie před `1815fa1`, včetně Claude Agent SDK, Codex app-serveru, úložiště, schvalování a příloh. `next-api.ts` zajišťuje autentizaci, validaci, streamování a sdílený Effect runtime; `runtime.ts` udržuje jednu instanci služeb i při vývojovém reloadu. `http.ts` a `application.ts` zůstávají pro volitelné samostatné API. Next.js ji připraví při startu přes `src/instrumentation.ts`. `main.ts` zůstává volitelným samostatným vstupem pouze pro API.
- `src/shared`: původní schémata a pomocné funkce společné webu i backendu. `src/core` obsahuje původní Harness rozhraní a Codex SDK implementaci.
- `scripts/prepare-web-assets.mjs`: z původního SVG vytváří obě rychlosti animace a kopíruje lokální PDF worker. Spouští se automaticky před vývojem i buildem.
- `npm test`: původní parsery, stav, řazení threadů a slash příkazy plus integrace skutečného API (přihlášení, ochrana Origin, streamované Demo odpovědi, zápis dat, soubory a schvalování).
- `npm run test:e2e`: produkční build a prohlížečové testy se skutečným backendem v dočasné datové složce. Ověřují thready, zprávy, schvalování, přílohy, PDF worker, nastavení, zkratky a úzké rozložení. Osm screenshotových kontrol porovnává desktop, úzké okno, nastavení a nabídku modelů s původním Vite webem v obou motivech. Potřebují Chrome; vlastní cestu lze zadat přes `CHROME_PATH`. Pouze externí GitHub issue návrhy mají v testu pevnou odpověď.

Vite slouží pouze jako závislost Vitestu; web sestavuje a spouští Next.js. Původní backendové testy byly obnoveny spolu s backendem.

## Browser u threadu

Tlačítko **Browser** v horní liště otevře pravý panel. Stejnou stránku vidíš ty i agent. Můžeš zadat URL, klikat do náhledu, psát a scrollovat. Agent má automaticky interní MCP `ai_hub_browser` s nástroji pro otevření stránky, snapshot přístupnosti, screenshot, kliknutí, vyplnění, klávesy, scroll a JavaScript v kontextu stránky. Snapshoty poskytují reference `ref=e2` a maskují hodnoty heslových polí.

Browser běží na serveru AI Hubu, také při připojení vzdáleného workeru. `localhost` proto znamená server AI Hubu. Každý thread a workspace má vlastní cookies a úložiště. Session zůstává mezi tahy agenta a při přepnutí threadu, končí zavřením browseru, po 30 minutách nečinnosti nebo restartem serveru. Najednou může běžet osm session.

Při prvním otevření se automaticky stáhne Chromium. Pro přípravu bez čekání použij `npx playwright-core install chromium`; systémové knihovny na Linuxu připraví `npx playwright-core install-deps chromium`. Vlastní Chromium lze vybrat pomocí `AI_HUB_BROWSER_EXECUTABLE`. Chromium běží se sandboxem; v prostředí, které jej nepodporuje, lze explicitně nastavit `AI_HUB_BROWSER_NO_SANDBOX=1`.

MCP credential platí pouze pro aktivní tah a jeden thread. Režim plánování dovoluje prohlížení, nikoli interakce se stránkou. Klikání, psaní a JavaScript v ostatních režimech vyžadují souhlas uživatele, kromě plného přístupu. Browser nemá přístup ke cookies desktopové aplikace ani k jejímu Node.js rozhraní.

Implementace vychází z architektury [T3 Code ServerBrowser](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/preview/ServerBrowser.ts): Playwright na serveru a sdílený náhled místo vložení cizí stránky do iframe.

## Co umí

- **Projekty** jsou lokální složky (pracovní adresář agenta). Nový thread založíš u projektu, nebo bez něj: pak dostane vlastní složku `YYYY-MM-DD-první-slova-id` v datové složce. Projekt jde připnout, archivovat a přesunout; zmizelou složku appka pozná a nabídne „Najít adresář“.
- **Stav threadu se odvozuje z časů, ne ze stavového pole.** Sidebar řadí do sekcí Pinned, Active a Settled, Working a Snoozed jsou sbalené skupiny. Settle thread uklidí (shodí pin i snooze), snooze ho schová do zvoleného času a před ním probudí, když agent potřebuje schválení, odpověď nebo selže. Každou změnu jde vrátit toastem „Zpět“ (`Ctrl+Z`). Pinned se přeskupují tažením.
- Prázdný thread je koncept: nový thread znovu použije poslední prázdný, projekt jde měnit, dokud se nic neodešle.
- Pro každý thread AI, konkrétní model, effort a režim oprávnění. Seznam modelů a úrovní se při startu čte z CLI.
- Odznaky v sidebaru: čeká na schválení, otázka agenta, pracuje, selhalo, nové (nepřečtená odpověď) a „Woke“ po probuzení ze snoozu. Otevření threadu je vymaže.
- Zkratky: `Ctrl+N` nový thread v aktuálním projektu, `Ctrl+Alt+N` bez projektu, `Ctrl+K` hledání, `Ctrl+B` sidebar, `Ctrl+Shift+S` settle, `Esc` zastaví běžící tah.
- Během odpovědi běží animovaný duch (`dusik_animace.svg`), při přemýšlení dvakrát rychleji.
- `#` nabídne issues z GitHub repozitáře složky. Vybrané číslo se zvýrazní a model k němu dostane název a odkaz. `Esc` nechá `#` jako obyčejný text. Potřebuje přihlášené `gh`.
- Náhledy příloh: obrázky, PDF, text a kód, kancelářské dokumenty (převádí LibreOffice).
- Žádosti o schválení příkazů a úprav, otázky od agenta, „Povolit pro tento chat“.
- Průběžný text, volání nástrojů s výstupem, stav, časomíra a tokeny.
- Přerušení tlačítkem nebo `Esc` ukončí CLI i běžící příkaz. Konverzace pak pokračuje v téže session.
- Fronta zprávy během odpovědi, nastavení.
- `/` otevře nabídku příkazů (šipky, `Tab`/`Enter`, `Esc`). Claude: vše, co hlásí CLI. Codex: tvoje skilly.
- Přílohy: tlačítko, přetažení nebo vložení ze schránky, 10 souborů po 20 MB.
- Hledání v threadech (`Ctrl+K`) v názvech i textu zpráv, bez ohledu na diakritiku.
- Nastavení je modální okno (výchozí model, effort a oprávnění, vzhled, projekty, archiv) a ukládá se hned.

## Aktualizace desktopové aplikace

Linux AppImage kontroluje nové stabilní GitHub releasy po startu a každých šest hodin. V aplikaci nabídne stažení a potom restart s instalací. Ruční kontrola je v Nastavení → Obecné → Aktualizace aplikace. Zavření aplikace samo aktualizaci nenainstaluje.

První verzi s updaterem je potřeba stáhnout ručně; dřívější sestavení updater nemají. Webový server a samostatné workery se tímto způsobem neaktualizují. Postup vydání a ověření je v [docs/updates.md](docs/updates.md).

## Workspaces

Horní lišta přepíná oddělené lokální a serverové workspaces. Správa obsahuje členství, MCPs, katalog skills, workery a u serverové varianty webhook pipelines s historií a obnovou po výpadku. Serverové workspaces zadávají práci samostatným workerům přes `npm run worker`. Stávající data zůstávají v původním lokálním workspace.

Spuštění, pozvánky, Git checkouty na workerech, konfigurace a omezení jsou v [docs/workspaces.md](docs/workspaces.md).

## Oprávnění

| Režim | Claude Code (`permissionMode`) | Codex (schvalování / sandbox) |
| --- | --- | --- |
| Plánování / Jen čtení | `plan` | `never` / `read-only` |
| Ptát se před akcí (výchozí) | `default` | `untrusted` / `workspace-write` |
| Úpravy bez ptaní / Auto | `acceptEdits` | `on-request` / `workspace-write` |
| Plný přístup | `bypassPermissions` | `never` / `danger-full-access` |

Chování odpovídá samotným CLI. Co máš povolené ve svém nastavení Claude Code, projde bez dotazu i v režimu „Ptát se“, a bezpečné příkazy pro čtení CLI také neschvalují.

„Povolit pro tento chat“ si pamatuje server (příkazy přesně, ostatní nástroje podle názvu) do restartu nebo změny režimu.

## Jak to funguje

Claude běží přes Claude Agent SDK nad nainstalovaným `claude`, Codex přes oficiální `@openai/codex-sdk` a `runStreamed()`. Na každý tah se spustí proces ve vlastní skupině, aby ho šlo celý ukončit. Události jdou do prohlížeče přes SSE.

Data jsou v `~/.local/share/ai-hub/` (jinam přes `AI_HUB_DATA`, port přes `PORT`). Electron používá stejnou složku pro token. Formát má číslo verze: starý `data.json` se přejmenuje na `.bak` a převezmou se jen nastavení. Slovník pojmů je v [GLOSSARY.md](GLOSSARY.md).

## Bezpečnost

Server umí spustit na počítači cokoli. Poslouchá jen na `127.0.0.1`, vyžaduje token (soubor `token` v datové složce) a kontroluje `Host`, `Origin` a `Content-Type`. Vzdálený provoz serverových workspace vyžaduje výslovné nastavení veřejného originu a HTTPS proxy podle [návodu](docs/workspaces.md#server-a-přístup).

## Omezení prototypu

- Příkazy Claude Code, které fungují jen v interaktivním terminálu, v nabídce nejsou nebo nic neudělají.
- Nahrané, ale neodeslané přílohy zůstanou na disku do smazání chatu.
- Nabídka `#` bere nejvýš 200 issues, bez pull requestů.
- Konverzace z terminálového Claude Code se do appky neimportují (historie z verze 1 je pryč, stará data zůstala v `.bak`).
- Časovač snoozu běží na serveru po 15 s, probuzení tedy může přijít s až takovým zpožděním.
- Systémové notifikace, odznak aplikace, paleta příkazů a úzké rozložení jsou mimo rozsah tohoto redesignu.
- Pokud Codex hlásí `bwrap: loopback: Failed RTM_NEWADDR`, jeho sandbox blokuje AppArmor (`kernel.apparmor_restrict_unprivileged_userns`). Týká se to i Codexu v terminálu.
- Příkazy spuštěné na pozadí neběží dál po skončení tahu.
- Fronta zpráv žije jen v otevřené kartě prohlížeče.
- Oxlint je připnutý na 1.94.0, novější binárky padají na procesorech bez AVX2.

### Codex SDK

Existující `CodexHarness` v `src/core/harness` spouští SDK i z Provideru používaného chatem. Obnovuje sessions, streamuje události a předává přerušení. SDK dědí přihlášení, prostředí a konfiguraci Codexu bez požadavku na API klíč. Nativní MCP a skills zůstávají dostupné; volitelné resources nahrazují zděděné MCP servery a předávají obsah skills jako developer instructions včetně cest k souborům.

TypeScript SDK neposkytuje callback pro interaktivní schvalování v UI ani samostatné operace `/compact` a `/review`. Sandbox a approval policy se předávají SDK. `codex app-server` slouží pouze ke zjišťování modelů, skills a zděděné MCP konfigurace, nikoli k exekuci tahů.

Harness zachovává původní kontrakt: metadata `id`, `name`, `company`, inicializaci `run(): void`, `commands.prompt.run(payload)` a `commands.interrupt.run(payload)`. SDK konfigurace, session a streamování patří konkrétnímu `CodexHarness`; serverový Provider překládá SDK události do událostí chatu a čeká přes command `wait`.

### Command payloads a lint

`harness-command/no-constructor` v `npm run lint` zakazuje deklaraci constructoru v implementacích `HarnessCommand`, včetně odvozených rozhraní a tříd. Zakázaný je i prázdný constructor nebo constructor s volitelnými parametry. Pravidlo sleduje relativní importy, aliasy a re-exporty; ostatní třídy mohou konstruktory dál používat.

Vstupy commandu patří do generického payloadu `run(payload)`. `PromptHarnessCommand<Payload>` a `InteruptHarnessCommand<Payload>` předávají tento typ do `HarnessCommand<Payload>`; `Harness` a `HarnessCommands` jej zachovávají pro volající. Výchozí payloady zůstávají `string` a `void`. Codex commandy se vytvářejí bez argumentů. Vstupy dostávají v payloadu; SDK klient a session zůstávají ve stavu konkrétního adaptéru.

### Společné harness commandy

`src/core/harness/commands.ts` definuje kontrakty nezávislé na SDK pro Codex, OpenCode, Claude Code a Pi. Každý adaptér používá své payloady a výsledky přes `HarnessCommand<Payload, Result>`. Commandy se vytvářejí bez constructoru a jejich implementace patří do `run(payload)`.

Codex implementuje `configure`, `startSession`, `resumeSession`, `subscribeEvents`, `prompt`, `runTurn`, `interrupt`, `wait`, `sessionInfo`, `capabilities`, `listModels`, `listSkills`, `listMcpServers` a `readConfiguration`. Configure přijímá všechny podporované SDK volby, session commandy model, reasoning effort, sandbox, pracovní složku, síťové a vyhledávací nastavení i další přístupné adresáře. Prompt podporuje stream, obrázky, AbortSignal, JSON output schema a ostatní SDK turn options. RunTurn poskytuje jednorázový SDK výsledek včetně usage.

```ts
const harness = new CodexHarness()
const state = harness.state
harness.commands.configure.run({ state, options: { config: { developer_instructions: "Project rules" } } })
harness.commands.startSession.run({ state, options: { workingDirectory: "/project" } })
const unsubscribe = harness.commands.subscribeEvents.run({ state, listener: console.log })
try {
  harness.commands.prompt.run({ state, message: "Explain this project" })
  await harness.commands.wait.run(state)
} finally { unsubscribe() }
```

Stejné společné kontrakty existují pro `compact`, `review`, `steer`, `approve`, `forkSession` a `sessionHistory`. Codex je v `capabilities` označuje jako nepodporované TypeScript SDK. Další adaptéry je mohou implementovat podle svého transportu. Modely, skills a MCP konfiguraci Codex zjišťuje stávajícím read-only app-server transportem; všechny tahy dál provádí oficiální SDK. MCP seznam popisuje konfiguraci, nikoli stav připojení serverů.

`CodexHarness` nemá konfigurační constructor, `CodexHarnessOptions` ani `promptContext`. Inicializace, konfigurace, práce se sessions a eventy procházejí výše uvedenými commandy.

### Claude Code SDK Harness

`ClaudeHarness` používá stejné společné command kontrakty a pravidlo bez constructorů jako Codex. Provider chatu spouští SDK pouze přes `configure`, `startSession` / `resumeSession`, `subscribeEvents`, `prompt`, `wait` a `dispose`.

Implementovaných je 20 commandů: základních 14 jako u Codexu, dále `approve`, `compact`, `forkSession`, `sessionHistory`, `listSessions` a `dispose`. Schvalování a odpovědi na otázky dál obsluhuje existující UI. Streamovaný vstup zůstává otevřený, dokud tah neskončí, aby SDK mohlo doručit permission odpovědi. Přerušení zamítne čekající approvals, zavře SDK query a server počká na ukončení skupiny procesů.

Přihlášení Claude Code, MCP a skills se dědí ze stávající konfigurace. Configure přijímá SDK `Options`, včetně modelu, effort, permission mode, systémových instrukcí, MCP serverů, pluginů a structured output. `listSkills` vrací SDK `supportedCommands()`, tedy skills i vestavěné slash příkazy. Discovery modelů, commandů a MCP používá SDK control metody bez modelového promptu. Compact odesílá nativní `/compact`; fork a historie používají přímo SDK funkce. Review a steering tento adaptér v capabilities nehlásí jako dostupné.

Příklad pro Claude má stejný postup jako Codex: vytvořit `new ClaudeHarness()`, vzít `state`, nakonfigurovat a otevřít session commandem, přihlásit listener a spustit prompt. `runTurn` vrací finální SDK result, `sessionInfo` místní stav session. Kontrakty jsou v `commands.ts`; SDK typy jsou jen v konkrétní implementaci.
