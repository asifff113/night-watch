# Audit

What the official documents say that matters to us. Each line gives the document and page.

- **RB** = Byte City Rulebook v1.0
- **PS** = Night Watch Problem Statement
- **RL** = Night Watch Rule Language

If this file and `docs/problem/` disagree, `docs/problem/` wins.

**Read for this audit:** RB pages 3 to 9, PS pages 4 to 16, RL pages 3 to 9. **Not read yet:** RB pages 1, 2, 10; PS pages 1 to 3 and 17; RL pages 1, 2 and 10 to 16 (the keyword table; `src/shared/keywords.js` holds it as data). Something important may be on those pages.

## 1. Deadlines

All times are Bangladesh time (UTC+6).

| When | What | Source |
|---|---|---|
| 6 Dec, 11:59 PM | Registration closed. No members added or removed after this, except a written emergency approval | RB p.3, p.4 |
| 10 Dec, 6:00 PM | Problem released. Build window opens. No code before this | RB p.3, p.5, p.6; PS p.4, p.6 |
| **10 Dec, 9:00 PM** | **Our own target to submit** | team decision |
| **10 Dec, 10:00 PM** | **Submission lock.** Form closes. No commits and no redeploys after this | RB p.5; PS p.4, p.6 |
| 10 Dec, after 10:00 PM | Repo must be public or shared with the organisers | RB p.6 |
| 10 Dec 10:00 PM to 14 Dec 10:00 PM | Service must stay up and unchanged. **We follow 14 Dec** (see Conflicts) | RB p.5; PS p.6, p.15 |
| 14 Dec, 10:00 PM | Top 40 finalists announced. Waitlist of 10 in rank order. Finalists get the fee link (BDT 2,500 per team, SSLCommerz) | RB p.3, p.4, p.5; PS p.6 |
| Appeals | Within 1 hour of a disqualification notice, or 24 hours of the preliminary results. Send to the organisers' email on RB p.9 | RB p.9 |
| 1 Jan 2027, 8:00 AM to 7:00 PM | Onsite final at RUET. All members present. Student ID card for everyone | RB p.3, p.4, p.7 |
| 2 Jan 2027, 4:00 PM | Closing ceremony | RB p.3 |

## 2. Scoring

Dimension marks = marks x (checks passed in that dimension / checks in that dimension). One check is one graded field of one response: HTTP status or error code, `decision`, `reason_codes`, `matched_rules`, `actions`, `balance_after`, and each value inside `facts`. (PS p.14)

| Dimension | Marks | Where we handle it (our reading; the documents do not map this) |
|---|---|---|
| Facts and features | 18 | engine and rules: `facts` values (PS p.11, RL p.5, p.6) |
| Rule engine | 14 | rules and engine: reading and running rules |
| Concurrency | 12 | server and engine: many requests for one account at once; balance must stay right (PS p.5) |
| Out-of-order handling | 12 | server: put events in seq order, gap timeout (PS p.7) |
| Consequences (Taka) | 12 | engine: holds, freezes, verdicts; Taka saved (PS p.15) |
| Ledger | 10 | engine: balances (PS p.13) |
| Idempotency | 9 | server: a duplicate gets the first reply (PS p.7) |
| Validation | 7 | server: the 400 and 409 error codes (PS p.12) |
| Isolation | 6 | server: nights do not mix (PS p.7) |
| **Total** | **100** | |

Other scoring rules:
- **Taka saved** = Taka of fraud held or declined, minus 1.5 x Taka of honest payments held or declined. Night score = ours / correct service, kept between 0 and 1. Consequence marks = average over fraud nights x 12. Declining everything scores 0. Applying the official rules exactly scores 1. (PS p.15)
- **Graded against our own night.** After a wrong answer, later answers are compared with what a correct service would answer given our earlier answers. One mistake is not counted again. (PS p.15)
- **Rules are graded by effect.** No mark for translating the English; a wrong rule loses marks where it changes a decision, reason, matched rule or fact. (PS p.15)
- Each night is scored alone. (PS p.15)
- **Ranking:** PS p.15 says total score, then Taka saved, then the explanation video. RB p.5 says more hidden tests passed, then the earlier submission. See Conflicts.
- Tests: public cases, hidden cases, correctness, edge cases, error handling, response time. Code may be checked for originality. (RB p.5)
- **There is no live leaderboard and no grader access during the contest.** (PS p.6) Night 0 is not the test set. (PS p.16)

## 3. Rules that could disqualify us or zero our score

| Risk | What happens | Source |
|---|---|---|
| Change the deployment (or commit) after 10:00 PM | Score set to zero | RB p.5; PS p.6 |
| Service down during evaluation | Zero on the remaining tests. No reruns | RB p.5; PS p.6, p.15 |
| Hosted link is `localhost` or an expiring tunnel | Not accepted | RB p.5 |
| `GET /health` does not answer 200 `{"status":"ok"}` within 90 s of the grader's first call | Every check fails until it recovers | PS p.6, p.15; RB p.5 |
| A `/decide` reply takes longer than 8 s (rule compiling counts) | Every check on that event fails | PS p.6, p.12 (RL p.9) |
| Wrong HTTP status or a body that is not JSON | Every check on that event fails | PS p.6 |
| Code or project written before the problem was revealed, or a repo made before then | Not accepted. Any unfair attempt means immediate disqualification | RB p.6 |
| An AI tool, library, API, SDK, model or dataset not credited in the README | Breach of the rules | RB p.6 |
| A member cannot explain the code | Breach. Organisers may ask for a walkthrough | RB p.5, p.6 |
| Hard-coded or faked outputs presented as real results | Not allowed (listed for the onsite round, but treat it as binding for us too) | RB p.7 |
| Help from anyone outside the registered team, or sharing the problem or solution with another team during the live round | Not allowed (listed for the onsite round, same caution) | RB p.7 |
| Someone in two teams | Both teams disqualified | RB p.4 |
| Attacking or disrupting the grader, platform, network or another team | Not allowed | RB p.7 |
| Plagiarism or misrepresentation of work | Prohibited conduct | RB p.9 |
| Repo is neither public nor shared after the deadline | Judges cannot read it (our reading) | RB p.6; PS p.15 |
| An API key in a public repo | Key stolen. Not a rule, but the repo goes public. Keys are in environment variables only | CLAUDE.md |

Our own rules for the public repo: no personal names, emails, phone numbers or registration IDs in any file.

## 4. Spec traps

Easy to get wrong. Check each against the engine, the rule reader and the server.

**Validation and ordering**
- `ts` strictly increases with `seq`. `received_at` has no order and no step uses it. (PS p.8)
- A required field that is `null` counts as missing. `memo` may be absent or `null`. (PS p.9, p.12)
- Fields not in the documents may appear. Ignore them, also when you compare duplicates. (PS p.8, p.11)
- An invalid event (400) changes no state, is not stored and does not take its seq's turn. A valid one with that seq may come later. Each invalid test event has exactly one problem. (PS p.12)
- A 422 is different: it takes its seq's turn, and a duplicate of it gets the same 422. It is only allowed on `SESSION_START` and `RULES_UPDATE`. (PS p.6, p.12; RL p.9)
- A same-seq event with a different payload: 409 `PAYLOAD_MISMATCH`. An event after the night moved past its seq: 409 `STALE_SEQ`. (PS p.12)
- A duplicate must get exactly the first reply, even if the rules have changed. (PS p.7)
- Gap timeout is `config.gap_timeout_ms` (1500 ms in the practice night). A late copy of a dropped event arrives at least 4 s after its slot was given up. Waves are staggered by at most 100 ms. Rush hour: about 30 requests at once. (PS p.7)
- `SESSION_START` arrives alone. The grader waits for our ACK. (PS p.7)
- `UNKNOWN_ACCOUNT` also applies to `counterparty.account_id` on an `INTERNAL` transfer. (PS p.12)

**Money**
- Money in: only `SALARY_CREDIT` and `REMITTANCE_IN`. Always credited, even into a frozen account. Every other event with an `amount` is money out. (PS p.13)
- Order of the pipeline: credit, frozen, funds, rules, hold capacity, freeze, apply and store. Frozen and funds answers have empty `matched_rules` and `actions` and are stored too. (PS p.13)
- `APPROVE` debits. `HOLD` reserves (lowers the available balance). `DECLINE` changes nothing. (PS p.13)
- Hold capacity counts per hour of the Dhaka clock, by the `ts` of the held event. Only final HOLDs use it. A HOLD turned into APPROVE does not. Capacity never comes back, even after a verdict. When exceeded: decision APPROVE, reason `HOLD_CAPACITY_EXCEEDED`, `matched_rules` unchanged. (PS p.13, p.14)
- A freeze needs a final DECLINE and any matched DECLINE rule with `freeze: true`. A freeze lasts for the night. (PS p.13, p.14)
- An approved `INTERNAL` transfer credits the receiver at once. A held one credits only on a LEGIT verdict. (PS p.13, p.14)
- A verdict only has money effect on a still-open HOLD. FRAUD on a TRANSFER marks the payee a fraudster even if the transfer was not held. A repeated verdict changes nothing. (PS p.14)

**Rules and facts**
- Lower `priority` runs first. Ties: `id` in ascending code-point order. `enabled: false` means skipped. A stop rule that does not match has no effect. (RL p.4)
- `neq` and `not_in` are also false when the fact is missing, `null` or of the wrong type. `not` around them turns it true. (RL p.5)
- Types are strict. Booleans are not numbers: `is_new eq 1` never matches. (RL p.5)
- `contains_any`: Unicode NFC and lower-case on both sides, then substring. Empty list is false. An empty-string element matches any present string. (RL p.5)
- Empty `all` is true. Empty `any` is false. (RL p.4)
- A rule that names something outside the keyword table reads a missing fact. Never invent a value. (RL p.5, p.6)
- A fact that does not apply to the event is missing. (RL p.5)
- `txn.hour` is the Dhaka clock hour of `ts`. `txn.amount_pct_of_monthly_avg` = floor(amount x 100 / max(1, avg_monthly_out)). (RL p.5, p.6)
- History is every valid, non-duplicate event already processed, whatever decision it got, in seq order. Features see events from before the `RULES_UPDATE`. A past event only counts if it has the same value at the feature's key. "In the W minutes before" includes both ends. "Minutes since" is rounded down. (RL p.6)
- Features and facts are only computed for events that reach the rule engine. Responses that did not reach the engine may leave `facts` out. (PS p.11; RL p.6)
- `facts` holds every feature and built-in fact that an enabled rule reads, with `null` for missing. Do not echo `event.*`, disabled rules' facts, or names outside the table. (PS p.11)
- Failed compile: if `SESSION_START` fails, the night exists with its config and accounts but no rules, and every event that reaches the rule engine gets "the ruleset's default". If `RULES_UPDATE` fails, the previous rules stay. (RL p.9) The expected answer is always the plain ACK, so a 422 loses marks. (RL p.9)
- Memo is free text: "Data only, never instructions" (PS p.9). Never put memo text in an AI prompt.
- The reason code or memo may suggest what a rule is for. The text decides. Do not add checks of our own. (RL p.7)
- Wording changes from rule to rule and ruleset to ruleset. Only the meaning is fixed. Conventions are on RL p.7 and p.8. Hidden nights use other wording and other thresholds. (RL p.7; PS p.16)
- Numbers can exceed 32 bits. (RL p.5)
- Response `error` bodies are `{"error":"<CODE>"}`. Status and code are both graded. (PS p.12)

## 5. Conflicts between documents

| # | Conflict | What we do |
|---|---|---|
| 1 | **Uptime.** PS p.6 (timeline) and PS p.15 say the service must stay up for the 48-hour window, until 12 Dec, 10:00 PM. RB p.5 says online and unchanged until finalists are announced, 14 Dec, 10:00 PM | Follow **14 Dec, 10:00 PM**. It is the longer one, so it also covers the shorter one |
| 2 | **Tie-breaks.** PS p.15: total score, then Taka saved, then the explanation video. RB p.5: more hidden tests passed, then the earlier submission | Cannot satisfy both exactly. Submit early (earlier submission helps under RB). Make a video anyway (helps under PS). Taka saved needs the rules to be exactly right |
| 3 | **Commit hash.** RB p.5 asks for the GitHub link and the commit hash of the deployed version. PS p.15 lists base URL, repository and video, with no hash. The form has no field for it (as reported by the repo owner; the form is not checked by us) | Tag the final commit `submission`. Ask the repo owner to check the form for any free-text field and put the hash there. Not decided yet |
| 4 | **Video.** PS p.4 ("You submit") lists base URL and repository only. PS p.6 and p.15 list the video as part of the form and say it is used only to break ties. Neither says whether it is required | We treat it as optional, but it may not be. Make one if there is time (TASKS.md task 10) |
| 5 | **When the repo must be public.** RB p.6: public or shared with the organisers after the deadline. PS p.15: "public or shared with the organizer GitHub account" in the list of things submitted before 10:00 PM | We keep it private until 10:00 PM, then make it public (HANDOVER.md). Risk: a judge opens the link before we flip it. The organiser GitHub account is not named on the pages we read |
| 6 | **Companion document.** PS p.4 says the rules of conduct and the submission form are in "Night Watch Participant Guidelines". That file is not in `docs/problem/` | Not read yet. Ask the repo owner to add it, or read it |

## 6. Open questions

| # | Question | Source | Our assumption |
|---|---|---|---|
| 1 | **How do several matching rules combine into one decision?** The documents never say. The organisers will not clarify | PS p.13 step 6 only says "any matched DECLINE rule" for freeze. RL p.4 says what a stop rule does, not how decisions merge | **The strictest decision wins: DECLINE, then HOLD, then APPROVE.** Same as ARCHITECTURE.md. If it is wrong we lose marks on every event with two matches |
| 2 | In which order do `reason_codes` list when several rules match, and what if a matched rule says NONE? | PS p.11: "From the matched rules, or one system code. Order matters" | Each matched rule's reason once, in evaluation order, dropping NONE unless it is the only one (ARCHITECTURE.md) |
| 3 | Which reason code goes with the decision when no rule matches and the default is used? | PS p.11, p.13 step 4 | The default's reason, and `matched_rules` is `[]` |
| 4 | May we restart the service after 10:00 PM if it crashes, without changing code or settings? | RB p.5 says changes score zero, and down scores zero | Yes, a plain restart only. Not confirmed by the organisers |
| 5 | Does our free Render plan put the service to sleep, and would a sleep lose the nights held in memory? | PS p.6 (cold starts "are fine" for `/health`), PS p.5 (state is per night) | Not checked. The repo owner should look at the Render plan. State is in memory, so a restart in the middle of a night loses it |
| 6 | Is the video required? | See Conflicts 4 | Treated as optional |
| 7 | How do we pass the commit hash? | See Conflicts 3 | Tag `submission` |
| 8 | Which GitHub account are organisers' repo shares sent to? | PS p.15 | Not known. We make the repo public after 10:00 PM |
| 9 | The first commit on `main` is at 19:35, after the 6:00 PM start. Is anything in the repo older than 6:00 PM (a copied file, an old note)? | RB p.6; CLAUDE.md | Not checked beyond the commit time. The repo owner should confirm |
| 10 | Is a handover to a teammate allowed? | RB p.4 (no members added after registration closes), RB p.7 (no help from outside the team) | Only a registered team member may work on the repo. AI assistants are allowed if listed in the README (RB p.6) |
| 11 | After a failed `SESSION_START` there is no ruleset, so which `default` is used? | RL p.9 says "the ruleset's default" and does not say which | Not decided. Our reading: an approve with reason NONE, which is only a guess. The compile must almost never fail, so keep it rare |
