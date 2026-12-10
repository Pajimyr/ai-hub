# Workspaces

Implementace rozhodnutí z [mapy #3](https://github.com/Pajimyr/ai-hub/issues/3) a rozhodovacích ticketů #4, #5, #6, #8 a #9. Pro soubory platí uživatelem potvrzený výchozí režim k #27: adresář patří konkrétnímu workeru, přenos přes Git připravuje uživatel a automatická synchronizace souborů není zapnutá.

## Pozvánka přes Evolu relay

1. V Nastavení → Evolu relays nastav vlastní relay.
2. Vytvoř workspace typu Sdílené. V Nastavení → Členové → Pozvat uživatele klikni na Vytvořit pozvánku.
3. Zkopíruj celý kód a předej ho druhému uživateli.
4. Příjemce se přihlásí svou identitou. V přepínači workspace otevře Přijmout pozvánku, vloží kód a potvrdí přijetí.

Pozvánka obsahuje klíč konkrétního SharedOwner, ID workspace a adresy relayů. Osobní mnemonic ani přihlašovací údaje workerů neobsahuje. Příjemce uloží přístup do své databáze a přidá uvedené relays ke své konfiguraci. Členství se zapíše pod SharedOwner a objeví se u ostatních členů po synchronizaci. Při čekání na data aplikace zobrazí stav načítání workspace. Stejnou pozvánku lze přijmout opakovaně bez duplicitního workspace nebo změny již přidělené role.

Každá instalace otevírá pouze přihlášený účet a jeho vlastní databázi. Aplikace neprohledává ostatní účty na PC a nezprostředkovává přístup k jejich databázím. Změny workspace přicházejí přes relay a aktualizují otevřené rozhraní. Přijatá data jsou dostupná z lokální kopie i po vypnutí aplikace vlastníka. Osobní workspace se nesdílí.

Pozvánka poskytuje čtení i zápis. Každý její držitel má klíč workspace. Role v aplikaci nejsou kryptografické omezení klíče a odebrání člena ze seznamu tento klíč neodvolá. Skutečné odvolání vyžaduje nový SharedOwner a přesun dat. Pozvánky proto předávej jen zamýšleným spolupracovníkům.

`test/desktop-sharing.test.ts` používá skutečný Evolu relay a dvě oddělené instalační složky. Ověřuje přenos pozvánky, změny oběma směry, soukromá data, opakované přijetí, restart příjemce i odstranění původního lokálního mechanismu. `npm run test:desktop` po buildu ověřuje vytvoření a přijetí kódu přes rozhraní dvou izolovaných aplikací Electronu.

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
AI_HUB_HOST=0.0.0.0 \
AI_HUB_PUBLIC_ORIGIN=https://hub.example.com \
AI_HUB_WORK_ROOT=/srv/ai-hub-work \
npm start
```

`AI_HUB_PUBLIC_ORIGIN` určuje povolený Host a Origin. Proxy musí zachovat Host a podporovat SSE. Vzdáleně používej HTTPS. `AI_HUB_DATA` určuje datový adresář serveru. `AI_HUB_WORK_ROOT` je absolutní základ adresářů pro thready bez projektu **na workerech**, ne adresář synchronizovaný ze serveru. Na každém vybraném workeru musí být tento základ povolený a dostupný.

V Electronu se každý uživatel registruje samostatně nebo obnoví svou identitu pomocí mnemonic. Přístup do sdíleného workspace předá vlastník přenosnou pozvánkou popsanou výše. Nabídka vytváření dalších účtů přihlašovacím tokenem ani výběr lokálních účtů se v rozhraní nepoužívá. Volitelný webový transport má vlastní autentizaci pomocí HttpOnly cookie, s HTTPS také Secure.

Vlastník jmenuje správce, schvaluje workery, maže workspace a navrhuje převod vlastnictví. Nový vlastník převod přijme. Správce spravuje členy, MCPs, skills a pipelines. Člen používá nástroje a zadává práci. Člen schvaluje a zastavuje vlastní běhy, správce a vlastník také cizí. Všichni členové vidí celou práci workspace. Odebrání člena ruší další API přístup i doručování SSE a zastavuje jeho běhy. Odpojený worker obdrží zastavení při dalším spojení z AI Hubu.

Limit režimu v konfiguraci workspace se kontroluje při změně režimu a při každém novém spuštění. Již běžící agent dokončuje zachycenou konfiguraci. Připojení workeru není sandbox: povolené adresáře vymezují pracovní adresáře, pravomoci samotných příkazů určuje režim CLI a systémový účet workeru.

## Spuštění workeru

Pro instalaci jako uživatelskou službu systemd na Linuxu použij [instalační skript v README](../README.md#instalace-samostatného-workeru). Níže je ruční spuštění z checkoutu.

1. Na zařízení workeru vytvoř vlastní token. Stejný token později zadáš do AI Hubu spolu s adresou tohoto zařízení. Instalační skript token vytvoří automaticky.
2. Na zařízení workeru musí být tento checkout, Node 22.13+, `npm ci` a přihlášené požadované CLI.
3. Nastav prostředí a spusť worker:

```sh
export AI_HUB_WORKER_HOST=0.0.0.0
export AI_HUB_WORKER_PORT=4318
export AI_HUB_WORKER_TOKEN='vlastni-dlouhy-nahodny-token'
export AI_HUB_WORKSPACES='id-workspace-a,id-workspace-b'
export AI_HUB_WORKER_ROOTS='/srv/ai-hub-work:/home/me/projects'
export AI_HUB_CAPACITY=2
npm run worker
```

`AI_HUB_WORKER_DATA` je pracovní adresář workeru, výchozí `~/.local/share/ai-hub-worker`. Worker ukládá svou frontu do SQLite v `AI_HUB_WORKER_DATA/ai-hub.sqlite`. Každý registrovaný worker musí mít vlastní token a vlastní pracovní adresář. Stejnou identitu workeru nespouštěj současně ve dvou procesech.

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

Server používá Evolu pro lokální i self-hosted instalaci. `AI_HUB_INSTALLATION` mění výchozí typ workspace, nikoli databázový backend. Data jsou v `AI_HUB_DATA/evolu`; adresář obsahuje identitu s oprávněním 0600 a soubory spravované Evolu. Relay zatím není nakonfigurovaný.

Schémata jsou v `src/shared/evolu`. Serverový interní storage thread hostuje adaptéry Evolu a odděluje jejich asynchronní IO od služeb serveru. Není to vzdálený výpočetní worker. Uživatelé, workery, workspace, členství, pozvánky, pipelines, projekty, thready a zprávy mají samostatné záznamy. Stav front a běhů je rovněž v Evolu. Přílohy jsou rozdělené do bloků. Doplňková metadata zachovávají existující API formát a externí ID.

Každý workspace má náhodný SharedOwner a jeho přístupový klíč je uložený pod identitou instalace. Nastavení patří odvozenému shardu. Server dále kontroluje oprávnění účtů a workerů pro HTTP operace. Členství v tabulce samo o sobě není kryptografické udělení nebo odvolání přístupu. Prohlížečový EvoluAppProvider spravuje svou lokální identitu; operace backendu používají autorizované HTTP API. Není mezi nimi automaticky zapnutá synchronizace.

Samostatný výpočetní worker je aplikace mimo Evolu klienta. Má vlastní SQLite `AI_HUB_WORKER_DATA/ai-hub.sqlite` pro přijaté úlohy, události a potvrzení příkazů. Zápisy používají `synchronous=FULL`; po restartu worker obnoví frontu a nespouští automaticky znovu nedokončené běhy. Jeho registrace, vlastník a přiřazení do workspace zůstávají na serveru v Evolu. Pracovní adresáře, CLI sessions, přihlášení a kopie souborů zůstávají na zařízení workeru.

Před migrací zastav původní server a zálohuj datový adresář. Stará serverová SQLite se otevře pouze pro čtení, importuje do Evolu a přejmenuje na `ai-hub.sqlite.pre-evolu`. Původní JSON soubory a token se po zápisu přejmenují na `.pre-evolu`. Při chybě zůstanou zdroje zachované; import lze opakovat. ID a přihlašovací tokeny se zachovávají. Staré adresáře příloh se importují při startu.

Pro jednorázový import MySQL spusť `npm run migrate:mysql` s původním `AI_HUB_MYSQL_URL`, `AI_HUB_DATABASE_NAMESPACE` a cílovým `AI_HUB_DATA`. Nástroj vyžaduje vývojové závislosti a původní MySQL nemění. Po úspěchu odstraň MySQL proměnné z konfigurace serveru. Produkční server MySQL neotevírá.

Pro zálohu zastav server a zkopíruj celý adresář `evolu`, včetně identity. Bez identity nelze databázi obnovit. Samostatně zálohuj SQLite vzdálených workerů a projektové adresáře. HTTP odpovědi a předání práce čekají na potvrzené uložení. Plánovač je určený pro jeden serverový proces na datový adresář. Testy používají Demo agenta a nespouštějí placená volání.

## Konfigurace providerů workeru

U vybraného workeru rozbal **Nastavení providerů → Konfigurace providera**. Konfiguraci mění provozovatel workeru. Kromě zapnutí lze nastavit název, vlastní cestu k CLI, adresář `CODEX_HOME` nebo `CLAUDE_CONFIG_DIR`, proměnné prostředí, vlastní modely a jejich effort, viditelnost, oblíbené modely a pořadí nabídky. U Codexu jsou dostupné SDK `configOverrides`; u Claude podporované `extraArgs`. Oprávnění, MCP a systémové instrukce nelze těmito argumenty obejít.

Konfigurace se používá při skutečném volání oficiálních SDK. Prázdné cesty a prostředí zachovají nativní přihlášení. Jiný konfigurační adresář umožní použít jiný již přihlášený účet. Každý worker má vlastní konfiguraci; změna nezasahuje do prostředí ostatních workerů ani do už běžícího SDK procesu. U vzdáleného workeru se změny doručí při jeho příštím spojení a použijí pro nové běhy.

Proměnné se ukládají do soukromých záznamů workeru v Evolu. Klient dostává jen jejich názvy a maskované hodnoty. Nezměněná maskovaná hodnota při uložení zachová původní hodnotu. Odebrání proměnné obnoví její dědění z prostředí zařízení. Kontrola lokálního CLI ověřuje verzi a stav nativního přihlášení, nespouští AI tah.

Návrh vychází z T3 Code, zejména `packages/contracts/src/settings.ts` a `apps/web/src/components/settings/ProviderInstanceCard.tsx`. Nejde o úplnou kopii T3 Code: konfigurace je jedna pro každý typ providera na workeru, nemá více instancí stejného typu na jediném workeru, T3 shadow-home se sdíleným stavem, instalační/aktualizační a přihlašovací průvodce ani plánovač idle kompakce. Codex SDK neposkytuje obecné argumenty procesu app-serveru. Claude SDK nepřijímá vlastní config directory v pomocných filesystem funkcích pro seznam/historii/větvení sessions a čtení konfigurace; při vlastním home jsou tyto funkce vypnuté. Samotné SDK běhy a resume vlastní home používají.

## Přiřazení workerů k workspace

Nový workspace nemá automaticky vytvořený worker. V Nastavení → Workspace → Obecné → **Workery workspace**, nebo v Nastavení → Workery → **Přiřadit existující worker**, vyber existující zařízení. Vytvoření nového workeru jej také přiřadí k aktuálnímu workspace. Původní přiřazení existujících lokálních workspace se při migraci zachovají.

Přiřazení je vazba více ku více. Stejný worker může obsluhovat více lokálních i serverových workspace, aniž by se kopírovala jeho konfigurace, providery nebo kapacita. Je-li přiřazených více workerů, automatický výběr bere jen přiřazené zařízení s požadovaným providerem, modelem, povolenou cestou a volnou kapacitou. V horní liště lze konkrétní přiřazený worker vybrat ručně. Po prvním přiřazení běhu zůstává thread na stejném workeru kvůli adresáři a nativní session.

Všechny běhy, včetně lokálních, procházejí společnou frontou workerů. Workspace bez přiřazeného workeru nemůže spustit práci. Zadané ID workeru mimo workspace server odmítne. Odebrání přiřazení zastaví práci tohoto workspace na daném workeru; přiřazení k ostatním workspace a konfigurace zařízení zůstanou zachované. Čekající běh ani nativní session se po odebrání automaticky nepřestěhují na jiné zařízení.

Přiřazení spravuje vlastník workspace. Vlastní worker lze nabídnout dalšímu vlastnímu workspace přímo z UI, vzdálený worker se o změně dozví při příštím spojení. Worker cizího provozovatele lze přiřadit pouze tehdy, když tento provozovatel daný workspace zpřístupnil. Prostředí `AI_HUB_WORKSPACES` nadále funguje pro zpřístupnění na vzdáleném zařízení. Lokální pomocné SDK funkce pro čtení sessions a konfigurace se nabízejí pouze tam, kde existuje jednoznačný lokální worker; vzdálený nebo nejednoznačný výběr neposílá tyto dotazy na jiné zařízení.
