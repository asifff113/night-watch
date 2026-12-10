# Night Watch handover

Team RUET_AHS · Byte City AI Hackathon · Mission 01

- [GitHub repository](https://github.com/asifff113/night-watch) · start on `main`.
- [Verified deployment tag](https://github.com/asifff113/night-watch/tree/submission) · commit `f4265caab529c6b662ad332223259a8d2ffdd085`.
- [Open the live health check in a browser](https://night-watch-ruet-ahs.onrender.com/health) · base URL for the form is `https://night-watch-ruet-ahs.onrender.com`.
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

Render tracks `main` for automatic deploys. The deployed source is identified by the `submission` tag. Documentation updates on `main` can use `[skip render]`, so the current branch head can differ from the live commit. The API reports the deployed Git hash in the `X-Night-Watch-Commit` header on `GET /health`. [Render deployment controls](https://render.com/docs/deploys#skipping-an-auto-deploy)

```powershell
git ls-remote origin 'refs/tags/submission^{}'
$live = 'https://night-watch-ruet-ahs.onrender.com'
curl.exe -fsS -i "$live/health"
python grader/play.py --url $live --night0
python grader/play.py --url $live --nights 20 --seed 1
```

Expect HTTP 200 and body `{"status":"ok"}` at `/health`. The base URL alone returns `404 NOT_FOUND` because the API has two routes, `GET /health` and `POST /decide`. The health header should match the commit printed for `refs/tags/submission^{}`. Night Watch stores active nights in memory. A redeploy clears that state.

## Submission and freeze

1. The `submission` tag already points to the verified live commit. The official sample passed all 40 checks. See [TASKS.md](TASKS.md) for the additional replay results.
2. Auto-Deploy is useful while the team is still deploying fixes. Once the chosen build is live and the team is ready to freeze, switching **Settings → Auto-Deploy → Off** is an optional safeguard against accidental redeploys. The live build keeps running. If Auto-Deploy stays on, leave `main` untouched during the freeze and avoid manual deploys. Keep the API online and unchanged through **14 Dec at 10:00 PM**. The problem statement prohibits commits and redeploys after the 10:00 PM submission lock. [Night Watch dashboard](https://dashboard.render.com/web/srv-dcdapnbl550s73cqseh0) · [Render Auto-Deploy](https://render.com/docs/deploys#configuring-auto-deploys)
3. Before 10:00 PM, the registered teammate with the Reference ID should sign into Google and submit `RUET_AHS`, the public HTTPS base URL, the GitHub repository, and the explanation video link if available. Give the full deployed commit hash if the form provides a field for it. Save the form receipt. The problem statement uses the video as a tiebreak.
4. Arrange official organizer access for judging. A GitHub collaborator on a personal repository can push code, while collaborator invitations and visibility are controlled by the owner. If the owner will be away, coordinate access with the official organizer account before handing off. [GitHub personal repository permissions](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/repository-access-and-collaboration/permission-levels-for-a-personal-account-repository)

## Render access for the teammate

The service continues to run in the current owner's Render workspace. The teammate can use the public API and GitHub independently. If they need dashboard access to the same service, the owner can invite them as a Developer on a Pro workspace or higher. Render services stay in the workspace where they were created. Keep the existing service and URL for judging. [Render workspace roles](https://render.com/docs/team-members) · [Render service transfers](https://render.com/docs/faq#can-i-transfer-existing-services-from-one-workspace-to-another)

Read [ARCHITECTURE.md](ARCHITECTURE.md) for the code layout and [AUDIT.md](AUDIT.md) for spec details.
