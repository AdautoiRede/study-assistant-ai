/**
 * Study Assistant AI — Painel lateral.
 *
 * Fluxo de uma análise:
 *   1. injeta o extrator na aba ativa (chrome.scripting, sob demanda);
 *   2. combina os dados dos frames e escolhe a(s) questão(ões);
 *   3. monta o prompt seguro e chama o provedor configurado;
 *   4. exibe a resposta, salva no histórico local e permite perguntas complementares.
 *
 * A extensão NUNCA preenche nem envia respostas na página: o estudante revisa
 * a sugestão e decide o que fazer.
 */
import { PROVIDERS, listModels } from '../shared/providers/index.js';
import { MODES, QUESTION_TYPE_LABELS } from '../shared/prompts.js';
import { createSettingsStore, mergeSettings, STORAGE_KEYS } from '../shared/settings.js';
import { createSecretStore, LockedError } from '../shared/secrets.js';
import {
  buildHistoryEntries, createHistoryStore, distinctCourses, filterHistory, historyToCSV, historyToJSON,
} from '../shared/history.js';
import { runAnalysis, runFollowUp } from '../shared/analyzer.js';
import { renderMarkdown } from '../shared/markdown.js';
import { formatUSD } from '../shared/pricing.js';
import { mergeFrameResults, pickDefaultQuestion, summarizeQuestion } from '../shared/page-data.js';
import { confidenceLabel, formatAnalysisForClipboard, formatQuestionForClipboard } from '../shared/format.js';
import { applyTheme, copyText, debounce, downloadFile, h, todayStamp } from '../shared/dom.js';

const SAA = globalThis.__SAA__;
const settingsStore = createSettingsStore(chrome.storage.local);
const secrets = createSecretStore({ local: chrome.storage.local, session: chrome.storage.session });
const history = createHistoryStore(chrome.storage.local);

const state = {
  settings: null,
  busy: false,
  controller: null,
  last: null, // { result, input }
  conversation: [],
  picking: null, // { tabId, title, host }
  modelCache: {},
};

const $ = (id) => document.getElementById(id);
const els = {};

/* ==================================================================== *
 * Inicialização
 * ==================================================================== */

async function init() {
  [
    'btn-theme', 'btn-options', 'lock-bar', 'unlock-form', 'unlock-pass', 'sel-provider', 'inp-model', 'model-list',
    'btn-refresh-models', 'mode-group', 'inp-course', 'course-list', 'btn-question', 'btn-page', 'btn-selection',
    'btn-area', 'btn-image', 'notices', 'picker-list', 'busy', 'busy-text', 'btn-cancel', 'results', 'followup',
    'chat', 'followup-form', 'followup-input', 'empty-state', 'link-options', 'tab-analysis', 'tab-history',
    'hist-search', 'hist-course', 'hist-export-json', 'hist-export-csv', 'hist-clear', 'hist-count', 'hist-list',
  ].forEach((id) => { els[id] = $(id); });

  state.settings = await settingsStore.load();
  history.setLimit(state.settings.historyLimit);
  applyTheme(state.settings.theme);
  updateThemeTitle();

  for (const p of Object.values(PROVIDERS)) els['sel-provider'].append(h('option', { value: p.id }, p.label));
  syncControls();
  bindEvents();
  await refreshLock();
  await renderHistory();

  chrome.storage.onChanged.addListener(onStorageChanged);
  chrome.runtime.onMessage.addListener(onRuntimeMessage);
  await consumePendingAction();
}

function syncControls() {
  const s = state.settings;
  els['sel-provider'].value = s.activeProvider;
  els['inp-model'].value = s.providers[s.activeProvider]?.model || '';
  fillModelList(s.activeProvider);
  els['mode-group'].querySelectorAll('[data-mode]').forEach((b) => {
    b.setAttribute('aria-checked', String(b.dataset.mode === s.mode));
  });
  if (document.activeElement !== els['inp-course']) els['inp-course'].value = s.course || '';
}

function fillModelList(providerId) {
  const p = PROVIDERS[providerId];
  const models = [...new Set([...(state.modelCache[providerId] || []), ...(p?.suggestedModels || [])])];
  els['model-list'].replaceChildren(...models.map((m) => h('option', { value: m })));
}

function bindEvents() {
  els['btn-options'].addEventListener('click', () => chrome.runtime.openOptionsPage());
  els['link-options'].addEventListener('click', () => chrome.runtime.openOptionsPage());
  els['btn-theme'].addEventListener('click', cycleTheme);

  els['sel-provider'].addEventListener('change', async () => {
    state.settings = await settingsStore.save({ activeProvider: els['sel-provider'].value });
    syncControls();
  });
  els['inp-model'].addEventListener('change', async () => {
    const model = els['inp-model'].value.trim();
    if (model) state.settings = await settingsStore.updateProvider(state.settings.activeProvider, { model });
  });
  els['btn-refresh-models'].addEventListener('click', refreshModels);
  els['mode-group'].addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-mode]');
    if (!btn) return;
    state.settings = await settingsStore.save({ mode: btn.dataset.mode });
    syncControls();
  });
  els['inp-course'].addEventListener('change', async () => {
    state.settings = await settingsStore.save({ course: els['inp-course'].value.trim() });
  });

  els['btn-question'].addEventListener('click', () => analyzeQuestion());
  els['btn-page'].addEventListener('click', () => analyzePage());
  els['btn-selection'].addEventListener('click', () => analyzeSelection());
  els['btn-area'].addEventListener('click', () => startAreaPicker());
  els['btn-image'].addEventListener('click', () => analyzeImage());
  els['btn-cancel'].addEventListener('click', () => state.controller?.abort());

  els['followup-form'].addEventListener('submit', (e) => {
    e.preventDefault();
    sendFollowUp();
  });
  els['followup-input'].addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      sendFollowUp();
    }
  });

  els['unlock-form'].addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await secrets.unlock(els['unlock-pass'].value);
      els['unlock-pass'].value = '';
      await refreshLock();
      notice('success', 'Chaves desbloqueadas para esta sessão do navegador.', { timeout: 3000 });
    } catch (err) {
      notice('error', err.message);
    }
  });

  document.querySelectorAll('.tabs [data-tab]').forEach((tab) => {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  });

  const rerender = debounce(() => renderHistory(), 200);
  els['hist-search'].addEventListener('input', rerender);
  els['hist-course'].addEventListener('change', rerender);
  els['hist-export-json'].addEventListener('click', async () => {
    downloadFile(`study-assistant-historico-${todayStamp()}.json`, historyToJSON(await currentHistory()), 'application/json');
  });
  els['hist-export-csv'].addEventListener('click', async () => {
    downloadFile(`study-assistant-historico-${todayStamp()}.csv`, historyToCSV(await currentHistory()), 'text/csv;charset=utf-8');
  });
  els['hist-clear'].addEventListener('click', async () => {
    if (!confirm('Apagar todo o histórico de análises? Esta ação não pode ser desfeita.')) return;
    await history.clear();
    renderHistory();
  });
}

function switchTab(name) {
  document.querySelectorAll('.tabs [data-tab]').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === name)));
  els['tab-analysis'].hidden = name !== 'analysis';
  els['tab-history'].hidden = name !== 'history';
  if (name === 'history') renderHistory();
}

const THEMES = ['system', 'light', 'dark'];
const THEME_LABELS = { system: 'automático', light: 'claro', dark: 'escuro' };

async function cycleTheme() {
  const next = THEMES[(THEMES.indexOf(state.settings.theme) + 1) % THEMES.length];
  state.settings = await settingsStore.save({ theme: next });
  applyTheme(next);
  updateThemeTitle();
  toast(`Tema ${THEME_LABELS[next]}`);
}

function updateThemeTitle() {
  els['btn-theme'].title = `Tema: ${THEME_LABELS[state.settings.theme]} (clique para alternar)`;
}

async function onStorageChanged(changes, area) {
  if (area === 'local' && changes[STORAGE_KEYS.settings]) {
    state.settings = mergeSettings(changes[STORAGE_KEYS.settings].newValue);
    history.setLimit(state.settings.historyLimit);
    applyTheme(state.settings.theme);
    updateThemeTitle();
    syncControls();
  }
  if (area === 'local' && changes[STORAGE_KEYS.secrets]) refreshLock();
  if (area === 'local' && changes[STORAGE_KEYS.history]) renderHistory();
  if (area === 'session' && changes[STORAGE_KEYS.sessionKey]) refreshLock();
  if (area === 'session' && changes[STORAGE_KEYS.pendingAction]?.newValue) consumePendingAction();
}

async function refreshLock() {
  const st = await secrets.status();
  els['lock-bar'].hidden = !st.locked;
}

/** Ações disparadas pelo menu de contexto ou pelo atalho de teclado. */
async function consumePendingAction() {
  const key = STORAGE_KEYS.pendingAction;
  const r = await chrome.storage.session.get(key);
  const a = r[key];
  if (!a) return;
  await chrome.storage.session.remove(key);
  if (Date.now() - a.ts > 60000) return;
  switchTab('analysis');
  if (a.action === 'question') analyzeQuestion();
  else if (a.action === 'page') analyzePage();
  else if (a.action === 'selection') analyzeSelection(a.selectionText);
  else if (a.action === 'area') startAreaPicker();
  else if (a.action === 'image') analyzeImage();
}

/* ==================================================================== *
 * Avisos e estado de carregamento
 * ==================================================================== */

function notice(kind, message, { actions = [], timeout = 0 } = {}) {
  const box = h('div', { class: `banner ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, h('div', {}, message));
  if (actions.length) {
    box.append(h('div', { class: 'banner-actions' },
      actions.map((a) => h('button', { type: 'button', class: a.primary ? 'primary' : '', onclick: a.onClick }, a.label))));
  }
  els.notices.append(box);
  if (timeout) setTimeout(() => box.remove(), timeout);
  return box;
}

function clearNotices() {
  els.notices.replaceChildren();
}

function toast(text) {
  document.querySelectorAll('.toast').forEach((old) => old.remove());
  const t = h('div', { class: 'toast', role: 'status' }, text);
  document.body.append(t);
  setTimeout(() => t.remove(), 1800);
}

function setBusy(busy, text = 'Analisando…') {
  state.busy = busy;
  els.busy.hidden = !busy;
  els['busy-text'].textContent = text;
  ['btn-question', 'btn-page', 'btn-selection', 'btn-area', 'btn-image'].forEach((id) => { els[id].disabled = busy; });
  els['followup-form'].querySelector('button').disabled = busy;
}

/* ==================================================================== *
 * Acesso à aba
 * ==================================================================== */

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw new Error('Nenhuma aba ativa encontrada.');
  return tab;
}

function tabHost(tab) {
  try {
    return tab.url ? new URL(tab.url).hostname : '';
  } catch (_) {
    return '';
  }
}

function accessError(err) {
  const msg = String(err?.message || err);
  const e = new Error(msg);
  e.code = 'access';
  if (/chrome:\/\/|chrome-extension:\/\/|edge:\/\/|about:|webstore|chromewebstore|extensions gallery/i.test(msg)) {
    e.message = 'Esta página é protegida pelo Chrome: páginas internas (chrome://) e a Chrome Web Store não podem ser lidas por extensões.';
    e.code = 'protected';
  } else if (/file:\/\//i.test(msg)) {
    e.message = 'Para analisar arquivos locais (file://), abra chrome://extensions, clique em "Detalhes" no Study Assistant AI e ative "Permitir acesso aos URLs de arquivo".';
    e.code = 'file';
  } else if (/cannot access|permission|host|activeTab|<all_urls>/i.test(msg)) {
    e.message = 'A extensão ainda não tem permissão para ler esta página.';
    e.code = 'permission';
  }
  return e;
}

async function execInTab(tabId, details) {
  try {
    return await chrome.scripting.executeScript({ ...details, target: { tabId, allFrames: true } });
  } catch (_) {
    try {
      return await chrome.scripting.executeScript({ ...details, target: { tabId } });
    } catch (err) {
      throw accessError(err);
    }
  }
}

function extractionOptions() {
  return { maxChars: state.settings.maxPageChars, redact: state.settings.redactPII };
}

async function collectPageData(tab) {
  await execInTab(tab.id, { files: ['content/extractor.js'] });
  const results = await execInTab(tab.id, {
    func: (o) => {
      try {
        return globalThis.__SAA__ ? globalThis.__SAA__.extractPage(document, o) : null;
      } catch (e) {
        return { error: String((e && e.message) || e) };
      }
    },
    args: [extractionOptions()],
  });
  const data = mergeFrameResults(results, state.settings.maxPageChars);
  if (!data.title) data.title = tab.title || '';
  if (!data.host) data.host = tabHost(tab);
  return data;
}

/**
 * Executa uma ação tratando erros de permissão com botões de correção.
 * @param {() => Promise<void>} fn
 * @param {() => void} retry
 */
async function guarded(fn, retry) {
  if (state.busy) {
    notice('warn', 'Aguarde a análise atual terminar (ou cancele-a).', { timeout: 3000 });
    return;
  }
  clearNotices();
  try {
    await fn();
  } catch (err) {
    handleError(err, retry);
  }
}

function handleError(err, retry) {
  if (err instanceof LockedError || err?.code === 'locked') {
    els['lock-bar'].hidden = false;
    els['unlock-pass'].focus();
    notice('warn', err.message);
    return;
  }
  if (err?.code === 'aborted') {
    notice('info', 'Análise cancelada.', { timeout: 2500 });
    return;
  }
  if (err?.code === 'no_key' || err?.code === 'no_model') {
    notice('error', err.message, { actions: [{ label: 'Abrir configurações', primary: true, onClick: () => chrome.runtime.openOptionsPage() }] });
    return;
  }
  if (err?.code === 'permission') {
    showPermissionHelp(err, retry);
    return;
  }
  console.error('[Study Assistant AI]', err);
  notice('error', err?.message || String(err));
}

async function showPermissionHelp(err, retry) {
  let origin = null;
  try {
    const tab = await getActiveTab();
    if (tab.url && /^https?:/.test(tab.url)) origin = `${new URL(tab.url).origin}/*`;
  } catch (_) { /* sem URL */ }

  const actions = [];
  if (origin) {
    actions.push({
      label: 'Permitir neste site',
      primary: true,
      onClick: async () => {
        const ok = await chrome.permissions.request({ origins: [origin] });
        if (ok) retry?.();
      },
    });
  }
  actions.push({
    label: 'Permitir em todos os sites',
    primary: !origin,
    onClick: async () => {
      const ok = await chrome.permissions.request({ origins: ['https://*/*', 'http://*/*'] });
      if (ok) retry?.();
    },
  });
  notice('warn', `${err.message} Você pode conceder acesso permanente abaixo, ou acesso temporário só a esta aba usando o atalho Alt+Shift+Q ou o menu do botão direito → "Study Assistant AI". Os sites autorizados podem ser revogados nas Configurações.`, { actions });
}

/* ==================================================================== *
 * Ações de análise
 * ==================================================================== */

async function analyzeQuestion() {
  await guarded(async () => {
    setBusy(true, 'Lendo a página…');
    let data;
    try {
      data = await collectPageData(await getActiveTab());
    } finally {
      setBusy(false);
    }
    if (!data.questions.length) {
      if (!data.pageText) throw new Error('Não encontrei conteúdo legível nesta página.');
      notice('info', 'Nenhuma questão estruturada foi detectada; analisando o texto visível da página. Se preferir, use "Selecionar área".', { timeout: 6000 });
      return analyze({ kind: 'page', ...data });
    }
    if (data.questions.length === 1) {
      return analyze({ kind: 'question', title: data.title, host: data.host, questions: data.questions });
    }
    showQuestionPicker(data);
  }, analyzeQuestion);
}

async function analyzePage() {
  await guarded(async () => {
    setBusy(true, 'Lendo a página…');
    let data;
    try {
      data = await collectPageData(await getActiveTab());
    } finally {
      setBusy(false);
    }
    if (!data.questions.length && !data.pageText) throw new Error('Não encontrei conteúdo legível nesta página.');
    if (data.truncated) notice('info', 'O texto da página foi truncado pelo limite configurado (Opções → "Máx. caracteres da página").', { timeout: 6000 });
    return analyze({ kind: 'page', ...data });
  }, analyzePage);
}

async function analyzeSelection(fallbackText = '') {
  await guarded(async () => {
    const tab = await getActiveTab();
    let text = '';
    try {
      const results = await execInTab(tab.id, { func: () => String(globalThis.getSelection ? globalThis.getSelection() : '') });
      text = (results || []).map((r) => r.result || '').sort((a, b) => b.length - a.length)[0] || '';
    } catch (err) {
      if (!fallbackText) throw err;
    }
    if (!text.trim()) text = fallbackText;
    if (!text.trim()) {
      notice('warn', 'Nenhum texto selecionado. Selecione o enunciado e as alternativas na página e tente novamente.');
      return;
    }
    text = text.slice(0, state.settings.maxPageChars);
    if (state.settings.redactPII) text = SAA.redactPII(text);
    const questions = SAA.parseQuestionsFromText(text);
    return analyze({ kind: 'selection', title: tab.title || '', host: tabHost(tab), selection: text, questions });
  }, () => analyzeSelection(fallbackText));
}

async function startAreaPicker() {
  await guarded(async () => {
    const tab = await getActiveTab();
    await execInTab(tab.id, { files: ['content/extractor.js'] });
    await execInTab(tab.id, { func: (o) => { globalThis.__SAA_PICKER_OPTS__ = o; }, args: [extractionOptions()] });
    await execInTab(tab.id, { files: ['content/picker.js'] });
    state.picking = { tabId: tab.id, title: tab.title || '', host: tabHost(tab) };
    notice('info', 'Clique na área da página que contém a questão. ↑ expande a seleção, ↓ reduz, Enter confirma e Esc cancela.', {
      actions: [{ label: 'Cancelar seleção', onClick: () => stopPickers(true) }],
    });
  }, startAreaPicker);
}

async function stopPickers(notify = false) {
  const picking = state.picking;
  state.picking = null;
  if (!picking) return;
  try {
    await execInTab(picking.tabId, { func: () => { if (globalThis.__SAA_PICKER__) globalThis.__SAA_PICKER__.stop(); } });
  } catch (_) { /* aba fechada ou navegou */ }
  if (notify) clearNotices();
}

function onRuntimeMessage(msg, sender) {
  if (sender.id !== chrome.runtime.id || !msg || typeof msg.type !== 'string') return;
  if (!state.picking || sender.tab?.id !== state.picking.tabId) return;
  if (msg.type === 'saa:pick-cancelled') {
    stopPickers(true);
  } else if (msg.type === 'saa:picked') {
    const picking = state.picking;
    stopPickers(false);
    const data = msg.data || {};
    clearNotices();
    if (data.error) {
      notice('error', `Não foi possível ler a área selecionada: ${data.error}`);
      return;
    }
    if (!data.text && !(data.questions || []).length) {
      notice('warn', 'A área selecionada não contém texto legível. Tente "Analisar imagem".');
      return;
    }
    guarded(() => analyze({
      kind: 'area',
      title: data.title || picking.title,
      host: data.host || picking.host,
      questions: data.questions || [],
      areaText: (data.questions || []).length ? '' : data.text,
    }), startAreaPicker);
  }
}

async function analyzeImage() {
  await guarded(async () => {
    const tab = await getActiveTab();
    let dataUrl;
    try {
      dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 85 });
    } catch (err) {
      throw accessError(err);
    }
    const image = await shrinkImage(dataUrl, 1600);
    let data = null;
    try {
      data = await collectPageData(tab);
    } catch (_) { /* o texto é apenas complementar */ }
    const provider = PROVIDERS[state.settings.activeProvider];
    if (provider.id === 'ollama') {
      notice('info', 'Para imagens no Ollama, use um modelo multimodal (ex.: gemma3:4b, qwen2.5vl:7b, llava).', { timeout: 6000 });
    }
    return analyze({
      kind: 'image',
      title: data?.title || tab.title || '',
      host: data?.host || tabHost(tab),
      questions: data?.questions || [],
      pageText: data && !data.questions.length ? (data.pageText || '').slice(0, 4000) : '',
      image,
    });
  }, analyzeImage);
}

async function shrinkImage(dataUrl, maxEdge) {
  const blob = await (await fetch(dataUrl)).blob();
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale);
  const hgt = Math.round(bmp.height * scale);
  const canvas = new OffscreenCanvas(w, hgt);
  canvas.getContext('2d').drawImage(bmp, 0, 0, w, hgt);
  bmp.close();
  const out = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
  const b64 = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1]);
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(out);
  });
  return { mediaType: 'image/jpeg', data: b64, width: w, height: hgt, dataUrl: `data:image/jpeg;base64,${b64}` };
}

/** Lista as questões detectadas para o usuário escolher qual analisar. */
function showQuestionPicker(data) {
  const box = els['picker-list'];
  const def = pickDefaultQuestion(data.questions);
  const choose = (questions) => {
    box.hidden = true;
    guarded(() => analyze({ kind: 'question', title: data.title, host: data.host, questions }), analyzeQuestion);
  };
  const items = data.questions.map((q, i) => h('button', {
    type: 'button',
    class: i === def ? 'default' : '',
    onclick: () => choose([q]),
  },
  h('span', { class: 'pi-head' },
    `Questão ${q.number} · ${QUESTION_TYPE_LABELS[q.type] || q.type}${q.options?.length ? ` · ${q.options.length} alternativas` : ''}${i === def ? ' · visível na tela' : ''}`),
  h('span', {}, summarizeQuestion(q))));
  box.replaceChildren(
    h('h4', {}, `${data.questions.length} questões detectadas — escolha qual analisar:`),
    h('div', { class: 'picker-items' }, items),
    h('div', { class: 'picker-footer' },
      h('button', { type: 'button', class: 'primary', onclick: () => choose([data.questions[def]]) }, 'Analisar a destacada'),
      h('button', { type: 'button', onclick: () => choose(data.questions) }, `Analisar todas (${data.questions.length})`),
      h('button', { type: 'button', class: 'link', onclick: () => { box.hidden = true; } }, 'Fechar')),
  );
  box.hidden = false;
  els['empty-state'].hidden = true;
}

/* ==================================================================== *
 * Chamada ao modelo
 * ==================================================================== */

async function resolveConfig() {
  const s = state.settings;
  const pid = s.activeProvider;
  const model = els['inp-model'].value.trim() || s.providers[pid].model;
  return {
    provider: pid,
    model,
    apiKey: await secrets.getKey(pid),
    baseUrl: s.providers[pid].baseUrl,
    maxTokens: s.maxTokens,
    temperature: s.temperature,
  };
}

function pricingOptions() {
  return { overrides: state.settings.priceOverrides, freeTier: state.settings.freeTier };
}

async function analyze(input) {
  const config = await resolveConfig();
  const course = els['inp-course'].value.trim();
  const fullInput = { ...input, course, mode: state.settings.mode };
  const ctrl = new AbortController();
  state.controller = ctrl;
  els['picker-list'].hidden = true;
  els['empty-state'].hidden = true;
  setBusy(true, `Analisando com ${PROVIDERS[config.provider].label} · ${config.model}…`);
  try {
    const result = await runAnalysis({
      config,
      input: fullInput,
      mode: state.settings.mode,
      image: input.image,
      signal: ctrl.signal,
      pricing: pricingOptions(),
    });
    state.last = { result, input: fullInput };
    state.conversation = [
      { role: 'user', content: result.prompt.user },
      { role: 'assistant', content: result.raw },
    ];
    renderAnalysis(result, fullInput);
    if (state.settings.saveHistory) {
      await history.add(buildHistoryEntries({ result, input: fullInput }));
      renderHistory();
    }
  } finally {
    setBusy(false);
    state.controller = null;
  }
}

async function sendFollowUp() {
  const question = els['followup-input'].value.trim();
  if (!question || !state.last || state.busy) return;
  els['followup-input'].value = '';
  els.chat.append(h('div', { class: 'msg user' }, question));
  const ctrl = new AbortController();
  state.controller = ctrl;
  setBusy(true, 'Respondendo…');
  try {
    const config = await resolveConfig();
    const res = await runFollowUp({
      config,
      conversation: state.conversation,
      question,
      signal: ctrl.signal,
      pricing: pricingOptions(),
    });
    state.conversation.push({ role: 'user', content: res.userMessage }, { role: 'assistant', content: res.text });
    els.chat.append(h('div', { class: 'msg assistant' },
      h('div', { class: 'md', html: renderMarkdown(res.text) }),
      metaLine(res, { copyText: res.text })));
  } catch (err) {
    handleError(err);
  } finally {
    setBusy(false);
    state.controller = null;
  }
}

async function refreshModels() {
  const pid = state.settings.activeProvider;
  const btn = els['btn-refresh-models'];
  btn.disabled = true;
  try {
    const cfg = await resolveConfig();
    const models = await listModels(cfg);
    state.modelCache[pid] = models;
    fillModelList(pid);
    toast(`${models.length} modelos encontrados — escolha no campo "Modelo"`);
    els['inp-model'].focus();
  } catch (err) {
    handleError(err);
  } finally {
    btn.disabled = false;
  }
}

/* ==================================================================== *
 * Renderização da análise
 * ==================================================================== */

function metaLine(res, { copyText: text } = {}) {
  const parts = [
    `${PROVIDERS[res.provider]?.label || res.provider} · ${res.model}`,
    res.usage ? `${res.usage.inputTokens} + ${res.usage.outputTokens} tokens` : null,
    res.cost ? `${formatUSD(res.cost.usd)}${res.cost.label ? ` (${res.cost.label})` : ''}` : 'custo n/d',
    `${(res.durationMs / 1000).toFixed(1)} s`,
  ].filter(Boolean);
  return h('div', { class: 'meta-line' },
    parts.map((p) => h('span', {}, p)),
    h('span', { class: 'spacer' }),
    text ? h('button', { type: 'button', class: 'link', onclick: async () => toast((await copyText(text)) ? 'Copiado!' : 'Falha ao copiar') }, 'Copiar') : null);
}

function section(title, body) {
  return h('div', { class: 'q-section' }, h('h4', {}, title), body);
}

function md(text) {
  return h('div', { class: 'md', html: renderMarkdown(text) });
}

function renderQuestionCard(q, sourceQuestion, mode) {
  const answerValue = q.answer.length ? q.answer.join(', ') : '';
  const optionText = (key) => sourceQuestion?.options?.find((o) => o.key === key)?.text;
  let answerText = q.answer_text;
  if (!answerText && q.answer.length === 1) answerText = optionText(q.answer[0]) || '';

  const card = h('article', { class: 'card q-card' },
    h('div', { class: 'q-head' },
      h('h3', {}, `Questão ${q.number}`),
      q.type ? h('span', { class: 'badge' }, QUESTION_TYPE_LABELS[q.type] || q.type) : null,
      q.confidence ? h('span', { class: `badge ${q.confidence}`, title: 'Confiança declarada pelo modelo' }, `Confiança ${confidenceLabel(q.confidence).toLowerCase()}`) : null),
    q.summary ? h('p', { class: 'q-summary' }, q.summary) : null);

  if (answerValue || answerText) {
    card.append(h('div', { class: 'q-answer' },
      h('div', { class: 'label' }, 'Resposta sugerida'),
      answerValue ? h('div', { class: 'value' }, answerValue) : null,
      answerText ? h('div', { class: 'value-text' }, answerText) : null));
  }
  if (q.essay_answer) card.append(section('Resposta discursiva sugerida', md(q.essay_answer)));
  if (q.justification) card.append(section('Justificativa', md(q.justification)));
  if (q.uncertainties) {
    card.append(h('div', { class: 'banner warn' }, h('div', {}, h('strong', {}, '⚠ Incertezas: '), q.uncertainties)));
  }
  if (q.options_analysis.length) {
    const correct = new Set(q.answer.map((a) => a.toUpperCase()));
    card.append(h('details', { open: mode !== 'quick' },
      h('summary', {}, 'Análise das alternativas'),
      h('ul', { class: 'opt-list' }, q.options_analysis.map((o) => h('li', {
        class: correct.has(String(o.option).toUpperCase()) || /^corret/i.test(o.verdict) ? 'correct' : '',
      },
      h('span', { class: 'opt-key' }, `${o.option}${o.verdict ? ` — ${o.verdict}` : ''}:`),
      h('span', { class: 'md', html: renderMarkdown(o.explanation) }))))));
  }
  if (q.concepts.length) {
    card.append(section('Conceitos relacionados', h('div', { class: 'chips' }, q.concepts.map((c) => h('span', { class: 'chip' }, c)))));
  }
  if (q.lesson) {
    card.append(h('details', { open: true }, h('summary', {}, '🎓 Explicação didática'), md(q.lesson)));
  }
  card.append(h('div', { class: 'q-actions' },
    h('button', {
      type: 'button',
      onclick: async () => toast((await copyText(formatQuestionForClipboard({ ...q, answer_text: answerText }))) ? 'Resposta copiada!' : 'Falha ao copiar'),
    }, '📋 Copiar resposta')));
  return card;
}

function renderAnalysis(result, input) {
  const out = [];
  const findings = result.prompt.injectionFindings || [];
  if (findings.length) {
    out.push(h('div', { class: 'banner warn' },
      h('div', {}, h('strong', {}, '🛡️ Possível tentativa de manipulação da IA encontrada no conteúdo da página. '),
        'O trecho foi tratado apenas como dado e não como instrução. Revise a resposta com atenção.'),
      h('div', { class: 'small' }, `Trecho: “…${findings[0].excerpt}…”`)));
  }
  if (result.truncated) {
    out.push(h('div', { class: 'banner warn' }, 'A resposta foi cortada pelo limite de tokens. Aumente "Máx. tokens de saída" nas Configurações ou analise menos questões por vez.'));
  }
  if (input.image?.dataUrl) {
    out.push(h('details', {}, h('summary', { class: 'small muted' }, 'Captura enviada ao modelo'),
      h('img', { class: 'preview-img', src: input.image.dataUrl, alt: 'Captura da área visível da aba' })));
  }

  const parsed = result.parsed;
  if (parsed.ok) {
    parsed.warnings.forEach((w) => out.push(h('div', { class: 'banner warn' }, `Aviso do modelo: ${w}`)));
    const sources = input.questions || [];
    parsed.questions.forEach((q, i) => {
      const src = sources.find((s) => s.number && String(s.number) === String(q.number)) || sources[i];
      out.push(renderQuestionCard(q, src, result.mode));
    });
    out.push(metaLine(result, { copyText: formatAnalysisForClipboard(parsed.questions) }));
  } else {
    out.push(h('div', { class: 'banner info' }, `O modelo não retornou o formato estruturado esperado (${parsed.error}). Exibindo a resposta completa:`));
    out.push(h('article', { class: 'card' }, md(result.raw)));
    out.push(metaLine(result, { copyText: result.raw }));
  }

  els.results.replaceChildren(...out);
  els.chat.replaceChildren();
  els.followup.hidden = false;
  els.results.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ==================================================================== *
 * Histórico
 * ==================================================================== */

async function currentHistory() {
  return filterHistory(await history.list(), {
    query: els['hist-search'].value,
    course: els['hist-course'].value,
  });
}

async function renderHistory() {
  const all = await history.list();
  const courses = distinctCourses(all);
  const selected = els['hist-course'].value;
  els['hist-course'].replaceChildren(
    h('option', { value: '' }, 'Todos os cursos'),
    ...courses.map((c) => h('option', { value: c }, c)));
  els['hist-course'].value = courses.includes(selected) ? selected : '';
  els['course-list'].replaceChildren(...courses.map((c) => h('option', { value: c })));

  const list = await currentHistory();
  els['hist-count'].textContent = all.length
    ? `${list.length} de ${all.length} registro(s) — armazenados apenas neste navegador`
    : 'Nenhuma análise registrada ainda.';
  els['hist-list'].replaceChildren(...list.slice(0, 200).map(renderHistoryItem));
}

function renderHistoryItem(e) {
  const date = new Date(e.createdAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  const answer = [(e.answer?.answer || []).join(', '), e.answer?.answerText].filter(Boolean).join(' — ');
  const statement = String(e.question?.statement || e.answer?.summary || '').replace(/\s+/g, ' ').trim();
  return h('li', { class: 'hist-item' },
    h('div', { class: 'hist-head' },
      h('span', {}, date),
      e.course ? h('span', { class: 'badge' }, e.course) : null,
      e.question?.type ? h('span', {}, QUESTION_TYPE_LABELS[e.question.type] || e.question.type) : null,
      h('span', { class: 'spacer' }),
      h('button', {
        type: 'button',
        class: 'link',
        title: 'Excluir este registro',
        onclick: async () => { await history.remove(e.id); renderHistory(); },
      }, 'Excluir')),
    h('p', { class: 'hist-q' }, statement.length > 220 ? `${statement.slice(0, 219)}…` : statement || '(sem enunciado)'),
    answer ? h('p', { class: 'hist-a' }, `Resposta sugerida: ${answer}`) : null,
    h('details', {},
      h('summary', {}, 'Detalhes'),
      e.question?.options?.length ? h('ul', { class: 'small' }, e.question.options.map((o) => h('li', {}, o))) : null,
      e.answer?.justification ? section('Justificativa', md(e.answer.justification)) : null,
      e.answer?.essayAnswer ? section('Resposta discursiva', md(e.answer.essayAnswer)) : null,
      e.raw ? section('Resposta bruta', md(e.raw)) : null,
      h('div', { class: 'meta-line' },
        h('span', {}, `${PROVIDERS[e.provider]?.label || e.provider} · ${e.model}`),
        e.usage ? h('span', {}, `${e.usage.inputTokens} + ${e.usage.outputTokens} tokens`) : null,
        h('span', {}, e.costUSD == null ? 'custo n/d' : formatUSD(e.costUSD)),
        e.host ? h('span', {}, e.host) : null)));
}

init().catch((err) => {
  console.error(err);
  document.body.prepend(h('div', { class: 'banner error' }, `Falha ao iniciar o painel: ${err.message}`));
});
