/**
 * Teste de fumaça da extensão em um Chrome real (Puppeteer), sem chaves de API:
 * um servidor local simula o Ollama e a API da OpenAI.
 *
 * Uso:  npm run test:e2e
 * Requisitos: npm install (puppeteer) e, se o Chrome de testes não baixar sozinho,
 *             npx puppeteer browsers install chrome
 * Capturas de tela: pasta indicada em SAA_SHOTS (padrão: pasta temporária do sistema).
 */
import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

let puppeteer;
try {
  puppeteer = (await import('puppeteer')).default;
} catch (_) {
  console.error('Puppeteer não está instalado. Rode:\n  npm install\n  npx puppeteer browsers install chrome');
  process.exit(2);
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXT = join(ROOT, 'extension');
const SHOTS = process.env.SAA_SHOTS || join(tmpdir(), 'study-assistant-e2e');
mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`);
};

/**
 * Espera uma condição avaliada na página. Não usa waitForFunction/waitForSelector
 * porque o polling por requestAnimationFrame não roda em abas em segundo plano.
 */
async function until(page, fn, arg, { timeout = 10000, label = 'condição' } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    if (await page.evaluate(fn, arg)) return true;
    if (Date.now() > end) throw new Error(`Tempo esgotado esperando: ${label}`);
    await sleep(150);
  }
}

/* ------------------------- Servidor de IA simulado ------------------------- */

const makeAnswer = (letter, text, confidence = 'alta') => ({
  questions: [{
    number: '1', type: 'multiple_choice', summary: 'Estrutura LIFO', answer: [letter], answer_text: text, confidence,
    justification: 'A pilha segue a política **LIFO**.',
    options_analysis: [{ option: 'A', verdict: 'incorreta', explanation: 'Fila é FIFO.' }, { option: 'B', verdict: 'correta', explanation: 'Último a entrar, primeiro a sair.' }],
    concepts: ['Estruturas de dados', 'LIFO'], uncertainties: '', essay_answer: '', lesson: '',
  }],
  warnings: [],
});

const fake = { ollamaDown: false };
const requests = [];
const exampleHtml = readFileSync(join(ROOT, 'examples', 'questoes-exemplo.html'));
const srv = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (req.url === '/exemplo') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return res.end(exampleHtml);
    }
    if (req.url === '/plataforma-a') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return res.end(readFileSync(join(ROOT, 'examples', 'plataforma-a-exemplo.html')));
    }
    if (req.url === '/grafico.png' || req.url === '/conjuntos.jpg') {
      res.setHeader('content-type', 'image/png');
      return res.end(readFileSync(join(EXT, 'icons', 'icon128.png')));
    }
    if (req.url === '/favicon.ico') { res.statusCode = 204; return res.end(); }
    requests.push({ url: req.url, body });
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'fake:1b' }, { name: 'fake-vision:2b' }] }));
    if (req.url === '/api/chat') {
      if (fake.ollamaDown) { res.statusCode = 503; return res.end(JSON.stringify({ error: 'sobrecarregado' })); }
      const b = JSON.parse(body);
      const text = b.format === 'json' ? JSON.stringify(makeAnswer('B', 'Pilha')) : 'Resposta **complementar**.';
      return res.end(JSON.stringify({ model: b.model, message: { content: text }, prompt_eval_count: 500, eval_count: 80, done_reason: 'stop' }));
    }
    if (req.url === '/v1/chat/completions') {
      const b = JSON.parse(body);
      const content = JSON.stringify(makeAnswer('C', 'Deque', 'media'));
      return res.end(JSON.stringify({ model: b.model, choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 400, completion_tokens: 60 } }));
    }
    res.statusCode = 404;
    res.end('{}');
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => srv.once('listening', r));
const BASE = `http://127.0.0.1:${srv.address().port}`;
const chatCalls = (url = '/api/chat') => requests.filter((r) => r.url === url);

/* ------------------------------- Navegador -------------------------------- */

const browser = await puppeteer.launch({ headless: true, enableExtensions: [EXT], args: ['--window-size=1280,900'] });
const errors = [];

async function open(path, extId) {
  const p = await browser.newPage();
  await p.setViewport({ width: 420, height: 900 });
  p.on('pageerror', (e) => errors.push(`${path}: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/status of 503/.test(m.text())) errors.push(`${path} console: ${m.text()}`); });
  await p.goto(path.startsWith('http') ? path : `chrome-extension://${extId}/${path}`);
  return p;
}

async function patchSettings(page, patch) {
  await page.evaluate(async (p) => {
    const cur = (await chrome.storage.local.get('saa:settings'))['saa:settings'] || {};
    const providers = { ...(cur.providers || {}) };
    for (const [k, v] of Object.entries(p.providers || {})) providers[k] = { ...(providers[k] || {}), ...v };
    await chrome.storage.local.set({ 'saa:settings': { ...cur, ...p, providers } });
  }, patch);
  await sleep(200);
}

const selectionAction = (page, text) => page.evaluate((t) => chrome.storage.session.set({
  'saa:pendingAction': { action: 'selection', selectionText: t, ts: Date.now() },
}), text);

try {
  const sw = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().endsWith('background.js'), { timeout: 15000 });
  const extId = new URL(sw.url()).host;
  console.log(`Extensão carregada (${extId}); servidor simulado em ${BASE}\n`);

  /* ---------------- Opções ---------------- */
  const opt = await open('options/index.html', extId);
  await until(opt, () => document.querySelectorAll('.provider').length === 5, null, { label: 'cartões de provedor' });
  check('Opções: 5 cartões de provedor', true);
  check('Opções: seletores de IA reserva e segunda opinião', await opt.evaluate(() => document.querySelectorAll('#opt-fallbackProvider option').length === 6 && document.querySelectorAll('#opt-secondOpinionProvider option').length === 6));

  let cards = await opt.$$('.provider');
  await (await cards[2].$('input[type=password]')).type('sk-teste-1234567890');
  await cards[2].$$eval('button', (bs) => bs.find((b) => b.textContent === 'Salvar chave').click());
  await sleep(500);
  const sec = await opt.evaluate(() => chrome.storage.local.get('saa:secrets'));
  check('Opções: chave salva no storage', sec['saa:secrets']?.values?.openai === 'sk-teste-1234567890');
  await until(opt, () => [...document.querySelectorAll('.provider')][2].textContent.includes('…7890'), null, { label: 'chave mascarada' });
  check('Opções: chave exibida mascarada (…7890)', true);

  await opt.evaluate(async (base) => {
    await chrome.storage.local.set({
      'saa:settings': {
        activeProvider: 'ollama', mode: 'detailed',
        providers: { ollama: { model: 'fake:1b', baseUrl: base }, openai: { model: 'gpt-fake', baseUrl: `${base}/v1` } },
      },
    });
  }, BASE);
  await opt.reload();
  await until(opt, () => !!document.querySelector('.provider.active'), null, { label: 'recarregar opções' });
  cards = await opt.$$('.provider');
  await cards[4].$$eval('button', (bs) => bs.find((b) => b.textContent === 'Testar conexão').click());
  await until(opt, () => /Conexão OK/.test(document.querySelectorAll('.provider')[4].querySelector('.result').textContent), null, { label: 'testar conexão' });
  check('Opções: "Testar conexão" com o Ollama', true);
  await opt.screenshot({ path: join(SHOTS, 'opcoes.png'), fullPage: true });

  /* ---------------- Painel: texto selecionado ---------------- */
  const panel = await open('sidepanel/index.html', extId);
  await until(panel, () => !!document.querySelector('#sel-provider option'), null, { label: 'painel' });
  check('Painel: provedor/modelo carregados', await panel.evaluate(() => document.getElementById('sel-provider').value === 'ollama' && document.getElementById('inp-model').value === 'fake:1b'));
  check('Painel: modo detalhado marcado', await panel.evaluate(() => document.querySelector('[data-mode="detailed"]').getAttribute('aria-checked') === 'true'));

  const LIFO = 'Qual estrutura de dados segue a política LIFO?\na) Fila\nb) Pilha\nc) Deque';
  await selectionAction(panel, LIFO);
  await until(panel, () => !!document.querySelector('.q-card'), null, { label: 'cartão de resposta' });
  check('Painel: cartão de resposta renderizado', await panel.$eval('.q-answer .value', (e) => e.textContent) === 'B');
  check('Painel: Markdown da justificativa', await panel.$eval('.q-card .md', (e) => e.innerHTML.includes('<strong>LIFO</strong>')));
  check('Painel: análise das alternativas aberta no modo detalhado', await panel.$eval('.q-card details', (e) => e.open));
  check('Painel: custo local exibido', await panel.$eval('.meta-line', (e) => /local \(gratuito\)/.test(e.textContent) && /500 \+ 80 tokens/.test(e.textContent)));
  check('Prompt enviado com delimitador de dados não confiáveis', /<dados_da_pagina id="[0-9a-f]{16}">/.test(JSON.parse(chatCalls().at(-1).body).messages.at(-1).content));

  /* ---------------- Reaproveitar do histórico ---------------- */
  const nChat = chatCalls().length;
  await panel.evaluate(() => { document.getElementById('results').textContent = ''; });
  await selectionAction(panel, LIFO);
  await until(panel, () => document.getElementById('results').textContent.includes('reaproveitada do histórico'), null, { label: 'resposta do histórico' });
  check('Histórico: mesma questão respondida do histórico, sem nova chamada', chatCalls().length === nChat);
  check('Histórico: custo "do histórico"', await panel.evaluate(() => /do histórico/.test(document.querySelector('.meta-line').textContent)));
  await panel.evaluate(() => [...document.querySelectorAll('#results button')].find((b) => b.textContent === 'Analisar novamente').click());
  await until(panel, () => !document.getElementById('results').textContent.includes('reaproveitada'), null, { label: 'analisar novamente' });
  check('Histórico: "Analisar novamente" chama a IA', chatCalls().length === nChat + 1);

  // Pergunta complementar
  await panel.type('#followup-input', 'Por que a A está errada?');
  await panel.evaluate(() => document.querySelector('#followup-form button').click());
  await until(panel, () => !!document.querySelector('.msg.assistant'), null, { label: 'resposta complementar' });
  check('Painel: pergunta complementar respondida', await panel.$eval('.msg.assistant .md', (e) => e.innerHTML.includes('<strong>complementar</strong>')));

  /* ---------------- Segunda opinião ---------------- */
  await patchSettings(panel, { secondOpinionProvider: 'openai' });
  await panel.evaluate(() => [...document.querySelectorAll('#results button')].find((b) => b.textContent.includes('Segunda opinião')).click());
  await until(panel, () => !!document.querySelector('.second-opinion .banner'), null, { label: 'segunda opinião' });
  const second = await panel.$eval('.second-opinion', (e) => e.textContent);
  check('Segunda opinião: chamada à outra IA', chatCalls('/v1/chat/completions').length === 1);
  check('Segunda opinião: divergência apontada', /divergem/.test(second) && /Ollama[^→]*→ B/.test(second) && /OpenAI → C/.test(second), second.slice(0, 140));
  await panel.screenshot({ path: join(SHOTS, 'painel-segunda-opiniao.png'), fullPage: true });

  /* ---------------- Repetição + IA reserva ---------------- */
  await patchSettings(panel, { fallbackProvider: 'openai' });
  fake.ollamaDown = true;
  const before503 = chatCalls().length;
  await selectionAction(panel, 'Qual estrutura permite inserir e remover nas duas pontas?\na) Pilha\nb) Fila\nc) Deque');
  await until(panel, () => document.getElementById('results').textContent.includes('resposta obtida com'), null, { timeout: 25000, label: 'IA reserva' });
  fake.ollamaDown = false;
  check('Reserva: Ollama repetido 3 vezes antes de desistir', chatCalls().length - before503 === 3, `${chatCalls().length - before503} chamadas`);
  check('Reserva: resposta obtida com a OpenAI', await panel.$eval('.q-answer .value', (e) => e.textContent) === 'C');
  await patchSettings(panel, { fallbackProvider: '' });

  /* ---------------- Histórico ---------------- */
  await panel.evaluate(() => document.getElementById('tab-btn-history').click());
  await until(panel, () => document.querySelectorAll('#hist-list li').length > 0, null, { label: 'histórico' });
  const nHist = await panel.evaluate(() => document.querySelectorAll('#hist-list > li').length);
  check('Histórico: registros salvos (cache e 2ª opinião não duplicam)', nHist === 3, `${nHist} item(ns)`);
  await panel.type('#hist-search', 'inexistente-xyz');
  await sleep(400);
  check('Histórico: pesquisa filtra', (await panel.$$('#hist-list > li')).length === 0);
  await panel.evaluate(() => {
    const s = document.getElementById('hist-search');
    s.value = '';
    s.dispatchEvent(new Event('input'));
  });
  check('Histórico: botão de flashcards (Anki)', await panel.evaluate(() => !!document.getElementById('hist-export-anki')));
  await panel.evaluate(() => document.getElementById('tab-btn-analysis').click());

  // Buscar modelos e tema
  await panel.evaluate(() => document.getElementById('btn-refresh-models').click());
  await until(panel, () => [...document.querySelectorAll('#model-list option')].some((o) => o.value === 'fake-vision:2b'), null, { label: 'buscar modelos' });
  check('Painel: "Buscar modelos" preenche a lista', true);
  await panel.evaluate(() => document.getElementById('btn-theme').click());
  await sleep(300);
  check('Painel: alternar tema', await panel.evaluate(() => document.documentElement.dataset.theme === 'light'));

  /* ---------------- Página real: injeção do extrator ---------------- */
  const page = await open(`${BASE}/exemplo`, extId); // vira a aba ativa; o painel fica em segundo plano
  await page.setViewport({ width: 1100, height: 900 });
  await panel.evaluate(() => document.getElementById('btn-question').click());
  await until(panel, () => !document.getElementById('picker-list').hidden && document.querySelectorAll('.picker-items button').length > 0, null, { label: 'lista de questões' });
  const detected = await panel.$$eval('.picker-items button', (bs) => bs.map((b) => b.querySelector('.pi-head').textContent));
  check('Chrome real: 11 questões detectadas na página de exemplo', detected.length === 11, `${detected.length} encontradas`);
  check('Chrome real: tipos detectados', ['Múltiplas corretas', 'Verdadeiro ou falso', 'Associação', 'Discursiva'].every((t) => detected.some((d) => d.includes(t))));

  await page.click('#btn-spa');
  await sleep(300);
  await panel.evaluate(() => document.getElementById('btn-question').click());
  await until(panel, () => document.querySelectorAll('.picker-items button').length === 12, null, { label: 'questão SPA' });
  check('Chrome real: questão inserida dinamicamente (SPA) detectada', true);

  await panel.evaluate(() => [...document.querySelectorAll('.picker-footer button')].find((b) => b.textContent.startsWith('Analisar todas')).click());
  await until(panel, () => !!document.querySelector('.q-card') && document.getElementById('busy').hidden, null, { label: 'analisar todas' });
  const userMsg = JSON.parse(chatCalls().at(-1).body).messages.at(-1).content;
  check('Prompt da página: contém o código com indentação', userMsg.includes('    resultado = []'));
  check('Prompt da página: não contém senha, e-mail nem texto oculto', !/senha-super|maria\.estudante@|SEGREDO-OCULTO/.test(userMsg));
  check('Prompt da página: CPF mascarado', !userMsg.includes('123.456.789-09'));
  check('Painel: alerta de prompt injection exibido', await panel.evaluate(() => document.getElementById('results').textContent.includes('Possível tentativa de manipulação')));
  await panel.screenshot({ path: join(SHOTS, 'painel-pagina.png'), fullPage: true });

  /* ---------------- Seleção de área (texto) ---------------- */
  await panel.evaluate(() => document.getElementById('btn-area').click());
  await sleep(500);
  const beforeArea = requests.length;
  await page.click('#q4 pre');
  const areaReq = await (async () => {
    for (let i = 0; i < 40; i++) {
      const r = requests.slice(beforeArea).find((x) => x.url === '/api/chat');
      if (r) return r;
      await sleep(150);
    }
    return null;
  })();
  check('Seleção de área: análise disparada pelo clique', !!areaReq);
  if (areaReq) {
    const u = JSON.parse(areaReq.body).messages.at(-1).content;
    check('Seleção de área: enviou apenas a área escolhida', u.includes('enumerate(lista)') && !u.includes('busca binária'));
  }
  check('Seleção de área: contorno removido da página', await page.evaluate(() => !document.getElementById('__saa_overlay')));
  check('Seleção de área: nenhuma alternativa marcada pelo clique', await page.evaluate(() => !document.querySelector('#q4 input:checked')));
  await until(panel, () => document.getElementById('busy').hidden, null, { label: 'fim da análise da área' });

  /* ---------------- Analisar imagem (seleção de área + recorte) ---------------- */
  await panel.evaluate(() => document.getElementById('btn-image').click());
  await until(panel, () => [...document.querySelectorAll('#notices button')].some((b) => b.textContent === 'Usar a tela inteira'), null, { label: 'aviso da imagem' });
  check('Imagem: oferece escolher a área ou usar a tela inteira', true);
  const beforeImg = requests.length;
  await page.click('#q6 svg');
  await sleep(2500);
  const imgReq = requests.slice(beforeImg).find((r) => r.url === '/api/chat');
  const imgNotice = await panel.evaluate(() => document.getElementById('notices').textContent);
  check('Imagem: contorno removido após a escolha', await page.evaluate(() => !document.getElementById('__saa_overlay')));
  if (imgReq) {
    const img = JSON.parse(imgReq.body).messages.at(-1).images?.[0] || '';
    check('Imagem: recorte enviado ao modelo', img.length > 0, `${img.length} caracteres base64`);
  } else {
    // Sem gesto do usuário o Chrome não concede activeTab, então a captura costuma ser negada em testes automatizados
    console.log(`INFO  Imagem: captura não permitida neste ambiente — aviso exibido: "${imgNotice.slice(0, 120)}"`);
  }
  await panel.evaluate(() => document.getElementById('notices').replaceChildren());

  /* ---------------- Plataforma A (estrutura sintética) ---------------- */
  const pa = await open(`${BASE}/plataforma-a`, extId);
  await pa.setViewport({ width: 1100, height: 900 });
  await panel.evaluate(() => document.getElementById('btn-question').click());
  await until(panel, () => document.querySelectorAll('.picker-items button').length === 2 && !document.getElementById('picker-list').hidden, null, { label: 'questões da Plataforma A' });
  const paItems = await panel.$$eval('.picker-items button', (bs) => bs.map((b) => b.textContent));
  check('Plataforma A: Desafio (discursiva) + exercício detectados', /^Desafio · Discursiva/.test(paItems[0]) && /^Questão 1 · Múltipla escolha · 3 alternativas/.test(paItems[1]), paItems.join(' | ').slice(0, 160));
  await panel.evaluate(() => document.querySelector('.picker-items button').click());
  await until(panel, () => [...document.querySelectorAll('#notices button')].some((b) => b.textContent.startsWith('Incluir a imagem')), null, { label: 'aviso de imagem sem descrição' });
  check('Plataforma A: avisa sobre a imagem sem descrição antes de gastar uma chamada', true);
  const beforePa = chatCalls().length;
  await panel.evaluate(() => [...document.querySelectorAll('#notices button')].find((b) => b.textContent === 'Analisar só o texto').click());
  for (let i = 0; i < 40 && chatCalls().length === beforePa; i++) await sleep(150);
  const paMsg = chatCalls().length > beforePa ? JSON.parse(chatCalls().at(-1).body).messages.at(-1).content : '';
  check('Plataforma A: enunciado do Desafio enviado, sem o editor nem "Detalhes da avaliação"', /proponha quais gêneros/.test(paMsg) && !/Detalhes da avaliação|Enviado em/.test(paMsg));
  await until(panel, () => document.getElementById('busy').hidden, null, { label: 'fim da análise do Desafio' });

  // Exercício: "Incluir a imagem" baixa a imagem da questão (sem captura de tela).
  // O pedido de permissão exige um clique real, por isso o painel vem para a frente.
  await panel.evaluate(() => document.getElementById('btn-question').click());
  await until(panel, () => document.querySelectorAll('.picker-items button').length === 2 && !document.getElementById('picker-list').hidden, null, { label: 'lista (exercício)' });
  await panel.evaluate(() => document.querySelectorAll('.picker-items button')[1].click());
  await until(panel, () => [...document.querySelectorAll('#notices button')].some((b) => b.textContent.startsWith('Incluir a imagem')), null, { label: 'aviso de imagem (exercício)' });
  await panel.bringToFront();
  const beforeImgQ = chatCalls().length;
  const includeBtn = await panel.evaluateHandle(() => [...document.querySelectorAll('#notices button')].find((b) => b.textContent.startsWith('Incluir a imagem')));
  await includeBtn.click();
  for (let i = 0; i < 60 && chatCalls().length === beforeImgQ; i++) await sleep(150);
  const imgBody = chatCalls().length > beforeImgQ ? JSON.parse(chatCalls().at(-1).body) : null;
  const sentImgs = imgBody?.messages.at(-1).images || [];
  check('Plataforma A: imagem da questão baixada e enviada sem captura de tela', sentImgs.length === 1 && sentImgs[0].length > 100, `${sentImgs.length} imagem(ns)`);
  check('Plataforma A: prompt avisa que a imagem da questão foi anexada', /imagem da própria questão foi anexada/.test(imgBody?.messages.at(-1).content || ''));
  await until(panel, () => document.getElementById('busy').hidden, null, { label: 'fim da análise com imagem' });
  check('Plataforma A: prévia da imagem enviada no painel', await panel.evaluate(() => /Imagem\(ns\) da questão enviada/.test(document.getElementById('results').textContent)));
} catch (err) {
  console.log('ERRO NO ROTEIRO:', err.message);
  results.push({ name: 'roteiro', ok: false });
} finally {
  console.log(`\nErros de página/console: ${errors.length ? `\n  ${errors.join('\n  ')}` : 'nenhum'}`);
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} verificações OK · capturas em ${SHOTS}`);
  await browser.close();
  srv.close();
  process.exitCode = failed ? 1 : 0;
}
