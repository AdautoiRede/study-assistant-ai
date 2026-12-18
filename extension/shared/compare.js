/**
 * Comparação entre duas análises (segunda opinião).
 * Funções puras: recebem o resultado de parseAnalysis (questões normalizadas).
 */

function normLetters(list) {
  return [...new Set((list || []).map((x) => String(x).trim().toUpperCase()).filter(Boolean))].sort();
}

function sameNumber(a, b) {
  const na = String(a?.number ?? '').trim();
  const nb = String(b?.number ?? '').trim();
  return na !== '' && na === nb;
}

/**
 * Compara questão a questão (pelo número; se não houver, pela posição).
 * agree: true/false quando as duas deram alternativas; null quando não há como comparar
 * (questões discursivas, de programação ou sem resposta).
 *
 * @returns {{items: {index:number, number:string, primary:string[], secondary:string[], agree:boolean|null}[],
 *            agreeCount:number, disagreeCount:number, unknownCount:number, allAgree:boolean}}
 */
export function compareAnalyses(primary, secondary) {
  const p = primary?.questions || [];
  const s = secondary?.questions || [];
  const used = new Set();
  const items = p.map((q, i) => {
    let j = s.findIndex((x, k) => !used.has(k) && sameNumber(q, x));
    if (j < 0 && i < s.length && !used.has(i)) j = i;
    if (j >= 0) used.add(j);
    const other = j >= 0 ? s[j] : null;
    const a = normLetters(q.answer);
    const b = normLetters(other?.answer);
    const agree = a.length && b.length ? a.join(',') === b.join(',') : null;
    return { index: i, number: q.number || String(i + 1), primary: a, secondary: b, agree };
  });
  const agreeCount = items.filter((x) => x.agree === true).length;
  const disagreeCount = items.filter((x) => x.agree === false).length;
  const unknownCount = items.length - agreeCount - disagreeCount;
  return { items, agreeCount, disagreeCount, unknownCount, allAgree: items.length > 0 && disagreeCount === 0 && agreeCount > 0 };
}

/** Frase curta para o banner de comparação. */
export function describeComparison(cmp, labels = {}) {
  const a = labels.primary || 'IA principal';
  const b = labels.secondary || 'segunda IA';
  if (!cmp.items.length) return 'Não há questões para comparar.';
  if (cmp.agreeCount === 0 && cmp.disagreeCount === 0) {
    return `Não há alternativas para comparar automaticamente. Leia as duas respostas (${a} × ${b}).`;
  }
  if (cmp.items.length === 1) {
    const it = cmp.items[0];
    return it.agree
      ? `As duas IAs concordam: ${it.primary.join(', ')}.`
      : `As IAs divergem: ${a} → ${it.primary.join(', ') || '—'}; ${b} → ${it.secondary.join(', ') || '—'}. Revise com atenção.`;
  }
  const parts = [`Concordam em ${cmp.agreeCount} de ${cmp.agreeCount + cmp.disagreeCount} questões comparáveis.`];
  const diverge = cmp.items.filter((x) => x.agree === false).map((x) => `Q${x.number}: ${x.primary.join(',') || '—'} × ${x.secondary.join(',') || '—'}`);
  if (diverge.length) parts.push(`Divergências — ${diverge.join('; ')}.`);
  return parts.join(' ');
}

/** Alguma questão da análise com confiança baixa? (dispara a segunda opinião automática) */
export function hasLowConfidence(parsed) {
  return (parsed?.questions || []).some((q) => q.confidence === 'baixa');
}
