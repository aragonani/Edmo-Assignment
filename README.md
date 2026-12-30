# EDMO 360 Campaign Planner

Connected University’s fictional marketing workspace. Marketing users can create a brief, compare campaign recommendations, approve a plan and its assets, then confirm a simulated launch. The receipt and activity history persist in SQLite. Admissions advisors see an access-denied screen.

[Technical requirements](docs/technical-requirements.md) · [48-hour schedule](docs/48-hour-plan.md) · [Printable guide](output/pdf/EDMO-360-Requirements-and-48-Hour-Plan.pdf)

## Run locally

From the project root with Node.js 24 and npm, run these four commands. Windows PowerShell can use `npm.cmd`.

```sh
npm ci
npm run setup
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

## Verification

| Command | Coverage |
| --- | --- |
| `npm test` | 46 tests cover forecasts, content checks, role access, approvals, stale and concurrent launches, restart recovery and transactional rollback. |
| `npm run test:browser` | After building, run nine Playwright tests covering desktop and mobile workflows, corrections, consent, cancellation, confirmation, receipts, history and access control. |
| `npm run verify` | Build and run all 55 automated tests. Each browser test uses its own database and random credentials. |
| `npm run demo` | Run the original offline recommendation and text generation example with a fixture. No real approval or launch occurs. |

Browser tests use installed Chrome on Windows. Use `BROWSER_CHANNEL=msedge` for Edge, or install Chromium with `npx playwright install chromium` on Linux or macOS. Screenshots and temporary test databases are under ignored `test-results/`. The audit rollback test deliberately raises a SQLite error and verifies no partial write survives.

## Architecture

```text
React / Vite  ->  Express server  ->  SQLite (one process, one disk)
                  session lookup      users, sessions
                  Marketing guard     plans, brief and option revisions, assets, launches, audit_events
                  plan routes         transactional writes
```

- `server/index.js` opens SQLite, applies ordered SQL migrations, and starts the HTTP server. `/healthz` is public and checks database access.
- `server/auth.js` authenticates the two demo identities from server configuration. An HttpOnly cookie contains an opaque session token. SQLite stores the token digest, user ID and eight-hour expiry. Sign-in rotates the session and sign-out revokes it. All planner APIs use the server-resolved role. Production cookies require HTTPS outside localhost.
- `server/plans.js` and `server/campaign.js` validate briefs and channel edits. The server owns channel rates, estimates, status, revision and time. Briefs, options and audit events commit together. Competing edits get 409 and invalid fields get 422.
- Plan approval saves the current revision, its generated assets and an audit event in one transaction. Generation uses the offline template provider. Edits create a new draft revision while keeping earlier records.
- Asset changes and approvals require the current plan revision and asset version. Each change increments the asset version and clears its approval. The audit record includes actor, server time, action, target, plan revision and asset version.
- Launch takes a SQLite write lock, reloads the approved plan and compares the reviewed versions with the current assets. The server checks every expected asset, approval and content rule again. The status, receipt and audit event commit together. A failed write rolls back all three.
- Each `launches` row is unique by plan ID and references the approved brief revision and Marketing user. It stores the launch time and a snapshot of selected channels, budgets, total spend and asset versions. Retrying an identical confirmation returns the same receipt. A different revision or version set returns 409 and requires another review.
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

The current build runs locally on SQLite and needs persistent storage. The next step is to migrate to MongoDB before deploying to Render. Preserve session expiry, unique receipts, version checks and atomic audit writes during the migration. Repeat both role checks and verify receipt recovery after a hosted restart before sharing a demo link. Never push keys, credentials or SQLite files.

## Remaining scope

Generated text may require correction before approval, particularly for long program names. The offline promise matcher uses phrase rules, so it can miss paraphrases or flag harmless wording. Human review remains important. An LLM adapter and chat are optional. All data must be fictional and all launches simulated.

## AI assistance

OpenAI Codex reviewed the assignment and drafted the technical plan, project files, offline rule examples, local app and tests. It ran the build, server tests, browser flows and local container checks. The application has no runtime AI dependency.
