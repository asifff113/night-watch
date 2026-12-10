# Architecture

Night Watch is one Node.js process with no npm dependencies. All state lives in memory, because every
night is short, isolated and needs one consistent view of its balances and history.

```
POST /decide
   |
   v
src/server   validate fields -> find the night -> put the event in seq order -> handle duplicates
   |                                  |
   |                                  +-- SESSION_START / RULES_UPDATE --> src/rules (English -> exact rule)
   v
src/engine   balance, holds, freezes, history -> facts -> evaluate rules -> reply
```

## One event, start to finish (practice night, seq 6)

1. `src/server` checks the fields. If seq 5 has not arrived, it waits up to `gap_timeout_ms` for it.
2. `src/engine` sees account A-113 is not frozen and has 80000 Taka, enough for 15000.
3. It computes the facts the live rules read: SIM swap 15 minutes ago, new payee, 0 recent payments, 2 failed logins.
4. R-ATO-02 does not match (the amount is under 50000 and there are no recent payments). R-ATO-03 matches: HOLD.
5. It reserves 15000, replies with balance 65000, and stores the reply so a duplicate gets the same answer.

## Interfaces (change these only in agreement with the integration owner)

### `src/shared/keywords.js`
The official keyword table as data. Read by both the rule reader and the engine.

### Compiled rules: what `src/rules` produces and `src/engine` consumes
```js
CompiledRuleset = {
  default: { decision: 'APPROVE' | 'HOLD' | 'DECLINE', reason: string },
  rules: [ {
    id: string, priority: integer, enabled: boolean,
    when: Condition,
    then: { decision, reason, freeze: boolean },
    stop: boolean,
  } ],
}
Condition = { fact, op, value } | { all: [Condition] } | { any: [Condition] } | { not: Condition }
// op: eq neq gt gte lt lte in not_in contains_any is_missing
// A rule that mentions something outside the keyword table uses fact: 'UNDEFINED' (always missing).
```

### `src/rules/index.js`
```js
export async function compileRuleset(ruleset) // -> CompiledRuleset
// ruleset is the raw JSON: { version, default, rules: [{ id, priority, enabled, text }] }
// Throws only if the ruleset cannot be read at all. Must settle within 6 seconds.
```

### `src/engine/index.js`
```js
export function createNight(config) // -> Night. config is SESSION_START's raw config object.
night.setRules(compiledRuleset)
night.hasAccount(accountId)         // -> boolean
night.process(event)                // -> reply body. Synchronous.
// Called once per event, strictly in seq order, with validated events only.
// Never called for SESSION_START, RULES_UPDATE (the server answers those).
```

### `src/server/app.js`
```js
export function createApp({ compileRuleset, createNight }) // -> http.Server
```
`src/server/index.js` wires the real modules together and listens on `process.env.PORT || 3000`.

### Replies
Non-money events: `{"decision":"ACK","reason_codes":["NONE"],"matched_rules":[],"actions":[]}`.
Money events add `balance_after` and `explanation`; events that reached the rules add `facts`.

## Decisions

| Decision | Why |
|---|---|
| Node.js, no dependencies | Built-in HTTP server, instant deploys, nothing to break at install time |
| State in memory, one instance | Requests for a night must share state. Vercel instances do not share memory, so it was rejected |
| Render hosting | One always-on process with a public HTTPS URL |
| Events applied one at a time, in seq order | Node runs one callback at a time and the engine is synchronous, so balances need no locks |
| Our own rule reader first, Gemini as backup | The same text always gives the same rule, so it can be tested; an outage elsewhere costs little |
| Several rules match: strictest decision wins | **Assumption.** The documents do not say. Order: DECLINE, HOLD, APPROVE. Hinted by Problem Statement 10.2 step 6 ("any matched DECLINE rule") |
| Reason codes list each matched rule's reason once, in evaluation order, dropping NONE unless it is the only one | **Assumption**, from Problem Statement 8.2 ("From the matched rules ... Order matters") |
| Duplicates are compared on the documented fields, ignoring `received_at` | Undocumented fields must be ignored (7.2), and `received_at` is never used by any step |
