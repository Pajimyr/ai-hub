# Query vrstva a migrace schématu pro lokální SQLite

Výzkumný ticket [#46](https://github.com/Pajimyr/ai-hub/issues/46), sub-issue mapy [#44](https://github.com/Pajimyr/ai-hub/issues/44).

**Otázka:** čím psát dotazy a verzované migrace nad lokální SQLite (dnes `node:sqlite` `DatabaseSync` v `src/server/database.ts`) v projektu na `effect` ^4.2 a `next` ^16.5. Musí to běžet v route handlerech, v Electronu i ve standalone serveru a později přejít na MySQL bez přepisu dotazů.

## Konvence

- **Fakt** = ověřeno v npm registru (`npm view`, 8. 12. 2026), ve zdrojácích staženého balíčku nebo spuštěním. **Domněnka** = můj závěr, je vždy označená.
- Verze v repu: `effect` 4.2.0, `@effect/platform-node` 4.2.0, `next` 16.5.0, `electron` 45.6.1, `mysql2` ^3.26 (`node_modules/*/package.json`).

## Výchozí stav v repu

- `withDatabase` otevírá pro každou operaci nový `DatabaseSync` a schéma zakládá přes `CREATE TABLE IF NOT EXISTS`. Verzované migrace nejsou (`src/server/database.ts`).
- Route handlery mají `export const runtime = "nodejs"` (např. `src/app/api/folders/route.ts`).
- Electron spouští standalone `server.js` binárkou Electronu s `ELECTRON_RUN_AS_NODE=1` (`electron/main.cjs:28-39`). Dev a `npm start` běží na systémovém Node (`engines: >=22.13`).
- `next.config.mjs`: `output: "standalone"`, `serverExternalPackages` obsahuje `mysql2`.

## Ověřená fakta o prostředí

- Electron 45.6.1 v režimu `ELECTRON_RUN_AS_NODE` hlásí Node **24.23.0**. `node:sqlite` funguje, SQLite 3.54.1, `sqlite.backup` existuje (spuštěno lokálně).
- Systémový Node 22.23.5 má `node:sqlite` i `backup`, ale vypisuje `ExperimentalWarning: SQLite is an experimental feature` (spuštěno lokálně).
- **Důsledek pro nativní moduly (domněnka, ale přímo plyne z faktů výše):** `better-sqlite3` by se musel kompilovat zvlášť pro ABI Node 22 (dev/standalone) a zvlášť pro ABI Electronu s Node 24. Jeden `node_modules` pro oba běhy by nestačil. `node:sqlite` tenhle problém nemá, je zabudovaný.
- Next bundluje závislosti route handlerů. Nativní balíčky jako `better-sqlite3` jsou automaticky v `serverExternalPackages` ([docs v `node_modules/next/dist/docs/app/api-reference/config/next-config-js/serverExternalPackages.md`](https://nextjs.org/docs/app/api-reference/config/next-config-js/serverExternalPackages)). `node:sqlite` je builtin, takže se nebundluje vůbec.

## Kandidáti

### 1. Effect SQL (`effect/sql` + `@effect/sql-sqlite-node`)

- **SQL jádro je v Effect 4 přímo v balíčku `effect`** pod `effect/sql` (`Migrator`, `SqlClient`, `SqlSchema`, `SqlModel`, `Statement`…). Je už v `node_modules/effect/dist/sql`. Samostatný `@effect/sql` (0.52.x) je stará řada pro Effect 3 (peer `effect ^3.22.1`) a pro nás se nehodí ([npm](https://www.npmjs.com/package/@effect/sql)).
- **`@effect/sql-sqlite-node` 4.2.1** (latest, 6. 12. 2026) má jedinou peer závislost `effect ^4.2.1`. **Je postavený na `node:sqlite`**, ne na `better-sqlite3` ([npm](https://www.npmjs.com/package/@effect/sql-sqlite-node), [zdroj `SqliteClient.ts`](https://github.com/Effect-TS/effect/tree/main/packages/sql/sqlite-node)).
  - README vyžaduje **Node ≥ 22.16** kvůli `sqlite.backup()`. Repo má `engines >=22.13`, takže je potřeba ho zvednout.
  - Používá jedno serializované spojení, cache prepared statementů, ve výchozím stavu WAL a busy timeout 5 s. Transakce běží přes `BEGIN IMMEDIATE`, vnořené přes savepointy. Streaming dotazů neumí (hlavička `SqliteClient.ts`).
- **Migrace:** `effect/sql/Migrator` eviduje provedená id v tabulce, pouští jen čekající migrace v transakci, hlídá duplicitní id a souběh (`Locked`). Loadery: `fromRecord` (record `"<id>_<name>": Effect`), `fromGlob`, `fromBabelGlob` a `fromFileSystem` (čte adresář) ([zdroj `Migrator.ts`](https://github.com/Effect-TS/effect/blob/main/packages/effect/src/sql/Migrator.ts)). Migrace jsou TS Effecty, žádný CLI generátor ze schématu.
- **Typová bezpečnost:** dotazy se píšou jako `sql\`…\`` template. Typ výsledku se nekontroluje při kompilaci proti schématu DB. Validuje ho za běhu `Schema` přes `SqlSchema.findAll/findOne/…` nebo `SqlModel.makeRepository` (zdroj `SqlSchema.ts`, `SqlModel.ts`).
- **MySQL:** existuje `@effect/sql-mysql2` 4.2.1 se závislostí `mysql2 ^3.24.6` ([npm](https://www.npmjs.com/package/@effect/sql-mysql2)). Kód pracuje s generickým `SqlClient`. Helpery `sql.insert`, `sql.in` a `sql.update` kompiluje dialekt. Rozdílnou syntaxi (upsert `ON CONFLICT` vs `ON DUPLICATE KEY`) řeší `sql.onDialectOrElse` (`Statement.ts`, `Dialect = "sqlite" | "pg" | "mysql" | …`).
- **Stabilita:** všechny moduly `effect/sql` i `SqliteClient` mají `@stability unstable`.

### 2. Kysely

- `kysely` 0.29.9 je latest, `0.30.0-beta.3` je next ([npm](https://www.npmjs.com/package/kysely)). Typově bezpečný query builder nad ručně psaným rozhraním `Database`. Má vlastní `Migrator`. Dialekty pro SQLite i MySQL sdílí jeden typ, takže dotazy jsou nejpřenositelnější. Upsert se ale i tady liší (`onConflict` vs `onDuplicateKeyUpdate`).
- **`node:sqlite` přímo nepodporuje.** `SqliteDialect` čeká rozhraní ve tvaru `better-sqlite3`: `stmt.reader` a `all(params[])` s polem. `StatementSync` z `node:sqlite` `reader` nemá a parametry bere jako rest argumenty. Platí pro 0.29.9 i 0.30.0-beta.3 (`dist/dialect/sqlite/sqlite-dialect-config.d.ts`). Šlo by to obejít vlastním adaptérem, nebo nasadit `better-sqlite3` s ABI problémem popsaným výše.
- **Effect 4:** `@effect/sql-kysely` 0.48.0 má peer `effect ^3.22.0`, `@effect/sql ^0.52`, `kysely ^0.28.2`, tedy jen Effect 3 ([npm](https://www.npmjs.com/package/@effect/sql-kysely)). Pro Effect 4 oficiální most není.

### 3. Drizzle

- **Stabilní `drizzle-orm` 0.45.4** (latest) nemá ovladač pro `node:sqlite` ani Effect 4. `@effect/sql-drizzle` 0.51.0 je jen pro Effect 3 (peer `effect ^3.22.0`, `drizzle-orm >=0.43.1 <0.50`) ([npm](https://www.npmjs.com/package/@effect/sql-drizzle)).
- **`drizzle-orm` 1.0.0-rc.6** (pre-release z 20. 11. 2026, [GitHub release](https://github.com/drizzle-team/drizzle-orm/releases/tag/v1.0.0-rc.6)) přidává:
  - `drizzle-orm/node-sqlite` (přímo `node:sqlite`),
  - `drizzle-orm/effect-sqlite-node` a `drizzle-orm/effect-mysql2`, postavené nad `@effect/sql-sqlite-node` / `@effect/sql-mysql2` (peer `>=4.0.0`, `effect >=4.0.0`). Migrátor `effect-sqlite-node/migrator` vrací `Effect`.
- Migrace generuje `drizzle-kit` ze schématu v TS jako SQL soubory. Runtime `migrate` je čte z `migrationsFolder` na disku, takže ve standalone buildu by se musely přibalit (např. `outputFileTracingIncludes`) (domněnka podle API).
- Typy jsou nejsilnější: dotazy se odvozují ze schématu. **Schéma je ale vázané na dialekt** (`sqlite-core` `sqliteTable` vs `mysql-core` `mysqlTable`). Přechod na MySQL tedy znamená přepsat definice tabulek a migrace, dotazy zůstanou z velké části stejné.
- `drizzle-kit` latest je 0.31.11, rc 1.0.0-rc.6 ([npm](https://www.npmjs.com/package/drizzle-kit)).

## Srovnání

| Kritérium | Effect SQL 4.2 | Kysely 0.29 | Drizzle 1.0 RC |
|---|---|---|---|
| Typová bezpečnost | runtime přes `Schema`, SQL netypované | compile-time builder | compile-time, odvozené ze schématu |
| Verzované migrace | `Migrator` (TS Effecty, lock, transakce) | `Migrator` (TS) | `drizzle-kit` generuje SQL |
| Effect 4 | nativní, součást `effect` | bez mostu (jen Effect 3) | integrace v RC, nad Effect SQL klientem |
| `node:sqlite` | ano, nativně | ne, potřeba adaptér | ano (RC) |
| Native modul / Electron | žádný | `better-sqlite3`, nebo adaptér | žádný (s `node:sqlite`) |
| Přechod na MySQL | stejný kód, rozdíly přes `onDialect` | jeden typ DB, nejpřenositelnější | nové schéma a migrace |
| Zralost | stabilní vydání, API `unstable` | stabilní | release candidate |

## Doporučení

**Použít Effect SQL: `effect/sql` z Effect 4.2 + `@effect/sql-sqlite-node` 4.2.x nad `node:sqlite`.** Migrace psát jako číslované TS Effecty přes `Migrator.fromRecord`. Výsledky dotazů typovat přes `SqlSchema`/`SqlModel` se `Schema` z `src/shared/schema.ts`. Pro budoucí MySQL je připravený `@effect/sql-mysql2` 4.2.x.

Proč:

- Jediná varianta bez nové runtime závislosti mimo ekosystém Effect a bez nativního modulu. Stejný kód poběží na Node 22 (dev, standalone) i na Node 24 v Electronu.
- Klient je `Layer`/služba, takže sedí do stávající Effect aplikace i do budoucích route handlerů.
- `fromRecord` drží migrace v bundlu. Next standalone pak nemusí přibalovat adresář s migracemi.
- Drizzle 1.0 staví na stejném klientovi. Pokud bude potřeba compile-time typování dotazů, jde ho později přidat nad stejné spojení bez výměny driveru (domněnka podle peer závislostí RC).

Tradeoffy:

- **SQL se při kompilaci nekontroluje.** Překlep ve sloupci se ukáže až za běhu, typy chrání jen dekódování výsledků přes `Schema`. Proti tomu pomáhají testy repozitářů nad `:memory:` DB.
- **API je označené `unstable`** a v minor verzích Effect 4 se může měnit. Verze `effect` a `@effect/sql-*` je potřeba držet v lockstepu (peer `^4.2.1`).
- **`node:sqlite` je na Node 22 experimentální** (varování v logu) a je synchronní: busy wait blokuje event loop. Pro lokální jednouživatelskou instalaci je to přijatelné.
- **Minimální Node se zvedá na 22.16** (`engines`).
- **Přechod na MySQL není úplně zadarmo:** migrace budou per dialekt a dialektově specifická místa (upsert, `RETURNING`, typy sloupců) se musí obalit `onDialectOrElse`. Běžné `SELECT`/`INSERT`/`UPDATE` přes helpery zůstanou beze změny.

Zamítnuto:

- **Kysely** kvůli chybějícímu mostu na Effect 4 a chybějící podpoře `node:sqlite` (nutný adaptér nebo `better-sqlite3` s dvojím ABI).
- **Drizzle teď** kvůli RC stavu Effect integrace a dialektově vázanému schématu. Zůstává jako možná nadstavba po vydání 1.0.
