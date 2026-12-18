/**
 * Servidor estático mínimo para a página de exemplo (sem dependências).
 * Uso: npm run example  ->  abra http://localhost:8080
 *
 * Servir por http evita a necessidade de liberar "acesso a URLs de arquivo"
 * para a extensão. Escuta apenas em 127.0.0.1.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'examples');
const PORT = Number(process.env.PORT) || 8080;
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml' };

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = normalize(join(ROOT, path === '/' ? 'questoes-exemplo.html' : path));
  if (!file.startsWith(ROOT + sep) && file !== ROOT) {
    res.writeHead(403).end('Proibido');
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' }).end(body);
  } catch (_) {
    res.writeHead(404).end('Não encontrado');
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Página de exemplo em http://localhost:${PORT}  (Ctrl+C para encerrar)`);
});
