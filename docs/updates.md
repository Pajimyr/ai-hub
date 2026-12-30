# Aktualizace aplikace

Automatické aktualizace jsou dostupné v Linux AppImage. Aplikace čte stabilní releasy z `Pajimyr/ai-hub` na GitHubu, kontroluje je deset sekund po startu a potom každých šest hodin. Kontrolu lze spustit také v Nastavení → Obecné → Aktualizace aplikace.

1. Oznámení nabídne novou verzi a tlačítko „Stáhnout aktualizaci“.
2. Stahování ukazuje průběh. `electron-updater` ověří SHA-512 z release manifestu. Neúspěšné nebo poškozené stažení aktuální AppImage nepřepisuje a lze je zopakovat.
3. Po stažení nabídne „Restartovat a aktualizovat“. Potvrzení upozorní na uložení rozpracovaných změn a možné přerušení místních agentů.
4. Desktop ukončí svůj server, updater nahradí AppImage a spustí novou verzi. Uživatelská data jsou mimo AppImage a zůstávají na svém místě.

Stažení i instalace jsou výslovné. Samotné zavření aplikace nic nenainstaluje. Release drafty, prerelease verze a downgrade se nenabízejí. Při chybě je dostupné opakování příslušné akce; selhání instalace se pokusí obnovit původní lokální server.

AppImage musí ležet v zapisovatelném adresáři a být zapisovatelná. Updater může změnit soubor obsahující staré číslo verze na nové jméno; vlastní jméno bez čísla verze zachová. AppImage uloženou například pod `/opt` bez oprávnění k zápisu je potřeba přesunout do uživatelského adresáře nebo aktualizovat ručně.

První verzi s updaterem musí uživatel stáhnout ručně. Existující starší sestavení neumějí zjistit dostupnost updateru. Vývojové spuštění, rozbalená aplikace, webový server a samostatné workery tento updater nepoužívají. Jejich aktualizaci provádí provozovatel.

## Balení a server

Desktop spouští server vlastním Electron/Node runtime a přibaleným `tsx`. Nepotřebuje systémový Node. CLI agenti, Git a ostatní nástroje musí zůstat dostupné v prostředí uživatele.

Balení používá skutečné soubory místo ASAR, aby server v podprocesu načetl TypeScript, závislosti a statický web ze stejné verze aplikace. `tsx` je produkční závislost. Uživatelský datový adresář se nebalí.

Zabalená aplikace nepřebírá server, který už na jejím portu spustil jiný proces. Takový server nejprve ukonči. Tím se zabrání tomu, aby po aktualizaci desktop zobrazoval staré UI nebo současně běžely dva servery nad stejnými daty. Vývojové spuštění může stávající server dále používat.

## Vydání

1. Změň `version` v `apps/desktop/package.json` a obou lockfilech na vyšší stabilní SemVer a dostaň změnu do `main`.
2. Vytvoř odpovídající tag `vX.Y.Z` na commitu z `main` a pushni jej.
3. CD ověří tag, testy a sestavení. Po schválení prostředí `production` vytvoří AppImage.
4. Workflow nahraje AppImage i `latest-linux.yml` do draft releasu. Až jsou oba soubory nahrané, release zveřejní. Teprve publikovaný release je nabízen klientům.

`electron-builder` do aplikace vkládá GitHub provider konfiguraci a do `latest-linux.yml` verzi, název souboru, velikost a SHA-512. Bez tohoto manifestu kontrola aktualizací nefunguje. Běžné `npm run dist:linux` pouze sestavuje, nic nepublikuje. Nepřepisuj artefakty již vydané verze; při opravě vydej vyšší verzi.

## Ověření

- `npm run check`: typy, lint, testy včetně stavů updateru a DOM ovládání, web build.
- `xvfb-run -a npm run test:updater -- --no-sandbox`: skutečný `electron-updater` proti dočasnému lokálnímu feedu. Test ověří detekci, odmítnutí špatného hashe, opakování, nahrazení a spuštění testovacího executable. Nikdy nepřepisuje skutečnou uživatelovu AppImage. Na desktopu s displejem lze vynechat `xvfb-run -a`; sandbox flag je jen pro testovací prostředí.
- `npm run dist:linux`: AppImage, přibalené runtime závislosti, provider konfigurace a `latest-linux.yml` v `apps/desktop/release/`.

Lokální integrační test nepokrývá publikování do GitHubu ani skutečný upgrade mezi dvěma veřejnými AppImage releasy. Pro první vydání ověř tento poslední krok na kopiích dvou verzí v zapisovatelném testovacím adresáři.
