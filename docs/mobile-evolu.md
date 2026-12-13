# Mobilní Evolu milestone

## Stav

PR #86 odstraňuje původní Electron HTTPS bridge a hostovanou WebView. Mobilní React Native UI obnovuje existující účet z mnemonic a přímo synchronizuje přes Evolu relay. Současná verze je **read-only milestone**, ne dokončený mobilní chat.

```text
SecureStore (per-device mnemonic + relay)
  → createAppOwner(mnemonicToOwnerSecret)
  → @evolu/common 8.23.2 / local-first, in-process Db/Shared workers
  → stock expo-sqlite :memory: (useNewConnection)
  ↔ encrypted protocol v1 ↔ existing Evolu relay
  → shared desktop storageSchema → native profile/workspaces/threads/messages
```

Desktop zůstává na `@evolu/common` 8.30.0 a `@evolu/nodejs` 4.6.1. Neprovádí se downgrade jeho databáze. Mobil má izolovaný alias `@evolu/common-mobile` **8.23.2**, bez `^`; Metro a TypeScript směrují i importy sdílených schemas do této verze. `@evolu/react-native-polyfills` **16.1.6** se používá pouze přes JS export `polyfills`, nikoli přes native driver. Secure random poskytuje `expo-crypto.getRandomValues`.

Sdílené `storageSchema` a výchozí relay se importují z desktopového shared modulu. Zachovává se `ai-hub-storage`, AppOwner identity, workspace SharedOwner z `workspaceAccess.secret`, scope a desktopový settings shard `deriveShardOwner(owner, ["settings", scope])`. UI používá stejné synchronizované sloupce a source IDs; žádné domain payloads nepřepisuje, nevytváří účet ani nekopíruje credentials do jiného owneru/shardu. Projekce do UI vybírá pouze zobrazovaná pole, nikoli worker connection tokens či workspace secrets.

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

Test **neověřuje běh expo-sqlite, SecureStore nebo Hermes na iPhonu**. Používá skutečný mobilní Evolu runtime a UI projekci, ale Node SQLite test driver. iOS export a Metro manifest/bundle kontrolují pouze sestavení a doručení. Na dostupném Linux hostu není iOS simulátor ani připojené iOS zařízení; nativní restore, per-device Keychain, fyzické Liquid Glass a opakovaný launch zůstávají neověřené. Nevydávat za splněnou Expo Go runtime akceptaci.

## Workery a další nedodělky

Mobil zatím neposílá worker příkazy ani lokální chat mutace. Načítá pouze jména synchronizovaných workerů.

Existující `/api/worker/command` není mobilní chat API: vyžaduje brokerem připravené Job/TurnRequest, schválené workspace roots, oprávnění, resources, resume session a provider konfiguraci. S `configureProviders !== false` přepisuje workspace/provider konfiguraci; acknowledgements mohou odstranit dokončené job receipts. Přímé napojení druhého brokeru bez koordinace by mohlo porušit oprávnění nebo deduplikaci. Desktopové podepsané workflow commands navíc vyžadují schváleného signer/dispečera. Nejsou obcházeny kopírováním credentials do veřejnějších shards.

**Dosud neimplementováno:** kompatibilní koordinace mobilních worker jobů, durable command receipts a recovery při ztracené odpovědi/uspání aplikace, schvalování, přílohy, vytváření/editace threadů a projektů, správa workspace/invitations/rolí a durable offline data. Jde o nedokončenou část zadání, nikoli o tvrzení, že rozšíření worker protokolu není možné. Před zapnutím side effects musí navazující implementace čekat na legacy mutation `onComplete`, ověřit čtením validaci/visibility, zachovat immutable job IDs a prokázat souběh s desktopem i worker restart.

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
