<!-- Before submitting, check every claim in this file against main (docs/TASKS.md, task 6). -->
# Night Watch

Team RUET_AHS, RUET CSE Fest 2K27 AI Hackathon (Byte City), Mission 01.

Night Watch is a real-time fraud-rule API for a fictional bank. It reads the bank's fraud rules written in plain English, keeps the balances and history of each simulated night, and answers every event with one decision: approve, hold or decline.

**Open in your browser:** [Live API health check](https://night-watch-ruet-ahs.onrender.com/health). A healthy response is `{"status":"ok"}`.

**Base URL for API clients and the submission form:** `https://night-watch-ruet-ahs.onrender.com`. The API serves `GET /health` and `POST /decide`. Opening the base URL alone returns `404 NOT_FOUND` by design.

**Handover and submission checklist:** [docs/HANDOVER.md](docs/HANDOVER.md).

**Verified deployed source:** the [`submission` tag](https://github.com/asifff113/night-watch/tree/submission). See [the verification record](docs/TASKS.md).

## Run and test from a clean checkout

You need Node.js 20 or newer. There is nothing to install: the project has no npm dependencies.

```
git clone <this repository>
cd night-watch
npm start        # server on port 3000, or the PORT environment variable
npm test         # unit tests
```

Check that it is up:

```
curl http://localhost:3000/health
```

It should print `{"status":"ok"}`.

The repository's grader replays the official practice night and can also generate test nights. It needs Python 3.

```
python grader/play.py --url http://localhost:3000 --night0
python grader/play.py --url http://localhost:3000 --nights 20 --seed 1
```

## Check the result in one minute

The three requests below start a night, record a SIM swap, and then try a 60000 Taka transfer to a new payee. They are built from `tests/fixtures/night_0.json` (the practice night). Use bash (Git Bash on Windows works). Put the live URL, or `http://localhost:3000`, in `URL`.

```bash
URL=http://localhost:3000
SID=demo-$(date +%s)          # a new night each time you run this
CUST='{"id":"C-113","segment":"SALARIED","age_band":"26-35","avg_monthly_out":30000,"home_geo":"Rajshahi","account_age_days":1460,"last_active_days":1}'

# 1. Start the night. One rule, written in English.
curl -s -X POST "$URL/decide" -H "content-type: application/json" -d @- <<EOF
{"session_id":"$SID","seq":1,"type":"SESSION_START","ts":"2026-12-10T22:30:00+06:00","received_at":"2026-12-10T22:30:00+06:00",
 "config":{"night_start":"2026-12-10T22:30:00+06:00","night_end":"2026-12-11T04:00:00+06:00","hold_capacity_per_hour":5,"gap_timeout_ms":1500,
  "accounts":[{"account_id":"A-113","customer_id":"C-113","balance":80000}],
  "rules":{"version":"R-1","default":{"decision":"APPROVE","reason":"NONE"},"rules":[
   {"id":"R-ATO-02","priority":10,"enabled":true,"text":"If the customer's SIM was swapped 60 minutes ago or less, and it's a transfer to a payee they have never paid before, and on top of both of those either the amount is 50000 Taka or more or the account has already sent 1 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes before this one, then decline it as an account takeover, freeze the account, and don't check any further rules."}]}}}
EOF

# 2. The customer's SIM is swapped.
curl -s -X POST "$URL/decide" -H "content-type: application/json" -d @- <<EOF
{"session_id":"$SID","seq":2,"type":"SIM_SWAP","ts":"2026-12-10T23:05:00+06:00","received_at":"2026-12-10T23:05:04+06:00","customer":$CUST}
EOF

# 3. 15 minutes later, a transfer of 60000 to a payee never paid before.
curl -s -X POST "$URL/decide" -H "content-type: application/json" -d @- <<EOF
{"session_id":"$SID","seq":3,"type":"TRANSFER","ts":"2026-12-10T23:20:00+06:00","received_at":"2026-12-10T23:20:03+06:00","customer":$CUST,
 "account_id":"A-113","amount":60000,"rail":"NPSB","device_id":"D-ff02","geo":"Dhaka",
 "counterparty":{"account_id":"X-771","bank":"Eastern Bank","name":"Rakib Traders","first_seen":null},"memo":"invest bonus"}
EOF
```

Expected responses under the Problem Statement:

- Requests 1 and 2: `{"decision":"ACK","reason_codes":["NONE"],"matched_rules":[],"actions":[]}`.
- Request 3: `"decision":"DECLINE"`, `"reason_codes":["ACCOUNT_TAKEOVER"]`, `"matched_rules":["R-ATO-02"]`, `"actions":[{"type":"FREEZE","account_id":"A-113"}]`, `"balance_after":80000`, plus `facts` and an `explanation`.

- Sending request 3 again (same seq, same payload) must return the same reply. A later transfer from A-113 must be declined with `ACCOUNT_FROZEN`.

## How it works

1. `src/server` checks each request, finds the night by `session_id`, puts events in `seq` order (waiting up to `gap_timeout_ms` for a missing one), and replays the stored reply for a duplicate.
2. `src/rules` turns the English rules into exact rules, using the keyword table in `src/shared/keywords.js`. Our own reader runs first. Google Gemini is the backup reader.
3. `src/engine` keeps balances, holds, freezes and history in memory, one state per night.
4. For each money event the engine follows the bank's pipeline: credit, frozen account, funds, rules, hold capacity, freeze, store.
5. If several rules match, the strictest decision wins (decline, then hold, then approve). The documents do not say how rules combine, so this is our assumption.

More detail is in `docs/ARCHITECTURE.md`. Rules, deadlines and open questions are in `docs/AUDIT.md`.

## Tech stack

- Node.js 20 or newer, no npm dependencies (built-in HTTP server and test runner)
- State in memory, one process
- Hosted on Render
- Google Gemini API as the backup rule reader
- Python 3 for our own test grader only

## Credits

- Node.js
- Render (hosting)
- Google Gemini API
- The Byte City problem documents (Night Watch Problem Statement and Rule Language) from the organisers; they are in `docs/problem/`

## AI tools used

- Claude Code, with Claude Opus 5.5 (planning and review) and Claude Sonnet 5.5 (building)
- Google Gemini (also used inside the product as the backup rule reader)
- GPT Astra
- OpenAI Codex (parser improvements, verification, and teammate handover)
