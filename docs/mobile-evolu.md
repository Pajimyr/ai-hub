# Mobilní Evolu milestone

## Stav

PR #86 odstraňuje původní Electron HTTPS bridge a hostovanou WebView. Mobilní React Native UI obnovuje existující účet z mnemonic a přímo synchronizuje přes Evolu relay. První commit `6e7e351` byl read-only milestone. Navazující implementace přidává omezený textový chat s nezávislým workerem přes explicitní device grant. Nejde o kompletní mobilní ekvivalent desktopu.

```text
SecureStore (per-device mnemonic + relay)
  → createAppOwner(mnemonicToOwnerSecret)
  → @evolu/common 8.23.2 / local-first, in-process Db/Shared workers
  → stock expo-sqlite :memory: (useNewConnection)
  ↔ encrypted protocol v1 ↔ existing Evolu relay
  → shared desktop storageSchema → native profile/workspaces/threads/messages
```

Desktop zůstává na `@evolu/common` 8.30.0 a `@evolu/nodejs` 4.6.1. Neprovádí se downgrade jeho databáze. Mobil má izolovaný alias `@evolu/common-mobile` **8.23.2**, bez `^`; Metro a TypeScript směrují i importy sdílených schemas do této verze. `@evolu/react-native-polyfills` **16.1.6** se používá pouze přes JS export `polyfills`, nikoli přes native driver. Secure random poskytuje `expo-crypto.getRandomValues`.

Sdílené `storageSchema` a výchozí relay se importují z desktopového shared modulu. Zachovává se `ai-hub-storage`, AppOwner identity, workspace SharedOwner z `workspaceAccess.secret`, scope a desktopový settings shard `deriveShardOwner(owner, ["settings", scope])`. UI používá stejné synchronizované sloupce, source IDs, SHA-256 ID odvození a JSON serializaci (`shared/evolu/records.ts`). Zápisy threadů a zpráv validuje existující shared Thread/Message schema a ukládá je pod workspace SharedOwner. Před zápisem ověřuje obnovené členství a owner ID; smazané thready/zprávy neobnovuje. Každý zápis čeká na legacy `onComplete()` a následným čtením ověří payload a owner. Bez toho se worker nespustí. Účet se nevytváří a credentials se nekopírují do jiného owneru/shardu. Projekce do UI vybírá pouze zobrazovaná pole, nikoli worker connection tokens či workspace secrets.

## Proč legacy + memory

- `@evolu/common` 8.30.0 požaduje C SQL funkce jako `evolu_skiplist_insert`. Stock Expo SQLite je nemá. Samotné `execute/prepare` tedy nestačí.
- Současný `@evolu/react-native` má vlastní native addon; [oficiální upgrade instrukce](https://www.evolu.dev/docs/upgrading) vyžadují development build. Expo Go ho nenačte.
- Ověřený publikovaný pre-core balík `@evolu/react-native` 16.1.6 obsahuje Expo adapter, ale pro diskový encrypted režim výslovně vyžaduje SQLCipher. Stock Expo Go ho nemá; `PRAGMA key` na plain SQLite šifrování nezapne.
- Pre-core common 8.23.2 má sync storage v TypeScriptu/SQL a stále protocol v1. Skutečný test proti 8.30.0 a relay 4.6.1 ověřuje načítání existujících dat; samotná shoda čísla protokolu není důkaz.

Obě vrstvy našeho adapteru odmítnou jiný režim než `memory`. DB a temp storage zůstávají v paměti; každý open má `useNewConnection: true`. Na disk se neexportuje DB, secret ani plaintext cache. SecureStore ukládá identitu a relay s `WHEN_UNLOCKED_THIS_DEVICE_ONLY`. Po restartu nebo odhlášení session cache zmizí a data se musí znovu načíst z relaye. Odhlášení odstraní pouze lokální SecureStore položku; nevysílá smazání Evolu owneru. Původní bridge token není používán.

Offline spuštění bez dříve načtené session proto nezobrazí konverzace. Durable offline režim potřebuje samostatně navržené autentizovaně šifrované checkpointy s obnovou a atomickým zápisem; není nahrazen nešifrovaným SQLite cache.

## Ověřený vertikální průchod

`npm run proof --workspace apps/mobile` vytváří výhradně náhodné syntetické identity a dočasné adresáře. Spouští skutečný Evolu relay 4.6.1 v samostatném worker threadu a desktopový storage runtime 8.30.0. Mobilní runtime 8.23.2 používá stock `node:sqlite` v paměti bez Evolu C extensions a bez SQLCipher.

Ověřuje:

1. Desktop seed profilu, vlastního a sdíleného workspace, threadů a zpráv → relay → mobilní runtime.
2. Workspace SharedOwner a dva odvozené settings shardy; správné scopes v nativní projekci a žádný settings secret v ní.
3. Zavření desktop storage i mobilní repliky → zcela prázdná nová replika obnoví konverzaci jen z relaye. Test vůbec nespouští Electron.
4. Druhá nezávislá identita s existující pozvánkou obnoví sdílenou konverzaci, ale nemá soukromou konverzaci první identity.
5. Odmítnutí neplatných/nešifrovaných relay adres a URL s credentials nebo parametry.
6. Nativní writer přes `onComplete` zapíše thread/zprávy; desktop je dostane přes relay. Skutečný oddělený fixture worker přijme omezený device command a vrátí odpověď. Mobil ji zapíše do stejného workspace; přes relay se objeví v desktopové konverzaci. Workery ani Electron uživatele test neotevírá.

Samostatný integrační test `device-worker.test.ts` ověřuje opt-in, oddělení admin/device tokenů a dvou zařízení, účet/workspace/provider/mode/root a symlink restrikce, schvalování, neměnné job IDs, opakované doručení, restart bez replay, revokaci a cancellation tombstones proti opožděnému submitu. CLI test ověřuje enrollment, soubor 0600, uložení pouze token hash a revoke.

Test **neověřuje běh expo-sqlite, SecureStore nebo Hermes na iPhonu**. Používá skutečný mobilní Evolu runtime a UI projekci, ale Node SQLite test driver. iOS export a Metro manifest/bundle kontrolují pouze sestavení a doručení. Na dostupném Linux hostu není iOS simulátor ani připojené iOS zařízení; nativní restore, per-device Keychain, fyzické Liquid Glass a opakovaný launch zůstávají neověřené. Nevydávat za splněnou Expo Go runtime akceptaci.

## Aktivace workeru

Aktivní uživatelovy worker služby se touto změnou neupravují. Pro mobilní chat musí provozovatel **výslovně** aktualizovat samostatný worker na tuto verzi a povolit konkrétní zařízení. Starý worker tento endpoint nemá; bez env proměnné je nový endpoint vypnutý (404).

V checkoutu s Node 24.20+:

```sh
npm run worker:device -- --file /private/worker/devices.json \
  --account EVOLU_OWNER_ID --workspace WORKSPACE_SOURCE_ID \
  --root /worker/project --provider claude --max-mode ask
```

Účet a source ID workspace mobil ukazuje v připojovacím panelu workeru. Příkaz vydá nový **device ID a jednorázový device token**, do souboru 0600 zapíše pouze SHA-256 hash tokenu a explicitní grant. Můžeš opakovat `--root` a `--provider`. Soubor obsahuje seznam grantů; neukládej ho do Git/Evolu. CLI je administrační nástroj checkoutu; vytvořený privátní soubor lze předat i aktualizovanému standalone workeru.

U tohoto workeru ponech běžnou konfiguraci a přidej `AI_HUB_WORKER_DEVICES_FILE=/private/worker/devices.json`. Restart workeru s touto volbou provádí provozovatel. V mobilu zadej jeho dostupný **HTTPS origin** a **device token**, nikoli hlavní `AI_HUB_WORKER_TOKEN`. Požadavky jdou přímo do workeru, bez Hub serveru nebo Electronu. TLS transport musí poskytovat workerova instalace; aplikace nezřizuje nový centrální proxy/backend. Syntetický lokální test používá HTTP na loopbacku.

Revokace:

```sh
npm run worker:device -- --file /private/worker/devices.json --revoke DEVICE_ID
```

Soubor se načítá znovu při požadavcích a pravidelně pro aktivní běhy. Odebrání nebo změna grantu odmítne další požadavky a signalizuje zrušení jeho aktivních agentů. Device grant je samostatné, explicitní oprávnění provozovatele; worker neodebírá oprávnění automaticky podle změn členství v Evolu. Při odebrání člena musí provozovatel odebrat i jeho grant. Mobil ověřuje obnovené členství před zápisem konverzace.

### Oddělení od desktop koordinátoru

- Pouze `/api/worker/device/state` a `/api/worker/device/command` přijímají device token. Nedává přístup ke stávajícím admin/coordinator endpoints a tyto endpoints nepřijímají hlavní worker token.
- Grant váže účet, workspace, providery, maximální permission mode a adresáře. Adresář musí projít současně grantem i operator roots, včetně realpath/symlink kontroly. Mobil používá `ask` (případně `plan` podle grantu).
- Příkaz nemůže nastavovat provider credentials, workspace allowlist, browser MCP, files, plugin resources, workflows nebo potvrzovat/cancelovat cizí fronty. Operátorovy provider settings zůstávají na workeru.
- Device job IDs jsou jmenně oddělené, payload je neměnný a receipt se ukládá synchronně před spuštěním. Desktop nedostává tyto výstupy a jeho acknowledgements je nemažou. Sdílená kapacita workeru stále platí.
- Receipt zůstává po restartu; rozpracovaný agent se označí interrupted a automaticky se nereplayuje. Zrušení neznámého jobu uloží tombstone, aby ani opožděný síťový submit nezačal vedle opakované akce.

Mobil ukládá connection token a poslední pending run ID pouze do per-device SecureStore. Před side effects uloží receipt a ověří Evolu mutation callbacks/visibility. Po ztracené odpovědi sleduje tentýž běh; neprovádí automatické opakování. Neověřený submit lze zrušit přes durable tombstone. Po opětovném připojení stejného device tokenu lze obnovit poslední worker běh. Odhlášení zařízení odstraní jeho lokální worker connection i identitu; nerevokuje vzdálený grant ani nemaže data na relayi.

## Přesná omezení

- Skutečný iOS Expo Go/Hermes, Keychain restore na zařízení, uspání procesu i fyzický Liquid Glass zůstávají neověřené: tento Linux host nemá iOS zařízení/simulátor. Export bundlu a hostový proof nejsou náhradou.
- Device connections jsou uložené odděleně podle workspace. Původní account-wide SecureStore položka se čte beze ztráty tokenu a receipt; při dalším zápisu se atomicky rozšíří na mapu verze 2 ve stejném klíči. Přepnutí workspace nepřenáší grant ani credentials do jiného workspace. Broad coordinator tokens se z relaye nikdy nepřebírají.
- Textový chat, nové/existující thready, průběžný text, allow once/deny a cancel. Strukturované otázky lze zatím jen odmítnout. Tool eventy jsou v durable receipt workeru, ale kompletní tool/usage UI není implementované.
- Bez CLI session resume; předchozí textový kontext se předává omezeně (posledních 30 zpráv, nejvýše 32k znaků) spolu se system promptem z příslušného privátního settings shardu. Přílohy, workflow a pokročilé desktopové funkce nejsou implementované.
- Bez durable offline archivu/draftů. `onComplete` garantuje lokální viditelnost v memory DB, nikoli relay acknowledgement. Přijatý worker běh má durable receipt na workeru; neodeslaná data mohou po ukončení procesu zmizet, nejsou-li na relayi. Poslední receipt lze z workeru rekonstruovat, nenahrazuje zálohu celé historie.
- Device receipts/tombstones se automaticky nemažou; retence a větší/mnoho běhů vyžadují další práci. Stav používá polling a vrací kumulativní eventy.
- Granty je nutné provozovat a revokovat samostatně podle výše uvedeného postupu. Žádný provozní worker nebyl automaticky upgradován, aktivován nebo restartován.

## Kontroly

```sh
npm run proof --workspace apps/mobile
npm run check
npm run test:e2e
npm run test:standalone
npm run build:desktop
# Synthetic Electron smoke on Linux without a configured setuid sandbox:
cd apps/desktop
xvfb-run -a node scripts/electron.mjs --no-sandbox scripts/test-desktop-local.cjs
```

Žádná z těchto kontrol nesmí číst uživatelské mnemonic nebo účetní data. Metro deployment zachovává existující autorizovaný Expo CLI účet a samostatný service checkout. PR se nemerguje a release se nevydává.

Ověření výsledného toku: `npm run check` (41 souborů / 248 testů, lint, typy, produkční build a iOS export), následný relay/worker proof, finální `npm run check:mobile`, `expo install --check` a relocated `npm run test:standalone` prošly. Kompletní build/check byl spuštěný na Node 24.20.0. Proof zahrnuje také odmítnutí vyššího workspace režimu a pořadí pending credential write → sign-out → odmítnutí pozdního zápisu; nejde o test skutečného Keychainu.

Browser E2E nebylo uzavřené zeleně: první běh skončil 20/22 s HTTP 404/startup problémem, další pokusy narazily na uzavřený Node ReadableStream a startup timeout. Podle aktuální priority se další screenshotové E2E nerozšiřovalo. Pro fyzický iPhone stále platí výše uvedená mezera v ověření.

## Worker discovery a stav HP (2026-12-13)

Mobil čte zapnuté osobní workery a přiřazení `workspaceWorker` z Evolu. Osobní workery přiřazené jinému workspace vyloučí; nezařazené osobní workery nabídne. Přiřazený hlavní worker má přednost. Do UI promítá pouze ID, jméno a validní HTTPS origin; `connection.token` ani tokeny z payloadu se nepřenášejí. Existující SecureStore grant pro aktuální workspace se automaticky ověří serverem. Nalezený worker bez device grantu není prezentován jako chybějící registrace. HTTP 401/403 a neodpovídající grant znamenají chybějící/neplatné povolení, HTTP 404 chybějící device route; síťová chyba znamená nedostupnost. Vypnutá nebo nesouvisející známá registrace nepovolí odeslání přes dříve uložené připojení.

Read-only kontrola lokálního HP Pavilionu: `ai-hub-worker.service` je aktivní, běží z `/home/tomas/.local/lib/ai-hub-worker`, naslouchá HTTP na `0.0.0.0:4319`, operator root je `/home/tomas`. Běžící zdroj má pouze coordinator routes `/api/worker/state` a `/api/worker/command`; device route v něm není. `AI_HUB_WORKER_DEVICES_FILE` není nastaven. Neautorizovaný požadavek na device cestu vrací 401 ze společného coordinator auth handleru, což nedokazuje podporu zařízení. Přímé HTTPS na portu 4319 selže. Tailscale HTTPS na `tomas-hp-pavilion-gaming-desktop-690-00xx-1.tailf2759a.ts.net` směruje na frontend port 3773 a pro device cestu vrací HTML, nikoli device API. Použitelný worker TLS origin tedy nebyl potvrzen.

Přesný postup pro aktuální iPhone, až provozovatel schválí aktualizaci/restart a TLS routing:

1. V mobilním panelu workeru zkopírovat `Účet` a `Workspace`. Zvolit konkrétní projektový adresář pod `/home/tomas`, provider `claude` nebo `codex` a nejvýše potřebný režim `ask`/`plan`.
2. Z checkoutu PR #86 s Node 24.20+ spustit následující příkaz s těmito hodnotami (příkaz vytvoří nový grant, proto se při této opravě nespouštěl):

```sh
npm run worker:device -- \
  --file /home/tomas/.local/share/ai-hub-worker/devices.json \
  --account '<Účet z iPhonu>' --workspace '<Workspace z iPhonu>' \
  --root '<schválený projektový adresář>' --provider '<claude nebo codex>' --max-mode ask
```

3. Provozovatel musí aktualizovat samostatnou instalaci workeru na tuto verzi, zachovat jeho stávající data a konfiguraci, nastavit `AI_HUB_WORKER_DEVICES_FILE=/home/tomas/.local/share/ai-hub-worker/devices.json`, zpřístupnit validní HTTPS origin směrující na worker a restartovat službu. Nesahat na nesouvisející `/home/tomas/projects/ai-hub` checkout.
4. Na iPhonu použít existující worker, jeho HTTPS origin a jednorázový **device token** z příkazu. Token se předává soukromě; hlavní coordinator token se nepoužívá. Existující device grant/token zůstává použitelný a nevyžaduje novou registraci workeru. Pokud má provozovatel pouze hash dřívějšího tokenu a iPhone jej nemá v SecureStore, původní plaintext nelze obnovit.

Během opravy nebyl živý worker změněn, restartován ani autorizován. Identifikátory aktuálního iPhonu a schválený projekt/provider nejsou součástí syntetických fixtures; bez těchto vstupů nelze vyplnit jeho konkrétní grant.
