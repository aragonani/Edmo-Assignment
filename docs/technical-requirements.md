# EDMO 360 Campaign Planner
Technical requirements document for Connected University

## 01 Release scope and priorities

A Marketing user turns one event brief into a campaign plan, reviews each generated asset and confirms a simulated launch. An Admissions advisor cannot open the planner or use its API.

**Submission.** Within two days, provide a GitHub repository link and a working deployed prototype. Use only fictional information and `example.edu` addresses. The documentation supports the build. The reviewer needs both working links.

### What the reviewer should be able to do

| Step | Required behavior | Proof in the demo |
| --- | --- | --- |
| R1 Brief | Capture the event, audience, goal and budget. | Refresh and recover the saved brief. |
| R2 Plan | Generate 4-6 options, edit spend, select channels and approve the plan. | Show the selected forecast against the goal as the user edits a budget. |
| R3 Drafts | Generate one ad per selected channel, one landing page and one registration form. | Edit, regenerate and approve individual assets. |
| R4 Checks | Block invalid copy, promises and missing email consent on the server. | Fail an approval, fix the field and retry. |
| R5 Launch | Require every approval and explicit confirmation. Simulate launch. | List exactly what went live and retain the result after refresh. |
| R6 Access | Restrict UI and API by role. Record approvals, edits and launches. | Deny advisor access and show the actor, time and action for each change. |

### How the assignment is scored

| Weight | Evaluation area | Evidence to prepare |
| --- | --- | --- |
| 30% | End-to-end flow, product depth and research | A complete webinar example with reasons for each channel and visible cost assumptions. |
| 20% | Gates, checks and role access | Show direct API denials and an attempted early launch. |
| 20% | Code structure and readability | Keep rules separate from routing, templates and storage. |
| 15% | Tests | Run at least eight meaningful tests across all required groups. |
| 15% | UX polish and README | Provide helpful errors and reproduce setup in five commands or fewer. |

> **Scope decision.** Finish the offline template flow first. The LLM provider and chat panel are optional. Keep all launches simulated and avoid real student data, email delivery or ad integrations.

Source: SDE Intern Assignment: EDMO 360 Campaign Planner, pp. 1-2. R1-R6 follow the six numbered features. The stack, examples, test IDs and schedule are proposed implementation choices.

## 02 Brief and recommendations

**R1 and R2.** Save a Connected University event, propose four paid channels and show how the user's decisions affect projected registrations. The assignment allows four to six options.

### Capture the event

| Field group | Proposed validation | Fictional example |
| --- | --- | --- |
| Event type, program, title | Require all three. Trim whitespace and keep the title editable. | Webinar, Online MBA, Online MBA information session |
| Date and time | Require a valid date and time. Show the time zone. Store a timestamp and zone. | Jan 14, 2027 at 6 pm Eastern |
| Audience | Require a nonempty description. Reuse it in each channel's targeting. | Working professionals |
| Registration goal | Require a positive whole number. | 100 registrations |
| Paid budget | Accept nonnegative USD with up to two decimals. Store whole cents. | $4,000.00 |

### Explain each option

Each option shows a selectable channel, the audience, a reason tied to the brief, an editable budget and an estimate. Show the cost per registration (CPR) beside the estimate. The amounts below are fictional planning assumptions.

| Channel | Audience and reason | Budget | CPR | Est. |
| --- | --- | --- | --- | --- |
| Google Search | Reach professionals actively comparing Online MBA programs. | $1,600 | $40 | 40 |
| Meta | Introduce the webinar to prospective students exploring degree options. | $1,000 | $25 | 40 |
| LinkedIn | Explain the curriculum to professionals with relevant interests. | $800 | $50 | 16 |
| Retargeting | Remind past program visitors who have yet to register. | $600 | $20 | 30 |

**Calculation.** For each option, divide budget by its channel CPR and round down to a whole registration. Sum only selected estimates and spend. Recompute from server-owned rates after any change. Display the goal gap and remaining budget separately.

**Decision rule.** Require at least one selection before approval. Warn when planned spend exceeds the brief or estimates fall short. The assignment specifies no hard spending cap or minimum projected total.

> **Acceptance example.** Select the first three rows. The forecast is 96 of 100 at $3,400. Increase Meta to $1,100. The total becomes 100 of 100 at $3,500 with $500 left. Approving that selection should produce exactly five assets.

Source: assignment p. 1, items 1-2. The example extends the optional webinar prompt on p. 2. Rates, split, rounding and warnings are design choices.

## 03 Review and simulated launch

**R3-R5.** After plan approval, create one ad for each selected channel plus one shared landing page and one shared registration form. Each asset has its own Edit, Regenerate and Approve actions.

### What the user reviews

| Asset | Editable content | Approval condition |
| --- | --- | --- |
| Channel ad | Headline and description specific to the program and channel | Respect both limits. Check the full text for promises. |
| Landing page | Title, event details, body and registration call to action | Show a preview and check all visible copy. |
| Registration form | Title, name, email and an explicit email consent checkbox with a label | An email input alone fails. Check the title and field labels for promises too. |

### Server checks before approval

**Length.** Count each field separately, including spaces. Accept the exact boundary. Show a counter during editing and return the field and limit on failure.

| Channel | Headline | Description | Basis |
| --- | --- | --- | --- |
| Google Search | 30 | 90 | Required in the PDF |
| Meta | 40 | 125 | Prototype choice |
| LinkedIn | 70 | 150 | Prototype choice |
| Retargeting | 30 | 90 | Prototype choice |

**Promises.** Reject claims such as “Admission is guaranteed” and “You will get a job.” Allow “Meet the admissions team.” Normalize text and test common phrases in either word order. Phrase matching can miss paraphrases or flag harmless text. Keep human review and add regression cases for misses.

**Corrections.** Allow an invalid draft to be saved for editing. Reject approval with a specific reason. Editing or regenerating an approved asset increments its version and clears its approval. Changing the brief, selection or budget after plan approval requires a new plan review and fresh drafts.

### Confirmation and receipt

Show the chosen channels, spend and approved assets before confirmation. Cancel leaves the plan unchanged. On confirm, reload the plan and require the exact expected set of current, valid, approved assets. A missing form or an empty set must fail.

> **Launch result.** Save one simulated receipt listing the selected campaigns and asset versions, actor and time. Display it after refresh. A repeated request must never create a second launch.

Source: assignment p. 1, items 3-5, and p. 2, server enforcement. Versioning and recovery behavior are proposed safeguards.

## 04 Architecture and data model

**Current stack.** Use a React client built with Vite, an Express API on Node.js 24 and a MongoDB replica set. One Node service serves the built client and API from the same origin. The local migration replaces the original SQLite storage choice while preserving the workflow and HTTP contract.

### Architecture sketch

```text
React screens  ->  Express routes  ->  Planner service  ->  MongoDB
                   Session + role     Rules + audit       Transactions
                                      TextGenerator
                                      Offline templates
```

**Generation contract.** `generate(brief, key, variant)` returns editable content for one ad, page or form. The default template provider works offline without credentials. Optional OpenRouter Free and OpenAI providers read keys from the server environment and request structured output. All providers use the same server-side approval and launch checks. Regeneration supplies a variant value. Never commit keys.

### Stored records

Each plan document embeds its current brief, options, assets and optional launch receipt. Earlier snapshots live in `revisions`. Each plan update and its ordered `audit_events` entries commit together. A numeric counter preserves existing plan URLs. The server checks session expiry on every request and a TTL index removes expired sessions.

| Record | Essential fields and relationships |
| --- | --- |
| User and session | User ID, fictional email and role. A session links an opaque cookie to a server-side user ID and expiry. |
| Plan | ID, owner, event type, program, title, startsAt, time zone, audience, registrationGoal, paidBudgetCents, revision and status. |
| Option | Plan ID, revision, channel, target audience, reason, budgetCents, costCents and selected. Unique per channel in the revision. |
| Asset | Plan ID, plan revision, key, editable content, version, approvedVersion, approvedBy and approvedAt. One current asset per key and revision. |
| Audit event | ID, plan ID, actor ID, server timestamp, action, target and revision or version. Append with the change in the same transaction. |
| Launch | Unique plan ID, revision, actor, time and frozen list of selected channels, spend and approved assets. |

**State changes.** A draft becomes approved only after a Marketing action. Store selected channels and their budgets with the approved revision. Derive readiness from the expected assets. After confirmation the plan becomes launched and its receipt is read-only.

> **Persistence check.** Use a persistent MongoDB volume locally and a managed replica set for the hosted demo. Write a fictional plan, reload, restart and read it again. Verify the receipt and audit trail as well as the plan.

Source: assignment pp. 1-2, technical requirements. The assignment allows any modern stack, a database or file store and any deployment platform.

## 05 API and access control

**R6.** A Marketing user can use every planner action. An Admissions advisor must have no planner access through either the UI or API. Apply the same rule to reads, writes, audit history and receipts.

### Identity and request handling

Use fictional accounts `marketing@example.edu` and `advisor@example.edu`. Seed separate demo credentials from server configuration. After sign-in, resolve the role from a server-side session. Ignore role, approval, forecast and audit fields supplied by the browser.

For an advisor, hide planner navigation and show an access-denied page on direct navigation. On the server, reject unauthenticated requests with 401 and advisor requests with 403 before loading planner data. Test both paths independently.

### Proposed HTTP contract

All routes below start with `/api/plans`. An ID refers to a plan and a key refers to a selected channel, `landing` or `form`. Check the current revision on writes.

| Method and suffix | Server behavior |
| --- | --- |
| POST / and GET /{id} | Validate and save the brief. Generate four options. Return saved state, totals, asset checks and any receipt on reload. |
| PATCH /{id} | Save brief, budget or selection edits. Validate channels and amounts, recompute totals and invalidate stale approvals. |
| POST /{id}/approve | Reject empty selection. Freeze the revision, record plan approval and generate the expected draft set once. |
| PATCH /{id}/assets/{key} | Save only allowed content fields. Increment the version, clear approval and return issues for correction. |
| POST /{id}/assets/{key}/regenerate | Require an approved plan and a matching key. Generate one replacement and reset its approval. |
| POST /{id}/assets/{key}/approve | Check membership, version and content. Record the actor, approved version and server time. |
| POST /{id}/launch | Require explicit confirmation. Recheck the complete set and save the receipt, status and audit row atomically. |
| GET /{id}/audit | Return the chronological activity for the plan to Marketing only. |

**Failures.** Return 422 for field errors and 409 for stale versions or blocked transitions. Preserve edits on validation failures and offer a refresh on conflict. Failed attempts must never advance state.

> **Audit rule.** Log every plan and asset approval, every saved brief, selection, budget or content edit, each regeneration and the launch. Include who acted, when and what changed.

Source: assignment p. 1, items 4-6, and p. 2, server enforcement. Routes, response codes and session design are proposed.

## 06 Verification plan

**Minimum requirement.** At least eight meaningful tests must cover checks, approval gates and role access. The project has 25 unit tests, 31 HTTP and database integration tests, and nine browser tests. Run them together with `npm run verify`.

### What the original starter covered

| Test group | Cases | Expected evidence |
| --- | --- | --- |
| Estimates | 3 | Four options, cent allocation, selected totals, edited budgets, rounding and invalid amounts. |
| Copy and consent | 6 | Google 30/90 passes, 31 or 91 fails. Promises in ads, pages and forms fail. Neutral text passes. Missing consent fails. |
| Plan and generation | 3 | Require approved selection, produce alternate offline drafts and reject stale plan revisions. |
| Launch | 4 | Reject missing or duplicate keys, stale approvals, invalid content, absent confirmation and an already launched plan. |
| Role guard | 1 | Accept a Marketing actor. Deny an advisor and a missing actor. |

### Application verification cases

| ID | Exercise the real boundary | Passing result |
| --- | --- | --- |
| I1 | Use an advisor session for every planner route, including a forged Marketing field. | Every call returns 403. No plan data or writes. A missing session gets 401. |
| I2 | Save, select and edit as Marketing, then reload the browser and restart the service. | Recover the exact brief, spend, goal, selected options and versions. |
| I3 | Attempt a draft action before plan approval, then approve three channels. | First action fails. Approval creates exactly three ads, one page and one form. |
| I4 | Submit long copy, promises and a missing consent field directly to the approval API. | Each fails with a useful error and no approval. Correcting each issue allows approval. |
| I5 | Edit or regenerate approved content and try to launch. Retry after review and confirmation. | Stale approval blocks launch. A successful retry creates one receipt even on double click. |
| I6 | Read history and simulate a failed database write during a launch. | Actor, time and action match each saved change. No partial launch or misleading audit row. |

> **Browser release check.** Run the webinar from a clean session on desktop and a narrow screen. Try the advisor's direct URL. Verify keyboard navigation, loading, empty, error and success states. Repeat on the hosted URL with no provider key.

Source: assignment p. 2, tests and evaluation. Run `npm test` locally. The handoff checklist covers the hosted demonstration.
