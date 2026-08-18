import http from 'node:http';
import { renderArtifactHtml } from '../artifact/report.js';

export function startArtifactWebServer({ host, port, result }) {
  const server = http.createServer((request, response) => {
    if (request.method === 'GET' && (request.url === '/' || request.url === '/index.html')) return send(response, 'text/html; charset=utf-8', renderArtifactHtml(result));
    if (request.method === 'GET' && request.url === '/api/artifact') return send(response, 'application/json; charset=utf-8', JSON.stringify(result));
    return send(response, 'text/plain; charset=utf-8', 'not found', 404);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.once('listening', () => resolve(server));
    server.listen(port, host);
  });
}
function send(response, contentType, body, status = 200) { response.writeHead(status, { 'content-type': contentType, 'cache-control': 'no-store' }); response.end(body); }
