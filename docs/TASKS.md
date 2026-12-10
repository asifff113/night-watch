# Tasks

**Latest state: section 6 of `HANDOVER.md` (20:08). The table below is older.**

The one live board. Update the Status and Next action columns whenever something changes, and commit.

Status values: Todo / In progress / In review / Blocked / Done.
Times are Bangladesh time. Target to submit: 9:00 PM, 10 Dec. Hard deadline: 10:00 PM.

Last updated: 19:40, 10 Dec. Nothing on this board is merged yet.

| # | Task | Owner | Status | Branch | Depends on | Acceptance criteria | Next action |
|---|---|---|---|---|---|---|---|
| 1 | Server: requests, validation, ordering, duplicates | Claude worker | In progress | `feat/server` | none (uses the interfaces in ARCHITECTURE.md) | `GET /health` gives 200 `{"status":"ok"}`. `POST /decide` returns the error codes of Problem Statement 8.4. Events of a night are processed in seq order. A missing seq is waited for up to `gap_timeout_ms`, then given up. A duplicate gets the stored reply. A different payload on the same seq gets 409 `PAYLOAD_MISMATCH`. Late event after give-up gets 409 `STALE_SEQ`. Several nights at once do not mix. Unit tests pass | Finish, run `npm test`, push, set In review |
| 2 | Engine: balances, facts, running rules | Claude worker | In progress | `feat/engine` | none (uses the compiled-rule shape in ARCHITECTURE.md) | The pipeline of Problem Statement 10.2 (credit, frozen, funds, rules, hold capacity, freeze, store). Holds, analyst verdicts, `balance_after`, facts and features from the keyword table. Night 0, seq 6 gives HOLD, R-ATO-03, balance 65000. Unit tests pass | Finish, run `npm test`, push, set In review |
| 3 | Rules: English rule reader | Claude worker | In progress | `feat/rules` | `src/shared/keywords.js` (on main) | `compileRuleset(ruleset)` returns a compiled ruleset. Reads both worded versions of R-ATO-02 and R-ATO-03 in Rule Language 1.7 into the compiled form shown there. Anything outside the keyword table becomes the missing fact `UNDEFINED`. Settles within 6 seconds. Same text always gives the same rule | Finish, run `npm test`, push, set In review |
| 4 | Gemini: backup rule reader | Claude worker | In progress | `feat/gemini` | 3 (same output shape). `GEMINI_API_KEY` set in Render by the repo owner | Used only when our own reader cannot read a text. Reads the key from the environment, never from a file. Works without a key (then it does nothing and does not crash). Must not push the whole compile past 6 seconds. Memos are never sent to it | Finish, push, set In review. Test with the real key only on the owner's machine or on Render |
| 5 | Grader: our own test grader | Claude worker | In progress | `feat/grader` | 1 running locally. Needs Python 3 | `python grader/play.py --url http://localhost:3000` plays `tests/fixtures/night_0.json` including the out-of-order wave and compares every field with the expected body. Prints pass or fail per event | Finish, push, set In review |
| 6 | Docs: README, AUDIT, TASKS, HANDOVER | Claude worker | In progress | `feat/docs` | none | The four files exist, are short, say "not yet" where unchecked, and hold no personal names, emails, phone numbers or registration IDs | Lead reviews and merges. Then refresh the README curl example against the live URL |
| 7 | Merge and integrate | Lead (Claude) | Todo | `main` | 1, 2, 3, 4, 5, 6 | All branches merged into `main` one at a time. `npm test` passes after each merge. Night 0 passes end to end with the grader locally. `src/server/index.js` wires the real modules | Review each branch (Opus), merge in this order: 3, 2, 1, 4, 5, 6. Pushing `main` deploys, so test first |
| 8 | Live test on Render | Lead (Claude) | Todo | `main` | 7. Repo owner sets the Render environment | The live URL answers `/health`. The grader plays night 0 against the live URL and passes. The curl example in README gives the expected reply | Run the grader against the live URL. Write the result here |
| 9 | Rule wording test set from other AI models | Repo owner | Todo | `tests/wording` (folder, no branch yet) | 3 merged (to run it) | `tests/wording/` holds rule texts that other AI models wrote in the desk's style (Rule Language 1.7), each with the compiled rule we expect. Our reader reads all of them, or the failures are listed | Ask other AI models for wordings, save the texts, then run them through `compileRuleset` |
| 10 | Explanation video, under 3 minutes | Teammate (proposed) | Todo | none | 8 (to show the live service) | One video under 3 minutes, link works without sign-in. Optional. Used only to break ties (Problem Statement 11.2, 13) | Teammate to confirm they will do it. If no one confirms by 9:00 PM, skip it |
| 11 | Form submission | Repo owner | Todo | none | 7, 8, and the submission checklist in HANDOVER.md | Form sent before 10:00 PM with team name, Reference ID, live URL, GitHub link, optional video. Final commit tagged `submission`. Automatic deploys off. Repo made public after 10:00 PM | Follow HANDOVER.md section 5 |

## Order of work

1. Finish and review branches 1 to 5 (target: before 8:00 PM).
2. Merge (task 7), live test (task 8): target 8:30 PM.
3. Submit (task 11): target 9:00 PM.
4. 9:00 PM to 10:00 PM is a buffer for fixes. After 10:00 PM change nothing.
