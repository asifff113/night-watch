// Starts the real server: wires the rule reader and the engine into the HTTP app.
import { createApp } from './app.js';
import { compileRuleset } from '../rules/index.js';
import { createNight } from '../engine/index.js';

// A bug in one request must never take the whole service down during a night.
process.on('uncaughtException', (error) => console.error('uncaughtException:', error));
process.on('unhandledRejection', (reason) => console.error('unhandledRejection:', reason));

// Render's free plan sleeps after 15 idle minutes and a restart wipes a night in progress, so we call our own /health.
const KEEP_ALIVE_MS = 10 * 60 * 1000;
if (process.env.RENDER_EXTERNAL_URL) {
  const healthUrl = `${process.env.RENDER_EXTERNAL_URL.replace(/\/+$/, '')}/health`;
  setInterval(() => {
    fetch(healthUrl).then((response) => response.text()).catch(() => {}); // errors do not matter
  }, KEEP_ALIVE_MS);
}

const port = process.env.PORT || 3000;
const deploymentCommit = process.env.RENDER_GIT_COMMIT;
createApp({ compileRuleset, createNight, deploymentCommit }).listen(port, '0.0.0.0', () => {
  console.log(`Night Watch listening on port ${port}`);
});
