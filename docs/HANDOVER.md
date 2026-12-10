# Night Watch handover

Team RUET_AHS · Byte City AI Hackathon · Mission 01

- [GitHub repository](https://github.com/asifff113/night-watch) · start on `main`.
- [Live API health check](https://night-watch-ruet-ahs.onrender.com/health) · base URL for the form is `https://night-watch-ruet-ahs.onrender.com`.
- [Submission form](https://docs.google.com/forms/d/e/1FAIpQLSedM6xNr6XkC3lNcCoXlHx9XqOdeyBBOaUbdXGGo4gqprLf5g/viewform).
- All times are Bangladesh time. Team target is **9:00 PM on 10 Dec 2026**. The form locks at **10:00 PM**.

## Start here

Shakilkhan24 has write access to the GitHub repository. Sign into the GitHub account with the accepted invitation. Use Node.js 20 or newer, Git, and Python 3 for the grader. The server has no npm dependencies.

```powershell
git clone https://github.com/asifff113/night-watch.git
cd night-watch
npm test
npm start
```

In another terminal, run the sample and generated nights.

```powershell
python grader/play.py --night0
python grader/play.py --nights 20 --seed 1
python grader/play.py --nights 20 --seed 101
node tests/rules/score.mjs tests/wording/hydrogen2.json
```

The replay grader exits 1 when a check differs and prints the expected value, actual value, and relevant rules. The generated nights have seed-controlled transaction bursts, missing deliveries, retries, and ruleset changes. These scores are estimates from our own grader. The official sample has 40 graded fields and covers only some dimensions.

## Where work landed

- The server, engine, grader and selected English reader were already integrated into `main` via `259b6ed`. The earlier `feat/rules` branch is a separate parser experiment. The selected reader came from `feat/rules-b`. It is now maintained in `src/rules/`.
- The interrupted wording work now recognizes more historical filters and keeps more explicit nested groups together. The fixture at `tests/wording/hydrogen2.json` was recovered from a chat export. `additional_40.json` contains the distinct set previously wrapped in `astra2.json`.
- The original Opus session stopped on its usage limit. The selected parser and integration worktrees were clean and their commits were already upstream. The Gemini benchmark finished separately. It returned a mix of correct results, timeouts, and provider 503s. Keep the deterministic reader as the primary path.
- Gemini is optional and uses `GEMINI_API_KEY` from the service environment. The parser has a bounded fallback and keeps its deterministic result if Gemini fails. Keep transaction memo contents and credentials out of prompts and Git.
- The specification leaves overlapping outcomes ambiguous. This implementation uses the strictest matched decision, then distinct non-`NONE` reasons in evaluation order when any exist. See [the audit](AUDIT.md) for the unresolved interpretation.

## Verify the deployed revision

Pushing `main` can trigger a Render deploy while Auto-Deploy is on. In Render, check that the latest deployment became **Live**. The API also reports the deployed Git hash in the `X-Night-Watch-Commit` header on `GET /health`.

```powershell
git fetch origin
git rev-parse origin/main
$live = 'https://night-watch-ruet-ahs.onrender.com'
curl.exe -fsS -i "$live/health"
python grader/play.py --url $live --night0
python grader/play.py --url $live --nights 20 --seed 1
```

Expect HTTP 200 and body `{"status":"ok"}`. The header should match the commit you intend to submit. Render uses one in-memory process for the service. A redeploy clears active nights.

## Submission and freeze

1. Before 10:00 PM, verify the final GitHub commit, its live Render revision, and the official sample replay. Check [TASKS.md](TASKS.md) for the verification record.
2. After verification, the Render owner should open **Settings → Auto-Deploy → Off** and check the deployed commit remains live.
3. Use the `submission` tag as the GitHub pointer to the verified deployed commit. Check it with `git ls-remote origin refs/tags/submission`. Give the full commit hash with the repository URL if the form provides a field for it.
4. Before 10:00 PM, the registered teammate with the Reference ID should sign into Google and submit `RUET_AHS`, the public HTTPS base URL, the GitHub repository, and the explanation video link if available. Save the form receipt. The problem statement uses the video as a tiebreak.
5. The rulebook calls for organizer access after the deadline. Use the prior team plan to make the repo public after 10:00 PM, or arrange access for the official organizer account. Keep the API online and unchanged through **14 Dec at 10:00 PM**. The problem statement prohibits commits and redeploys after the submission lock.

Read [ARCHITECTURE.md](ARCHITECTURE.md) for the code layout and [AUDIT.md](AUDIT.md) for spec details.
