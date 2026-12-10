# Night Watch (team RUET_AHS)

A stateful fraud-rule API for the RUET CSE Fest 2K27 AI Hackathon, Mission 01 (online preliminary).

**Taking over this project? Start with `docs/HANDOVER.md`.**

## Where things are
- `docs/HANDOVER.md` - current state and the exact next steps
- `docs/TASKS.md` - the one live task board
- `docs/ARCHITECTURE.md` - design, interfaces, decisions
- `docs/AUDIT.md` - competition rules, scoring, traps
- `docs/problem/` - the official documents; they win over anything written here

## Hard rules
- **10 Dec 2026, 10:00 PM Bangladesh time: everything freezes.** No commits and no redeploys after that until
  14 Dec, 10:00 PM. Changing the deployment after the deadline scores zero.
- Arrange public or official organizer access for judging. See `docs/HANDOVER.md` for the owner's checklist.
- Only the two registered team members and AI assistants may work on this. List every AI tool in `README.md`.
- No code written before 6:00 PM on 10 Dec, and nothing copied from older projects.
- API keys live in environment variables only. Never commit one.
- Both team members must be able to explain the code, so keep it small and plainly named.

## Commands
```
npm start                                          # server on PORT, or 3000
npm test                                           # unit tests
python grader/play.py --url http://localhost:3000  # simulated nights against a running server
```
