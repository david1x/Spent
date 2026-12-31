@AGENTS.md

# Spent: project context

Context for future Claude Code sessions working on this codebase.

## Project context

Spent is a local-only personal finance tracker for Israeli financial institutions. It is an **open-source project** intended for users to self-host. The user is based in Israel, building this for personal use first and then publishing.

Key priorities (in order):
1. **Beautiful, comfortable UI** - this is a top concern. Don't ship anything that looks rough.
2. **Open-source friendly** - users should be able to clone, run, and customize without code edits.
3. **Security** - credentials encrypted at rest, never logged, server-only scraping.
4. **Extensibility** - architected for additional banks and AI providers from day one.

## Stack reminders

- **Next.js 16** with App Router. Server components by default. Client components only where state/interactivity is needed.
- **TypeScript strict mode** - no `any` unless justified with a comment.
- **shadcn/ui v4 + base-ui** - note this uses `base-ui` under the hood, not Radix. The `asChild` prop does NOT exist; use the `render` prop or style the primitive directly. Select `onValueChange` returns `string | null`, not `string`.
- **better-sqlite3** + **israeli-bank-scrapers** must be in `serverExternalPackages` in `next.config.ts` (native bindings can't be bundled).
- **Tailwind CSS v4** - uses the new `@theme` directive in `globals.css`, not `tailwind.config.js`.

## Conventions

- No em dashes anywhere in code, comments, docs, or commit messages.
- Conventional commits: `feat:`, `fix:`, `chore:`, `docs:`, `refactor:`.
- Comments only where the "why" isn't obvious.
- `import "server-only"` at the top of every file in `src/server/`.

## Architecture

### Data flow

1. User completes setup wizard at `/setup` (3 steps: bank, AI, done).
2. Bank credentials stored encrypted in `bank_credentials` table.
3. AI provider config stored in `settings` table (Claude API key also encrypted).
4. User clicks "Sync Now" - SSE stream from `POST /api/sync`:
   - Calls scraper wrapper in `src/server/scrapers/`
   - Inserts transactions with count-based dedup (see `src/server/lib/dedup.ts`)
   - Calls AI provider for uncategorized transactions in batches of 50
5. Dashboard reads via `GET /api/transactions`, `GET /api/summary`, `GET /api/categories`.

### Key files

- `src/server/db/index.ts` - SQLite singleton (globalThis pattern for HMR safety, WAL mode)
- `src/server/db/migrations/001_initial.sql` - schema and seed categories
- `src/server/db/queries/transactions.ts` - dedup-on-insert logic, query/summary functions
- `src/server/lib/encryption.ts` - AES-256-GCM helpers, auto-generates key file on first use
- `src/server/lib/dedup.ts` - SHA-256 hash of stable transaction fields
- `src/server/scrapers/index.ts` - error sanitization, maps provider to CompanyTypes enum
- `src/server/scrapers/resilient-page.ts` + `element-match.ts` - finds sign-in fields that moved (type, label, text, frames, web components). Sign-in only: never guess at balances or transactions
- `src/server/scrapers/instrument.ts` - hooks the fallback lookup and the live preview into any of the library's browser scrapers
- `src/server/sync/preview.ts` - live view of a sync's browser, memory only, owner only
- `src/server/db/queries/manual.ts` - accounts kept by hand (provider `manual`), typed-in transactions, transfers, splits, merging with the bank's row
- `src/server/insights/assets.ts` + `src/server/db/queries/assets.ts` - savings and investments: a manual account with a `purpose`. A deposit is a transfer pair, never spending; what an account is worth comes from `src/server/lib/asset-value.ts` (last value typed in, plus money moved since)
- `src/server/lib/asset-links.ts` - links bank rows to savings by rule (`asset_rules`), and guesses which payments look like savings
- `src/server/auth/` - optional sign-in: `index.ts` (accounts, sessions, second step), `webauthn.ts` (checks security keys, no library), `security-keys.ts` (their table)
- `src/lib/period.ts` + `src/server/db/book-day.ts` - which day a row counts on. `budget_period` is `calendar`, `payday` or `billing`; in `billing` a card purchase counts inside the bill it's charged on. Totals and insights use the book day (`spend_rows`), `spend_rows_made` always uses the day of purchase
- `src/server/insights/bills.ts` + `src/components/bills/` - the card bills page (`/bills`)
- `src/server/insights/cash.ts` - what's left. `cycle` is the headline when months close on the bill: carried in + income (in and expected) - bank payments - savings - card bills
- `src/components/ui/help-tip.tsx` - the question mark next to a field (`HelpTip`, `FieldLabel`), texts under `help` in the message files. Give every new number or field one
- `src/components/breakdown/` + `src/server/insights/breakdown.ts` - pressing an amount opens what it's made of. Wrap every new amount in `AmountButton` (or `AmountCover` for a whole tile) with a spec from `useSources()`; the rows come from `GET /api/breakdown` and must add up to the number, so reuse the function that computes it
- `src/lib/choices.ts` + `src/lib/choice-keys.ts` + `src/server/db/queries/choices.ts` - view choices kept on the server (table `view_choices`) so all devices match, the account filter included. A `stored.ts` key is shared only when it's listed in `choice-keys.ts`; each viewer has their own
- `src/server/notify/` - notifications: `events.ts` (what is announced, once each, through `claim`), `send.ts` (every device and Discord, with retries), `web-push.ts` (encryption by RFC 8291, no library), `daily.ts` (the timer, started in `src/instrumentation.ts`), `text.ts` (language from the settings, there is no page open). Texts under `notices`; each also has a `brief` with no amounts or names for Discord
- `public/sw.js` + `src/lib/push.ts` - the browser side of notifications. The worker only shows them, it caches nothing
- `src/server/insights/patterns.ts` + `holidays.ts` - seasonal and forward-looking insights; one-time expenses never count as normal
- `src/lib/toast.ts` - use this instead of importing `toast` from sonner (countdown bar, length from settings)
- `src/lib/category-dictionary.ts` + `src/components/category-labels.tsx` - category names per language; never render `category.name` directly
- `src/server/ai/factory.ts` - returns ClaudeProvider, OllamaProvider, or null
- `src/server/ai/prompts.ts` - the categorization prompt (shared between Claude and Ollama)
- `src/app/api/sync/route.ts` - SSE streaming sync route
- `src/components/dashboard/dashboard.tsx` - top-level dashboard component
- `src/lib/types.ts` - all shared types + `BANK_PROVIDERS` array

### Adding a new bank

1. Add to `BANK_PROVIDERS` in `src/lib/types.ts` with credential field schema.
2. Map to `CompanyTypes` enum in `src/server/scrapers/index.ts` `PROVIDER_MAP`.
3. Set `enabled: true`. Everything else flows through.

### Adding a new AI provider

1. Implement the `AIProvider` interface from `src/server/ai/types.ts`.
2. Add to `createAIProvider()` factory in `src/server/ai/factory.ts`.
3. Add provider option to setup wizard `src/components/setup/ai-step.tsx`.
4. Add settings key handling to `src/app/api/setup/ai/route.ts`.

## Testing the app

```bash
npm run dev               # starts on 127.0.0.1:4005
```

For end-to-end testing without real credentials, call the setup API directly:

```typescript
fetch('/api/setup/bank', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    provider: 'isracard',
    credentials: { id: 'test', card6Digits: '123456', password: 'test' }
  })
})
```

To reset state: delete `data/spent.db*` and `data/.encryption-key`.

## Known quirks

- Card refunds are rows of kind `expense` with a positive amount. Spending is `SUM(-charged_amount)` over that kind, never `ABS()` per row, or a refund counts as more spending.
- Never send a real notification from a test: replace `fetch` for the push service and Discord.
- A viewer (read-only sign-in) can open only the pages and routes listed in `src/proxy.ts`. Add new ones there.
- The `israeli-bank-scrapers` library uses Puppeteer with hardcoded Asia/Jerusalem timezone.
- Some banks (Yahav) only support 6 months of history.
- Most banks except OneZero do NOT support 2FA - users must disable it on the bank side.
- The `identifier` field is not reliably unique across banks. Our dedup uses a composite hash + count, so we don't rely on it.
- `claude-haiku-4-5-20251001` is the default Claude model (cost-effective for categorization). To upgrade, change in `src/server/ai/providers/claude.ts`.

## Out of scope (for now)

- Budget alerts
- Transaction exports (CSV, OFX)
- Native mobile app (the web app installs on a phone, see `src/app/app.webmanifest`)
- Custom categories (only predefined seeded ones for now)

## Original spec

See `~/.claude/plans/personal-finance-tracker-cozy-reef.md` for the full original design spec.
