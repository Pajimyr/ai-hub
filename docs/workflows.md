# Git pluginy a Mastra workflows

Nová záložka Workflows v nastavení workspace skládá uložené JSON definice z exportů Git pluginů. Orchestrace i spustitelný kód pluginů běží na jednom vybraném samostatném workeru. Hub přijímá události, ověřuje oprávnění a trvale ukládá požadavky k doručení.

Implementace připíná `@mastra/core` na `1.89.0`, `@mastra/libsql` na `1.34.0`, Zod na `4.6.7` a `cron-parser` na `5.10.7`. Projekt vyžaduje Node podle `package.json`, aktuálně alespoň `24.20.0`, a na hubu i workeru dostupný Git. Produkční build obsahuje `apps/desktop/dist/web/worker.js` a skutečně nainstalovaný strom runtime závislostí.

## První workflow

1. Připrav Git repozitář podle [funkčního příkladu](../examples/workflow-plugin/README.md). Plugin musí obsahovat hotový ESM výstup, `ai-hub-plugin.json` a pojmenovaný export `createPlugin`.
2. Nejdřív zaregistruj připojení workeru a přiřaď mu workspace podle [dokumentace workspace](workspaces.md#spuštění-workeru). V části Worker a pluginy vyber jeho připojení a zkopíruj jeho vlastní veřejný klíč. Na workeru nastav `AI_HUB_WORKFLOW_PUBLIC_KEY` na tento klíč a `AI_HUB_PLUGIN_SOURCES` na JSON seznam přesných povolených URL repozitářů. Spusť worker s těmito hodnotami; pokud již běží, restartuj jej.
3. V Automatizace → Workflows výslovně potvrď důvěru repozitáři a nainstaluj jej. Hub načte manifest bez importu pluginu a větev či tag převede na neměnný Git commit.
4. Vyber hlavní worker. Tuto volbu musí na daném serveru provést jeho provozovatel, který je současně vlastníkem workspace. Způsobilý worker musí být přiřazený, schválený, povolený, patřit členovi workspace a hlásit `workflowCapability: 1`.
5. Vytvoř workflow. Vyber exporty nástroje `example/greet`, kroku `example/uppercase` a workflow `example/suffix`, nebo použij pole z [ukázkové definice](../examples/workflow-plugin/workflow.json). Zadej mapování podle následující části a ulož definici.
6. Zapni ruční spouštěč a spusť workflow se vstupem `{"name":"Ada"}`. V historii bude výsledek `{"text":"HELLO ADA!"}`, původní worker, revize definice i Git commity pluginů.

Spravovaný lokální worker zatím běží uvnitř procesu aplikace a nemůže být hlavním workerem pro Git pluginy. Samostatný worker může běžet na stejném počítači a být připojený přes loopback. Výběr staršího workeru bez příslušné capability server odmítne.

## Canvas v nastavení

Uložené workflow s kroky se otevře jako canvas. Vlevo jsou spouštěče, za nimi nativní tools, steps a workflows v pořadí provádění a nakonec výstup. Kliknutí na uzel ukáže jeho export, vstupní mapování a případné chyby. Tlačítko „Upravit krok“ přepne do stávajícího formuláře a zaostří příslušné pole. Člen bez práva úprav má akci „Zobrazit krok“ a formulář zůstane zamčený.

Pohledy Canvas a Formulář používají jeden rozpracovaný draft. Přepnutí ani posunutí plátna nic neukládá. Spojnice ukazují pořadí běhu; datové reference jsou na uzlech a v jejich detailu. Canvas nepřidává větvení ani nový formát definice. Zobrazuje jen skutečně dostupný stav celého posledního běhu, nikoli odhadnuté stavy jednotlivých kroků.

Plátno posouváš rolováním nebo tažením myší. Šipky přesouvají fokus mezi uzly, `+`/`−` mění zoom a `0` vrací 100 %. Tlačítko „Zvětšit“ otevře canvas přes celé okno s přizpůsobením šířce. Escape zavře jen velké zobrazení a vrátí do nastavení. Na úzkém displeji lze plátno posouvat dotykem. Polohy uzlů a zoom nejsou součástí uloženého workflow.

Pro vlastní izolované demo spusť z checkoutu `cd apps/desktop && node scripts/demo-workflows.mjs`. Skript připraví dočasný Git repozitář, skutečný server s Vite frontendem, samostatný worker, podpisový klíč, nainstalovaný plugin a ukázkovou definici. Vypíše přihlašovací URL a workspace URL a uloží je do `/tmp/ai-hub-workflow-demo.json`. Výchozí port je 5192; změníš jej pomocí `AI_HUB_DEMO_PORT`. Žádný AI provider se nevolá. Ctrl+C ukončí oba procesy a smaže dočasná serverová data. Nahrávání prohlížeče je samostatný krok a do produkčního balíčku nepatří.

## Plugin contract

[SDK typy](../src/shared/plugin-sdk.ts) používají nativní Mastra typy. Manifest API verze 1 deklaruje ID pluginu, název, relativní `.mjs` entrypoint a přesné seznamy exportů v kategoriích `tools`, `steps`, `workflows` a `webhooks`. Prázdné kategorie obsahují prázdná pole. Factory `createPlugin(context)` vrací registry nativních objektů pod stejnými jmény. Worker kontroluje chybějící, nadbytečné, duplicitní a neplatné exporty.

Plugin může exportovat celý nativní workflow s vlastními větvemi či paralelními kroky. Webhook export je funkce, která dostane `{headers, body, rawBody}` a vrátí vstup workflow. Hub provede autentizaci a deduplikaci před odesláním. Samotný handler se vyhodnotí až na workeru. `rawBody` zachovává původní JSON text pro podpisy specifické pro providera; ne-JSON HTTP routování není součástí tohoto contractu.

Loader přijímá HTTPS Git URL bez vloženého hesla, query a fragmentu. Lokální absolutní cesta vyžaduje na hubu `AI_HUB_ALLOW_LOCAL_PLUGINS=1`; na workeru musí být její přesná hodnota v allowlistu. To slouží pro vývoj a reprodukovatelné testy bez sítě. Manifest a entrypoint nesmějí být symlinky ani opouštět checkout přes `..`.

Instalace ani načtení nespouštějí npm, build příkazy, lifecycle skripty nebo Git hooks. Hotový plugin používá přesnou verzi Mastry a další runtime závislosti workeru. Dodatečný aplikační kód přibal do ESM výstupu repozitáře; loader neinstaluje závislosti pluginu. Aktualizace změní připnutý commit pro nové běhy. Už přijaté požadavky si zachovají původní definici a commity. Worker ověří commit, stav checkoutu i manifest před importem.

## JSON a mapování vstupů

Definice obsahuje `version: 1`, rostoucí `revision`, stabilní ID, název, přepínač `enabled`, uspořádané `nodes` a `triggers`. Každý node volí typ `tool`, `step` nebo `workflow`, ID pluginu, jméno exportu a JSON vstup. ID kroku musí být v definici jedinečné.

```json
{
  "id": "uppercase",
  "kind": "step",
  "pluginId": "example",
  "export": "uppercase",
  "input": { "text": "{{outputs.greet.text}}" }
}
```

`{{input.cesta}}` čte původní vstup workflow a `{{outputs.idKroku.cesta}}` výstup dřívějšího kroku. Samostatný placeholder zachovává typ JSON hodnoty; placeholder uvnitř textu vytvoří řetězec. Chybějící cesta způsobí viditelnou chybu. Dopředné reference nejsou povolené. Mapování nikdy nevyhodnocuje JavaScript.

Malý compiler vytváří nativní Mastra `.map()` a `.then()`, převádí tool přes `createStep()` a klonuje nativní steps a workflows pro jednotlivé node ID. Mastra provádí běh, validaci schémat a ukládání snapshotů. Vlastní orchestration engine v AI Hubu nevzniká. Composer je v této verzi sekvenční; složitější řízení toku patří do exportovaného nativního workflow. Oficiální [dynamické JSON API Mastry](https://mastra.ai/docs/workflows/dynamic-workflows) nepokrývá vlastní executable step funkce, proto samotné rehydratování dynamické JSON definice tento contract nenahradí.

## Evolu a autorita serveru

`workspacePlugin`, `workspaceWorkflow` a neměnné `workspaceWorkflowRevision` patří pod SharedOwner konkrétního workspace. Synchronizují manifesty, Git commity, JSON definice, odkazy na konfiguraci a volbu hlavního workeru s ID dispatch serveru. Klíče řádků zahrnují workspace, takže stejný plugin či workflow ID může existovat ve více workspace. Ukládání kontroluje očekávanou revizi a odmítá změnu již existující neměnné revize.

Přístupový klíč SharedOwner umožňuje držiteli zapisovat sdílené řádky. Role členů uložené v Evolu proto samy nevynucují oprávnění spouštět kód. Dispatch server navíc používá soukromý `workflow-approvals.json`. Při výběru main workeru provozovatel potvrdí členy a jejich maximální role i identitu připojení workeru. Schválení manifestu a konkrétní definice vzniká při výslovné instalaci a uložení přes oprávněné API tohoto serveru. Změny přijaté synchronizací vyžadují nové místní schválení. Změna endpointu nebo tokenu při zachování worker ID také vyžaduje opětovné potvrzení.

Nového člena nebo vyšší roli pro workflow schválí provozovatel tlačítkem „Potvrdit připojení a oprávnění“ u hlavního workeru. Stejné potvrzení je potřeba po změně jeho připojení. Odebrání člena ruší jeho nové požadavky i běžící práci; odpojený worker obdrží zrušení při příštím spojení. Lokální soubor schválení se nesynchronizuje s Evolu. Obnova nebo přenesení serveru proto zahrnuje vědomé nové schválení, případně obnovu jeho soukromých dat ze zálohy.

`workflowRun` a kurzory plánu používají osobního AppOwner dispatch serveru. Nejsou součástí sdíleného workspace. API zpřístupňuje historii schváleným členům daného workspace. Každý běh nese snapshot definice, vstup, původní worker a připnuté pluginy. Mastra ukládá své snapshoty lokálně na workeru do `AI_HUB_WORKER_DATA/mastra/<workspace>/<run>.db`; worker neotevírá klienta Evolu.

Nové workflow příkazy vyžadují podpis Ed25519. Server podepisuje pouze výslovně schválené připojení. Podpis váže celé tělo na trvalou identitu konkrétního workeru a platí 60 sekund; doručení z trvalé fronty jej před opakováním obnovuje. Hodiny serveru a workeru musí být synchronizované. Podepsaný příkaz pro jiný worker se nedá přehrát na cílovém zařízení. Odvolané připojení smí dostat pouze sanitizované zrušení bez nové práce, nastavení nebo změn přiřazení. Soukromý klíč serveru zůstává v `workflow-signing-key-<workerId>.pem` s oprávněním `0600`, veřejný klíč pro konkrétní připojení ukazuje nastavení. Provozovatel jej na workeru výslovně připne pomocí `AI_HUB_WORKFLOW_PUBLIC_KEY`. Worker potom ověřuje celé mutující příkazy včetně agentních běhů a konfigurace. Starý bearer token sám k jejich odesílání nestačí. Nepodepsaný stavový probe nevrací soukromé výsledky workflows. Worker bez připnutého klíče zachovává původní agentní protokol a nenabízí workflow capability.

Pro více samostatných hub instalací nastav na workeru `AI_HUB_WORKFLOW_PUBLIC_KEYS` na JSON seznam výslovně schválených veřejných klíčů jejich připojení k tomuto workeru, nejvýše 16. Tím lze zachovat sdílené agentní připojení mezi profily. Nesdílej privátní podpisové klíče; přidej veřejný klíč každého oprávněného připojení. Každé zařízení používá vlastní podpisový klíč, takže ani schválený jiný worker nedostává podpisy platné pro toto zařízení. Stávající připojovací tokeny v encrypted SharedOwner jsou součástí původního transportu; podpisové privátní klíče a nové webhook/plugin secrets se do Evolu neukládají. Podepisování nevytváří sandbox pro legitimně spuštěné agenty či pluginy s právy worker OS účtu.

Jeden workspace má jeden dispatch server určený jeho soukromým `workflow-dispatcher-id` a sdíleným `workflowDispatcherId`. Výběr hlavního workeru jej sváže s touto instalací. Další synchronizovaná instalace přijímá konfiguraci, ale sama z ní nespouští webhooky ani plány. Pro jeden datový adresář provozuj jeden aktivní server a pro jednu worker identitu jeden worker proces. Nejde o distribuovaný konsenzus ani podporu souběžných kopií stejného datového adresáře.

## Spouštěče a životní cyklus

Ruční běh vyžaduje přihlášení, aktuální členství, místní schválení účtu a zapnutý ruční trigger. Správce nebo vlastník spravuje definice, pluginy a zrušení; běžný schválený člen může spouštět ruční workflow. Nový požadavek potřebuje jednoznačné `eventId` dlouhé nejvýše 200 znaků. Stejná kombinace workspace, workflow, triggeru a event ID vrací původní běh.

Webhooky jsou dostupné pro serverový workspace na:

```text
POST /api/webhooks/workflows/<workspaceId>/<workflowId>/<triggerId>
```

Pošli JSON tělo a `X-Event-Id` nebo `X-GitHub-Delivery`. Podle konfigurace použij `Authorization: Bearer <secret>`, nebo `X-Hub-Signature-256: sha256=<HMAC-SHA256 raw těla>`. Režim `auth: "none"` musí být nastavený výslovně a umožní veřejné spouštění tohoto webhooku. Ověřovací hlavičky se do plugin handleru nepředávají. Vstup může dále upravit libovolný deklarovaný webhook handler instalovaného pluginu.

CRON používá pět polí a validovanou IANA timezone; výchozí zóna je UTC. Zapnutí a nová revize zahájí plánování od aktuálního času. Server ukládá časový kurzor a jako event ID používá UTC čas plánovaného výskytu. Po výpadku dohání nejvýše jeden výskyt za tick, přibližně za sekundu. Tím omezuje rychlost dohánění; dlouhý výpadek může přesto vytvořit mnoho čekajících běhů. Vypnutí workflow nebo triggeru zastaví přijímání dalších výskytů a nezruší již přijaté běhy.

Webhook listener i scheduler patří běžícímu serveru. Prohlížeč nemusí být otevřený. Zavřený Electron ukončuje svůj server; vypnutý klient webhook nepřijme. Pro trvalé endpointy a CRON použij stále běžící self-hosted server. Při výpadku serveru musí webhook odesílatel doručení opakovat s původním event ID.

## Doručení, restart a zrušení

Nové požadavky se ukládají do trvalé fronty. Offline hlavní worker ponechá viditelný stav `queued`; hub nepřebírá exekuci ani nevybere jiného workera. Dosavadní autentizovaný HTTP worker transport přenáší command ID, neměnné workflow požadavky, výsledky a zrušení. Worker uloží receipt před importem pluginu a spuštěním. Receipt zůstává zachovaný i po potvrzení příkazu, takže opakované doručení ani restart hotový běh znovu nespustí.

Výběr jiného main workeru ovlivní nové požadavky. Existující běh zůstane svázaný s původním workerem; změna jej automaticky nereplayuje ani nepřesouvá. Odvolání oprávnění nebo odstranění workeru ruší jeho práci. Zrušení odpojeného workeru se projeví až po spojení, případně je při jeho odstranění odesláno best effort.

Pád může nastat po externím efektu a před uložením výsledku. Takové běhy mají po obnově stav `interrupted` a automaticky se neopakují. Server také rozpozná dispatch bez potvrzeného trvalého receipt jako nejistý. Tato verze negarantuje exactly-once vedlejší efekty. Pluginy mají používat run ID nebo vlastní idempotency key u externích služeb, které to umožňují. Nový ruční běh má nové ID a může efekt provést znovu.

Zrušení je kooperativní. Plugin handler používá `context.signal`, nativní Mastra steps a tools respektují svůj `abortSignal`. Zrušení nevrací zpět hotové síťové či souborové operace. Pozastavené Mastra workflow má uložený snapshot, ale tato verze nemá akci ani UI pro resume. Operátor jej může zrušit a po posouzení efektů spustit nový běh. Mastra `autoRestartActiveRuns` je vypnuté.

## Secrets a hranice důvěry

Webhook secret nastav pod referencí v nastavení workflow na dispatch serveru. Hodnota zůstává v soukromém souboru `workflow-secrets.json` s oprávněním `0600`; definice v Evolu obsahuje pouze `secretRef`. Nastavení secretu na workeru samo nevyplní secret hubového webhook listeneru.

Executable plugin získává svá nastavení přímo na workeru. `context.secret("SERVICE_KEY")` čte `AI_HUB_PLUGIN_SECRET_SERVICE_KEY`. `configRefs: {"region":"SERVICE_REGION"}` mapuje alias `context.config.region` na hodnotu `AI_HUB_PLUGIN_CONFIG` pod klíčem `SERVICE_REGION`. Hodnoty prostředí workeru se do definic Evolu nekopírují. Plugin nesmí vracet secrets do výstupů nebo chyb, pokud je nechce zveřejnit v historii.

Instalace pluginu je povolení spouštět kód repozitáře. Provozovatel workeru jej musí nezávisle povolit v allowlistu. Hodnota `"*"` povolí libovolný zdroj schválený na hubu a má odpovídající rozsah důvěry; pro běžný provoz použij konkrétní URL. Hub executable plugin neimportuje. Worker kód má pravomoci svého systémového účtu, přístup k jeho souborům, síti a prostředí. Oddělený proces není security sandbox. Potřebnou hranici vytváří samostatný systémový účet či kontejner a jeho konkrétní omezení.

## Původní pipelines

Původní definice, URL `/api/webhooks/<workspace>/<pipeline>`, historie a obrazovka Pipelines zůstávají dostupné. Existující pipeline se automaticky nepřekládá do nového plugin contractu a používá dosavadní engine. Agentní kroky dál zachovávají existující AI Hub thread a worker API včetně oprávnění. Nové Mastra workflows nemění ani neobcházejí toto API a neposkytují zvláštní privilegovaný agentní executor.

Přechod je vědomé vytvoření pluginu a nové JSON definice, nastavení triggeru, ověření výsledků a přepnutí odesílatele na novou URL. Potom vypni původní pipeline. Nenechávej zapnuté oba webhook endpointy pro stejnou externí akci, pokud nemá vlastní deduplikaci. Původní approval/retry/unknown chování se tím bez posouzení nemigruje.

## Ověření a reference

`npm run check` provádí typecheck, lint, unit a integrační testy i produkční build. `npm run test:e2e` pokrývá UI instalaci Git pluginu, výběr workeru, sestavení nativního řetězce, ruční běh, webhook, skutečný CRON a historii. Testy používají lokální Git fixture a skutečnou Mastru; nepotřebují síť ani modelový API klíč.

`npm run test:standalone` kopíruje produkční balíček mimo checkout. Ověří server, autentizaci a Evolu a pak spustí jeho `worker.js` s omezeným PATH. Z offline Git repozitáře spustí tool, custom step i nested workflow, zkontroluje nativní Mastra DB, přesné rozlišení závislostí uvnitř přesunutého balíčku a deduplikaci po restartu. Desktop build stále používá stejné produkční runtime závislosti. Žádný z těchto příkazů nepublikuje release.

Mastra API bylo ověřeno proti nainstalovaným typům a těmto oficiálním zdrojům:

- [Workflows overview](https://mastra.ai/docs/workflows/overview) pro `createStep`, `createWorkflow` a nativní kompozici.
- [Dynamic workflows](https://mastra.ai/docs/workflows/dynamic-workflows) pro hranici JSON definic a executable custom steps.
- [Snapshots](https://mastra.ai/docs/workflows/snapshots) pro nativní stav a perzistenci.
- [Workflow run](https://mastra.ai/reference/workflows/run) pro spuštění a kooperativní zrušení.
- [LibSQL storage](https://mastra.ai/integrations/databases/libsql) pro lokální worker persistence.
