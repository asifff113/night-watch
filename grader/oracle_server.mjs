// FOR TESTING ONLY. NEVER DEPLOY THIS FILE.
// The real English reader (src/rules/index.js) is not used here. Instead, a "compiler" looks each rule
// text up in a table made by grader/dump_rules.py, which already knows what every text means.
// Everything else is the real thing: the real createApp (src/server) and the real createNight (src/engine).
//
//   python grader/dump_rules.py --seeds 1-150
//   node grader/oracle_server.mjs [rules_map.json]      (PORT env var, default 3000)
//   python grader/play.py --url http://localhost:3000
import { readFileSync } from 'node:fs';
import { createApp } from '../src/server/app.js';
import { createNight } from '../src/engine/index.js';

const mapPath = process.argv[2] || new URL('./rules_map.json', import.meta.url);
const meaningOfText = JSON.parse(readFileSync(mapPath, 'utf8'));

// ORACLE_COMPILE_MS makes every compile slow, to test that other nights keep running.
const slowMs = Number(process.env.ORACLE_COMPILE_MS || 0);

async function compileRuleset(ruleset) {
  if (slowMs > 0) await new Promise((resolve) => setTimeout(resolve, slowMs));
  const rules = ruleset.rules.map((rule) => {
    const meaning = meaningOfText[rule.text];
    if (!meaning) throw new Error(`oracle: unknown rule text: ${rule.text}`);
    return { id: rule.id, priority: rule.priority, enabled: rule.enabled, ...meaning };
  });
  return { default: ruleset.default, rules };
}

const port = process.env.PORT || 3000;
createApp({ compileRuleset, createNight }).listen(port, '127.0.0.1', () => {
  console.log(`ORACLE server (testing only) listening on port ${port}`);
});
