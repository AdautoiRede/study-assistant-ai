/**
 * Formatação de respostas para a área de transferência (texto simples).
 */
import { QUESTION_TYPE_LABELS } from './prompts.js';

const CONFIDENCE_LABELS = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };

export function confidenceLabel(c) {
  return CONFIDENCE_LABELS[c] || '';
}

/** @param {ReturnType<import('./response-parser.js').normalizeQuestion>} q */
export function formatQuestionForClipboard(q) {
  const lines = [];
  const type = QUESTION_TYPE_LABELS[q.type] ? ` (${QUESTION_TYPE_LABELS[q.type]})` : '';
  lines.push(`${questionLabel(q.number)}${type}`);
  if (q.answer?.length || q.answer_text) {
    lines.push(`Resposta sugerida: ${[q.answer.join(', '), q.answer_text].filter(Boolean).join(' — ')}`);
  }
  if (q.confidence) lines.push(`Confiança: ${confidenceLabel(q.confidence)}`);
  if (q.justification) lines.push('', 'Justificativa:', q.justification);
  if (q.options_analysis?.length) {
    lines.push('', 'Análise das alternativas:');
    q.options_analysis.forEach((o) => {
      lines.push(`- ${o.option}${o.verdict ? ` (${o.verdict})` : ''}: ${o.explanation}`);
    });
  }
  if (q.concepts?.length) lines.push('', `Conceitos: ${q.concepts.join('; ')}`);
  if (q.uncertainties) lines.push('', `Incertezas: ${q.uncertainties}`);
  if (q.essay_answer) lines.push('', 'Resposta discursiva sugerida:', q.essay_answer);
  if (q.lesson) lines.push('', 'Explicação didática:', q.lesson);
  return lines.join('\n').trim();
}

export function formatAnalysisForClipboard(questions) {
  return questions.map(formatQuestionForClipboard).join('\n\n----------------------------------------\n\n');
}

/** "Questão 3" para números; o próprio rótulo para seções nomeadas (ex.: "Desafio"). */
export function questionLabel(number) {
  const n = String(number ?? '').trim();
  if (!n) return 'Questão';
  return /^\d+[a-z]?$/i.test(n) ? `Questão ${n}` : n;
}
