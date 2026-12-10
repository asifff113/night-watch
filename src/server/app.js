// The HTTP layer: GET /health, POST /decide. Everything else is answered with 404.
// createApp({ compileRuleset, createNight }) returns an http.Server (not yet listening).

import { createServer } from 'node:http';
import { createSequencer } from './sequencer.js';
import { validateEvent, normalizeEvent } from './validate.js';

function sendJson(res, status, text) {
  if (res.headersSent || res.destroyed) return;
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(text);
}

const sendError = (res, status, code) => sendJson(res, status, JSON.stringify({ error: code }));

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function parseJson(body) {
  try {
    return JSON.parse(body);
  } catch {
    return undefined; // not JSON at all
  }
}

async function handleDecide(req, res, sequencer) {
  const raw = parseJson(await readBody(req));
  const problem = validateEvent(raw); // also rejects JSON that is not an object
  if (problem) return sendError(res, problem.status, problem.error);

  const reply = await sequencer.submit(normalizeEvent(raw));
  return sendJson(res, reply.status, reply.text);
}

async function handleRequest(req, res, sequencer, deploymentCommit) {
  const path = req.url.split('?')[0];
  if (req.method === 'GET' && path === '/health') {
    if (deploymentCommit) res.setHeader('X-Night-Watch-Commit', deploymentCommit);
    return sendJson(res, 200, '{"status":"ok"}');
  }
  if (req.method === 'POST' && path === '/decide') return handleDecide(req, res, sequencer);
  return sendError(res, 404, 'NOT_FOUND');
}

export function createApp({ compileRuleset, createNight, deploymentCommit }) {
  const sequencer = createSequencer({ compileRuleset, createNight });
  const server = createServer((req, res) => {
    handleRequest(req, res, sequencer, deploymentCommit).catch((error) => {
      console.error('Unexpected error:', error);
      sendError(res, 500, 'INTERNAL_ERROR');
    });
  });
  // Render's proxy reuses idle connections; Node's default 5 s keep-alive would cause occasional 502s.
  server.keepAliveTimeout = 120000;
  server.headersTimeout = 125000;
  return server;
}
