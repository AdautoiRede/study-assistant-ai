/**
 * Interpretação robusta da resposta JSON dos modelos.
 *
 * Modelos (principalmente os pequenos/locais) nem sempre devolvem JSON perfeito:
 * podem envolver em ```json, adicionar texto antes/depois, usar chaves em
 * português, deixar vírgulas sobrando ou ser cortados pelo limite de tokens.
 * Este módulo tenta recuperar o máximo possível; se não conseguir, a interface
 * exibe a resposta bruta.
 */

const KEY_ALIASES = {
  numero: 'number', 'número': 'number', questao: 'number', 'questão': 'number',
  tipo: 'type',
  resumo: 'summary', enunciado: 'summary',
  resposta: 'answer', resposta_sugerida: 'answer', alternativa: 'answer', alternativa_sugerida: 'answer', answers: 'answer',
  texto_resposta: 'answer_text', texto_da_resposta: 'answer_text',
  confianca: 'confidence', 'confiança': 'confidence',
  justificativa: 'justification',
  analise_alternativas: 'options_analysis', 'análise_alternativas': 'options_analysis', alternativas: 'options_analysis',
  conceitos: 'concepts',
  incertezas: 'uncertainties', ambiguidades: 'uncertainties',
  resposta_discursiva: 'essay_answer',
  explicacao_didatica: 'lesson', 'explicação_didática': 'lesson',
  questoes: 'questions', 'questões': 'questions',
  avisos: 'warnings', alertas: 'warnings',
  opcao: 'option', 'opção': 'option', veredito: 'verdict', explicacao: 'explanation', 'explicação': 'explanation',
};

const TYPES = new Set(['multiple_choice', 'multiple_answer', 'true_false', 'essay', 'programming', 'matching', 'dropdown', 'other']);

/** Extrai o trecho que parece JSON de um texto. */
export function extractJSONText(text) {
  let t = String(text == null ? '' : text).trim();
  const fence = /```(?:json)?\s*([\s\S]*?)(?:```|$)/i.exec(t);
  if (fence && fence[1].trim().startsWith('{')) t = fence[1].trim();
  if (t.startsWith('{') || t.startsWith('[')) return t;
  const start = t.indexOf('{');
  if (start === -1) return null;
  const end = t.lastIndexOf('}');
  return end > start ? t.slice(start, end + 1) : t.slice(start);
}

/** Fecha strings, objetos e listas abertos (resposta cortada por limite de tokens). */
export function closeTruncatedJSON(s) {
  const stack = [];
  let inString = false;
  let escape = false;
  for (const ch of s) {
    if (inString) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') stack.push(ch);
    else if (ch === '}' || ch === ']') stack.pop();
  }
  let out = s;
  if (inString) out += '"';
  out = out.replace(/[,:]\s*$/, '');
  out = out.replace(/,\s*"[^"]*"\s*$/, ''); // chave sem valor
  while (stack.length) out += stack.pop() === '{' ? '}' : ']';
  return out;
}

function removeTrailingCommas(s) {
  return s.replace(/,(\s*[}\]])/g, '$1');
}

function tryParse(s) {
  const attempts = [s, removeTrailingCommas(s), closeTruncatedJSON(removeTrailingCommas(s))];
  for (const a of attempts) {
    try {
      return { value: JSON.parse(a), repaired: a !== s };
    } catch (_) { /* próxima tentativa */ }
  }
  return null;
}

function normalizeKeys(value) {
  if (Array.isArray(value)) return value.map(normalizeKeys);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const key = String(k).trim().toLowerCase().replace(/\s+/g, '_');
      out[KEY_ALIASES[key] || key] = normalizeKeys(v);
    }
    return out;
  }
  return value;
}

function str(v) {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map(str).filter(Boolean).join('\n');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v).trim();
}

function toStringArray(v) {
  if (v == null || v === '') return [];
  if (Array.isArray(v)) return v.map(str).filter(Boolean);
  if (typeof v === 'string') return v.split(/[;\n]|,(?![^(]*\))/).map((s) => s.trim()).filter(Boolean);
  return [str(v)].filter(Boolean);
}

export function normalizeAnswer(v) {
  if (v == null || v === '') return [];
  if (Array.isArray(v)) return v.map(str).filter(Boolean);
  const s = str(v);
  const m = /^(?:(?:alternativas?|letras?|op[çc][õo]es|options?)\s*:?\s*)?([A-J](?:\s*(?:,|;|\/|\be\b|\band\b)\s*[A-J])*)\.?$/i.exec(s);
  if (m) return m[1].split(/\s*(?:,|;|\/|\be\b|\band\b)\s*/i).map((x) => x.trim().toUpperCase()).filter(Boolean);
  return [s];
}

export function normalizeConfidence(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'number') {
    const n = v > 1 ? v / 100 : v;
    return n >= 0.75 ? 'alta' : n >= 0.45 ? 'media' : 'baixa';
  }
  const s = String(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  if (/^\d+(\.\d+)?%?$/.test(s)) return normalizeConfidence(parseFloat(s));
  if (/alta|high|elevada/.test(s)) return 'alta';
  if (/media|medium|moderada/.test(s)) return 'media';
  if (/baixa|low/.test(s)) return 'baixa';
  return '';
}

function normalizeType(v) {
  const s = String(v || '').toLowerCase().trim().replace(/[\s-]+/g, '_');
  if (TYPES.has(s)) return s;
  if (/multipla_escolha|multiple/.test(s)) return 'multiple_choice';
  if (/verdadeiro|true/.test(s)) return 'true_false';
  if (/discurs|essay|aberta/.test(s)) return 'essay';
  if (/program|codigo|código|code/.test(s)) return 'programming';
  if (/associa|match/.test(s)) return 'matching';
  return s ? 'other' : '';
}

function normalizeOptionsAnalysis(v) {
  if (!Array.isArray(v)) {
    if (v && typeof v === 'object') {
      return Object.entries(v).map(([option, explanation]) => ({ option, verdict: '', explanation: str(explanation) }));
    }
    return [];
  }
  return v.map((item) => {
    if (typeof item === 'string') {
      const m = /^\s*\(?([A-J])\)?\s*[).:\-–]\s*(.*)$/i.exec(item);
      return m ? { option: m[1].toUpperCase(), verdict: '', explanation: m[2] } : { option: '', verdict: '', explanation: item };
    }
    return {
      option: str(item.option ?? item.letter ?? item.key),
      verdict: str(item.verdict ?? item.status ?? (item.correct === true ? 'correta' : item.correct === false ? 'incorreta' : '')),
      explanation: str(item.explanation ?? item.analysis ?? item.reason),
    };
  }).filter((x) => x.option || x.explanation);
}

export function normalizeQuestion(q, index = 0) {
  const o = q && typeof q === 'object' ? q : {};
  return {
    number: str(o.number) || String(index + 1),
    type: normalizeType(o.type),
    summary: str(o.summary),
    answer: normalizeAnswer(o.answer),
    answer_text: str(o.answer_text),
    confidence: normalizeConfidence(o.confidence),
    justification: str(o.justification ?? o.explanation),
    options_analysis: normalizeOptionsAnalysis(o.options_analysis),
    concepts: toStringArray(o.concepts),
    uncertainties: str(o.uncertainties),
    essay_answer: str(o.essay_answer),
    lesson: str(o.lesson),
  };
}

/**
 * @returns {{ok:boolean, questions:object[], warnings:string[], repaired?:boolean, error?:string}}
 */
export function parseAnalysis(text) {
  const js = extractJSONText(text);
  if (!js) return { ok: false, questions: [], warnings: [], error: 'A resposta não contém JSON.' };
  const parsed = tryParse(js);
  if (!parsed) return { ok: false, questions: [], warnings: [], error: 'JSON inválido na resposta.' };
  const data = normalizeKeys(parsed.value);

  let list = [];
  if (Array.isArray(data)) list = data;
  else if (data && Array.isArray(data.questions)) list = data.questions;
  else if (data && (data.answer !== undefined || data.justification !== undefined)) list = [data];

  const questions = list.filter((q) => q && typeof q === 'object').map(normalizeQuestion)
    .filter((q) => q.answer.length || q.justification || q.essay_answer || q.lesson || q.summary);
  if (!questions.length) {
    return { ok: false, questions: [], warnings: [], error: 'O JSON não contém questões analisadas.' };
  }
  return {
    ok: true,
    questions,
    warnings: toStringArray(Array.isArray(data) ? [] : data.warnings),
    repaired: parsed.repaired,
  };
}
