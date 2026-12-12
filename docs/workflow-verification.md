# Ověření refaktoru workflows

Větev `feat/mastra-plugin-workflows` vychází z `upstream/main` na commitu `8a86918bd354b81bdd081c51b32e634f9e10b561`. Remote `origin` i `upstream` ukazují na `Pajimyr/ai-hub`. Lokální ověření proběhlo na Linuxu x64 s Node `26.10.0`; dostupný lokální Node 24 byl starší než požadované minimum `24.20.0`.

## Příkazy a výsledky

Pro všechny příkazy níže byl na začátku PATH `/home/tomas/.local/share/mise/installs/node/26/bin`.

| Příkaz | Výsledek |
| --- | --- |
| `npm run check` | Po přidání canvasu: typecheck, lint bez warnings, 40 souborů / 246 testů a produkční build prošly. |
| `npm run test:e2e` | Závěrečný průchod: 22/22 browser testů prošlo za 2,7 minuty. |
| `npm run test:standalone` | Přesunutý server i worker mimo checkout prošly včetně nativní Mastry a opakovaného doručení po restartu. |
| `xvfb-run -a npm run test:desktop -- --no-sandbox` | Registrace, obnova, profily, logout/login, data, relay invitation mezi izolovanými instalacemi a relay nastavení prošly. |
| `xvfb-run -a npm run test:updater -- --no-sandbox` | Detekce aktualizace, odmítnutí špatného checksumu, retry, výměna a relaunch prošly proti lokálnímu feedu. |
| `XDG_SESSION_TYPE=wayland WAYLAND_DISPLAY=ai-hub-unavailable xvfb-run -a npm run test:display -- --no-sandbox` | Desktop se otevřel přes X11 s nedostupným Waylandem, sandboxem a registrační obrazovkou. |
| `npx electron-builder --linux --dir --publish never` | Linux unpacked balíček prošel; bez publikování. |
| `xvfb-run -a node scripts/test-packaged-desktop.mjs` | Přesunutý desktop otevřel registraci přes lokální protokol i při nedostupném Waylandu. |
| `npm audit --omit=dev --audit-level=high` | 0 zranitelností produkčních závislostí. |
| `sh .codex/plans/graph.sh validate --format json` | Šest plánů, žádné chyby ani varování. |

Build hlásí překročení doporučené velikosti frontend chunku; build projde. Packaging může hlásit chybějící metadata `author`/`description` a vypnutý asar. Tyto zprávy nejsou důkazem chyby spuštění.

## Co ověřují testy

- `workflow-plugin.test.ts`: skutečný lokální Git repo fixture, připnuté commity, manifest/registry, odmítnuté exporty a cesty, mapování, config reference dostupné už při konstrukci factory a skutečná nativní kompozice tool → step → workflow.
- `workflow-data.test.ts`: skutečný Evolu relay, oddělení workspace, synchronizace definic, neměnné revize a odmítnutí zastaralého zápisu.
- `workflow-dispatch.test.ts`: oprávnění, místní schválení nad synchronizovanými rolemi, webhook bearer/HMAC, ruční a cron dispatch, timezone, deduplikace, offline fronta, restart serveru, změna hlavního workeru, odebrání člena/workeru a zrušení. Neplatný synchronizovaný JSON nesmí shodit scheduler.
- `workflow-signature.test.ts`: trvalý Ed25519 klíč s režimem 0600, klíče pro jednotlivá připojení, změna podepsaných polí, jiný issuer a expirace.
- `workflow-worker.test.ts`: skutečný worker proces; odmítnutí nepodepsaných a cizímu zařízení určených příkazů, soukromé výsledky pouze po podepsaném POST, durable receipt, ztracená odpověď, SIGKILL po vedlejším efektu bez replaye a cancel před doručením zachovaný přes restart.
- `workflow-ui.test.tsx`: třináct testů editoru, rolí, instalace, mappingu, řazení, config aliasů, validace, historie a canvasu. Canvas testy ověřují skutečný draft, výběr uzlu, přechod do formuláře s fokusem, členy bez práva úprav, meze zoomu, prázdné a chybné definice, navigaci klávesnicí a velký dialog.
- `test/e2e/workflows.spec.ts`: browser instaluje lokální Git plugin, vybere skutečný main worker, složí tool/step/workflow, spustí ruční běh a ověří historii. Projde také canvas, přizpůsobení velkého zobrazení, Escape zpět do nastavení, přechod z uzlu do formuláře a šířku mobilního layoutu. Test doručí opakovaný webhook a vyčká na skutečný minutový CRON; fixture nepoužívá síťové Git repo ani modelový API klíč.
- `test:standalone`: produkční `worker.js` používá skutečné závislosti přesunutého balíčku i v přítomnosti cizího nadřazeného `node_modules`; kontroluje Mastra DB a restart deduplikaci.

Vitest má nejvýše čtyři souběžné workers. Neomezený počet podle počtu CPU vyčerpal zdroje při souběhu browser, SQLite a skutečných worker fixtures a vyvolal timeouty; limity jednotlivých testů se kvůli tomu nezvyšovaly.

První závěrečný browser průchod měl 21 úspěšných testů a jedno selhání staršího testu slash příkazů. Test čekal na otevřený listbox a stiskl Tab před asynchronním načtením položek. Oprava čeká na konkrétní option; stejnou podmínku používá test issue mentions. Aplikační chování ani timeout se kvůli tomu neměnily.

## Hranice ověření a implementace

Windows/macOS packaging, produkční relay deployment, privátní Git authentication a skutečné volání placených AI providerů nebyly lokálně ověřeny. Regresní harness testy používají deterministický provider fixture. Nevznikl produkční deploy ani release a větev se nemerguje do main.

Nový JSON composer je sekvenční; větvení a paralelismus lze exportovat uvnitř nativního Mastra workflow. Pozastavené workflow má uložený snapshot, ale MVP nemá resume UI. Nové workflows běží pouze na samostatném workeru, nikoli na spravovaném workeru uvnitř hub procesu. Historie se čte přes autoritativní dispatch server; Evolu sdílí konfiguraci, ne soukromé run výsledky.

Původní pipelines jsou zachované se svým dosavadním enginem a URL. Přechod vyžaduje ruční převod definice do pluginu a JSON workflow; automatická migrace jejich approval/retry chování není součástí změny. Git plugin je důvěryhodný executable code s oprávněními OS účtu workeru. Oddělený proces není sandbox. Nejisté vedlejší efekty po pádu se automaticky neopakují a implementace neslibuje exactly-once.

Podrobné provozní pokyny a tradeoffs jsou v [workflows.md](workflows.md). Plán a graf závislostí jsou v [orchestration.md](../.codex/plans/orchestration.md) a [operator-log.md](../.codex/plan-graphs/mastra-data-plus-5-plans-0fb3f27295/operator-log.md). UI upravil delegát Claude Sonnet 5.5; původní UI agent byl zastaven na žádost uživatele a závěrečné E2E převzal root. Nezávislý security reviewer zkontroloval mimo jiné místní autoritu, podpisy pro jednotlivá připojení a sanitizaci zrušení po odvolání oprávnění.
