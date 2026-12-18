/**
 * Verificação rápida da extensão, sem dependências:
 *  1. sintaxe de todos os .js (node --check);
 *  2. imports relativos: o arquivo existe e exporta os nomes importados;
 *  3. arquivos citados no manifest.json e nos HTML existem.
 *
 * Uso: npm run check
 */
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ext = join(root, 'extension');
const problems = [];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const files = walk(ext);
const jsFiles = files.filter((f) => f.endsWith('.js'));
const rel = (p) => relative(root, p).replace(/\\/g, '/');

// 1. Sintaxe
for (const f of jsFiles) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) problems.push(`${rel(f)}: erro de sintaxe\n${r.stderr.trim()}`);
}

// 2. Imports relativos e nomes exportados
const exportCache = new Map();
function exportsOf(file) {
  if (exportCache.has(file)) return exportCache.get(file);
  const src = readFileSync(file, 'utf8');
  const names = new Set();
  for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  for (const m of src.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop().trim();
      if (name) names.add(name);
    }
  }
  if (/export\s+default\b/.test(src)) names.add('default');
  exportCache.set(file, names);
  return names;
}

for (const f of jsFiles) {
  const src = readFileSync(f, 'utf8');
  for (const m of src.matchAll(/import\s+([\s\S]*?)\s+from\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
    const target = resolve(dirname(f), m[2]);
    if (!existsSync(target)) {
      problems.push(`${rel(f)}: importa "${m[2]}", que não existe`);
      continue;
    }
    const names = exportsOf(target);
    const braces = /\{([^}]*)\}/.exec(m[1]);
    if (braces) {
      for (const part of braces[1].split(',')) {
        const name = part.trim().split(/\s+as\s+/)[0].trim();
        if (name && !names.has(name)) problems.push(`${rel(f)}: "${name}" não é exportado por ${rel(target)}`);
      }
    }
  }
}

// 3. Manifest e HTML
const manifest = JSON.parse(readFileSync(join(ext, 'manifest.json'), 'utf8'));
const referenced = [
  manifest.background?.service_worker,
  manifest.side_panel?.default_path,
  manifest.options_page,
  ...Object.values(manifest.icons || {}),
  ...Object.values(manifest.action?.default_icon || {}),
].filter(Boolean);
for (const p of referenced) if (!existsSync(join(ext, p))) problems.push(`manifest.json: arquivo "${p}" não existe`);

for (const f of files.filter((x) => x.endsWith('.html'))) {
  const src = readFileSync(f, 'utf8');
  for (const m of src.matchAll(/(?:src|href)="([^"#:]+)"/g)) {
    if (!existsSync(resolve(dirname(f), m[1]))) problems.push(`${rel(f)}: referência "${m[1]}" não existe`);
  }
}

// Arquivos injetados com chrome.scripting
for (const f of jsFiles) {
  const src = readFileSync(f, 'utf8');
  for (const m of src.matchAll(/files:\s*\[([^\]]*)\]/g)) {
    for (const q of m[1].matchAll(/['"]([^'"]+)['"]/g)) {
      if (!existsSync(join(ext, q[1]))) problems.push(`${rel(f)}: injeta "${q[1]}", que não existe`);
    }
  }
}

if (problems.length) {
  console.error(`✖ ${problems.length} problema(s):\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log(`✔ ${jsFiles.length} arquivos JS sem erros de sintaxe; imports, manifest e HTML conferidos.`);
