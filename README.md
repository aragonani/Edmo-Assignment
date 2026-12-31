# EDMO 360 Campaign Planner

Connected University’s fictional marketing workspace. Marketing users can create a brief, compare campaign recommendations, approve a plan and its assets, then confirm a simulated launch. The receipt and activity history persist in MongoDB. Admissions advisors see an access-denied screen.

[Live demo](https://edmo-campaign-planner-ku79.onrender.com/) · [GitHub repository](https://github.com/aragonani/Edmo-Assignment) · [Service health](https://edmo-campaign-planner-ku79.onrender.com/healthz)

[Technical requirements](docs/technical-requirements.md) · [48-hour schedule](docs/48-hour-plan.md) · [Original planning PDF](output/pdf/EDMO-360-Requirements-and-48-Hour-Plan.pdf)

## Reviewer walkthrough

Use the demo passwords shared privately with the submission. The free Render service may take about a minute to wake after 15 minutes without traffic. [Render free-tier limits](https://render.com/docs/free)

| Sign-in choice | Fictional email | Server variable (Password) |
| --- | --- | --- |
| Marketing | `marketing@example.edu` | `IUG0GR40xKvK3dprouCg` |
| Admissions advisor | `advisor@example.edu` | `qhRmQLQlnHsyPXjiYxxG` |

1. Sign in as Marketing. Select **New campaign**, **Use sample brief** and **Get recommendations**. The Online MBA webinar has a goal of 100 registrations and a $4,000 budget.
2. Select Google Search, Meta and LinkedIn. The forecast shows 96 of 100 registrations for $3,400. Raise Meta to $1,100 to reach 100 registrations at $3,500 with $500 left.
3. Wait for **All changes saved**, then select **Approve plan & generate drafts**. Expect three ads, one landing page and one registration form.
4. Save a 31-character Google headline and try to approve it. Shorten the headline, add an admission guarantee to the description and try again. Then remove the promise. Remove the email consent checkbox from the registration form and verify its approval is blocked. Restore consent and approve all five drafts.
5. Regenerate the Google ad and check that **Review launch** is disabled. Approve the new version, open launch review and choose **Cancel**. Reopen the review and choose **Confirm launch**. The launch is simulated.
6. Refresh or choose **View receipt** under **All campaigns**. Check the $3,500 planned spend, asset versions and **Activity history**.
7. Sign out and sign in as Admissions advisor. Open the direct campaign URL and its `/api/plans/{id}/audit` endpoint. Expect **Access denied** on the page and **Marketing access required** from the API.

## Run locally

With Node.js 24, npm and Docker Compose v2 running, use these five commands from the project root. Windows PowerShell can use `npm.cmd`.

```sh
npm ci
npm run setup
docker compose -p edmo-phase1-local up -d --wait mongo
npm run build
npm start
```

Open [the local app](http://127.0.0.1:3000) and use the generated passwords in the local `.env` to run the same walkthrough. The setup command preserves an existing file. Each entry must use `NAME=value` syntax. The passwords must be distinct and at least 12 characters long. Keep `.env` out of Git. Fresh setups use the local MongoDB replica set and require no Atlas account or AI provider key.

Use `npm run build` after changing the React client. Server changes require a restart. The host process only listens on loopback during local development.

### Optional OpenRouter Free generator

The default `TEXT_GENERATOR=template` uses offline templates. To use the free OpenRouter router, create an API key in your OpenRouter account, add these server-side variables to your local `.env`, and restart the server.

```text
TEXT_GENERATOR=openrouter
OPENROUTER_API_KEY=your-key
```

This option always requests `openrouter/free` without paid fallbacks or paid add-ons. The fictional brief is sent to OpenRouter and its selected model provider. Free models have shared rate limits and may be unavailable, and failed requests can count toward the quota. Each selected channel and the registration form require separate requests. The landing page uses an offline template with the saved event date, and the registration form uses fixed name, email and consent labels. Requests can take up to two minutes. A provider failure returns an error and leaves saved state unchanged. Server logs include a safe failure category and, for HTTP errors, a status code; they do not include prompts, provider response text or keys. Set `TEXT_GENERATOR=template` or remove it to use offline templates. Do not commit keys or send real student information.

### Optional OpenAI generator

The default `TEXT_GENERATOR=template` uses offline templates. To use OpenAI, add the following server-side variables to your local `.env` and restart the server.

```text
TEXT_GENERATOR=openai
OPENAI_API_KEY=your-key
OPENAI_MODEL=gpt-4o-mini
```

`OPENAI_MODEL` is optional. The selected model must support structured outputs. OpenAI receives the fictional event brief and asset type, and API usage can incur charges. The key stays on the server. A provider failure leaves the plan or asset unchanged and returns a retryable error. Set `TEXT_GENERATOR=template` or remove it to use offline generation. Generated drafts still require human review and pass the same server-side approval and launch checks. Never commit credentials.

## Local MongoDB and SQLite migration

Compose starts MongoDB 8 as a single-member replica set with a persistent volume. It publishes an unauthenticated port only on `127.0.0.1:27018` for trusted local development. Keep it private. A single member supports transactions but provides no failover. The native app defaults to `edmo_native`, while the container uses `edmo` so the two sets of demo IDs stay independent. To use another replica set, configure `MONGODB_URI` with the database name in the server environment. Keep credentials out of Git.

Fresh installations need no import. For a Phase 4 or 5 upgrade, pause writes to the old app first. Start MongoDB using the setup command above, then run the applicable import before signing in. Each command targets only the local replica set and ignores external connection strings.

- For the native app, keep `data/planner.sqlite` together with its WAL files and run `npm run migrate:sqlite`.
- For Compose, export a consistent SQLite backup from the **old** running container before replacing it. With the ignored `data/` directory present, run the following once.

```sh
docker compose -p edmo-phase1-local exec -T planner node --input-type=module -e "import {DatabaseSync,backup} from 'node:sqlite'; const db=new DatabaseSync('/data/planner.sqlite',{readOnly:true}); await backup(db,'/tmp/planner-phase5.sqlite'); db.close()"
docker compose -p edmo-phase1-local cp planner:/tmp/planner-phase5.sqlite data/docker-phase5.sqlite
npm run migrate:sqlite -- --docker
```

The importer reads the source in a consistent snapshot, checks the demo identities, preserves active sessions, campaigns, historical briefs, options, approval versions, receipts and ordered audit events, and advances the numeric ID counter. It compares the inserted documents with the converted source before committing. It refuses a populated target. Keep the original files and SQLite volume for rollback. Returning to the old app restores only the pre-migration state. The SQL files under `server/migrations/` describe the legacy test fixtures.

## Verification

| Command | Coverage |
| --- | --- |
| `npm test` | 59 tests cover SQLite imports, forecasts, generation providers, content checks, role access, approvals, stale and concurrent launches, restart recovery and transactional rollback. |
| `npm run test:browser` | After building, run nine Playwright tests covering desktop and mobile workflows, corrections, consent, cancellation, confirmation, receipts, history and access control. |
| `npm run verify` | Build and run all 68 automated tests. Each browser test uses its own database and random credentials. |
| `npm run demo` | Run the original offline recommendation and text generation example with a fixture. No real approval or launch occurs. |

Browser tests use installed Chrome on Windows. Use `BROWSER_CHANNEL=msedge` for Edge, or install Chromium with `npx playwright install chromium` on Linux or macOS. Keep the local MongoDB service running for tests. Each integration and browser test uses a new randomly named local database and removes it after testing. Tests ignore the application connection string. MongoDB validators deliberately reject writes to prove rollback. Screenshots are under ignored `test-results/`.

## Architecture

```text
React / Vite  ->  Express server  ->  MongoDB replica set
                  session lookup      users, sessions
                  Marketing guard     plans, revisions, audit_events, counters
                  plan routes         transactional writes
```

- `server/index.js` connects using the official MongoDB driver, creates indexes, seeds the demo identities and starts the HTTP server. `/healthz` is public and checks database access.
- `server/auth.js` authenticates the two demo identities from server configuration. An HttpOnly cookie contains an opaque session token. MongoDB stores the token digest, user ID and eight-hour expiry. Every request checks the expiry even before the TTL index removes the session. Sign-in rotates the session and sign-out revokes it. All planner APIs use the server-resolved role. Production cookies require HTTPS outside localhost.
- `server/plans.js` and `server/campaign.js` validate briefs and channel edits. The server owns channel rates, estimates, status, revision and time. Briefs, options and audit events commit together. Competing edits get 409 and invalid fields get 422.
- Plan approval saves the current revision, its generated assets and an audit event in one transaction. Generation uses the offline template provider. Edits create a new draft revision while keeping earlier records.
- Asset changes and approvals require the current plan revision and asset version. Each change increments the asset version and clears its approval. The audit record includes actor, server time, action, target, plan revision and asset version.
- Launch uses a MongoDB snapshot transaction, reloads the approved plan and compares the reviewed versions with the current assets. The server checks every expected asset, approval and content rule again. The status, receipt and audit event commit together. A failed write rolls back all three.
- Each `plans` document embeds the current brief, options, assets and at most one receipt. Earlier versions go in `revisions`, and `audit_events` has a unique sequence per plan. A transactional counter preserves numeric URLs. The receipt stores the launch time and a snapshot of selected channels, budgets, total spend and asset versions. Retrying an identical confirmation returns the same receipt. A different revision or version set returns 409 and requires another review.
- `src/ui/` contains the sign-in, access-denied, planner, review, receipt and history screens. `src/planner/` contains the shared campaign rules and offline template generator.

### Current HTTP surface

| Method and path | Purpose |
| --- | --- |
| GET, POST, DELETE `/api/session` | Read identity, sign in with email and password, or sign out. |
| GET, POST `/api/plans` | List campaigns or create a draft from `title` or a complete `brief`. |
| GET, PATCH `/api/plans/{id}` | Read a plan with any saved receipt or edit its title, brief or channel options before launch using the current `revision`. |
| POST `/api/plans/{id}/approve` | Approve a selected, current draft revision and generate its assets. |
| GET `/api/plans/{id}/assets` | Read assets for an approved or launched revision. |
| PATCH `/api/plans/{id}/assets/{key}` | Save editable asset content using the current plan revision and asset version. |
| POST `/api/plans/{id}/assets/{key}/regenerate` | Generate an alternate draft and clear its approval. |
| POST `/api/plans/{id}/assets/{key}/approve` | Check the current saved content and approve its version. |
| POST `/api/plans/{id}/launch` | Send `confirmed: true`, the current `revision` and a `versions` object mapping every reviewed asset key to its version. Returns the launched plan with its receipt. |
| GET `/api/plans/{id}/audit` | Review actor, time, action, target and revision in order. |

Send JSON bodies and the `X-Edmo-Client: planner` header for mutations. Planner access is checked before the database lookup. Tests include forged role fields and direct requests to the launch, receipt and audit endpoints.

## Local deployment rehearsal

The [Dockerfile](Dockerfile) builds the client and starts one non-root Node process. [Compose](compose.yaml) binds [localhost port 3100](http://localhost:3100). The container and native app use separate databases on the same local MongoDB replica set. Use the same Compose project name to preserve its volume.

With Docker Desktop running, complete the dependency and password setup above and run the following from the project root.

```sh
docker compose -p edmo-phase1-local up --build -d --wait
node --env-file=.env scripts/check-container.js seed
docker compose -p edmo-phase1-local up -d --force-recreate --wait
node --env-file=.env scripts/check-container.js
```

The first check creates one fictional webinar if absent. The second checks recovery without inserting anything. Compare the returned ID and update time. Both checks use Chrome to verify Marketing access and advisor denial. Stop the service without deleting the volume with `docker compose -p edmo-phase1-local stop`. Start it again with `docker compose -p edmo-phase1-local start`.

### Hosted deployment

The public demo runs the repository Dockerfile on Render with a separate MongoDB Atlas database. Configure `MONGODB_URI`, `MARKETING_PASSWORD` and `ADVISOR_PASSWORD` in the Render service and use `/healthz` as the health check. The hosted rehearsal covered the Marketing walkthrough, advisor access denials, a narrow receipt layout and recovery of the receipt and audit history after a Render restart.

## Decisions and next steps

- Registration estimates divide each selected channel’s budget by its assumed cost per registration and round down per channel. These estimates use illustrative rates. Measured conversion data would make them more useful for real planning.
- The default generator uses editable templates. Optional OpenRouter Free and OpenAI providers use the same generation contract and approval checks. Generated text can require edits, and phrase checks can miss paraphrases or flag harmless wording. Human review remains part of approval.
- The prototype uses two shared demo identities and simulated launches. A production version would add individual accounts and campaign ownership before connecting to external ad platforms.

## AI assistance

OpenAI Codex helped draft the plan, implement the app, MongoDB migration and optional OpenAI provider, and write and run automated tests. The author deployed the app and restarted the Render service. Codex exercised the hosted Marketing and advisor flows and compared the saved receipt and activity history after restart. Runtime copy generation defaults to local templates.
