# EDMO 360 Campaign Planner
48-hour execution plan for one developer

## 07 The 48-hour build schedule

**Start the clock at assignment receipt.** H0 means the start of the actual deadline window. Subtract any elapsed time. Aim to send both links by H44 and keep four hours for recovery. The schedule includes two rest periods. Finish each phase by demonstrating its exit check.

### Day one - get a real plan into storage

| Window | Work in order | Exit check |
| --- | --- | --- |
| H0-2 | **0. Define and test the rules.** Review the PDF, capture scope and run the local tests and webinar example. | The sample moves from 96 to 100 registrations. The starter tests pass. |
| H2-6 | **1. Prove the deployment path.** Add React, Express, SQLite, migrations and two demo sessions. Protect all routes. Deploy a minimal build on a host with persistent storage. | Marketing saves a row that survives a restart. Advisor gets 403. Check I1 and I2 early. |
| H6-10 | **2. Build the brief and options.** Connect the form, editable spend, targeting reasons, selection and live totals. Save changes and show field errors. | Reproduce the $3,500 scenario in the browser and refresh without losing choices. |
| H10-14 | **3. Approve and generate.** Freeze the plan revision. Generate one draft per channel and two shared assets. Write the approval and edit history. | Three selections produce five drafts. Premature generation fails. Run I3. |
| H14-22 | **Rest.** Save progress, note any failing test and resume at the review screen. | A known working revision is available. |

### Day two - protect the launch and deliver

| Window | Work in order | Exit check |
| --- | --- | --- |
| H22-27 | **4. Finish asset review.** Add previews, edit, regenerate, counters, consent editing and per-asset approval. Share server checks with previews. | I4 passes. Editing an approved asset resets approval. |
| H27-30 | **5. Launch and audit.** Add confirmation, revalidation, the receipt and history. Handle double submission. | I5 and I6 pass. Cancel has no side effects. Refresh shows the receipt. |
| H30-33 | **6. Verify the deployed flow.** Run the full suite, check both roles and test a narrow viewport. Fix blockers before visual details. | A fresh Marketing session can finish without a key. An advisor cannot enter. |
| H33-38 | **Rest and contingency.** Keep a working deployed revision. | Resume with a short defect list. |
| H38-42 | **7. Prepare the repository.** Finish the README, test setup from a clean checkout and rehearse the demo. | Setup takes at most five commands. Both links open for a reviewer. |
| H42-44 | **8. Submit.** Rerun the smoke test, verify the deployed revision and send both links through the required channel. | Record the submitted links and confirmation. |
| H44-48 | **Reserve.** Address a broken link, access issue or regression. Avoid new features. | Working submission remains accessible. |

## 08 Submission and demo checklist

**Deliver the GitHub repository URL and the deployed prototype URL.** Confirm that the reviewer can open both without access to your machine. A local demo or a planning document alone does not meet the assignment deliverables.

### Rehearse the reviewer walkthrough

1. Sign in as Marketing. Create the Online MBA webinar for working professionals with a goal of 100 and a $4,000 budget. Select Search, Meta and LinkedIn.
2. Show 96 estimated registrations. Raise Meta spend by $100, approve the resulting 100-registration plan and point out the five generated assets.
3. Try a 31-character Google headline, an admission promise and a form without email consent. Show each blocked approval. Correct the errors and approve the drafts.
4. Regenerate one approved draft. Explain why launch is now blocked. Approve the replacement, cancel the first confirmation, then confirm once.
5. Refresh the receipt and inspect audit records. Switch to the advisor. Demonstrate denial on a direct page URL and an API request.

### Final repository and deployment checks

- [ ] README includes prerequisites, setup in five commands or fewer, test instructions, reviewer sign-in steps and a working deployment link.
- [ ] Include an architecture sketch, data model, decisions and trade-offs, known limitations and what to build next. Explain how AI coding tools were used and what you verified yourself.
- [ ] Run the tests from a fresh checkout. Confirm that the required offline provider works with no external key. Check that no keys, local database files or real student records are tracked.
- [ ] Use only fictional data and `example.edu` email addresses. Confirm persistence, role denials, approval gates, audit history and the simulated receipt on the deployed build.
- [ ] Prepare to explain the data flow, budget calculation, checks, approval versions, access control and any AI-assisted code on the review call.

### If the schedule slips

| Trigger | Response |
| --- | --- |
| No persistent deployment by H6 | Resolve storage first. Move to managed PostgreSQL if the chosen host cannot mount a disk. Recheck after restart. |
| No full launch by H30 | Keep four channels, one review screen and simple templates. Defer chat, LLM integration, dashboards and unrelated polish. |
| A check fails at H42 | Fix the blocking case, rerun the affected tests and smoke-test both links. Use the reserve before the deadline. |

> **Optional only after the required flow passes.** An LLM adapter reads a server environment variable. A chat panel must use the same workflow and show an explicit confirmation button before every approval or launch.

Source: assignment pp. 1-2, timeframe, deliverables, optional scope and review expectations. Phase durations and the early submission target are planning estimates.
