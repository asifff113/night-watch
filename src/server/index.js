// Placeholder so hosting can be tested early. The server worker replaces this file.
import { createServer } from 'node:http';

createServer((req, res) => {
  const ok = req.method === 'GET' && req.url === '/health';
  res.writeHead(ok ? 200 : 404, { 'content-type': 'application/json' });
  res.end(JSON.stringify(ok ? { status: 'ok' } : { error: 'NOT_FOUND' }));
}).listen(process.env.PORT || 3000, '0.0.0.0');
