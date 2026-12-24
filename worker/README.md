# Generation service

A Cloudflare Worker that holds the Gemini API key, verifies Figma payment tokens, and forwards plugin requests to Gemini 3.5 Flash-Lite. The plugin never sees the key or payment details.

## One-time setup

You need a Cloudflare account, `wrangler` on your PATH, a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey), and a Figma personal access token with access to the payments endpoint.

1. Sign in once if you have not already:

   ```bash
   wrangler login
   ```

2. The published service's D1 database already exists; its `database_id` is in `worker/wrangler.jsonc`. To run your own copy, create a database and replace that `database_id` with the one the command prints:

   ```bash
   wrangler d1 create description-generator
   ```

   Apply the schema locally while developing and remotely before production traffic:

   ```bash
   wrangler d1 execute description-generator --config worker/wrangler.jsonc --local --file worker/schema.sql
   wrangler d1 execute description-generator --config worker/wrangler.jsonc --remote --file worker/schema.sql
   ```

3. Deploy the Worker. The output ends with its URL, shaped like `https://description-generator.<your-subdomain>.workers.dev`:

   ```bash
   npm run worker:deploy
   ```

4. Store the Gemini key as a secret. Paste it at the prompt; it is encrypted and never written to the repo:

   ```bash
   wrangler secret put GEMINI_API_KEY --config worker/wrangler.jsonc
   ```

   Store the publisher's Figma personal access token the same way:

   ```bash
   wrangler secret put FIGMA_TOKEN --config worker/wrangler.jsonc
   ```

5. Point the plugin at the deployed URL in two places, then rebuild:
   - `GENERATION_ENDPOINT` in `src/services/ai.ts` (keep the `/generate` path)
   - `figma-plugin.networkAccess.allowedDomains` in `package.json` (origin only, no path)

   A unit test fails if the two drift apart. Run `npm test && npm run build` afterwards.

6. Smoke-test from the terminal before opening Figma. Payment tokens are short-lived and normally come from the plugin:

   ```bash
   curl -s -X POST https://description-generator.<your-subdomain>.workers.dev/usage -H 'Content-Type: application/json' -d '{"paymentToken":"<token>"}'
   ```

   A successful response contains the user's current usage. `/generate` accepts the same `paymentToken` plus the prompt and returns the description and updated usage.

## Day to day

- Run `npm test -- worker/src` and `npx tsc -p worker/tsconfig.json` after Worker changes. Tests use Node 24's built-in SQLite to execute `schema.sql` and the real D1 queries; only HTTP requests are faked. Refunded reservations restore both applicable counters, including across plan changes and month rollover.

- `npm run worker:dev` runs the Worker locally at `http://localhost:8787`. Put `GEMINI_API_KEY=...` and `FAKE_PAYMENTS=1` in `worker/.dev.vars`; fake tokens such as `dev:tester:free` and `dev:tester:pro` work only when this local-only variable is set. Never set `FAKE_PAYMENTS` in production.
- Apply the local schema before the first request: `wrangler d1 execute description-generator --config worker/wrangler.jsonc --local --file worker/schema.sql`.
- `npm run worker:tail` streams live logs. Each generation logs token counts only, never prompt or description text.
- Deploys: see below. Workers Builds redeploys on push to `main`; `npm run worker:deploy` still deploys by hand when needed.

## Deploys

The Worker deploys from Git with Workers Builds: each push to `main` that touches the Worker redeploys it. **Connected** on 2026-11-20 (Workers & Pages → `description-generator` → Settings → Build) with these settings:

- **Git repository:** `panoptican/description-generator`, branch `main`
- **Root directory:** `/` (the repository root, where `package.json` pins Wrangler)
- **Build command:** none (Wrangler bundles the Worker during deploy)
- **Deploy command:** `npm run worker:deploy`
- **Build watch paths:** include `worker/*`, `package.json`, `package-lock.json`
- **Previews:** off, because `worker/wrangler.jsonc` has no `previews` block for `wrangler preview`

Workers Builds installs dependencies from `package-lock.json` before running the deploy command. Secrets and D1 are unchanged by a deploy. `npx wrangler deployments list --config worker/wrangler.jsonc` shows what is live and where each deployment came from.

## Abuse and cost controls

- `/usage` and `/generate` share three independent limits in `worker/wrangler.jsonc`. [Cloudflare counts requests approximately at each location](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/).
  - `PREAUTH_LIMIT` allows 600 POST requests per IP per minute before the Worker reads the body. Users on the same network share this limit. Both IP limits group IPv6 addresses by `/64`, since one connection can use any address in its range.
  - `PAYMENT_LOOKUP_LIMIT` allows 60 fresh Figma checks per IP per minute to leave room for other networks under [Figma's 300 checks per minute](https://developers.figma.com/docs/rest-api/payments-endpoints/). Cached tokens skip this limit. Invalid tokens still use it up, so heavy abuse from a shared address can block new or expired tokens there until it stops.
  - `GENERATE_LIMIT` allows 60 requests per verified Figma user per minute. Invalid tokens never count toward it. The Worker checks this limit before writing to D1 or calling Gemini.
- The Worker returns 429 when a local limit is reached. A 408 or 429 from Figma becomes a 503 so the plugin can retry the same token. Both responses include `Retry-After`.
- Every payment must be for this plugin. The Worker compares the resource type and ID in Figma's response with `FIGMA_PLUGIN_ID` in `worker/src/constants.ts`, which a test keeps equal to the ID in `package.json`. A payment for anything else gets a 403 (`resource_mismatch`), and the plugin does not retry it. If you publish your own copy, change both IDs.
- Prompts are capped at 24,000 characters and images at 6 MB of base64. Output is capped at 256 tokens.
- Set a budget alert on the Google Cloud project that owns the key so a surprise never runs unnoticed.
- The endpoint is public by design because the plugin runs in a sandboxed iframe with no origin to check. If abuse shows up in the logs, adjust the relevant limit in `worker/wrangler.jsonc` and redeploy.

## Limits and manual support

Free users receive 1,000 lifetime credits per Figma account. Text-only requests use 1 credit and requests with an image use 2, including icon mode when its image export succeeds.

Set the subscription price in Figma Community to $5 per month with a 20% annual discount ($48 per year). The Worker enforces the 5,000-description allowance per Figma account per UTC calendar month. Paid and trial users spend one description per generation, including images, icon names, and individual variants. A request sent to Gemini spends its allowance even when no description is returned, because failures can still use model capacity. The one exception is Gemini answering that it is busy (HTTP 429): that restores the allowance, since the plugin retries it automatically. Charged failures return the updated `usage` with the error.

To inspect a user's usage:

```bash
wrangler d1 execute description-generator --config worker/wrangler.jsonc --remote --command "SELECT user_id, plan, lifetime_count, period, period_count, free_limit_override, pro_limit_override, updated_at FROM users WHERE user_id = '<id>'"
```

Manual overrides are the only way to raise an individual cap:

```bash
wrangler d1 execute description-generator --config worker/wrangler.jsonc --remote --command "UPDATE users SET pro_limit_override = 25000 WHERE user_id = '<id>'"
```
