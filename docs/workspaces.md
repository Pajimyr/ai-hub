# Workspaces

Implementace rozhodnutí z [mapy #3](https://github.com/Pajimyr/ai-hub/issues/3) a rozhodovacích ticketů #4, #5, #6, #8 a #9. Pro soubory platí uživatelem potvrzený výchozí režim k #27: adresář patří konkrétnímu workeru, přenos přes Git připravuje uživatel a automatická synchronizace souborů není zapnutá.

## Použití

Přepínač v horní liště nabízí dostupné workspaces a odkaz do nastavení. Správa je záložkou **Workspace** ve stávajícím nastavení a obsahuje členy, vzdálené MCPs, katalog a instalované skills, workery, přehled práce a u serverové varianty také pipelines. Přepnutí zachová běžící práci v původním workspace. Projekty, thready, přílohy a nastavení jsou oddělené. Stávající data se objeví v původním lokálním workspace, bez přesouvání či přepisování historie.

Záložka Workspace dělí správu na Přehled, Členové, Nástroje, Workery, Automatizace a Historii. Nový workspace lze založit i z nabídky přepínače.

Lokální workspace má jediného vlastníka a práci zadává přiřazeným workerům. Spravovaný lokální worker běží v procesu aplikace. Existující lokální workspaces jej dostanou automaticky, aby mohly pokračovat v práci. V Nastavení → Workery lze worker zapnout nebo vypnout a nastavit jeho providery, povolené adresáře a kapacitu. Zavření Electronu ukončí server i lokální worker. Serverový workspace může používat lokální worker na zařízení serveru i samostatné vzdálené workery a pokračuje bez otevřeného klienta.

Vlastník workspace, který zároveň provozuje zařízení AI Hubu, vytvoří worker tlačítkem **+ Lokální worker**, vybere providery a adresáře a klikne na **Vytvořit a spustit lokální worker**. Není potřeba kopírovat token ani spouštět terminál. V desktopové aplikaci běží na tomto počítači, při připojení vzdáleným prohlížečem běží na serveru. Ostatní vlastníci serverových workspace tím nezískávají možnost spouštět procesy na zařízení provozovatele.

Provideři se povolují pouze u workerů. Nabídka modelů workspace vychází z povolených providerů jeho připojených a schválených workerů. V threadu lze z této nabídky vybrat model, globální nastavení výchozího providera se nenabízí. Bez workeru zobrazí vytvoření threadu pokyn k jeho zapnutí. Vypnutí lokálního workeru zastaví jeho běžící úlohy a zabrání spouštění dalších. Konfigurace zůstane uložená i po restartu.

Thready si zachovávají sekce, snooze, settle, připínání a schvalování z původního rozhraní. Produktová issues se nezavádějí. Automaticky vytvořené thready se neslučují s prázdným ručním konceptem.

## Server a přístup

Výchozí spuštění zůstává `npm start` na `127.0.0.1:4317`. Server lze provozovat za HTTPS reverzní proxy:

```sh
AI_HUB_INSTALLATION=self-hosted \
AI_HUB_MYSQL_URL='mysql://ai_hub:heslo@mysql:3306/ai_hub' \
AI_HUB_HOST=0.0.0.0 \
AI_HUB_PUBLIC_ORIGIN=https://hub.example.com \
AI_HUB_WORK_ROOT=/srv/ai-hub-work \
npm start
```

`AI_HUB_PUBLIC_ORIGIN` určuje povolený Host a Origin. Proxy musí zachovat Host a podporovat SSE. Vzdáleně používej HTTPS. `AI_HUB_DATA` určuje datový adresář serveru. `AI_HUB_WORK_ROOT` je absolutní základ adresářů pro thready bez projektu **na workerech**, ne adresář synchronizovaný ze serveru. Na každém vybraném workeru musí být tento základ povolený a dostupný.

První účet vlastní původní lokální workspace a používá dosavadní token. Další účet vytvoří vlastník v dialogu správy. Zobrazený přihlašovací odkaz předá konkrétnímu člověku. Přihlášení používá HttpOnly cookie, s HTTPS také Secure. Pozvánka na tento konkrétní účet se musí přijmout. Veřejná registrace není podporována.

Vlastník jmenuje správce, schvaluje workery, maže workspace a navrhuje převod vlastnictví. Nový vlastník převod přijme. Správce spravuje členy, MCPs, skills a pipelines. Člen používá nástroje a zadává práci. Člen schvaluje a zastavuje vlastní běhy, správce a vlastník také cizí. Všichni členové vidí celou práci workspace. Odebrání člena ruší další API přístup i doručování SSE a zastavuje jeho běhy. Odpojený worker obdrží zastavení při dalším spojení z AI Hubu.

Limit režimu v konfiguraci workspace se kontroluje při změně režimu a při každém novém spuštění. Již běžící agent dokončuje zachycenou konfiguraci. Připojení workeru není sandbox: povolené adresáře vymezují pracovní adresáře, pravomoci samotných příkazů určuje režim CLI a systémový účet workeru.

## Spuštění workeru

Pro instalaci jako uživatelskou službu systemd na Linuxu použij [instalační skript v README](../README.md#instalace-samostatného-workeru). Níže je ruční spuštění z checkoutu.

1. Na zařízení workeru vytvoř vlastní token. Stejný token později zadáš do AI Hubu spolu s adresou tohoto zařízení. Instalační skript token vytvoří automaticky.
2. Na zařízení workeru musí být tento checkout, Node 22.13+, `npm ci` a přihlášené požadované CLI.
3. Nastav prostředí a spusť worker:

```sh
export AI_HUB_INSTALLATION=local # SQLite; pro MySQL zvol self-hosted a nastav AI_HUB_MYSQL_URL
export AI_HUB_WORKER_HOST=0.0.0.0
export AI_HUB_WORKER_PORT=4318
export AI_HUB_WORKER_TOKEN='vlastni-dlouhy-nahodny-token'
export AI_HUB_WORKSPACES='id-workspace-a,id-workspace-b'
export AI_HUB_WORKER_ROOTS='/srv/ai-hub-work:/home/me/projects'
export AI_HUB_CAPACITY=2
npm run worker
```

`AI_HUB_WORKER_DATA` je pracovní adresář workeru, výchozí `~/.local/share/ai-hub-worker`. Výchozí úložiště workeru je SQLite v `AI_HUB_WORKER_DATA/ai-hub.sqlite`. Instalátor nabízí `sqlite/mysql`; Enter vybere SQLite. Volitelný režim self-hosted ukládá spool do MySQL. Každý registrovaný worker musí mít vlastní token, vlastní namespace databáze a vlastní pracovní adresář. Stejnou identitu workeru nespouštěj současně ve dvou procesech.

Volitelně lze prostředky vymezit pro každý workspace zvlášť. `AI_HUB_WORKSPACE_ROOTS` je JSON objekt s ID workspace jako klíčem a seznamem absolutních adresářů jako hodnotou. Pokud klíč chybí, použije se `AI_HUB_WORKER_ROOTS`.

4. V Nastavení → Workery → Připojit zařízení zadej adresu workeru a token. AI Hub navazuje HTTP spojení na worker a získá jeho adresáře, dostupné agenty a modely. Vlastník workspace ho následně přiřadí v Přiřazení workerů. Token opravňuje tento AI Hub k zadávání práce v povolených adresářích pod účtem workeru.

Worker sám nenavazuje řídicí spojení na AI Hub a nepotřebuje `AI_HUB_URL`. Ruční spuštění naslouchá ve výchozím stavu jen na `127.0.0.1:4318`; instalační skript nastavuje `0.0.0.0:4318`. Pro připojení přes internet použij HTTPS proxy a přístup k portu vymez na server AI Hubu. Worker odmítá požadavky bez tokenu a požadavky s hlavičkou Origin. Browser MCP během agentního tahu dál používá adresu serveru z `AI_HUB_PUBLIC_ORIGIN`.

Při přechodu ze staršího workeru zachovej jeho token i datovou složku, aktualizuj kód, nastav naslouchající host/port a worker restartuj. V detailu existujícího workeru v AI Hubu vyplň jeho adresu a ulož nastavení. Zachová se registrace i vazby threadů. Starší transport, kdy worker kontaktoval `/api/worker/poll` na Hubu, už není podporovaný.

Automatický výběr bere nejstarší vykonatelnou práci napříč workspace. Ruční výběr offline workeru čeká, práce se automaticky nepřesune. Kapacita platí pro celý worker. Práce nad stejným pracovním adresářem na stejném workeru je postupná. Po prvním přiřazení pokračuje thread na stejném workeru kvůli adresáři a nativní session. Jiný worker lze výslovně vybrat po dokončení nebo opuštění původního běhu; nový pokus dostane historii místo cizí nativní session.

U serverového projektu zadej absolutní cestu na workeru a předem tam připrav Git checkout. Soubory a změny přenášej přes commit/push/pull. Thread bez projektu dostane vlastní adresář pod `AI_HUB_WORK_ROOT`. Přílohy se přenesou samostatně a výsledný text i průběh se uloží do workspace. Arbitrární soubory vytvořené agentem zůstávají na workeru. Pro jejich sdílení použij Git nebo výslovný upload zvoleným nástrojem. Vzdálené procházení adresářů, nabídka GitHub issues z checkoutu a CLI slash příkazy z workeru nejsou v této verzi dostupné; zadání může obsahovat přímo odkazy.

## MCPs a skills

MCP konfigurace obsahuje pojmenované HTTP/HTTPS URL. Lokální MCP procesy se nepřidávají. Claude dostává striktní sadu MCPs workspace, Codex přepis konfigurace pro konkrétní thread. Každý nový běh dostane všechny MCPs a instalované skills daného workspace. Výpadek MCP se nepoužívá jako podmínka plánovače.

Ve Skills jsou oddělené kolekce Nainstalované a Katalogy. Jeden katalog je jeden veřejný HTTPS GitHub repozitář. Po otevření repozitáře vyber konkrétní skills checkboxy, kliknutí na název pouze otevře náhled instrukcí, souborů a revize. „Instalovat vybrané“ vytvoří samostatné kopie jen vybraných skills v uvedeném workspace. Při částečném selhání zůstávají dokončené instalace zachované a lze zopakovat zbývající výběr. Nainstalované názvy se přes katalog nepřepisují.

Aktualizace je samostatná akce u nainstalované kopie: kontrola zdroje, porovnání původních a nových instrukcí a revizí, potom výslovné potvrzení. Zdroj se s instalovanou kopií nesynchronizuje. Odebrání katalogu ponechá kopie, odebrání kopie neovlivní katalog. Kopírování mezi workspace je samostatná potvrzená akce. Běh používá zachycenou verzi a pracovní kopii pod `skill-snapshots`, takže nová instalace nemění jeho soubory.

Katalog má limit 200 skills, hloubku hledání 8 adresářů, nejvýš 1000 souborů a 10 MB na skill. Symlinky se nekopírují. Soukromé repozitáře nejsou podporovány.

## Webhook pipelines

Nastavení workspace sdílí levou navigaci s Obecné, Vzhled a Projekty. Členové, MCP servery, Skills, Workery, Automatizace a Historie používají seznam s detailem vedle sebe; na mobilu se mezi seznamem a detailem přechází tlačítkem Zpět.

Pipeline je lineární seznam agentních, HTTP a schvalovacích kroků. Editor ponechává seznam pipelines viditelný a v detailu zobrazuje přehled kroků, nastavení nebo jeden konkrétní krok. „Použít krok“ upraví koncept; „Uložit pipeline“ uloží celou definici. Přepnutí pipeline nebo zavření s neuloženými změnami vyžaduje potvrzení. Výběr proměnné vkládá na pozici kurzoru do konkrétního pole a nabízí původní webhook a pouze předchozí výstupy. Po změně pořadí zkontroluj číselné odkazy outputs, editor je automaticky nepřepisuje. Editor nabízí filtr nad cestou v události, konkrétní thread nebo klíč odvozený z události a odpovědného správce. Prázdný thread i klíč znamená nový thread pro každou událost. Šablony používají `{{event.issue.title}}` a `{{outputs.0}}`. Výraz se nevyhodnocuje jako kód. HTTP krok nejdřív načte JSON a potom mapuje hodnoty; text webhooku proto nemůže změnit strukturu požadavku. Samostatná šablona v hodnotě zachová také číslo či objekt.

Agentní krok standardně žádá schválení podle režimu `ask` a respektuje limit workspace. HTTP krok obsahuje JSON objekt:

```json
{
  "url": "https://example.com/result",
  "method": "POST",
  "headers": { "Content-Type": "application/json" },
  "body": { "result": "{{outputs.0}}" }
}
```

Doručení jde na `/api/webhooks/<workspace-id>/<pipeline-id>`. Odesílatel musí dodat jednoznačné `X-Event-ID`, pro GitHub se přijímá `X-GitHub-Delivery`. Opakované ID spustí danou pipeline jen jednou. Ruční opětovné spuštění vytvoří nové ID. Volitelné tajemství ověřuje buď `X-Webhook-Secret`, nebo GitHub HMAC SHA-256 v `X-Hub-Signature-256` nad původním tělem.

Události stejného threadu nebo stejného klíče se zpracovávají v pořadí přijetí. Změna definice ovlivní nová spuštění, existující dokončí uloženou verzi. Historie obsahuje vstup, stav, chybu a výstupy. Správce/vlastník může schválit či zrušit čekající spuštění, opakovat selhaný krok nebo vědomě znovu spustit celou událost.

## Výpadky a data

Potvrzená fronta, události, verze konfigurace, průběh workerů, schválení a deduplikace se zapisují na disk. Po restartu serveru se běžící job znovu připojí ke stejnému ID a přehraje uložený průběh. Běh se při odpojení automaticky nestěhuje. Worker při výpadku pokračuje a průběh ukládá do lokálního spoolu, který po spojení doplní. Při pádu samotného workeru je běh přerušený a vyžaduje nový vědomý pokus.

Nejasný HTTP výsledek po restartu nebo chybě spojení přejde do stavu `unknown`. Uživatel ověří účinek a potvrdí dokončení, nebo výslovně dovolí opakování s rizikem dvojího provedení. Úspěšné kroky se při opakování selhaného kroku neopakují. Pozdní výstup opuštěného agenta zůstává u původního běhu, dostupný přes „Průběh běhu“, a neposune pipeline.

Databáze se volí pro celou instalaci, nikoli podle typu jednotlivého workspace:

- `AI_HUB_INSTALLATION=local` používá SQLite v `AI_HUB_DATA/ai-hub.sqlite`. To je výchozí režim lokálního serveru na loopbacku a desktopové aplikace. Workery spravované přímo v aplikaci používají stejnou databázi.
- `AI_HUB_INSTALLATION=self-hosted` vyžaduje `AI_HUB_MYSQL_URL`. Samostatný worker bez konfigurace používá SQLite; MySQL lze zvolit v instalátoru nebo těmito proměnnými. MySQL se automaticky zvolí také při nastaveném MySQL URL, veřejném originu nebo `AI_HUB_HOST` mimo loopback. Při chybě připojení ani zápisu se SQLite nepoužije.

Použij MySQL 8+, databázi vytvoř předem a účtu dovol vytvářet tabulky a číst/zapisovat jejich obsah. Pro větší přílohy a spool nastav na serveru dostatečné `max_allowed_packet`, například `128M`. Přihlašovací údaje v URL musí být URL-encoded. Parametry připojení zpracovává mysql2, včetně TLS přes parametr `ssl`. Pro TLS s ověřením systémovou CA lze přidat `?ssl=%7B%7D`. Pro připojení k MySQL s vlastní CA je potřeba dodat odpovídající TLS konfiguraci; ověřování se automaticky nevypíná.

MySQL používá InnoDB tabulky `ai_hub_documents` a `ai_hub_attachments`. Obsah je stejný jako v SQLite tabulkách `documents` a `attachments`: účty, členství, konfigurace, projekty, thready, zprávy, workery, fronta, pipelines, přihlašovací token, spool a binární přílohy. Stavové dokumenty jsou v databázi uložené jako JSON text. Přílohy se načítají jednotlivě jako BLOB, nikoli všechny do paměti při startu.

`AI_HUB_DATABASE_NAMESPACE` odděluje instalace ve stejné MySQL databázi. Výchozí namespace serveru je `server`, worker má stabilní namespace odvozený z jeho tokenu. Více serverů musí mít odlišné namespace nebo samostatné databáze. Pro worker lze nastavit vlastní stálý název, například `worker-vps-1`. Jeden namespace smí používat pouze jeden proces; připojení drží MySQL advisory lock. Worker se připojuje vlastními údaji a nemusí používat stejnou databázi jako server. Databáze se nikam automaticky nereplikuje.

Při přechodu na MySQL nejdřív zastav původní proces a spusť ho nad stejným `AI_HUB_DATA`, u workeru `AI_HUB_WORKER_DATA`, s novou konfigurací. Původní SQLite se importuje v jedné MySQL transakci včetně všech workspace a příloh a po úspěšném commitu se odstraní. Pokud vybraný namespace už obsahuje odlišná data, import se zastaví a SQLite zůstane zachovaná. Použij prázdný namespace. Opačná migrace z MySQL do SQLite není automatická.

Původní `data.json`, `workspaces.json`, `workers.json`, `pipelines.json`, soubor `token`, `spool.json` a adresáře příloh se importují do zvolené databáze. Zdroj se odstraní až po potvrzeném zápisu. Nečitelný JSON nebo neplatný formát zastaví spuštění a původní soubor zůstane zachovaný. Migrace se dá zopakovat po přerušení. Existující záznam má přednost před starým JSON souborem. Import zachovává přihlašovací tokeny a ID.

HTTP odpověď potvrzující změnu, předání práce workeru a spuštění HTTP kroku pipeline čekají na potvrzený zápis. Při výpadku MySQL server nevrací úspěšná potvrzení; worker při chybě ukládání průběhu přeruší agenty. Po obnovení databáze restartuj dotčený proces. SQLite používá synchronizaci FULL a soubor s oprávněním 0600. Plánovač i úložiště zůstávají určené pro jeden proces řídicího serveru a jeden proces na identitu workeru.

Pracovní adresáře projektů a threadů zůstávají na workeru. Agenti potřebují soubory přímo na disku. Totéž platí pro odvozené pracovní kopie skills a příloh. Server vytváří kopie příloh a náhledy v dočasném adresáři systému a při běžném ukončení je odstraní. Jejich trvalým zdrojem je databáze. Samostatný worker má pracovní kopie pod `files/` a `skill-snapshots/`; obsah doručených úloh zůstává i v databázi spoolu. Nativní sessions a přihlášení providerů nadále spravují jejich CLI. Prohlížeč ukládá místní preference rozhraní do localStorage a přihlášení do cookie.

Pro zálohu lokální instalace zastav server a zkopíruj `ai-hub.sqlite`. U MySQL použij konzistentní zálohu InnoDB, například `mysqldump --single-transaction`. Samostatně zálohuj databáze vzdálených workerů, projektové adresáře a požadované nativní sessions providerů. Horizontální replikace, automatické čištění historie, kvóty, účetní přehled nákladů a externí identity nejsou součástí tohoto prototypu. Testy používají Demo agenta; placené běhy Claude a Codex se při `npm run check` nespouštějí.

Integrační testy MySQL spustíš příkazem `AI_HUB_TEST_MYSQL_URL='mysql://…/testovaci_databaze' npm test`. Testy používají samostatné namespace a ověřují migraci, skutečný zápis před HTTP potvrzením, oddělení workeru, výpadek spojení, přílohy a restart serveru během schvalování. Testovací účet pro simulaci výpadku potřebuje možnost ukončit vlastní připojení.

## Konfigurace providerů workeru

U vybraného workeru rozbal **Nastavení providerů → Konfigurace providera**. Konfiguraci mění provozovatel workeru. Kromě zapnutí lze nastavit název, vlastní cestu k CLI, adresář `CODEX_HOME` nebo `CLAUDE_CONFIG_DIR`, proměnné prostředí, vlastní modely a jejich effort, viditelnost, oblíbené modely a pořadí nabídky. U Codexu jsou dostupné SDK `configOverrides`; u Claude podporované `extraArgs`. Oprávnění, MCP a systémové instrukce nelze těmito argumenty obejít.

Konfigurace se používá při skutečném volání oficiálních SDK. Prázdné cesty a prostředí zachovají nativní přihlášení. Jiný konfigurační adresář umožní použít jiný již přihlášený účet. Každý worker má vlastní konfiguraci; změna nezasahuje do prostředí ostatních workerů ani do už běžícího SDK procesu. U vzdáleného workeru se změny doručí při jeho příštím spojení a použijí pro nové běhy.

Proměnné se ukládají do souboru workerů s oprávněním 0600. Klient dostává jen jejich názvy a maskované hodnoty. Nezměněná maskovaná hodnota při uložení zachová původní hodnotu. Odebrání proměnné obnoví její dědění z prostředí zařízení. Kontrola lokálního CLI ověřuje verzi a stav nativního přihlášení, nespouští AI tah.

Návrh vychází z T3 Code, zejména `packages/contracts/src/settings.ts` a `apps/web/src/components/settings/ProviderInstanceCard.tsx`. Nejde o úplnou kopii T3 Code: konfigurace je jedna pro každý typ providera na workeru, nemá více instancí stejného typu na jediném workeru, T3 shadow-home se sdíleným stavem, instalační/aktualizační a přihlašovací průvodce ani plánovač idle kompakce. Codex SDK neposkytuje obecné argumenty procesu app-serveru. Claude SDK nepřijímá vlastní config directory v pomocných filesystem funkcích pro seznam/historii/větvení sessions a čtení konfigurace; při vlastním home jsou tyto funkce vypnuté. Samotné SDK běhy a resume vlastní home používají.

## Přiřazení workerů k workspace

Nový workspace nemá automaticky vytvořený worker. V Nastavení → Workspace → Obecné → **Workery workspace**, nebo v Nastavení → Workery → **Přiřadit existující worker**, vyber existující zařízení. Vytvoření nového workeru jej také přiřadí k aktuálnímu workspace. Původní přiřazení existujících lokálních workspace se při migraci zachovají.

Přiřazení je vazba více ku více. Stejný worker může obsluhovat více lokálních i serverových workspace, aniž by se kopírovala jeho konfigurace, providery nebo kapacita. Je-li přiřazených více workerů, automatický výběr bere jen přiřazené zařízení s požadovaným providerem, modelem, povolenou cestou a volnou kapacitou. V horní liště lze konkrétní přiřazený worker vybrat ručně. Po prvním přiřazení běhu zůstává thread na stejném workeru kvůli adresáři a nativní session.

Všechny běhy, včetně lokálních, procházejí společnou frontou workerů. Workspace bez přiřazeného workeru nemůže spustit práci. Zadané ID workeru mimo workspace server odmítne. Odebrání přiřazení zastaví práci tohoto workspace na daném workeru; přiřazení k ostatním workspace a konfigurace zařízení zůstanou zachované. Čekající běh ani nativní session se po odebrání automaticky nepřestěhují na jiné zařízení.

Přiřazení spravuje vlastník workspace. Vlastní worker lze nabídnout dalšímu vlastnímu workspace přímo z UI, vzdálený worker se o změně dozví při příštím spojení. Worker cizího provozovatele lze přiřadit pouze tehdy, když tento provozovatel daný workspace zpřístupnil. Prostředí `AI_HUB_WORKSPACES` nadále funguje pro zpřístupnění na vzdáleném zařízení. Lokální pomocné SDK funkce pro čtení sessions a konfigurace se nabízejí pouze tam, kde existuje jednoznačný lokální worker; vzdálený nebo nejednoznačný výběr neposílá tyto dotazy na jiné zařízení.
