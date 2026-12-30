# EDMO 360 Campaign Planner

Connected University’s fictional marketing workspace. Marketing users can create a brief, compare campaign recommendations, approve a plan and its assets, then confirm a simulated launch. The receipt and activity history persist in MongoDB. Admissions advisors see an access-denied screen.

[Technical requirements](docs/technical-requirements.md) · [48-hour schedule](docs/48-hour-plan.md) · [Original planning PDF](output/pdf/EDMO-360-Requirements-and-48-Hour-Plan.pdf)

## Run locally

With Node.js 24, npm and Docker Compose v2 running, use these five commands from the project root. Windows PowerShell can use `npm.cmd`.

```sh
npm ci
npm run setup
docker compose -p edmo-phase1-local up -d --wait mongo
npm run build
npm start
```

Open [the local app](http://127.0.0.1:3000). The setup command creates a local `.env` with independent random passwords and preserves any existing file. Open it locally to find the password for your chosen demo account. Keep this file out of Git. Both passwords must be distinct and at least 12 characters long.

| Sign-in choice | Fictional email | Password variable |
| --- | --- | --- |
| Marketing | marketing@example.edu | `MARKETING_PASSWORD` |
| Admissions advisor | advisor@example.edu | `ADVISOR_PASSWORD` |

1. Choose Marketing, enter its password, select **New campaign** and complete the brief. **Use sample brief** fills a fictional Online MBA webinar.
2. Select Google Search, Meta and LinkedIn. The forecast shows 96 of 100 registrations for $3,400. Raise Meta to $1,100 and it shows 100 registrations for $3,500, with $500 left.
3. Wait for **All changes saved**, then select **Approve plan & generate drafts**. Three selected channels create three ads, one landing page and one registration form. Refresh to recover the approved revision and its drafts.
4. Edit each draft and review its checks. An invalid draft can be saved, but approval requires valid content. The form's email consent checkbox can be removed or restored during editing.
5. Approve each asset. Editing or regenerating an approved asset clears its approval. Use **Edit plan** to change the brief or channel choices, then approve the new plan revision and review its new drafts.
6. Select **Review launch**. Check the three channel budgets, $3,500 total and all five asset versions. **Cancel** or Escape leaves the campaign unchanged. Reopen the review and choose **Confirm launch** to lock the campaign. This simulation publishes no ads and spends no money.
7. Refresh or choose **View receipt** from **All campaigns**. Open **Activity history** to review who changed or approved each item, when they acted and which versions went live.
8. Sign out and choose Admissions advisor using the other password. The planner stays hidden. Opening `/planner` or `/api/plans` directly returns 403. An unsigned API request returns 401.

An existing title-only draft remains available under **Saved campaigns**. Choose **Complete brief** to add the missing event details. The app saves channel choices and valid budgets automatically. A brief edit preserves selected channels and custom budgets. When budgets still match the suggested split, changing the paid budget updates the split. Forecasts warn about overspending and shortfalls without blocking a save. The channel costs are illustrative planning assumptions.

Use `npm run build` after changing the React client. Server changes require a restart. The host process only listens on loopback during local development.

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
| `npm test` | 49 tests cover SQLite imports, forecasts, content checks, role access, approvals, stale and concurrent launches, restart recovery and transactional rollback. |
| `npm run test:browser` | After building, run nine Playwright tests covering desktop and mobile workflows, corrections, consent, cancellation, confirmation, receipts, history and access control. |
| `npm run verify` | Build and run all 58 automated tests. Each browser test uses its own database and random credentials. |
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

The [Dockerfile](Dockerfile) builds the client and starts one non-root Node process. [Compose](compose.yaml) binds [localhost port 3100](http://localhost:3100) and uses a separate named volume. It does not share the native server’s database. Use the same Compose project name to preserve the volume.

With Docker Desktop running, complete the dependency and password setup above and run the following from the project root.

```sh
docker compose -p edmo-phase1-local up --build -d --wait
node --env-file=.env scripts/check-container.js seed
docker compose -p edmo-phase1-local up -d --force-recreate --wait
node --env-file=.env scripts/check-container.js
```

The first check creates one fictional webinar if absent. The second checks recovery without inserting anything. Compare the returned ID and update time. Both checks use Chrome to verify Marketing access and advisor denial. Stop the service without deleting the volume with `docker compose -p edmo-phase1-local stop`. Start it again with `docker compose -p edmo-phase1-local start`.

### Later hosted deployment

The current build runs locally. For a future Render deployment, configure a separate managed MongoDB replica set via the server secret `MONGODB_URI` and supply both demo passwords. Never expose the local Compose database. Repeat both role checks and verify receipt recovery after a hosted restart before sharing a demo link. Never push keys, credentials or SQLite files.

## Remaining scope

Generated text may require correction before approval, particularly for long program names. The offline promise matcher uses phrase rules, so it can miss paraphrases or flag harmless wording. Human review remains important. An LLM adapter and chat are optional. All data must be fictional and all launches simulated.

## AI assistance

OpenAI Codex reviewed the assignment and drafted the technical plan, project files, offline rule examples, local app, MongoDB migration and tests. It ran the build, server tests, browser flows and local container checks. The application has no runtime AI dependency.
