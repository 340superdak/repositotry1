# shopify-audit-mcp

An MCP server that audits a Shopify store against its Google Analytics 4 (GA4)
data, scores pages against industry-practice heuristics (conversion,
engagement, cart/checkout abandonment, mobile UX), and drafts change
proposals for a human to review — it never publishes anything to your live
storefront on its own.

## Safety model (read this first)

This tool follows a **propose-and-approve** design, not full autonomy:

1. `run_audit` collects data and drafts `ChangeProposal`s with `status: "pending"`.
   Nothing is written to the store at this step.
2. A human calls `approve_proposal` or `reject_proposal`. Nothing can move past
   `pending` without an explicit human decision recorded against it.
3. Only an `approved` proposal can be applied with `apply_proposal`.
4. `apply_proposal` writes theme file changes **only to an UNPUBLISHED or
   DEVELOPMENT theme**, resolved fresh from Shopify at apply time — never the
   published/live theme customers see. You still review the change in the
   Shopify admin's theme preview and publish it yourself. Setting
   `TARGET_THEME_ROLE=live` is rejected at startup.
5. Proposed theme edits are **additive**: rules only ever draft brand-new
   snippet files (e.g. `snippets/audit-trust-signals.liquid`) rather than
   rewriting existing theme code, because this tool doesn't know your theme's
   actual section structure. A human decides whether/where to `{% render %}`
   them.
6. The standalone scheduler (`npm run schedule`) only ever runs audits and
   drafts proposals and agent tasks — it has no code path that approves or
   applies anything, or hands a task to an agent.

If you need a different autonomy level (e.g. auto-applying low-risk changes),
treat this as the safe default to relax deliberately and explicitly, not the
starting assumption.

## What it looks at

For each key page (home, products, collections, cart, checkout) it merges:

- **From GA4**: sessions, page views, average engagement time, bounce rate,
  conversions, device (desktop/mobile/tablet) session split.
- **From Shopify Admin API**: product price, image count, page type, product
  SEO title/meta description/description/alt text, and
  (where available) cart/checkout abandonment rate.

... and runs a small rule engine (`src/audit/rules.ts`) encoding common
ecommerce heuristics, e.g.:

- Engaged visitors who still aren't converting on a product page → conversion/trust friction.
- Very short engagement time + high bounce on a product page → weak above-the-fold content.
- High cart or checkout abandonment vs. industry benchmarks → checkout friction.
- Mobile-dominant traffic with weak engagement → mobile UX gap.

## SEO audits and agent tasks

`run_seo_audit` pulls Google Search Console rankings (query, page, clicks,
impressions, CTR, average position) and Shopify product SEO fields, saves a
ranking snapshot, compares it with the previous snapshot, and drafts **agent
tasks** as `pending`:

| Rule | Fires when | Task type |
| --- | --- | --- |
| `striking-distance` | A page ranks 8-20 for a query with real impressions | `on-page` |
| `low-ctr` | Top-10 position but CTR under half the expected rate | `on-page` (title/meta rewrite) |
| `ranking-drop` | Position fell 3+ places since the last snapshot | `technical` |
| `content-gap` | Only the home page shows up for a query, or a target keyword has no page | `content` |
| `target-not-ranking` | A target keyword's pinned page gets no impressions for it | `on-page` |
| `cannibalisation` | 2+ pages each take 20%+ of a query's impressions | `on-page` |
| `weak-product-feed` | A product gets impressions but has thin SEO title, meta description, description or alt text | `product-feed` |
| `authority-gap` | Stuck past position 20 even though the page's fields are complete | `backlinks` |

Thresholds live in `DEFAULT_SEO_THRESHOLDS` (`src/seo/rules.ts`). Each task
has a brief written for an agent, the keywords, evidence, a rough
estimated-clicks-per-month score and a priority. Work that's already queued
isn't drafted twice, and a rejected task stays quiet for 30 days.

Task lifecycle, enforced in `src/seo/tasks.ts`:

```
pending --approve_agent_task--> approved --claim_agent_task--> claimed --complete_agent_task--> done | failed
   \--reject_agent_task--> rejected                                  failed --approve_agent_task--> approved
```

Agents can only claim approved tasks, and only the agent that claimed a task
can complete it. Task briefs ask agents to return drafts for review rather
than write to Shopify or send outreach themselves.

Target keywords live in `data/target-keywords.json` (set them with
`set_target_keywords`). `seo_report` gives the dashboard summary: totals vs
the previous snapshot, position buckets, top and striking-distance keywords,
biggest movers, and the task queue.

## Setup

```bash
npm install
cp .env.example .env   # optional — leave blank to run on mock data
```

With `.env` empty (or `SHOPIFY_*` / `GA4_*` unset), everything runs against
deterministic mock fixtures in `src/mocks/fixtures.ts`, so you can exercise
the full audit → proposal → approve → apply pipeline with no real accounts.

To connect a real store:

- **Shopify**: create a custom app in your store admin with `read_products`,
  `read_content`, `read_themes`, `write_themes` scopes. Also duplicate your
  live theme once (Online Store → Themes → Actions → Duplicate) and leave it
  unpublished — that's the sandbox theme proposals get written to.
- **GA4**: create a service account in Google Cloud, grant it Viewer access
  on your GA4 property, and point `GA4_SERVICE_ACCOUNT_JSON` at its key file.
- **Google Search Console**: enable the Search Console API in the same Google
  Cloud project, add the service account's email as a user on your Search
  Console property (Settings → Users and permissions; Restricted is enough),
  and set `GSC_SITE_URL` (`sc-domain:example.com` for a domain property, or
  `https://example.com/` for a URL-prefix property). `GSC_SERVICE_ACCOUNT_JSON`
  is optional and defaults to the GA4 key.

## Running

```bash
npm run build && npm start     # MCP server over stdio
npm run dev                    # same, via tsx without a build step
```

Point an MCP client (Claude Code, Claude Desktop, etc.) at `dist/index.js`
(or `src/index.ts` via `tsx` for development).

### Web dashboard

```bash
npm run dashboard          # http://127.0.0.1:4300 (tsx, no build step)
npm run build && npm run dashboard:start
```

One page for the SEO side: rankings tiles (vs the previous snapshot), where
your keywords rank, keywords close to page one, biggest moves, top keywords,
and the agent task queue. Review tasks there: read the brief and evidence,
then **Approve** (an agent may claim it) or **Reject** with an optional note.
**Run SEO audit** refreshes the data, and target keywords can be edited in place.

It listens on localhost only by default. To open it from another machine set
`DASHBOARD_HOST` (e.g. `0.0.0.0`) **and** `DASHBOARD_TOKEN`, then open
`http://host:4300/#token=<DASHBOARD_TOKEN>`; it refuses to start on a
non-local address without a token. Put it behind HTTPS if it leaves your
network.

To run it for a second store, use a separate `.env` with its own
`GSC_SITE_URL`, Shopify credentials, `DATA_DIR` and `DASHBOARD_PORT`.

### Scheduler (unattended audits)

```bash
npm run schedule          # runs on AUDIT_CRON_SCHEDULE (default: daily 06:00 UTC)
npm run schedule:once     # run a single audit cycle immediately and exit
```

Set `NOTIFY_WEBHOOK_URL` to a Slack/Teams-style incoming webhook to get a
one-line summary posted after each scheduled audit. The scheduler never
approves or applies proposals — that queue is only drained by a human via the
MCP tools.

## MCP tools

| Tool | Purpose |
| --- | --- |
| `run_audit` | Collect data, evaluate rules, draft pending proposals |
| `get_audit_report` / `list_recent_audits` | Inspect past audits |
| `get_page_metrics` | Ad hoc raw Shopify+GA4 metrics for one or all pages |
| `get_keyword_rankings` | Search Console clicks, impressions, CTR and average position per query and page (window ends 3 days ago because of Search Console's data lag) |
| `run_seo_audit` | Snapshot rankings, run the SEO rules, draft pending agent tasks |
| `seo_report` / `list_seo_audits` | Dashboard summary and past SEO runs |
| `get_target_keywords` / `set_target_keywords` | Keywords you want to rank for, optionally pinned to a page |
| `list_agent_tasks` / `get_agent_task` | Inspect the agent task queue |
| `approve_agent_task` / `reject_agent_task` | Human review gate for agent tasks |
| `claim_agent_task` / `complete_agent_task` | For agents: take approved work and report results |
| `list_proposals` / `get_proposal` | Inspect drafted proposals |
| `approve_proposal` / `reject_proposal` | Human review gate |
| `apply_proposal` | Write an approved proposal's theme changes to the sandbox theme |

## Development

```bash
npm run typecheck
npm test           # vitest, runs entirely against mock fixtures
npm run smoke       # builds, then drives the real server over stdio via the MCP SDK client
```

## Known limitations / next steps

- Proposal/audit persistence is a JSON file under `data/` — fine for a single
  process, not for concurrent writers. Swap `src/proposals/store.ts` for a
  real database before running this as a shared service.
- The rule set is intentionally small and threshold-based; extend
  `src/audit/rules.ts` with more signals (e.g. GA4 funnel/exploration data,
  Shopify order data) as you find them useful.
- GA4 and Shopify clients are hand-rolled `fetch` wrappers to avoid heavy SDK
  dependencies — swap in `@google-analytics/data` / `@shopify/admin-api-client`
  if you'd rather depend on the official clients.
