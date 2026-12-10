# Handover

Read this first if you are taking over Night Watch and have no chat history.

All times are Bangladesh time (UTC+6). The deadline is **10 Dec 2026, 10:00 PM**. We want to submit by **9:00 PM**.

## 1. Paste this into Claude

Open Claude in the project folder (see section 2) and paste everything inside the box.

```text
You are now the lead engineer of "Night Watch", our Node.js API for the RUET CSE Fest 2K27 hackathon
(team RUET_AHS). The deadline is 10 Dec 2026, 10:00 PM Bangladesh time (UTC+6). We want to submit by
9:00 PM. You have no chat history. The repo documents are all you need.

Do these steps in order:
1. Read CLAUDE.md, docs/HANDOVER.md and docs/TASKS.md. Then read docs/AUDIT.md and docs/ARCHITECTURE.md.
2. Run: git checkout main && git pull
3. Run: npm test. Copy the real result. Do not guess.
4. Report to me in under 150 words: what is Done, what is unfinished, what is blocked, which branches
   exist on origin, and how much time is left until 9:00 PM and 10:00 PM.
5. Then continue from the board in docs/TASKS.md. Take Blocked and Todo items by what the submission
   needs first. Use Sonnet for building (one task and one branch each, branch names are in the table).
   Use Opus for planning and for reviewing every branch before it is merged.

Rules you must follow:
- Pushing to main deploys the live site. Merge into main only after npm test passes on the merged result.
- Never commit an API key. Keys live in environment variables only.
- Only write "done" or "works" for something you ran and saw. Otherwise write "not yet".
- Update docs/TASKS.md every time a status changes. Commit it.
- Some jobs only the repo owner can do (Render settings, GEMINI_API_KEY, automatic deploys, making the
  repo public, the submission form). Tell me exactly what to ask the repo owner, and when.
- After 10:00 PM on 10 Dec, change nothing (no commit, no push, no Render setting) until 14 Dec, 10:00 PM.
- If two documents disagree, docs/problem/ wins. Note the conflict in docs/AUDIT.md.
- Ask me when something is unclear. Do not invent rules.
```

## 2. Set up from zero (Windows)

You need:
- **Node.js 20 or newer.** Check with `node --version`.
- **Git for Windows** and **Claude Code**.
- **Python 3**, only for the grader (`python --version`). The server and unit tests do not need it.

Steps:
1. Accept the GitHub invitation to the repository (email from GitHub, or the Invitations page of the
   repository). You cannot push until you accept.
2. Clone the repository and start Claude in the folder:
   ```
   git clone https://github.com/asifff113/night-watch
   cd night-watch
   claude
   ```
3. Paste the prompt from section 1.

To run by hand (PowerShell):
```
npm start                                   # server on port 3000, or the PORT variable
curl.exe http://localhost:3000/health       # should print {"status":"ok"}
npm test                                    # unit tests
python grader/play.py --url http://localhost:3000   # our own grader. Not on main yet (feat/grader)
```
There is no `npm install` step. The project has no npm dependencies. In PowerShell write `curl.exe`,
because plain `curl` is a different command there.

## 3. How deploys work

- Render deploys the `main` branch automatically.
- So **pushing to `main` IS deploying**. You do not need a Render login to deploy.
- Other branches do not deploy. Work on a branch, merge to `main` only when `npm test` passes.
- A deploy is not instant. After a push, call the live `/health` again and check the service answers.
  Do not assume the new version is up.
- The live URL is in the Render dashboard. Ask the repo owner for it.
- After 10:00 PM tonight, any push to `main` can change the deployment. That scores zero. Do not push.

## 4. What only the repo owner can do

You cannot do these. Ask the repo owner, early (not at 9:30 PM):
- **Render settings**, and putting the `GEMINI_API_KEY` there. The key is never in the repo. Without
  it the backup rule reader (Gemini) does not work. Our own rule reader still runs.
- **Turn off automatic deploys** in Render, before 10:00 PM, after the final push.
- **Make the repo public**, right after 10:00 PM (GitHub: repository Settings, then Danger Zone, then
  Change visibility).
- **Give you access:** accept you as a GitHub collaborator, so you can push.
- **The Reference ID** and the Google sign-in for the submission form.

## 5. Submission checklist (in order)

Tick a box only after you saw it with your own eyes.

- [ ] 1. `npm test` passes on `main`.
- [ ] 2. The final commit is on `main`, and it is pushed.
- [ ] 3. The live URL answers `GET /health` with `{"status":"ok"}`. Check the live site, not localhost.
- [ ] 4. Automatic deploys are off in Render (repo owner).
- [ ] 5. Tag the final commit and push the tag:
  ```
  git tag submission
  git push origin submission
  ```
- [ ] 6. Fill in the form before 10:00 PM: https://docs.google.com/forms/d/e/1FAIpQLSedM6xNr6XkC3lNcCoXlHx9XqOdeyBBOaUbdXGGo4gqprLf5g/viewform
  - It needs a Google sign-in.
  - Team name: exactly `RUET_AHS`.
  - Reference ID: from the repo owner.
  - Live URL: the public HTTPS base URL (no `localhost`, no temporary tunnel).
  - GitHub link: the repository link.
  - Video link: optional. It is used only to break ties.
  - The rulebook also asks for the commit hash. If the form has no field for it, see AUDIT.md,
    "Conflicts". The `submission` tag marks that commit.
- [ ] 7. Right after 10:00 PM: make the repo public (repo owner).
- [ ] 8. Then **change nothing** until 14 Dec, 10:00 PM. No commit, no push, no tag, no Render setting.
  Keep the service running. If it goes down, ask the repo owner to restart it in Render without
  changing any setting or code. This is our reading of the rules. The organisers did not confirm it.

## 6. Where things stand (20:08, 10 Dec)

- Live address: https://night-watch-ruet-ahs.onrender.com (Render, free plan; every push to `main` deploys).
- `main` holds the first complete version: server, bank engine, English rule reader, Gemini backup and our own test
  grader. 152 tests pass, and the official sample night scores 100/100 on a local server.
- **The weak spot is rule wording the reader has never seen: 102 of 140 right.** It affects up to 44 marks, so work on
  it first. Scores on sentences it was trained on are always too high; measure with fresh ones.
  - Score it: `node tests/rules/score.mjs tests/wording/<file>.json` (sentences written by several AI models).
  - Branch `feat/rules-b` may hold a newer reader. Merge it only if `npm test` passes and the scores went up.
- Branch `feat/integration` may hold newer server and engine fixes. Ignore `feat/rules`, an older and weaker reader.
- Decided: when several rules match, the strictest decision wins. Two other AI models also found this most likely.

Still to do, in order:
1. Improve and merge the rule reader.
2. Test the live address: `python grader/play.py --url https://night-watch-ruet-ahs.onrender.com --nights 20 --seed 1`
   (and once with `--night0`).
3. Repo owner, optional: add `GEMINI_API_KEY` in Render under Environment. The free key allows few calls a minute.
4. Follow the checklist in section 5.
