/**
 * Histórico local das análises (chrome.storage.local).
 * Nada é enviado para servidores: consulta, pesquisa, exclusão e exportação
 * acontecem no próprio navegador.
 */
import { STORAGE_KEYS } from './settings.js';
import { QUESTION_TYPE_LABELS } from './prompts.js';

function newId() {
  return globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function fold(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** Texto normalizado para comparação: sem acentos, pontuação, numeração e espaços extras. */
function canonical(s) {
  return fold(s)
    .replace(/^\s*(?:questao|pergunta|question|exercicio)\s*\d+\s*/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * "Impressão digital" de uma questão (enunciado + alternativas), usada para
 * reaproveitar respostas já obtidas. Retorna null para enunciados curtos demais
 * (risco de confundir questões diferentes).
 */
export function questionFingerprint(q) {
  if (!q) return null;
  const statement = canonical(q.statement);
  if (statement.length < 20) return null;
  const parts = [statement, ...(q.options || []).map((o) => canonical(o.text)), ...(q.items || []).map((i) => canonical(i.prompt))];
  const text = parts.join('|');
  // FNV-1a 32 bits (duas passadas com sementes diferentes para reduzir colisões)
  const fnv = (seed) => {
    let h = seed >>> 0;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  };
  return `${fnv(2166136261)}${fnv(374761393)}-${text.length}`;
}

/** Entrada mais recente do histórico com a mesma questão, o mesmo modo e análise completa. */
export function findCachedEntry(entries, fingerprint, mode) {
  if (!fingerprint) return null;
  return entries.find((e) => e.fingerprint === fingerprint && e.mode === mode && e.analysis) || null;
}

/**
 * Converte o resultado de uma análise em entradas de histórico (uma por questão).
 * @param {{result:object, input:object, meta?:object}} p
 */
export function buildHistoryEntries({ result, input, meta = {} }) {
  const createdAt = meta.createdAt || new Date().toISOString();
  const base = {
    createdAt,
    course: String(input.course || '').trim(),
    pageTitle: input.title || '',
    host: input.host || '',
    mode: result.mode || input.mode || '',
    kind: input.kind || '',
    provider: result.provider,
    model: result.model,
  };
  const source = input.questions || [];
  const parsed = result.parsed || {};

  if (!parsed.ok) {
    const first = source[0];
    return [{
      ...base,
      id: newId(),
      question: first ? pickQuestion(first) : { number: '', type: '', statement: (input.selection || input.areaText || input.pageText || '').slice(0, 2000), options: [] },
      answer: { answer: [], answerText: '', confidence: '', justification: '', essayAnswer: '' },
      raw: String(result.raw || '').slice(0, 8000),
      usage: result.usage || null,
      costUSD: result.cost ? result.cost.usd : null,
      sharedRequest: 1,
    }];
  }

  const n = parsed.questions.length;
  return parsed.questions.map((aq, i) => {
    const byNumber = source.find((q) => q.number && String(q.number) === String(aq.number));
    const src = byNumber || source[i] || null;
    // Só grava a impressão digital quando a associação questão↔resposta é confiável
    const reliable = !!byNumber || source.length === n;
    const question = src
      ? pickQuestion(src)
      : { number: aq.number, type: aq.type, statement: aq.summary, options: [] };
    if (!question.type) question.type = aq.type;
    return {
      ...base,
      id: newId(),
      fingerprint: src && reliable ? questionFingerprint(src) : null,
      analysis: aq, // análise completa, para reaproveitar e para a segunda opinião
      question,
      answer: {
        answer: aq.answer,
        answerText: aq.answer_text,
        confidence: aq.confidence,
        justification: aq.justification,
        essayAnswer: aq.essay_answer,
        summary: aq.summary,
      },
      usage: result.usage
        ? { inputTokens: Math.round((result.usage.inputTokens || 0) / n), outputTokens: Math.round((result.usage.outputTokens || 0) / n) }
        : null,
      costUSD: result.cost ? result.cost.usd / n : null,
      sharedRequest: n,
    };
  });
}

function pickQuestion(q) {
  return {
    number: q.number || '',
    type: q.type || '',
    statement: String(q.statement || '').slice(0, 6000),
    options: (q.options || []).map((o) => `${o.key}) ${o.text}`),
  };
}

/** Filtra por texto (sem diferenciar acentos/maiúsculas) e por curso. */
export function filterHistory(entries, { query = '', course = '' } = {}) {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  return entries.filter((e) => {
    if (course && e.course !== course) return false;
    if (!terms.length) return true;
    const hay = fold([
      e.course, e.pageTitle, e.host, e.model, e.question?.statement, (e.question?.options || []).join(' '),
      (e.answer?.answer || []).join(' '), e.answer?.answerText, e.answer?.justification, e.answer?.essayAnswer, e.raw,
    ].join(' '));
    return terms.every((t) => hay.includes(t));
  });
}

export function distinctCourses(entries) {
  return [...new Set(entries.map((e) => e.course).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** Célula CSV segura: aspas escapadas e proteção contra injeção de fórmulas no Excel. */
export function csvCell(v) {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function historyToCSV(entries) {
  const header = [
    'data', 'curso', 'pagina', 'site', 'modo', 'provedor', 'modelo', 'questao', 'tipo', 'enunciado',
    'alternativas', 'resposta', 'texto_resposta', 'confianca', 'justificativa', 'resposta_discursiva',
    'tokens_entrada', 'tokens_saida', 'custo_estimado_usd',
  ];
  const rows = entries.map((e) => [
    e.createdAt, e.course, e.pageTitle, e.host, e.mode, e.provider, e.model, e.question?.number,
    QUESTION_TYPE_LABELS[e.question?.type] || e.question?.type || '', e.question?.statement,
    (e.question?.options || []).join(' | '), (e.answer?.answer || []).join(', '), e.answer?.answerText,
    e.answer?.confidence, e.answer?.justification || e.raw || '', e.answer?.essayAnswer,
    e.usage?.inputTokens ?? '', e.usage?.outputTokens ?? '',
    e.costUSD == null ? '' : e.costUSD.toFixed(6),
  ]);
  // BOM + ";" para abrir corretamente no Excel em português
  return '\uFEFF' + [header, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n');
}

function ankiHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\t/g, ' ')
    .replace(/\r?\n/g, '<br>');
}

/**
 * Flashcards no formato de importação de texto do Anki (2.1.55+):
 * frente = enunciado + alternativas; verso = resposta + justificativa; etiqueta = curso.
 */
export function historyToAnki(entries) {
  const lines = ['#separator:tab', '#html:true', '#tags column:3'];
  for (const e of entries) {
    const statement = e.question?.statement || e.answer?.summary;
    if (!statement) continue;
    const answer = [(e.answer?.answer || []).join(', '), e.answer?.answerText].filter(Boolean).join(' — ');
    const front = [ankiHtml(statement), (e.question?.options || []).map(ankiHtml).join('<br>')].filter(Boolean).join('<br><br>');
    const back = [
      answer ? `<b>Resposta:</b> ${ankiHtml(answer)}` : '',
      e.answer?.justification ? ankiHtml(e.answer.justification) : '',
      e.answer?.essayAnswer ? `<b>Resposta discursiva:</b><br>${ankiHtml(e.answer.essayAnswer)}` : '',
    ].filter(Boolean).join('<br><br>');
    if (!back) continue;
    const tag = ['study-assistant', e.course ? fold(e.course).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') : '']
      .filter(Boolean).join(' ');
    lines.push([front, back, tag].join('\t'));
  }
  return lines.join('\n');
}

export function historyToJSON(entries) {
  return JSON.stringify({ exportedAt: new Date().toISOString(), app: 'Study Assistant AI', entries }, null, 2);
}

/**
 * @param {chrome.storage.StorageArea} area
 * @param {{key?:string, limit?:number}} [opts]
 */
export function createHistoryStore(area, opts = {}) {
  const KEY = opts.key || STORAGE_KEYS.history;
  let limit = opts.limit || 500;

  async function list() {
    const r = await area.get(KEY);
    return Array.isArray(r[KEY]) ? r[KEY] : [];
  }
  async function add(entries) {
    const items = Array.isArray(entries) ? entries : [entries];
    const all = items.concat(await list()).slice(0, limit); // mais recentes primeiro
    await area.set({ [KEY]: all });
    return all;
  }
  async function remove(id) {
    const all = (await list()).filter((e) => e.id !== id);
    await area.set({ [KEY]: all });
    return all;
  }
  async function clear() {
    await area.set({ [KEY]: [] });
  }
  function setLimit(n) {
    limit = n;
  }
  return { list, add, remove, clear, setLimit };
}
