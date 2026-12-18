/**
 * Study Assistant AI — Página de configurações.
 */
import { PROVIDERS, complete, listModels } from '../shared/providers/index.js';
import { createSettingsStore, STORAGE_KEYS } from '../shared/settings.js';
import { createSecretStore, LockedError } from '../shared/secrets.js';
import { createHistoryStore, historyToJSON } from '../shared/history.js';
import { DEFAULT_PRICES, PRICE_TABLE_DATE, normalizeOverrides } from '../shared/pricing.js';
import { applyTheme, downloadFile, h, todayStamp } from '../shared/dom.js';

const settingsStore = createSettingsStore(chrome.storage.local);
const secrets = createSecretStore({ local: chrome.storage.local, session: chrome.storage.session });
const history = createHistoryStore(chrome.storage.local);
const $ = (id) => document.getElementById(id);

let settings = null;

const PROVIDER_NOTES = {
  gemini: 'Plano gratuito disponível no Google AI Studio (com limites por minuto/dia). Atenção: no plano gratuito o Google pode usar os dados enviados para melhorar seus produtos.',
  anthropic: 'Excelente qualidade de raciocínio. Claude Haiku 5.5 tem custo muito baixo por questão.',
  openai: 'Modelos "mini" e "nano" têm bom custo-benefício. Modelos de raciocínio consomem tokens extras de saída.',
  openrouter: 'Uma única chave dá acesso a centenas de modelos (inclusive alguns gratuitos, com sufixo ":free"). O custo real é informado pelo próprio OpenRouter.',
  ollama: 'Executa modelos no seu computador: gratuito e privado. Instale o Ollama, rode "ollama pull gemma3:4b" e mantenha o serviço aberto. Se receber erro 403, defina a variável de ambiente OLLAMA_ORIGINS=chrome-extension://* e reinicie o Ollama.',
};

function toast(text) {
  document.querySelectorAll('.toast').forEach((old) => old.remove());
  const t = h('div', { class: 'toast', role: 'status' }, text);
  document.body.append(t);
  setTimeout(() => t.remove(), 1800);
}

async function save(patch) {
  settings = await settingsStore.save(patch);
  applyTheme(settings.theme);
  toast('Configurações salvas');
}

/* ------------------------------------------------------------------ */

async function init() {
  $('version').textContent = chrome.runtime.getManifest().version;
  settings = await settingsStore.load();
  applyTheme(settings.theme);

  for (const p of Object.values(PROVIDERS)) $('opt-provider').append(h('option', { value: p.id }, p.label));
  $('opt-provider').value = settings.activeProvider;
  $('opt-mode').value = settings.mode;
  $('opt-theme').value = settings.theme;
  $('opt-provider').addEventListener('change', async (e) => { await save({ activeProvider: e.target.value }); renderProviders(); });
  $('opt-mode').addEventListener('change', (e) => save({ mode: e.target.value }));
  $('opt-theme').addEventListener('change', (e) => save({ theme: e.target.value }));

  bindNumber('opt-maxTokens', 'maxTokens');
  bindNumber('opt-maxPageChars', 'maxPageChars');
  bindNumber('opt-historyLimit', 'historyLimit');
  $('opt-temperature').value = settings.temperature ?? '';
  $('opt-temperature').addEventListener('change', (e) => save({ temperature: e.target.value === '' ? null : Number(e.target.value) }));
  bindCheck('opt-redactPII', 'redactPII');
  bindCheck('opt-saveHistory', 'saveHistory');
  bindCheck('opt-autoSecondOpinion', 'autoSecondOpinion');
  bindCheck('opt-reuseHistory', 'reuseHistory');
  bindProviderSelect('opt-fallbackProvider', 'fallbackProvider', 'Nenhuma');
  bindProviderSelect('opt-secondOpinionProvider', 'secondOpinionProvider', 'Automático (primeira outra IA com chave)');

  $('btn-export-history').addEventListener('click', async () => {
    downloadFile(`study-assistant-historico-${todayStamp()}.json`, historyToJSON(await history.list()), 'application/json');
  });
  $('btn-clear-history').addEventListener('click', async () => {
    if (confirm('Apagar todo o histórico de análises?')) {
      await history.clear();
      toast('Histórico apagado');
    }
  });

  $('opt-prices').value = Object.keys(settings.priceOverrides).length ? JSON.stringify(settings.priceOverrides, null, 2) : '';
  $('btn-save-prices').addEventListener('click', savePrices);
  renderDefaultPrices();

  $('btn-reset').addEventListener('click', async () => {
    if (!confirm('Restaurar as configurações padrão? Chaves e histórico serão mantidos.')) return;
    settings = await settingsStore.reset();
    location.reload();
  });
  $('btn-wipe').addEventListener('click', async () => {
    if (!confirm('Apagar TODOS os dados (configurações, chaves de API e histórico)?')) return;
    await chrome.storage.local.clear();
    await chrome.storage.session.clear();
    location.reload();
  });

  bindSites();
  await renderProviders();
  await renderSecurity();
  await renderSites();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && changes[STORAGE_KEYS.sessionKey]) { renderSecurity(); renderProviders(); }
  });
}

function bindNumber(id, key) {
  const el = $(id);
  el.value = settings[key];
  el.addEventListener('change', async () => {
    await save({ [key]: Number(el.value) });
    el.value = settings[key];
  });
}

function bindProviderSelect(id, key, emptyLabel) {
  const el = $(id);
  el.append(h('option', { value: '' }, emptyLabel), ...Object.values(PROVIDERS).map((p) => h('option', { value: p.id }, p.label)));
  el.value = settings[key] || '';
  el.addEventListener('change', () => save({ [key]: el.value }));
}

function bindCheck(id, key) {
  const el = $(id);
  el.checked = !!settings[key];
  el.addEventListener('change', () => save({ [key]: el.checked }));
}

/* ------------------------------------------------------------------ *
 * Provedores
 * ------------------------------------------------------------------ */

async function renderProviders() {
  const container = $('providers');
  const st = await secrets.status();
  const cards = [];
  for (const p of Object.values(PROVIDERS)) {
    cards.push(await providerCard(p, st));
  }
  container.replaceChildren(...cards);
}

async function providerCard(p, st) {
  const conf = settings.providers[p.id];
  const configured = !!st.configured[p.id];
  const hint = configured ? await secrets.hint(p.id) : '';
  const keyInput = h('input', { type: 'password', placeholder: configured ? `Chave salva ${hint} — digite para substituir` : p.keyPlaceholder, autocomplete: 'off', spellcheck: 'false' });
  const modelInput = h('input', { value: conf.model, list: `models-${p.id}`, spellcheck: 'false', autocomplete: 'off' });
  const modelList = h('datalist', { id: `models-${p.id}` }, p.suggestedModels.map((m) => h('option', { value: m })));
  const baseInput = h('input', { value: conf.baseUrl || '', placeholder: p.defaultBaseUrl, spellcheck: 'false' });
  const result = h('div', { class: 'result' });

  const setResult = (ok, text) => {
    result.className = `result ${ok ? 'ok' : 'err'}`;
    result.textContent = text;
  };
  const cfg = async () => ({
    provider: p.id,
    model: modelInput.value.trim(),
    apiKey: keyInput.value.trim() || await secrets.getKey(p.id),
    baseUrl: baseInput.value.trim(),
    maxTokens: 1024,
    temperature: null,
  });

  const saveKey = async () => {
    try {
      await secrets.setKey(p.id, keyInput.value);
      keyInput.value = '';
      toast('Chave salva');
      renderProviders();
    } catch (err) {
      setResult(false, err instanceof LockedError ? 'Desbloqueie a senha mestra (seção 5) para alterar chaves.' : err.message);
    }
  };

  modelInput.addEventListener('change', async () => {
    settings = await settingsStore.updateProvider(p.id, { model: modelInput.value.trim() });
    toast('Modelo salvo');
  });
  baseInput.addEventListener('change', async () => {
    settings = await settingsStore.updateProvider(p.id, { baseUrl: baseInput.value.trim() });
    toast('URL salva');
  });

  const freeTier = p.id === 'gemini'
    ? h('label', { class: 'check small' },
      h('input', {
        type: 'checkbox',
        checked: !!settings.freeTier.gemini,
        onchange: (e) => save({ freeTier: { ...settings.freeTier, gemini: e.target.checked } }),
      }),
      'Estou usando o plano gratuito (custo estimado = US$ 0)')
    : null;

  const isActive = settings.activeProvider === p.id;
  return h('div', { class: `provider${isActive ? ' active' : ''}` },
    h('div', { class: 'provider-head' },
      h('h3', {}, p.label),
      isActive ? h('span', { class: 'badge alta' }, 'ativo') : h('button', {
        type: 'button',
        class: 'link',
        onclick: async () => { await save({ activeProvider: p.id }); $('opt-provider').value = p.id; renderProviders(); },
      }, 'Usar este'),
      p.needsKey ? h('span', { class: `badge ${configured ? 'alta' : 'baixa'}` }, configured ? `chave ${hint}` : 'sem chave') : h('span', { class: 'badge' }, 'sem chave necessária'),
      h('a', { href: p.keyUrl, target: '_blank', rel: 'noopener noreferrer', class: 'small' }, p.needsKey ? 'Obter chave ↗' : 'Download ↗')),
    h('p', { class: 'muted small', style: 'margin:0' }, PROVIDER_NOTES[p.id] || ''),
    h('div', { class: 'row' },
      h('label', { class: 'field grow' }, h('span', {}, p.needsKey ? 'Chave de API' : 'Token (opcional)'), keyInput),
      h('button', { type: 'button', onclick: () => { keyInput.type = keyInput.type === 'password' ? 'text' : 'password'; } }, 'Mostrar'),
      h('button', { type: 'button', class: 'primary', onclick: saveKey }, 'Salvar chave'),
      configured ? h('button', {
        type: 'button',
        class: 'danger',
        onclick: async () => {
          if (!confirm(`Remover a chave do ${p.label}?`)) return;
          await secrets.setKey(p.id, '');
          renderProviders();
        },
      }, 'Remover') : null),
    h('div', { class: 'row' },
      h('label', { class: 'field grow' }, h('span', {}, 'Modelo'), modelInput, modelList),
      h('button', {
        type: 'button',
        onclick: async (e) => {
          e.target.disabled = true;
          try {
            const models = await listModels(await cfg());
            modelList.replaceChildren(...[...new Set([...models, ...p.suggestedModels])].map((m) => h('option', { value: m })));
            setResult(true, `${models.length} modelos disponíveis. Clique no campo "Modelo" para escolher.`);
          } catch (err) {
            setResult(false, err.message);
          } finally {
            e.target.disabled = false;
          }
        },
      }, 'Buscar modelos'),
      h('label', { class: 'field grow' }, h('span', {}, 'URL base (opcional)'), baseInput)),
    freeTier,
    h('div', { class: 'row' },
      h('button', {
        type: 'button',
        onclick: async (e) => {
          e.target.disabled = true;
          setResult(true, 'Testando…');
          const started = Date.now();
          try {
            const res = await complete(await cfg(), {
              system: 'Você está sendo usado em um teste de conexão.',
              messages: [{ role: 'user', content: 'Responda apenas com a palavra OK.' }],
              json: false,
            }, { timeoutMs: 60000 });
            setResult(true, `✓ Conexão OK em ${((Date.now() - started) / 1000).toFixed(1)} s — modelo ${res.model} respondeu: "${res.text.trim().slice(0, 40)}"`);
          } catch (err) {
            setResult(false, `✗ ${err.message}`);
          } finally {
            e.target.disabled = false;
          }
        },
      }, 'Testar conexão'),
      result));
}

/* ------------------------------------------------------------------ *
 * Senha mestra
 * ------------------------------------------------------------------ */

async function renderSecurity() {
  const box = $('security');
  const st = await secrets.status();
  const msg = h('div', { class: 'small' });
  const fail = (err) => { msg.className = 'small banner error'; msg.textContent = err.message; };

  if (!st.encrypted) {
    const p1 = h('input', { type: 'password', placeholder: 'Nova senha mestra (mín. 8 caracteres)', autocomplete: 'new-password' });
    const p2 = h('input', { type: 'password', placeholder: 'Confirme a senha', autocomplete: 'new-password' });
    box.replaceChildren(
      h('p', { class: 'small' }, 'Status: chaves salvas sem senha mestra (protegidas apenas pelo isolamento da extensão).'),
      h('div', { class: 'row wrap' }, p1, p2, h('button', {
        type: 'button',
        class: 'primary',
        onclick: async () => {
          if (p1.value !== p2.value) return fail(new Error('As senhas não conferem.'));
          try {
            await secrets.enableEncryption(p1.value);
            toast('Senha mestra ativada');
            renderSecurity();
            renderProviders();
          } catch (err) { fail(err); }
        },
      }, 'Ativar senha mestra')),
      h('p', { class: 'muted small' }, 'Atenção: se esquecer a senha, será preciso apagar as chaves e cadastrá-las novamente.'),
      msg);
    return;
  }

  const pass = h('input', { type: 'password', placeholder: 'Senha mestra', autocomplete: 'current-password' });
  box.replaceChildren(
    h('p', { class: 'small' }, `Status: chaves cifradas — ${st.locked ? '🔒 bloqueadas' : '🔓 desbloqueadas nesta sessão'}.`),
    h('div', { class: 'row wrap' },
      pass,
      st.locked ? h('button', {
        type: 'button',
        class: 'primary',
        onclick: async () => {
          try { await secrets.unlock(pass.value); toast('Desbloqueado'); renderSecurity(); renderProviders(); } catch (err) { fail(err); }
        },
      }, 'Desbloquear') : h('button', {
        type: 'button',
        onclick: async () => { await secrets.lock(); renderSecurity(); renderProviders(); },
      }, 'Bloquear agora'),
      h('button', {
        type: 'button',
        class: 'danger',
        onclick: async () => {
          try { await secrets.disableEncryption(pass.value); toast('Senha mestra desativada'); renderSecurity(); renderProviders(); } catch (err) { fail(err); }
        },
      }, 'Desativar senha mestra')),
    msg);
}

/* ------------------------------------------------------------------ *
 * Sites autorizados
 * ------------------------------------------------------------------ */

function bindSites() {
  $('btn-site-add').addEventListener('click', async () => {
    const host = normalizeHost($('site-input').value);
    if (!host) {
      toast('Informe um domínio válido, ex.: ava.minhafaculdade.edu.br');
      return;
    }
    // A solicitação de permissão precisa ocorrer diretamente no clique do usuário
    const ok = await chrome.permissions.request({ origins: [`*://${host}/*`] });
    if (ok) {
      $('site-input').value = '';
      toast('Site autorizado');
    }
    renderSites();
  });
  $('btn-site-all').addEventListener('click', async () => {
    await chrome.permissions.request({ origins: ['https://*/*', 'http://*/*'] });
    renderSites();
  });
  $('btn-site-none').addEventListener('click', async () => {
    const origins = await grantedSites();
    if (origins.length) await chrome.permissions.remove({ origins });
    renderSites();
  });
}

export function normalizeHost(value) {
  const v = String(value || '').trim().toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/:\d+$/, '');
  return /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(v) ? v : '';
}

async function grantedSites() {
  const manifestHosts = new Set(chrome.runtime.getManifest().host_permissions || []);
  const { origins = [] } = await chrome.permissions.getAll();
  return origins.filter((o) => !manifestHosts.has(o));
}

async function renderSites() {
  const origins = await grantedSites();
  $('site-list').replaceChildren(...(origins.length
    ? origins.map((o) => h('li', {}, h('span', {}, o === '<all_urls>' ? 'Todos os sites (inclui capturas de tela)' : o), h('button', {
      type: 'button',
      class: 'link',
      onclick: async () => { await chrome.permissions.remove({ origins: [o] }); renderSites(); },
    }, 'Revogar')))
    : [h('li', { class: 'muted' }, 'Nenhum site autorizado permanentemente (usando apenas acesso temporário).')]));
}

/* ------------------------------------------------------------------ *
 * Preços
 * ------------------------------------------------------------------ */

async function savePrices() {
  const raw = $('opt-prices').value.trim();
  const status = $('prices-status');
  try {
    const obj = raw ? JSON.parse(raw) : {};
    if (typeof obj !== 'object' || Array.isArray(obj)) throw new Error('Use um objeto JSON.');
    const valid = normalizeOverrides(obj);
    const ignored = Object.keys(obj).length - Object.keys(valid).length;
    settings = await settingsStore.save({ priceOverrides: valid });
    status.textContent = `Salvo: ${Object.keys(valid).length} modelo(s)${ignored ? `, ${ignored} entrada(s) inválida(s) ignorada(s)` : ''}.`;
  } catch (err) {
    status.textContent = `JSON inválido: ${err.message}`;
  }
}

function renderDefaultPrices() {
  $('default-prices').replaceChildren(
    h('p', {}, `Valores levantados em ${PRICE_TABLE_DATE}. Gemini no plano gratuito e Ollama têm custo zero.`),
    h('table', {},
      h('tr', {}, h('th', {}, 'Modelo'), h('th', {}, 'Entrada (US$/1M)'), h('th', {}, 'Saída (US$/1M)')),
      Object.entries(DEFAULT_PRICES).map(([m, p]) => h('tr', {},
        h('td', {}, m), h('td', {}, p.input.toFixed(2)), h('td', {}, p.output.toFixed(2))))));
}

init().catch((err) => {
  console.error(err);
  document.body.prepend(h('div', { class: 'banner error' }, `Falha ao carregar as configurações: ${err.message}`));
});
