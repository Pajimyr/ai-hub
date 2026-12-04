# Jak T3 Code řeší hlavní plochu a vzhled

Výzkumný ticket [#11](https://github.com/Pajimyr/ai-hub/issues/11), sub-issue mapy [#10 Redesign ai-hub](https://github.com/Pajimyr/ai-hub/issues/10). Sidebar je mimo rozsah, ten je probádaný zvlášť.

## Zdroj a konvence

- **Zdroj faktů:** lokální checkout T3 Code `/home/tomas/projects/t3code`, commit `1e771a25215f4e6de0690d654f563a6020bf4656` (4. 11. 2026). Jen čteno, nic jsem v něm neupravoval.
- Cesty v sekcích **T3** jsou relativní ke kořeni checkoutu T3 Code. Cesty v sekcích **ai-hub** jsou relativní ke kořeni tohoto repa.
- Čísla řádků platí pro uvedený commit. U ai-hub pro `5a2effb`.
- **Fakt** = přečteno v kódu nebo v `docs/user/*.md` na uvedeném řádku. **Domněnka** = můj závěr nebo odhad, v kódu to takto nestojí. Domněnky jsou vždy označené a sbírám je i na konci.
- Nic jsem nespouštěl. Vizuální dojem (jak to vypadá při běhu) tedy není ověřený, jen to, co říkají třídy a tokeny.

## Nejdůležitější zjištění (shrnutí)

1. **Hlavní plocha je jeden sloupec o šířce `46rem` (736 px)** uprostřed, shodný pro timeline i composer (`apps/web/src/index.css:131`, `:952-957`). Šířka jde přepnout na `72rem` nebo `100 %` (`index.css:2282-2288`). ai-hub má `780px` (`src/web/styles.css:52`), takže je to velmi blízko.
2. **Composer není ve flex sloupci pod zprávami, ale je absolutně položený přes spodek timeline** (`apps/web/src/components/ChatView.tsx:3499-3516`) a timeline si pod něj rezervuje místo (`contentInsetEndAdjustment`, `ChatView.tsx:3476`). Skleněný povrch (`backdrop-blur`) pak nechá zprávy prosvítat. ai-hub má obyčejný flex sloupec.
3. **Zprávy asistenta nemají bublinu, jméno ani avatar.** Hlavička „T3 Code" je jen `sr-only` (`TimelineRowParts.tsx:9-11`). Bublinu má jen uživatel (`bg-message`, `rounded-2xl`, max `80 %`). Časy, kopírování a fork se ukážou až při hoveru (`TimelineAssistantRows.tsx:169-176`, `TimelineUserMessageRow.tsx:1045-1046`).
4. **Nástroje jsou řádky, ne karty:** `text-sm`, výška min `1.5rem`, ikona `size-4` v tlumené barvě, šipka ▸ po pravé straně, detail po rozkliknutí (`WorkLog.tsx:53-93`, `TimelineWorkEntryRow.tsx:399-512`). Sousední řádky se sbalují do skupiny s vlastním scrollem a okrajovým prolnutím (`TimelineWorkGroupRows.tsx:237-270`). ai-hub má rámečky `<details>` s `border` a pozadím (`styles.css:94-101`).
5. **Schválení je řádek v timeline, ne panel nad composerem.** Příkaz je v `<code>`, pod ním žlutý text „Waiting for approval" a inline tlačítka Decline / Approve, ostatní volby v menu „More" (`TimelinePendingApprovalRow.tsx:34-122`, `ComposerPendingApprovalActions.tsx:42-137`). Teprve **otázky agenta** se zobrazují jako banner „přilepený" k composeru (`ChatComposer.tsx:3190-3222`, `ComposerPendingUserInputPanel.tsx`).
6. **Ovládání agenta je v composeru, ne v topbaru.** Model, effort a oprávnění jsou kompaktní „chipy" v patičce composeru (`ComposerControlsBar.tsx:169-252`). Model je jedno tlačítko, které otevře popover se seznamem poskytovatelů vlevo, modely a effort vpravo (`ProviderModelPicker.tsx:406-457`). ai-hub má tři `<select>` v topbaru plus řádek „agentbar" (`src/web/App.tsx:228-278`).
7. **Topbar je tenký (`52px`) breadcrumb**: projekt / (rodič) / název threadu, a vpravo přepínače panelů (`ChatView.tsx:3303-3343`, `ChatHeader.tsx:282-436`). Žádné tlačítko Settle/Smazat, žádný součet tokenů. Akce vlastní threadu jsou v menu po kliknutí na název.
8. **Tokeny:** tmavý canvas je skutečná `#000000`, světlý `#fcfcfc`, jeden akcent (modrý `oklch(0.488 0.217 264)` ve světlém, `oklch(0.571 0.21 264)` v tmavém), okraje jsou poloprůhledné (`white / 8 %`), poloměr základ `0.5rem`, ikony `lucide` s tenčím tahem `1.75`. Povrchy jsou `card` / `surface-raised` / `muted` odvozené z těchže tokenů a oddělené okrajem (`index.css:1113-1228`, `themePalette.ts:397-411`, `index.css:1730`).

---

## 1. Tokeny a typografie

### T3

**Fakty**

- **Základ barev:** semantické proměnné (`--background`, `--foreground`, `--card`, `--popover`, `--primary`, `--secondary`, `--muted`, `--muted-foreground`, `--accent`, `--border`, `--input`, `--ring`, `--error`, `--warning`, `--success`, `--info`) v `apps/web/src/index.css:1113-1228` (`:root`, tmavá varianta `@variant dark` od `:1187`). Do Tailwindu se mapují přes `@theme inline` (začíná na `index.css:177`).
- **Další sémantické vrstvy mimo shadcn základ:** `--message-surface` (bublina uživatele), `--message-action` (tlačítko odeslat), `--secondary-label` (popisky řádků nástrojů), `--icon-muted` (`index.css:1136-1144`), `--code-background` (`:1180`), `--sidebar-*` (mimo rozsah).
- **Světlý režim:** canvas `#fcfcfc`, text `#27272a`, tlumený text `#71717b`, okraj `#e4e4e7`, input `#d4d4d8`, akcent `#1b4ed8` (`packages/shared/src/themePalettes.ts:108-135`). Bublina uživatele `#ebebed` (`apps/web/src/themePalette.ts:408-411`).
- **Tmavý režim:** canvas přepsán na čistě černou `#000000` (`apps/web/src/themePalette.ts:397-402`, `index.css:1192`). Povrchy `#111111`, text `#f5f5f5`, tlumený `#818181`, okraj `#191919`, akcent `#346bf1` (`themePalettes.ts:172-200`). Bublina uživatele `#1e1e1e` (`themePalette.ts:410`). V CSS jsou okraje `white / 8 %` a input `white / 11 %` (`index.css:1212-1213`).
- **Jeden akcent:** `--primary` ≈ modrá, `oklch(0.488 0.217 264)` / `oklch(0.571 0.21 264)` (`index.css:1130`, `:1199`). Stavové barvy (error, warning, success, info) jsou zvlášť (`index.css:1147-1166`) a používají se tlumeně: `--error-surface` je 8 % (světlý) / 16 % (tmavý) průhledná červená (`:1150`, `:1211`).
- **Poloměry:** `--radius: 0.5rem`, odvozené `sm = −4px … 3xl = +12px` (`index.css:1115`, `:289-296`). Ovládací prvky mají `--control-radius: 0.5rem` (`:103`). Bublina uživatele `rounded-2xl`, composer `rounded-2xl`.
- **Sklo:** utility `surface-glass`, `dialog-glass`, `dropdown-glass` kombinují `color-mix` pozadí (`--glass-opacity` 80 %), `blur(12px)` (tmavé `16px`) a `saturate` (`index.css:364`, `:425`, `:454`, `:119-121`, tmavá varianta `:145-149`). Mají fallback bez průhlednosti, když prohlížeč `backdrop-filter` neumí (`index.css:369`, `:401`, `:439`, `:464`).
- **Zrnitost:** tělo má SVG šum s průhledností `0.035` jako pozadí (`index.css:1768-1785`). Poznámka v kódu říká, že je vložený do povrchů, ne jako overlay, kvůli výkonu GPU (`:1761-1767`).
- **Ikony:** `lucide-react`, výchozí tah zeslaben z `2` na `1.75` (`index.css:1726-1732`). Řádky nástrojů naopak vynucují `stroke-2` (`TimelineWorkEntryRow.tsx:413`).
- **Písmo:** `--font-sans` = `-apple-system, BlinkMacSystemFont, "Inter Variable", "Segoe UI", system-ui, sans-serif`, `--font-mono` = `ui-monospace, "SF Mono", …` (`index.css:171-174`). Uživatelská volba je přepisuje za běhu (`apps/web/src/appearanceFonts.ts:73-98`).
- **Velikosti:** kořen je `16px`, ale většina UI je `text-sm` (14 px) nebo `text-xs` (12 px). Pro hustá metadata mají vlastní stupně `text-2xs` 11 px a `text-3xs` 10 px (`index.css:183-186`). Výchozí nastavitelné velikosti: rozhraní 16 (rozsah 12-20), prompt 14, kód 13 (`packages/contracts/src/settings.ts:156-178`). Prompt (`--font-size-prompt`) a kód (`--font-size-code`) se aplikují jen na composer a kódové bloky (`appearanceFonts.ts:90-97`, `index.css:1797-1801`, `ComposerPromptEditorTiptap.tsx:1774`).
- **Tabulární číslice** u časů a čítačů: `tabular-nums` na řádcích nástrojů, časech a nástroji „Working for" (`TimelineWorkEntryRow.tsx`, `TimelineWorkGroupRows.tsx:296`, `TimelineAssistantRows.tsx:171`).
- **Markdown v odpovědi:** bez vlastní velikosti, dědí z okolí. Inline kód `0.85em` na `10 %` pozadí, blok kódu s okrajem a `--muted` pozadím, `0.5rem` poloměr (`index.css:2128-2158`).
- **Odstraňování rozptylu:** scrollbar `6px` (`index.css:92`, `:1850-1866`), skrytý overflow na `body` (`:1740-1743`).
- **Motivy:** vestavěné `t3-chat`, `grove`, `ocean`, `ember`, `iris` plus výchozí „standard" (`packages/shared/src/themePalettes.ts:1`). Motiv se aplikuje přes `html[data-theme-id]` a přepíše tytéž proměnné (`index.css:1325-1363`).
- **Kontrast:** vrstva `--contrast-*` míchá barvy podle posuvníku v nastavení (`index.css:1600-1713`).
- **Šířka sloupce:** `--chat-content-max-width: 46rem`, přepínač `wide` = `72rem`, `full` = `100 %` (`index.css:131`, `:2282-2288`).
- **Lišta:** `--workspace-topbar-height: 52px` (`index.css:123`), v okně Electronu s nativními ovládacími prvky nejméně `40px` (`.wco`, `:154-165`).

**Doc:** `docs/user/appearance.md:1-50` popisuje téma, Cmd+Alt+A, Composer context a Motion (panely se otevírají okamžitě, animace volitelná posuvníkem 0-400 ms).

**Domněnky**
- Že „hustý klidný" dojem vychází hlavně z kombinace `text-sm` na `16px` kořeni, poloprůhledných okrajů a absence stínů (kromě composeru). V kódu to takto nestojí, je to můj výklad.
- Že pro ai-hub stačí převzít jen hodnoty `light/dark` canvas, text, tlumený text, okraj, akcent a poloměr. Zbytek (sklo, zrnitost, `--contrast-*`) je volitelná vrstva.

### ai-hub (stav)

- `src/web/styles.css:1-14`: 10 tokenů přes `light-dark()` (`--bg`, `--panel`, `--raised`, `--text`, `--muted`, `--border`, `--accent`, `--accent-soft`, `--on-accent`, `--danger`), písmo `14px/1.5 system-ui`.
- Tmavé pozadí je `#141416` (`:3`), ne černé. Panel `#1b1b1e`, raised `#232327`.
- Akcent `#7aa2ff` / `#2f5fd0` (`:9`).
- Poloměr natvrdo `8px` (`:24`), `10px` u approval/menu, `12px` u dialogu a bubliny.
- Žádné stavové `*-surface` tokeny, žádné `secondary-label`, `icon-muted`, žádný token šířky sloupce (`780px` je natvrdo, `:52`).
- Ikony: žádná knihovna, texty/emoji (`✓`, `📎`, `■`, `📁`).
- `color-scheme` + `data-theme` přepínač pro světlý/tmavý (`:15-16`, `src/web/App.tsx:172-176`).

---

## 2. Rozložení hlavní plochy a topbar

### T3

**Fakty**

- **Skladba plochy:** sloupec `flex-col` (`ChatView.tsx:3293-3301`), v něm `<header data-chat-header>` (`:3303-3343`) a pod ním `relative flex` oblast se zprávami a overlayem composeru (`:3346`). Pozadí `bg-background`.
- **Header:** `h-[var(--workspace-topbar-height)]` (52 px), vodorovné okraje `--workspace-gutter` (`0.75rem`, od `sm` `1.25rem`, `index.css:137-141`). V Electronu je `drag-region` (`ChatView.tsx:3308-3314`).
- **Obsah headeru:** breadcrumb `nav > ol` s `text-sm`, `font-medium`; předci jsou `text-muted-foreground`, aktuální položka `text-foreground`, oddělovač `/` v `text-icon-muted` (`WorkspaceBreadcrumb.tsx:14`, `:51-52`, `:69`). Položky: **projekt** (favicon `size-3.5` + název, kliknutím nový thread v projektu, `ChatHeader.tsx:297-316`), volitelně **rodičovský thread** (`:322-355`), **název threadu** (`:356-420`).
- **Název threadu** je tlačítko: klik otevírá menu akcí s prodlevou `500 ms` (kvůli dvojkliku = přejmenování, `ChatHeader.tsx:71-72`, `:225-251`), chevron se zobrazí jen při hoveru/fokusu (`:397-401`). Pravý klik otevře stejné menu (`:252-271`). Přejmenování je inline `<input>` s Enter/Escape (`:357-377`, `:272-281`).
- **Odznak původu** („From …") jako `Badge variant="info"` (`ChatHeader.tsx:421-430`), indikátor sdílení pro hosty (`:433`).
- **Přepínače panelů** (pravá strana): tři `Toggle` s ikonami `SquareMenuIcon` (detaily threadu), `PanelBottomIcon` (terminál), `PanelRightIcon` (pravý panel), každý s tooltipem a zkratkou (`components/chat/PanelLayoutControls.tsx:52-129`, použití `ChatView.tsx:3256-3273`).
- **Žádný souhrn tokenů, žádné Settle/Smazat v headeru.** Spotřeba je v panelu detailů threadu (`chat/ThreadDetailsUsage.tsx`, soubor nečten) a volitelném měřiči kontextu, který je ve výchozím stavu vypnutý (`docs/user/composer.md:258-263`, komponenta `chat/ContextWindowMeter.tsx`). Settle existuje jako klávesová zkratka `mod+shift+s` (`packages/shared/src/keybindings.ts:219`) a v menu threadu, ne jako tlačítko v headeru. (Že menu obsahuje i Settle jsem neověřoval, viz domněnky.)
- **Plochy kolem:** pravý panel, terminálový drawer a panel detailů jsou vedle/pod sloupcem (`ChatView.tsx:3257-3273`, `index.css:132` `--thread-details-panel-width: 17.5rem`). Zpráva `ChatBannerLane` (stavy poskytovatele, chyby) je mezi headerem a timeline (`ChatView.tsx:3367-3384`).
- **Prázdný/nový thread (hero):** `DraftHeroHeadline` nadpis `text-2xl` / `sm:text-3xl`, `font-normal`, `tracking-tight`, uprostřed; composer je v tomto stavu svisle vycentrovaný (`chat/DraftHeroHeadline.tsx:415-432`, `ChatView.tsx:3507-3511`).
- **Scroll fade pod headerem:** utility `topbar-scroll-fade` maskuje horní okraj timeline `1.5rem` gradientem (`index.css:469-505`, použití `MessagesTimeline.tsx:1346-1349`).

**Domněnky**
- Že akce Settle/Pin/Snooze patří do menu po kliknutí na název (jako v T3) a nemusí být v headeru. V kódu jsem viděl jen `useThreadActionMenu` (`ChatHeader.tsx:201-207`), obsah menu jsem nečetl.
- Že pro ai-hub je breadcrumb „projekt / thread" zbytečný, protože projekty se mají odstranit (mapa #10). Header by pak mohl obsahovat jen název threadu.

### ai-hub (odpovídající místo)

- `src/web/App.tsx:228-264`: `<header className="topbar">` obsahuje `<h1>`, `ModelPicker` (3 selecty), součet tokenů „Σ ↑ … ↓ …", tlačítko `✓ Settle`/`Znovu otevřít`, tlačítko `Smazat`. CSS `styles.css:46-50` (padding `10px 16px`, `flex-wrap`, spodní okraj).
- `src/web/App.tsx:265-278`: druhý řádek „agentbar" s `📁 cwd` a selectem oprávnění. CSS `styles.css:90-92`.
- `src/web/App.tsx:326-338`: prázdný stav `welcome` (nadpis, text, tlačítko). CSS `styles.css:73`.
- `src/web/App.tsx:217-225`: bannery o spojení a chybě nad topbarem, `styles.css:72`.
- Šířka sloupce `.column` `780px` (`styles.css:52`) se používá pro zprávy, composer i approvals.

---

## 3. Zprávy

### T3

**Fakty**

- **Virtualizovaný seznam** (`LegendList`) v `components/chat/MessagesTimeline.tsx:1307-1352`. Odhad řádku `90`, třída `messages-timeline-scroll scrollbar-gutter-both … overscroll-y-contain` (`:1314`, `:1346-1349`).
- **Odstupy řádků:** `pb-4` pro běžné zprávy, `pb-2` pro odpovědi bez metadat a události, `pb-1` pro seskupené zprávy téhož autora, `pb-1.5` pro „working" a „turn-fold" (`MessagesTimeline.tsx:1436-1453`). Řádky práce (nástroje) mají vlastní odstupy ve `WorkLogBlock` (`WorkLog.tsx:14-36`).
- **Sloupec:** `chat-content-lane` (`max-width: var(--chat-content-max-width)`, `margin-inline: auto`) pro patičku a pomocné řádky (`index.css:952-957`, `MessagesTimeline.tsx:1097`, `:1382`).
- **Zpráva uživatele:** pravé zarovnání (`items-end`), bublina `max-w-[80%] rounded-2xl bg-message text-message-foreground p-3`, při navazování zpráv se zmenšuje roh `rounded-tr-md` / `rounded-br-md` (`chat/TimelineUserMessageRow.tsx:827`, `:856-868`). Média nad textem mají vlastní okrajovou logiku (`:849-855`).
- **Popisek autora** („You", „T3 Code") je `sr-only`, ne vidět (`chat/TimelineRowParts.tsx:9-11`, použito `TimelineUserMessageRow.tsx:852`, `:870-878`, `TimelineAssistantRows.tsx:40`).
- **Akce u zprávy** (kopírovat, upravit, vrátit zpět…) jsou `opacity-0` a objeví se při hoveru, fokusu nebo na dotykovém zařízení (`TimelineUserMessageRow.tsx:1045-1046`). Na širokém kontejneru (≥ 37rem) plavou vlevo od bubliny (`:1018-1027`), jinak pod ní (`:1030-1040`).
- **Dlouhé zprávy** se sbalí na `max-h-44` s přechodem (`TimelineUserMessageRow.tsx:1131`).
- **Značky záměru:** „Sent by T3 Code" v `text-2xs` (`:830-837`), marker pro steer (`:844-848`, `:1048-1063`).
- **Odpověď asistenta:** bez bubliny, `px-1 py-0.5`, přímo `ChatMarkdown` (`chat/TimelineAssistantRows.tsx:37-83`). Pod ní „changed files" blok (`:63-70`) a meta řádek (`:71-79`).
- **Meta řádek asistenta** (kopírovat, fork, čas, stav): `text-xs tabular-nums`, `opacity-0` do hoveru skupiny `group/assistant` (`TimelineAssistantRows.tsx:169-176`, třída skupiny `MessagesTimeline.tsx:1454-1457`). Čas je `formatDayAwareTimestamp` s tooltipem s plným datem (`:191-199`). Stav jiný než „completed" je kapsle `rounded-full border text-3xs font-mono` (`:178-182`).
- **Fronta zpráv** se zobrazuje na konci threadu jako „dashed" zprávy (`docs/user/composer.md:214-239`), s akcemi Send now / upravit / smazat.
- **Hledání ve threadu** (`mod+f`) a minimapa timeline jsou součást plochy (`ChatView.tsx:3346-3366`, `MessagesTimeline.tsx:1353-1360`, `docs/user/keybindings.md:137`).
- **Auto-scroll:** „follow live" s plynulým dojezdem jen když agent pracuje a není `prefers-reduced-motion` (`MessagesTimeline.tsx:1324-1335`). Tlačítko „scroll to end" (`ChatView.tsx:3490-3496`).

**Domněnky**
- Že bubliny bez jména a avatara jsou záměrná cesta k „hustotě". V kódu je to jen `sr-only`, důvod nikde nestojí.
- Že pro ai-hub je nejlevnější převzít: odpověď bez bubliny, uživatele v bublině `80 %`, akce na hover. Fronta zpráv, minimapa a hledání mají vlastní složitost a patří do jiných ticketů (mapa #10: „Not yet specified").

### ai-hub (odpovídající místo)

- `src/web/Messages.tsx:73-138` (`MessageView`): uživatel `article.message.user` (`:86-100`), asistent `article.message.assistant` s viditelnou hlavičkou `provider · model · effort` (`:103-108`) a patičkou (`:114-135`).
- Patička je vždy vidět: duch (`DuchIcon size 34`), popisek aktivity („Píše…"), živý časovač, a tokeny `↑ … · ↓ …` (`:114-135`, `:24-29`).
- CSS: bublina `max-width: 85%`, `padding: 8px 12px`, `border-radius: 12px`, `background: var(--accent-soft)` (`styles.css:55`), odstup `margin-bottom: 18px` (`:54`), patička `12px` muted (`:57-58`).
- Fronta: `article.message.user.queued` s čárkovaným okrajem, popisek „čeká na odeslání…" a odkaz „zrušit" (`Messages.tsx:190-201`, `styles.css:56`).
- Scroll: ruční „stick" při `< 40px` od konce (`Messages.tsx:158-176`).
- Markdown: `react-markdown` + `remark-gfm`, odkazy `target=_blank`, obrázky převedené na odkazy (bezpečnost, `Messages.tsx:10-22`). CSS `.markdown` (`styles.css:59-64`).
- Žádné zvýrazňování syntaxe, žádná virtualizace, žádný fork/kopírovat, žádný čas zprávy (jen `durationMs`).

---

## 4. Nástroje a stav práce agenta

### T3

**Fakty**

- **Řádek nástroje** (`WorkLogRow`): `flex min-h-6 gap-1.5 text-sm leading-relaxed select-none`, ikona v poli `size-6`, popisek `text-secondary-label` s ořezem (`components/chat/WorkLog.tsx:53-81`). Řádek je `rounded-md px-0.5`, interaktivní má fokus kroužkem (`:86-93`).
- **Obsah řádku nástroje** (`SimpleWorkEntryRow`): ikona `size-4 stroke-2` v `text-icon-muted`, zkrácený popis, vpravo volitelné akce, čas a šipka `ChevronRightIcon size-3` s otočením o 90° po rozbalení (`chat/TimelineWorkEntryRow.tsx:399-512`, šipka `:504-509`). Chyby přebarvují ikonu a text na `text-destructive` / `text-warning` (`:357-375`).
- **Rozbalený detail:** `<pre>` `font-mono`, `max-h-64`, velikost z `--font-size-code`, výchozí `text-2xs`, barva `secondary-label` (`TimelineWorkEntryRow.tsx:114-115`, `:550-553`). Rozbalení běží jako panel `mt-0.5 mb-1.5` (`WorkLog.tsx:130-170`).
- **Skupiny nástrojů:** nadpis skupiny je `WorkLogButton` s ikonou a shrnutím, časem (`TimelineWorkGroupRows.tsx:586-632`). Rozbalená skupina je vnitřní virtualizovaný seznam s `maxHeight: min(18rem, 50dvh)`, `rounded-md`, `scroll-fade` nahoře/dole (`:237-270`, `:123`).
- **Živý stav:** řádek „Working for 12s" (časovač) nebo „Working…" (`TimelineWorkGroupRows.tsx:278-310`), „Thinking" s ikonou mozku (`:361-420`), „Compacting for …" (`:346-352`). Stavové řádky mají jen spodní okraj `border-b border-border/60` (`:295`).
- **Animace aktivity:** „shimmer" přes text, `live-tool-shine` 2.2 s, `steps(30)`, zastavená mimo viditelnost a při `prefers-reduced-motion` vypnutá (`index.css:551-578`, `TimelineRowParts.tsx:44-54`, `TimelineWorkGroupRows.tsx:298-302`).
- **Žádný maskot ani vlastní spinner** u běžícího agenta, indikace je text + shimmer.
- **Skeleton při načítání historie:** `role="status"` se třemi řádky ikona + pruh (`MessagesTimeline.tsx:1621-1632`), animace `skeleton` s krokovým pulzem (`index.css:295`).
- **Chybové a stavové bannery:** `Alert` s `surface="glass"`, varianty `error` / `warning`, tlačítko zavřít (`chat/ThreadErrorBanner.tsx:86-125`).
- **Stavové a systémové bannery** nad composerem používají `ComposerBanner` (attached i detached varianta, `chat/ComposerBanner.tsx:40-72`).

**Domněnky**
- Že pro ai-hub dává smysl zachovat ducha jako značku běžícího agenta (rozhodnutí v mapě #10). Ve T3 žádný maskot není, takže „jako v T3" tady neplatí a duch je vlastní prvek. Doporučení: umístit ho do stavového řádku („Working for …"), ne do patičky zprávy.
- Že skupinové sbalení „N tool calls" je největší jednotlivá úspora místa v T3 timeline. V kódu to přímo nestojí, vyplývá to z výšky řádku (`min-h-6`) proti ai-hub `<details>` s rámečkem.

### ai-hub (odpovídající místo)

- `src/web/Messages.tsx:39-51` (`ToolView`): `<details className="tool tool-{status}">`, `summary` s názvem, kódem (summary) a stavem slovy („běží", „hotovo"…), pod tím `<pre>` s detailem a výstupem.
- `styles.css:94-101`: rámeček `1px`, poloměr `8px`, pozadí `--panel`, `summary` `12px`, výstup `max-height: 260px`.
- Stav slovem místo ikony (`Messages.tsx:31-37`), barva stavu přes `.tool-running/.tool-error` (`styles.css:97-99`).
- Žádné seskupování nástrojů, každý má vlastní rámeček.
- Aktivita: `DuchIcon` + `activityLabel` (`Messages.tsx:24-29`, `:115-120`), `src/web/DuchIcon.tsx`.

---

## 5. Schvalování a otázky agenta

### T3

**Fakty**

- **Schválení příkazu/změny/čtení** je řádek timeline (`WorkLogRow` s `wrapLabel`), ne modální okno ani panel:
  - ikona podle druhu (`terminal`, `square-pen`, `eye`, `wrench`, `hammer`), typ je v `APPROVAL_PRESENTATION` (`components/chat/TimelinePendingApprovalRow.tsx:15-32`),
  - detail jako `<code>` `font-mono text-xs`, `max-h-40`, bez zalamování omezení (`:56-65`),
  - pod ním `text-xs` blok: žlutý „Waiting for approval" se štítem, `·`, inline tlačítka (`:67-98`),
  - když proces poskytovatele neběží, místo tlačítek žlutá věta (`:98-102`),
  - volitelný popover „Full access override" (`:103-117`).
- **Tlačítka:** dvě „primární" (`decline`, `accept`) a zbytek v menu „More". Výchozí sada: Cancel, Decline, „Always allow this session", Approve (`chat/ComposerPendingApprovalActions.tsx:26-47`). Inline provedení je `InlineButton` (text, tón default/muted), provedení v composeru je `Button size="xs"` outline / default (`:70-86`). Varování u volby ukazuje trojúhelník a tooltip (`:63-67`, `:88-92`).
- **Při čekajícím schválení** se v composeru změní placeholder: „Send a message to decline and redirect the agent" (nebo „Send feedback to decline this request") (`chat/ChatComposer.tsx:3414-3418`), a časovač a shimmer se vypnou (`TimelineWorkGroupRows.tsx:363-366`).
- **Otázky agenta** (`AskUserQuestion`) jdou do „top drawer" nad composerem: `ComposerBanner.Attachment` > `ComposerBanner.Root variant="info"` s `ComposerPendingUserInputPanel` (`ChatComposer.tsx:3190-3222`). Panel má řádek otázky a volby jako řádky s radio-kroužkem, popiskem `text-sm font-medium` a popisem `text-2xs secondary-label` (`ComposerPendingUserInputPanel.tsx:208-352`, volba `:286-322`). Navigace po otázkách tlačítkem „Previous question" (`ComposerPrimaryActions.tsx:166-168`).
- **Vlastní odpověď** se píše přímo do composeru; placeholder: „Type your own answer, or leave this blank to use the selected option" (`ChatComposer.tsx:3419-3422`). Když jsou jen volby, composer je zamčený („Choose an option above", `:3420-3421`, `:3431-3435`).
- **Historie odpovědí** zůstává v timeline u řádku nástroje (`TimelineWorkEntryRow.tsx:570-625`).
- **Tajné údaje** (`request_secret`) mají vlastní kartu (`chat/SecretRequestCard.tsx`, existence ověřena v adresáři, obsah jsem nečetl).
- **Schválení v podřízeném threadu** (subagent) se zobrazuje nad composerem rodiče (`ChatView.tsx:3545`, `chat/ChildThreadApprovals.tsx`).
- **Oprávnění (runtime mode)** mají 4 stupně: Supervised, Auto-accept edits, Auto, Full access, s ikonami `LockIcon`, `PenLineIcon`, `SparklesIcon`, `ShieldOffIcon` (`chat/runtimeModeConfig.ts:8-33`). Doc: `docs/user/permission-modes.md`.

**Domněnky**
- Že inline schvalování v řádku timeline je pro ai-hub lepší než panel nad composerem, protože uživatel vidí kontext (co agent právě dělal) a zpráva nezmizí z přehledu. V T3 ale schvalování kromě řádku nic nenahrazuje, takže stejný mechanismus by se u ai-hub musel doplnit o upozornění v sidebaru (to je téma sidebar ticketu).
- Že tlačítko „Povolit pro tento chat" z ai-hub odpovídá T3 volbě „Always allow this session" (`ComposerPendingApprovalActions.tsx:29`). Sémantiku jsem nesrovnával.

### ai-hub (odpovídající místo)

- `src/web/Approvals.tsx:65-94` (`Approvals`): panel `div.approvals.column` nad composerem, každé schválení `section.approval` s `h2`, `<pre>` s detailem, tlačítky Odmítnout / Povolit pro tento chat / Povolit (`:76-90`).
- `src/web/Approvals.tsx:4-63` (`Questions`): formulář s `fieldset` na otázku, radio/checkbox, volné pole „Vlastní odpověď…", tlačítka Neodpovídat / Odeslat odpověď.
- CSS `styles.css:103-111`: `max-height: 55%`, scroll, rámeček v barvě akcentu, `border-radius: 10px`.
- Text „Čeká na tvoje schválení" v patičce zprávy (`Messages.tsx:118`), `.attention` barva pro sidebar (`styles.css:110`).
- Režim oprávnění je `<select>` v agentbaru (`src/web/ModeSelect.tsx:17-40`), `full` vyžaduje `confirm()` (`:27-30`), červené ohraničení (`styles.css:92`).

---

## 6. Composer

### T3

**Fakty**

- **Poloha:** absolutní overlay přes spodek plochy, `z-20`, `pt-1.5 sm:pt-2`, `pointer-events-none` na obálce a `pointer-events-auto` uvnitř (`ChatView.tsx:3499-3516`). V novém threadu stejný overlay vycentruje composer svisle (`:3507-3511`). Timeline si rezervuje místo `contentInsetEndAdjustment` (`:3476`).
- **Šířka:** stejná jako timeline, `max-w-(--chat-content-max-width)` (`ChatView.tsx:3516`, `ChatComposer.tsx:3186`, `ComposerSurface.tsx:15`).
- **Povrch:** `rounded-2xl`, pozadí `--card` (světlý) / `--surface-raised` (tmavý) s `backdrop-blur` a průhledností 80 %, obrys `rgb(0 0 0 / 8%)` (světlý) / `white 5 %` (tmavý) jako `::after border`, tmavý má navíc vnitřní světlý lem; stín jen ve světlém (`shadow-composer` = `0 1px 2px rgb(0 0 0 / 5%)`) (`chat/ComposerSurface.tsx:5-50`, `index.css:198`).
- **Editor** je Tiptap (`ComposerPromptEditorTiptap.tsx`), ne `<textarea>`. Píše Markdown a ukazuje ho stylovaně za psaní (`docs/user/composer.md:15-31`). Velikost písma `--font-size-prompt` (výchozí `text-sm`), písmo `--font-composer` (`ComposerPromptEditorTiptap.tsx:1774`).
- **Placeholder:** „Ask anything. @ files, $ skills, / commands" (`composerPlaceholder.ts:1`).
- **Spouštěče:** `/` příkazy, `$` skills, `@` soubory, `#` pull requesty / vlákna (`docs/user/composer.md:241-266`, `:286-339`; typy položek `chat/ComposerCommandMenu.tsx:36-70`, názvy skupin `:264`).
- **Menu návrhů:** `ComposerCommandMenu` v `command` komponentě, `max-h-72`, řádky `rounded-lg`, ikona podle druhu (`PierreEntryIcon` pro soubory, `MessagesSquareIcon`, ikony zdroje skillu `BlocksIcon`/`FolderIcon`/`UserRoundIcon`…), název `text-xs font-medium`, popis `text-xs secondary-label` (`ComposerCommandMenu.tsx:127-135`, `:207-262`, `:268-274`). Menu je „přilepené" nad composerem přes `pb-(--chat-composer-attachment-overlap)` (`:127`).
- **Přílohy:** tlačítko spinací sponky `Button ghost icon-sm` s tooltipem „Attach files" (`ComposerAttachmentStrip.tsx:671-717`, vložení do composeru `ChatComposer.tsx:3131-3136`). Dále vložení a přetažení souborů, HEIC se převádí na JPEG (`docs/user/composer.md:33-55`). Limit 100 souborů, obrázek 10 MiB, ostatní 50 MiB (`:35-37`).
- **Náhledy příloh:** miniatury `h-16 w-16 rounded-lg border` s tlačítkem odebrat `media-close` (`ComposerAttachmentStrip.tsx:336-397`, `:643-667`), ostatní soubory řádky s ikonou a velikostí (`:432-496`), náhled v dialogu `h-[min(85vh,52rem)] max-w-4xl` (`:522`).
- **Ovládací prvky v patičce** (`ComposerControlsBar.tsx:169-252`): chip **model+effort**, chip **oprávnění** (ikona + štítek), přepínač **Plan/Build**. Chip je tlačítko `h-7` (`sm:h-6`, 24 px na desktopu), `rounded-(--control-radius)`, bez rámečku, `hover:bg-accent`, text `text-foreground/80`, `sm:text-sm` (`chat/ComposerControl.tsx:10-20`). Při nedostatku místa se bloky skládají do ikony a přetečení do menu (`ComposerControlsBar.tsx:274-317`, `CompactComposerControlsMenu.tsx`).
- **Chip oprávnění** má tři zobrazení (`accessDisplay: "label" | "icon" | "hidden"`); podle komentáře je skrytý, dokud thread odpovídá výchozímu nastavení uživatele, a po odchylce se ikona zvýrazní (`ComposerFooterControls.tsx:39-42`, `ComposerControlsBar.tsx:140-152`, `:180-182`; výpočet v `chat/composerControlsOwnership.ts:6`). Přesná pravidla jsem nečetl. Menu je horizontální přepínač čtyř režimů s popisem pod ním (`ComposerFooterControls.tsx:165-246`).
- **Přepínač Plan/Build:** ikona `PencilRulerIcon` / `BotIcon`, štítek „Plan"/„Build" (`ComposerFooterControls.tsx:60-97`). Je volitelný (`showInteractionModeToggle`).
- **Výběr modelu:** popover (`PopoverPopup`) s levým sloupcem poskytovatelů a Oblíbených (`w-48`, `border-l bg-muted/40`), uprostřed vyhledávání „Search models…" a seznam, vpravo sloupec effortu, dole patička s oprávněními (`chat/ProviderModelPicker.tsx:406-457`, `chat/ModelPickerContent.tsx:841-930`, `:925`, `chat/ComposerModelEffort.tsx:490-524`). Oblíbené modely hvězdičkou (`ModelPickerContent.tsx:1050-1062`). Zkratky `mod+shift+e` (effort) a `mod+shift+a` (režim) (`packages/shared/src/keybindings.ts:207-208`).
- **Odeslání:** kulaté tlačítko s ikonou šipky (`message-action` barva), při práci agenta se tlačítko mění: bez textu „Stop generation" (`Interrupt`), s textem „Queue message" (`ListPlus`) nebo „Steer message" (`CornerUpRight`), po zastavení „Resume thread" (`PlayIcon`) (`chat/ComposerPrimaryActions.tsx:122-150`, `:262-283`, `:305-334`). Chování řídí nastavení „Follow-up behavior" (`docs/user/composer.md:56-83`).
- **Další prvky composeru:** stash (`mod+s`), historie promptů šipkou nahoru, citace odpovědi, kontextové chipy (`docs/user/composer.md:120-180`, `:286-339`), odznak počtu stashů (`ChatComposer.tsx:3223-3228`).
- **Banner stack:** `ComposerBanner.Dock` nad composerem seskupuje stavové bannery (`ChatComposer.tsx:3190-3229`).

**Domněnky**
- Že prostředí „Enter odešle, Shift+Enter nový řádek" a „Esc přeruší" z ai-hub se dá vypustit z viditelného řádku, protože T3 žádný nápovědný řádek nemá (jen placeholder). Čtení nápovědy v T3 jsem neověřoval, našel jsem jen placeholder a tooltip.
- Že složitý Tiptap editor není pro ai-hub nutný. Pro design spec stačí vzhled (okraj, rádius, ikonová patička), zvýraznění `#issue` už ai-hub řeší vlastním „mirror" trikem (`src/web/styles.css:164-170`).
- Že absolutní overlay přes timeline je volba za cenu složitosti (rezerva výšky, odměřování, `ChatView.tsx:3476`). Pro ai-hub je lepší flex sloupec, vizuálně lze skleněný efekt napodobit jen pokud composer přesahuje přes zprávy.

### ai-hub (odpovídající místo)

- `src/web/Composer.tsx:117-247`: `<form className="composer column">` s menu návrhů (`:138-145`), seznamem příloh (`:146`), editorem `textarea` s `mirror` (`:148-219`), patičkou `composer-bar` (`:220-246`).
- CSS: `styles.css:68-71`, `:113-114` (přetahování), `:164-170` (mirror), `:115-120` (menu návrhů, `max-height: 320px`, `border-radius: 10px`, stín `0 8px 24px`).
- Spouštěče: `/` jen na začátku zprávy (`Composer.tsx:61-65`), `#` issues (`:63`, `src/web/triggers.ts`). Chybí `@` soubory a `$` skills.
- Přílohy: tlačítko `📎` (`Composer.tsx:221-223`), miniatury `132px` s tlačítkem `×` (`src/web/AttachmentList.tsx:14-35`, `styles.css:131-143`), náhled dialogem `src/web/FilePreview.tsx:113`.
- Odeslání: tlačítka „Přerušit" a „Odeslat/Zařadit" (`Composer.tsx:238-245`), napovědný řádek (`:95`, `:234-237`).
- Model a oprávnění nejsou v composeru, ale v topbaru/agentbaru (viz sekce 2). Výběr modelu: `src/web/ModelPicker.tsx:29-87` (3 selecty: AI, Model, Effort), `effortNames` `:3-10`. Oprávnění: `src/web/ModeSelect.tsx:17-40`.
- Fronta zpráv je řešena v `App.tsx` (stav `queued`), uživatel vidí zprávu jako čárkovanou bublinu v timeline (`Messages.tsx:190-201`).

---

## 7. Dialogy, menu a překryvné prvky

### T3

**Fakty**

- **Dialog** (`apps/web/src/components/ui/dialog.tsx`, nad `@base-ui/react`): `DialogPopup` je `dialog-glass rounded-2xl border`, `max-w-lg`, na mobilu `max-sm` plná šířka a ukotvený dole (sheet) (`ui/dialog.tsx:84-133`, `ui/dialog-styles.ts:1-27`). Backdrop je rozmazaný `blur(4px)` na `--background 60 %` (`index.css:444-452`, `dialog-styles.ts:3-4`). Animace `scale` 0.98→1 + `opacity` 200 ms, vnořené dialogy se posunují a zmenšují (`dialog-styles.ts:9`).
- **Typografie dialogu:** nadpis `text-xl font-semibold`, popis `text-sm text-muted-foreground`, hlavička/panel/patička `p-6` (`ui/dialog.tsx:135-187`). Patička má `border-t bg-muted/72`, tlačítka vpravo (`:148-167`).
- **Tlačítko zavřít** `×` je vždy vpravo nahoře (`ui/dialog.tsx:120-128`).
- **Mediální dialog** (náhled obrázku) je bez rámu, černý backdrop `75 %`, `z-[60]` (`ui/dialog.tsx:98-105`, `dialog-styles.ts:4`, `:10`).
- **Potvrzení** (smazání, zahození…) přes `ConfirmDialogHost` / `alert-dialog` místo nativního `confirm()` (`components/ConfirmDialogHost.tsx`, `ui/alert-dialog.tsx`; obsah jsem nečetl).
- **Menu a popovery** používají `dropdown-glass` (`index.css:454-467`) a `MenuPopup` (`ui/menu.tsx`).
- **Tlačítka** (`ui/button.tsx:36-66`): varianty `default` (akcent), `outline`, `ghost`, `ghost-muted`, `secondary`, `destructive`, `link`, `glass`, `media-close`; velikosti `xs` (`h-7`, sm `h-6`), `sm`, `default` (`h-9`, sm `h-8`), `icon*`. Na desktopu jsou výchozí tlačítka `h-8`.
- **Toasty:** `top-right`, odsazené pod topbar (`--toast-header-offset: var(--workspace-topbar-height)`), max šířka `max-w-90`, odsazení `--toast-inset` `1rem` (`sm` `2rem`) (`ui/toast.tsx:544`, `:572-583`).
- **Příkazová paleta** `mod+k` (`packages/shared/src/keybindings.ts:174`, `docs/user/keybindings.md:71-73`), v dialogu výšky `h-105` s patičkou nápovědy (`CommandPalette.tsx:358`, `CommandPaletteContent.tsx:49-66`). (Paleta je podle mapy #10 mimo tento ticket.)

**Domněnky**
- Že nativní `<dialog>` v ai-hub stačí a netřeba přidávat knihovnu. Vzhled dialogu T3 (sklo, `rounded-2xl`, nadpis `text-xl`, patička s oddělovačem) jde dosáhnout čistým CSS na `<dialog>`; v T3 to dělají přes `@base-ui` kvůli vnořeným dialogům a animacím.
- Že nahrazení `confirm()` vlastním potvrzovacím dialogem je součást „stejného vizuálního jazyka" (mapa #10). V ai-hub se `confirm()` používá na třech místech (`src/web/App.tsx:206`, `:258`, `src/web/ModeSelect.tsx:27`).

### ai-hub (odpovídající místo)

- Nativní `<dialog>` + `showModal()`: `src/web/SettingsDialog.tsx:19-23`, `src/web/FolderDialog.tsx:21`, `:45`, `src/web/FilePreview.tsx:109-113`.
- CSS `styles.css:75-80`: šířka `min(480px, 100vw − 32px)`, pozadí `--bg`, rámeček `1px`, poloměr `12px`, padding `20px`, backdrop `rgb(0 0 0 / 0.5)`. Žádné sklo, žádná animace.
- Nativní `confirm()` pro smazání threadu, odebrání složky a plný přístup (`src/web/App.tsx:206`, `:258`, `src/web/ModeSelect.tsx:27`).
- Bannery o chybě jsou `p.banner` nad topbarem s odkazem „zavřít" (`App.tsx:217-225`, `styles.css:72`), žádné toasty.

---

## 8. Nastavení

### T3

**Fakty**

- **Nastavení je překryv přes celou aplikaci** (`AppRouteModal`), ne samostatná stránka ani malý dialog: trasa `/settings/*`, uvnitř vlastní sidebar s navigací a obsahem (`routes/_chat.settings.tsx:119-143`, `components/AppRouteModal.tsx:41-65`). Popup je `size-full`, `bg-background`, na `sm+` s odsazením `p-6`/`lg:p-10` (`AppRouteModal.tsx:44`, `:60`).
- **Struktura obsahu:** hlavička `h-12 border-b` s breadcrumbem a tlačítkem zavřít, pod ní obsah (`routes/_chat.settings.tsx:124-139`). Navigace má ikonu `lucide` u každé sekce (`SettingsSidebarNav.tsx:86-111`): General, Appearance, Chat, Diffs, Projects, Keybindings, Providers, Threads, Browser, Devices, Scheduled tasks, Source control, Worktrees, Connections, Access, Secrets, Maintenance, Labs, About, Archived.
- **Hledání v nastavení** je v navigaci (`SettingsSidebarNav.tsx:274-324`, `settingsSearch.ts`).
- **Řádky nastavení:** skupina `rounded-xl border border-border/60 bg-card/40 shadow-xs/5` s oddělovači `border-t border-border/50` mezi řádky (`components/settings/SettingsGroup.tsx:15-28`). Řádek má název, popis, volitelný stav a ovládací prvek vpravo (`settings/settingsLayout.tsx:303-331`). Sekce mají nadpis nad skupinou (`:205-233`).
- **Typografie** se nastavuje ve čtyřech posuvnících/volbách: velikost rozhraní, promptu, kódu a terminálu, písmo sans, mono a composeru, vyhlazování (`settings/TypographySettings.tsx:78`, `:109`, `:150`, `:182`, `:214`, `:297`).
- **Motivy:** náhledy s kolečky, tmavý/světlý zvlášť, import z VS Code, editor motivů (`settings/ThemeSettings.tsx`, `ThemePreviewCircles.tsx`, `ThemeEditorPanel.tsx`, `docs/user/appearance.md:55-62`).
- **Šířka sloupce chatu** se volí v nastavení (comfortable / wide / full) (`index.css:2280-2288`).
- **Rozsah nastavení** (projekt / stroj / checkout) je zvláštní osa (`SettingsScopeContext.tsx`), pro ai-hub nepodstatná.
- **Zkratky** se upravují v textovém JSON (`docs/user/keybindings.md:82-100`).

**Domněnky**
- Že 22 sekcí je pro ai-hub mnohem víc, než potřebuje. Aktuálně ai-hub nastavuje pět věcí (výchozí AI + effort, výchozí oprávnění, instrukce, klávesa odeslání, vzhled; `src/web/SettingsDialog.tsx:33-88`). Realistický vzor: překryv s levou navigací a 3-4 sekcemi (Obecné, Vzhled, Chat, Zkratky).
- Že „překryv přes celou aplikaci" je vhodnější než malý dialog, jakmile přibudou sekce. Pro současných pět nastavení by malý dialog stačil.

### ai-hub (odpovídající místo)

- `src/web/SettingsDialog.tsx:23-91`: jeden `<dialog>`, `form` s `fieldset` pro výchozí AI (`:33-48`), pole pro oprávnění, instrukce, klávesu odeslání, vzhled; tlačítka Zrušit / Uložit (`:88-96`). Uložení až po „Uložit" (`:27-31`). **Domněnka:** T3 ukládá změny hned (`SettingsRow` má `onResetOverride`, `settingsLayout.tsx:303-331`, ne tlačítko Uložit), potvrzení v kódu jsem nehledal.
- CSS `styles.css:75-80`, `:77-78` (sloupcové formuláře).
- Téma: `data-theme` na `<html>` (`src/web/App.tsx:172-176`), tři volby Podle systému / Tmavý / Světlý.

---

## 9. Mapování T3 → ai-hub (přehled míst, ne návrh)

| Část | T3 (hlavní místo) | ai-hub (místo) |
|---|---|---|
| Tokeny | `apps/web/src/index.css:1113-1228`, `themePalette.ts:397-411` | `src/web/styles.css:1-16` |
| Typografie | `index.css:171-186`, `appearanceFonts.ts:73-98` | `styles.css:13`, `:46-47`, `:57-58` |
| Šířka sloupce | `index.css:131`, `:952-957`, `:2282-2288` | `styles.css:52` (`.column`) |
| Layout plochy | `components/ChatView.tsx:3280-3516` | `src/web/App.tsx:216-339`, `styles.css:36`, `:45` |
| Header | `ChatView.tsx:3303-3343`, `chat/ChatHeader.tsx:282-436` | `App.tsx:228-278`, `styles.css:46-50`, `:90-92` |
| Zpráva uživatele | `chat/TimelineUserMessageRow.tsx:856-868` | `Messages.tsx:86-100`, `styles.css:55` |
| Zpráva asistenta | `chat/TimelineAssistantRows.tsx:37-83` | `Messages.tsx:103-137`, `styles.css:57-65` |
| Nástroj | `chat/WorkLog.tsx:53-93`, `TimelineWorkEntryRow.tsx:399-512` | `Messages.tsx:39-51`, `styles.css:94-101` |
| Skupina nástrojů | `chat/TimelineWorkGroupRows.tsx:237-270`, `:586-632` | (chybí) |
| Aktivita agenta | `TimelineWorkGroupRows.tsx:278-420`, `index.css:551-578` | `Messages.tsx:114-135`, `src/web/DuchIcon.tsx` |
| Schválení | `chat/TimelinePendingApprovalRow.tsx:34-122`, `ComposerPendingApprovalActions.tsx` | `src/web/Approvals.tsx:65-94`, `styles.css:103-111` |
| Otázky agenta | `chat/ComposerPendingUserInputPanel.tsx`, `ChatComposer.tsx:3190-3222` | `Approvals.tsx:4-63` |
| Composer povrch | `chat/ComposerSurface.tsx:5-83` | `Composer.tsx:117-247`, `styles.css:68-71`, `:164-170` |
| Příkazy `/` | `chat/ComposerCommandMenu.tsx`, `composerPlaceholder.ts:1` | `src/web/SuggestMenu.tsx:20-47`, `styles.css:115-120` |
| Přílohy | `chat/ComposerAttachmentStrip.tsx:643-717` | `Composer.tsx:221-233`, `src/web/AttachmentList.tsx`, `styles.css:131-153` |
| Model + effort | `chat/ProviderModelPicker.tsx:406-457`, `ModelPickerContent.tsx:841-930` | `src/web/ModelPicker.tsx:29-87` |
| Režim oprávnění | `chat/ComposerFooterControls.tsx:99-246`, `runtimeModeConfig.ts:8-33` | `src/web/ModeSelect.tsx:17-40` |
| Odeslat / stop / fronta | `chat/ComposerPrimaryActions.tsx:122-334` | `Composer.tsx:238-245`, `App.tsx:124-157` |
| Dialogy | `ui/dialog.tsx:84-187`, `ui/dialog-styles.ts` | `styles.css:75-80`, `SettingsDialog.tsx`, `FolderDialog.tsx`, `FilePreview.tsx` |
| Nastavení | `routes/_chat.settings.tsx:119-143`, `settings/SettingsGroup.tsx` | `src/web/SettingsDialog.tsx:23-96` |
| Toasty a bannery | `ui/toast.tsx:544-583`, `chat/ThreadErrorBanner.tsx:86-125` | `App.tsx:217-225`, `styles.css:72` |

---

## 10. Souhrn domněnek a otevřených otázek

Co jsem **nezjistil** nebo **jen odhadl**, pro další sessi:

1. **Obsah menu po kliknutí na název threadu** v T3 (`useThreadActionMenu`, `apps/web/src/hooks/useThreadActionMenu.ts`) jsem nečetl. Nevím, zda obsahuje Settle/Pin/Snooze, jen že existuje zkratka `thread.settle` (`packages/shared/src/keybindings.ts:219`).
2. **Skutečný vzhled za běhu.** Neotevřel jsem T3 Code v prohlížeči (zadání: jen číst). Hodnoty výšek, mezer a barev jsou z tříd a tokenů, ne z měření.
3. **Který zdroj barev vyhrává:** CSS `:root` v `index.css:1113-1228` nebo `getStandardThemeColors` v `themePalette.ts:397-405`. Oba udávají `#000` canvas v tmavém režimu a se světlým se liší jen v drobnostech (`#fcfcfc` vs `--color-zinc-25` `oklch(99.2% 0 0)`, `index.css:222`, `:1116`). Domněnka: `themePalette.ts` slouží k měření/řešení kontrastu a motivům, `index.css` je skutečný zdroj pro standardní motiv (komentář `themePalette.ts:413`).
4. **Ukládání nastavení:** zda T3 ukládá při změně nebo tlačítkem (viz sekce 8).
5. **Obsah `ConfirmDialogHost`, `SecretRequestCard`, `ChildThreadApprovals`** jsem jen lokalizoval, nečetl.
6. **Co by v ai-hub nahradilo T3 prvky, které mapa #10 ruší nebo nemá:** složky/projekty (header breadcrumb), History, příkazová paleta, minimapa, hledání ve threadu, stash promptů, fronta s editací. U každého je to samostatné rozhodnutí v design specu.
7. **Maskot (duch) vs. T3 textový stav:** T3 žádného maskota nemá, mapa #10 ho zachovává. Je to vlastní vizuální prvek, který se do klidného stylu musí zasadit (např. malý, jen u stavového řádku).

## 11. Co z toho plyne pro design spec (návrh, ne fakt)

Jen jako podklad pro další ticket, ne rozhodnutí:

- **Převzít bez rozmýšlení** (malý rozsah, velký vizuální efekt): sloupec `46rem`, bublina jen u uživatele, odpověď bez bubliny, akce zprávy na hover, řádky nástrojů místo rámečků, `text-sm` + `text-xs` metadata, poloprůhledné okraje, `lucide` ikony s tahem 1.75, tmavé pozadí `#000`/`#fcfcfc`.
- **Převzít, ale rozhodnout:** model/effort/oprávnění do composeru (změna místa, ne jen vzhledu), skupiny nástrojů (potřebují sbalení + scroll), inline schválení v timeline (potřebuje upozornění mimo thread).
- **Neřešit zatím:** sklo a zrnitost (`backdrop-blur`, SVG šum), Tiptap editor, virtualizace, minimapa, motivy mimo světlý/tmavý, `--contrast-*`.
