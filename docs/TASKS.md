# Tasks

Team RUET_AHS · Mission 01 · 10 Dec 2026, Bangladesh time

| Task | Status | Evidence or next action |
|---|---|---|
| Server, engine, rule reader, and grader | Integrated | The full implementation runs from `main`. See the test commands in [HANDOVER.md](HANDOVER.md). |
| Unseen wording | Improved | Exact parses rose from 79/190 to 166/190 on generated seeds 1–20, and from 85/192 to 163/192 on seeds 101–120. Deeply nested and unfamiliar wording can still miss. |
| Gemini fallback | Optional | Unit tests cover provider errors and bounds. The earlier real-provider benchmark encountered unavailable responses and timeouts. The local reader supports operation without a key. |
| Unit tests and official sample | Verified | 154 unit tests passed. Live Night 0 passed 40/40 checks for 100.00/100. The README replay returned ACK, ACK, then DECLINE with the expected freeze and balance. |
| Live synthetic nights | Verified | Seeds 1–20 scored 96.17/100, up from 88.77 on the preceding deployment. Seeds 101–120 scored 99.07/100. These are estimates from the team grader. |
| GitHub and Render revision | Verified | The `submission` tag and `/health` identify commit `f4265caab529c6b662ad332223259a8d2ffdd085`. |
| GitHub collaborator | Verified | The registered teammate's GitHub account already has write access. |
| Render freeze | Owner checklist | Auto-Deploy can stay on while shipping fixes before lock. Switching it off after the final deploy is an optional safeguard. Keep the submitted service online and unchanged during judging. |
| Submit form | Registered teammate | Sign in with Google, provide the Reference ID, and submit by 10:00 PM. Save the receipt. |
| Explanation video | Team | Add the video link if available. The problem statement uses it to break ties. |
| Organizer repository access | GitHub owner | Coordinate access for the official organizer account. The teammate's write access can be used for code changes before the lock. |
