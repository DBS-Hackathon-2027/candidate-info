// Small stand-in backend with no dependencies. On the day, the frontend track starts its mock API the same way:
//   node server.mjs
import { createServer } from 'node:http';

const port = Number(process.env.PORT ?? 8080);
createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/health') return res.end(JSON.stringify({ app: 'mock-api', status: 'ok' }));
  res.statusCode = 404;
  res.end(JSON.stringify({ message: 'Not found' }));
}).listen(port, () => console.log(`Mock API: http://localhost:${port}/health`));
