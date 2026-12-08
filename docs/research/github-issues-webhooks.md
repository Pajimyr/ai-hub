# GitHub issues: webhook události a API pro zápis zpět

Výzkumný ticket [#47](https://github.com/Pajimyr/ai-hub/issues/47), sub-issue mapy [#44](https://github.com/Pajimyr/ai-hub/issues/44). Jde o podklad pro první **Collectee** (GitHub) a společnou abstrakci Collectee.

## Zdroje a konvence

- Primární zdroje: oficiální dokumentace GitHubu (docs.github.com), oficiální OpenAPI popis REST API [`github/rest-api-description`](https://github.com/github/rest-api-description) (stav k 8. 12. 2026) a veřejné GraphQL schéma [`schema.docs.graphql`](https://docs.github.com/public/fpt/schema.docs.graphql).
- **Fakt** = je přímo ve zdroji. **Domněnka** = můj závěr, který zdroj výslovně neříká. Domněnky jsou označené.
- Nic jsem proti živému GitHubu nespouštěl.

## Shrnutí

1. Životní cyklus issue pokrývají dvě události: `issues` a `issue_comment`. GitHub App k oběma potřebuje oprávnění **Issues: read**.
2. Podpis: `X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(secret, raw body)` v hex, porovnávat v konstantním čase. Současný kód v `src/server/workspaces/http.ts` to už dělá správně.
3. Zápis zpět jde přes REST `/repos/{owner}/{repo}/issues/...`. Fine-grained token i GitHub App potřebují **Issues: write**. GitHub doporučuje pro integrace **GitHub App** s installation tokenem.
4. Stabilní identita issue je `node_id`, případně `id` (databázové). `owner/repo#number` se mění při přesunu issue. Přesun hlásí akce `transferred` s `changes.new_issue` a `changes.new_repository`.
5. Doručení: bez automatických retry, pořadí není zaručené, `X-GitHub-Delivery` slouží k deduplikaci a při ručním redeliver zůstává stejné. Vlastní zápisy je nutné rozpoznat podle `sender` (bot GitHub App) nebo podle evidence vlastních zápisů.

---

## 1. Webhook události

### `issues`

Fakt ([Webhook events and payloads, `issues`](https://docs.github.com/en/webhooks/webhook-events-and-payloads#issues), schémata `webhook-issues-*` v OpenAPI):

| Akce | Pole navíc k `issue` | Poznámka |
|---|---|---|
| `opened` | `changes` (volitelně) | Nové issue. Znovuotevření posílá `reopened`, ne `opened`. |
| `edited` | `changes.title.from`, `changes.body.from`, příp. `label` | Obsahuje jen změněná pole, vždy předchozí hodnotu. |
| `closed`, `reopened` | – | Stav a důvod jsou v `issue.state` a `issue.state_reason`. |
| `deleted` | – | Issue už přes API neexistuje (viz 410 níže). |
| `transferred` | `changes.new_issue`, `changes.new_repository` (obě povinná) | `issue` je původní, `new_issue` je nové issue v cílovém repu. |
| `labeled`, `unlabeled` | `label` | Jedna událost na jeden label. |
| `assigned`, `unassigned` | `assignee` | Jedna událost na jednoho řešitele. |
| `milestoned`, `demilestoned` | `milestone` | |
| `locked`, `unlocked`, `pinned`, `unpinned` | – | |
| `typed`, `untyped` | `type` | Jen kde jsou issue types. |
| `field_added`, `field_removed`, `status_changed` | `issue_field…`, `status`, `changes` | Novější funkce, `status_changed` je public preview. |

Společná pole: `action`, `issue`, `sender`, dále `repository`, `organization` (u org repa), `installation` (u GitHub App), `enterprise`. `sender` může být placeholder `ghost`. Payload nad 25 MB se nedoručí vůbec.

### `issue_comment`

Fakt ([`issue_comment`](https://docs.github.com/en/webhooks/webhook-events-and-payloads#issue_comment), schémata `webhook-issue-comment-*`):

- Akce `created`, `edited` (`changes.body.from`), `deleted`, `pinned`, `unpinned`. Vždy s `comment` a `issue`.
- Událost chodí i pro komentáře u **pull requestů**. Rozlišení: objekt `issue` u PR obsahuje pole `pull_request` (v OpenAPI schématu `issue` existuje). Review komentáře mají vlastní událost `pull_request_review_comment`.

### Hlavičky doručení

Fakt ([tamtéž, Delivery headers](https://docs.github.com/en/webhooks/webhook-events-and-payloads#delivery-headers)): `X-GitHub-Event` (název události), `X-GitHub-Delivery` (GUID doručení), `X-GitHub-Hook-ID`, `X-GitHub-Hook-Installation-Target-ID`, `X-Hub-Signature-256`, zastaralý `X-Hub-Signature` (SHA-1).

Současná pipeline čte `X-GitHub-Delivery`, ale ne `X-GitHub-Event`. Akce je v těle (`action`), samotný název události ale v těle není. Collectee proto musí číst hlavičku `X-GitHub-Event`, jinak `issues.deleted` a `issue_comment.deleted` nerozliší.

---

## 2. Ověření podpisu

Fakt ([Validating webhook deliveries](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)):

- Hodnota je `sha256=` + hex HMAC-SHA256 nad **surovým tělem** požadavku, klíčem je secret webhooku.
- Porovnávat v konstantním čase (Node.js `crypto.timingSafeEqual`), nikdy `==`.
- Tělo zpracovávat jako UTF-8 a zajistit, aby proxy tělo ani hlavičky neměnila.
- Testovací vektor: secret `It's a Secret to Everybody`, payload `Hello, World!` → `sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17`.

Doplňkově: odpovědět `2xx` do **10 s**, jinak je doručení neúspěšné. Doporučené je HTTPS se zapnutým ověřením SSL a volitelně allowlist IP z `GET /meta` ([Best practices](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks)).

Stav v ai-hub: `http.ts` (route `POST /api/webhooks/:workspaceId/:pipelineId`) počítá HMAC nad `request.text` a porovnává přes `timingSafeEqual` s kontrolou délky. Odpovídá to dokumentaci. Testovací vektor se hodí do unit testu. Fallback na `X-Webhook-Secret` (sdílené heslo v hlavičce) je pro GitHub zbytečný a pro GitHub Collectee by měl být vypnutý.

---

## 3. Zápis zpět: API

### REST (doporučeno)

Fakt ([Issues](https://docs.github.com/en/rest/issues/issues), [Comments](https://docs.github.com/en/rest/issues/comments), [Labels](https://docs.github.com/en/rest/issues/labels), [Assignees](https://docs.github.com/en/rest/issues/assignees), [oprávnění fine-grained tokenů](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)). Všechny uvedené endpointy mají v OpenAPI `enabledForGitHubApps: true` a vyžadují **Issues: write**:

| Co | Endpoint |
|---|---|
| Stav, title, body, labely, řešitelé, milestone | `PATCH /repos/{owner}/{repo}/issues/{issue_number}` |
| Nový komentář | `POST /repos/{owner}/{repo}/issues/{issue_number}/comments` |
| Úprava / smazání komentáře | `PATCH` / `DELETE /repos/{owner}/{repo}/issues/comments/{comment_id}` |
| Přidat / nastavit / odebrat labely | `POST` / `PUT` / `DELETE …/issues/{issue_number}/labels[/{name}]` |
| Přidat / odebrat řešitele | `POST` / `DELETE …/issues/{issue_number}/assignees` |

Detaily z dokumentace `PATCH issue`:

- `state`: `open` | `closed`. `state_reason`: `completed`, `not_planned`, `duplicate` (+ `duplicate_issue_id`), `reopened`. Platí jen při změně stavu.
- `labels` a `assignees` v `PATCH` **nahrazují** celou množinu. Pro inkrementální změny jsou lepší dedikované endpointy (menší riziko přepsání souběžné změny).
- Bez push přístupu se změny labelů, řešitelů, milestone a typu **tiše zahodí**, bez chyby. Klient musí po zápisu porovnat odpověď.
- `GET` přesunutého issue vrací `301`, smazaného `410` (repo je čitelné) nebo `404`.

### GraphQL (alternativa)

Fakt (veřejné schéma): mutace `updateIssue(id, title, body, state, labelIds, assigneeIds, milestoneId…)`, `closeIssue(issueId, stateReason, duplicateIssueId)`, `reopenIssue`, `addComment(subjectId, body)`, `addLabelsToLabelable`, `addAssigneesToAssignable`, `transferIssue`. Pracují s **node ID**, ne s `owner/repo#number`. Výhoda: zápis přežije přejmenování repa i přesun issue bez řešení redirectů. Nevýhoda: labely a řešitele je nutné předem přeložit na node ID.

### Rychlostní limity

Fakt ([Best practices for REST API](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api)): zápisy posílat **sériově**, mezi `POST/PATCH/PUT/DELETE` aspoň **1 s**, při sekundárním limitu ustupovat s rostoucí pauzou. Místo pollingu používat webhooky, při čtení `ETag` + `If-None-Match` (304 se nepočítá do limitu).

---

## 4. Autentizace

Fakt ([Authenticating to the REST API](https://docs.github.com/en/rest/authentication/authenticating-to-the-rest-api)): pro integrace a jednání za organizaci GitHub doporučuje **GitHub App**. Pro osobní použití fine-grained PAT místo klasického. OAuth App nedoporučuje.

| Varianta | Jak | Komu se připíše zápis | Hodí se pro |
|---|---|---|---|
| **GitHub App, installation token** | JWT podepsané privátním klíčem appky → `POST /app/installations/{id}/access_tokens`. Token platí **1 h**, lze zúžit na repa a oprávnění. `installation.id` chodí v každém webhooku appky. ([zdroj](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)) | Appce (bot), ne uživateli ([zdroj](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation)) | Serverový workspace, týmy, organizace. Webhook se nastaví jednou pro appku, ne pro každé repo. |
| **Fine-grained PAT** | Repo oprávnění `Issues: write` (+ automaticky `Metadata: read`), omezené na vybraná repa, s expirací | Uživateli, který token vytvořil | Jednotlivec, rychlý start. Webhook se musí založit na každém repu zvlášť (repo webhook vyžaduje admin práva k repu). |
| **OAuth / `gh` token** | `gh auth token` vrací OAuth token GitHub CLI s klasickými scopes (`repo`) | Uživateli | Lokální workspace, kde už je `gh` přihlášené. Široká práva, bez zúžení na repo. **Domněnka**: obsah `gh auth token` není v docs.github.com popsán, plyne z chování CLI. |

Oprávnění appky pro odběr událostí: `issues` i `issue_comment` vyžadují **Issues: read** ([zdroj](https://docs.github.com/en/webhooks/webhook-events-and-payloads#issues)), pro zápis **Issues: write**.

Důsledek pro ai-hub: webhooky přijímá jen **serverový workspace** (`pipelines.accept` vrací 409 pro lokální). Lokální workspace musí buď pollovat (s `ETag`), nebo používat přeposílání přes server. To je otázka pro konfiguraci Collectee.

---

## 5. Stabilní identita issue

| Identifikátor | Stabilita |
|---|---|
| `number` (+ `owner/repo`) | Mění se při **transferu** (nové issue v cílovém repu, viz `changes.new_issue`). `owner/repo` se mění při přejmenování repa nebo převodu vlastníka. Webové URL a git se přesměrují ([rename](https://docs.github.com/en/repositories/creating-and-managing-repositories/renaming-a-repository)), API vrací 301. Redirect zmizí, když někdo založí repo se starým jménem. |
| `id` (databázové, int64) | Neměnné pro daný objekt. Po transferu je `new_issue` jiný objekt s jiným `id`. **Domněnka**: dokumentace to explicitně neříká, vyplývá to z toho, že payload nese dvě různá issue. |
| `node_id` (globální ID) | GitHub doporučuje ho ukládat ([Using global node IDs](https://docs.github.com/en/graphql/guides/using-global-node-ids)). Pozor: existuje starý a nový formát. Staré ID lze převést hlavičkou `X-Github-Next-Global-ID: 1` a nová ID mohou být delší ([Migrating global node IDs](https://docs.github.com/en/graphql/guides/migrating-graphql-global-node-ids)). Sloupec tedy bez pevné délky. |

Transfer: komentáře a řešitelé zůstávají, labely a milestone jen pokud v cíli existují se stejným názvem. Jde jen mezi repy téhož vlastníka a z privátního nelze do veřejného ([Transferring an issue](https://docs.github.com/en/issues/tracking-your-work-with-issues/administering-issues/transferring-an-issue-to-another-repository)).

Doporučený klíč: externí ID = `node_id` (a pro jistotu i `id`). `owner/repo#number` a `html_url` ukládat jen jako zobrazovací a adresovací údaje, aktualizované z každého webhooku. Při `transferred` přepsat externí identitu Issue na `changes.new_issue` místo vytvoření nového Issue. Repo identifikovat přes `repository.id`, ne přes jméno.

---

## 6. Doručení, deduplikace, echo vlastních zápisů

Fakty:

- **Žádné automatické retry.** „GitHub does not automatically redeliver failed deliveries." Ruční redeliver (UI nebo REST API pro repo/app webhooky) jde do **3 dnů** ([Redelivering webhooks](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/redelivering-webhooks)).
- **Deduplikace:** `X-GitHub-Delivery` je jedinečné pro událost a při redeliver se zachová ([Best practices](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks)). Současné `pipelines.accept` už deduplikuje podle `(workspace, pipeline, eventId)`.
- **Pořadí není zaručené.** „GitHub may deliver webhooks in a different order than the order in which the events took place." Doporučení je řídit se časovými údaji v payloadu. Doručení může trvat i několik minut a při špičkách se škrtí ([Troubleshooting webhooks](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/troubleshooting-webhooks)).
- Odpověď do 10 s, zpracování asynchronně přes frontu.

Důsledky (domněnky, odvozené z faktů výše):

- Webhook brát jako **signál „něco se změnilo"**, ne jako zdroj pravdy. Při pochybnosti (např. `labeled` a `unlabeled` těsně po sobě) dočíst aktuální stav přes `GET issue`. Ignorovat události, kde `issue.updated_at` je starší než uložený stav.
- Protože nejsou retry, je potřeba **rekonciliace**: po výpadku nebo periodicky projít issues s `since=<poslední updated_at>` (REST `GET /repos/{owner}/{repo}/issues?since=…&state=all`), nebo projít seznam doručení přes API a selhaná redeliverovat.
- **Echo vlastních zápisů:** GitHub posílá webhook i na změny, které jsme udělali sami (dokumentace to nevylučuje a nic takového jako „skip self" nenabízí). Rozpoznání:
  - GitHub App: `sender.type == "Bot"` a `sender.login == "<app-slug>[bot]"`. U issue a komentáře je navíc pole `performed_via_github_app` (v OpenAPI schématu `issue` i `issue-comment`). Spolehlivé.
  - PAT nebo `gh`: `sender` je uživatel, takže vlastní zápis nelze odlišit od ruční akce téhož člověka. Nutná evidence odchozích zápisů: po zápisu uložit ID vytvořeného komentáře nebo `updated_at` z odpovědi a odpovídající webhook ignorovat. Případně skrytá značka v těle komentáře (`<!-- ai-hub:… -->`).
  - Obecně stačí, když je zpracování **idempotentní**: aplikace stavu, který už lokálně je, nic nespustí. Pak echo smyčku nevytvoří.

---

## 7. Doporučení pro abstrakci Collectee

1. **Externí identita** Issue jako dvojice `(collectee_kind, external_id)` s `external_id = node_id`. Zobrazovací adresu (`owner/repo#number`, URL) držet zvlášť a aktualizovat ji. Collectee musí umět hlásit **přesun** (změnu identity), nejen vznik, úpravu a zánik.
2. **Normalizované události** z Collectee: `created`, `updated` (title, body), `state_changed` (open/closed + důvod), `labels_changed`, `assignees_changed`, `comment_created|edited|deleted`, `moved`, `deleted`. GitHub adaptér je mapuje z dvojice `X-GitHub-Event` + `action`. Komentáře u PR (`issue.pull_request`) a nepodporované akce (pin, lock, milestone…) zahodit nebo ignorovat.
3. **Webhook = signál, stav = fetch.** Adaptér po události dočte aktuální issue (nebo porovná `updated_at`), aby nevadilo pořadí ani výpadky. Plus metoda `reconcile(since)` pro dohnání po výpadku, protože GitHub neopakuje doručení.
4. **Ověření podpisu je věc Collectee**, ne obecné pipeline: GitHub HMAC `X-Hub-Signature-256`, jiní poskytovatelé svoje schéma (GitLab používá `X-Gitlab-Token`). Kontrakt: `verify(rawBody, headers, secret) → boolean`, `deliveryId(headers)`. Dedupe podle delivery ID zůstává jako dnes.
5. **Zápis zpět** jako malé operace s jasnou sémantikou: `setState(state, reason)`, `comment(body)`, `editComment`, `addLabels/removeLabels`, `addAssignees/removeAssignees`, `edit(title, body)`. Ne „ulož celé Issue", protože `PATCH labels/assignees` nahrazuje celou množinu a tiše zahazuje změny bez oprávnění. Po zápisu ověřit odpověď a zápisy řadit sériově (sekundární limity).
6. **Detekce echa** v kontraktu: každý zápis vrací otisk (ID komentáře, `updated_at`) a Collectee umí říct `isOwnChange(event)`. U GitHub App podle bota, u PAT podle evidence otisků.
7. **Credentials:** jako výchozí pro serverový workspace GitHub App (installation token, 1 h, obnovovat automaticky; ukládat app ID, privátní klíč, webhook secret, `installation.id`). Fine-grained PAT jako jednodušší varianta pro jednotlivce. `gh` token jen pro lokální workspace bez webhooků, tedy s pollingem. Kde uložit tajné údaje, zůstává otevřené v mapě #44.
