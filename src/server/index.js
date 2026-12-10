// Starts the real server: wires the rule reader and the engine into the HTTP app.
import { createApp } from './app.js';
import { compileRuleset } from '../rules/index.js';
import { createNight } from '../engine/index.js';

// A bug in one request must never take the whole service down during a night.
process.on('uncaughtException', (error) => console.error('uncaughtException:', error));
process.on('unhandledRejection', (reason) => console.error('unhandledRejection:', reason));

const port = process.env.PORT || 3000;
createApp({ compileRuleset, createNight }).listen(port, '0.0.0.0', () => {
  console.log(`Night Watch listening on port ${port}`);
});
