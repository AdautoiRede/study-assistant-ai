/**
 * Funções puras para combinar e escolher os dados extraídos das abas.
 */

/**
 * Combina os resultados de executeScript de vários frames (página + iframes).
 * @param {{frameId:number, result:any}[]} results
 * @param {number} [maxChars]
 */
export function mergeFrameResults(results, maxChars = 15000) {
  const frames = (results || [])
    .filter((r) => r && r.result && !r.result.error)
    .sort((a, b) => (a.frameId || 0) - (b.frameId || 0));
  const errors = (results || []).filter((r) => r && r.result && r.result.error).map((r) => r.result.error);
  if (!frames.length) {
    return {
      title: '', host: '', questions: [], pageText: '', selection: '', hasCode: false, hasTable: false,
      imageCount: 0, truncated: false, frameCount: 0, errors,
    };
  }
  const main = (frames.find((f) => f.frameId === 0) || frames[0]).result;
  const useful = frames.filter((f) => f.result.questions?.length || (f.result.pageText || '').trim());

  const questions = [];
  useful.forEach((f) => (f.result.questions || []).forEach((q) => questions.push(q)));
  questions.forEach((q, i) => { q.id = `q${i + 1}`; });

  let pageText = useful.map((f) => (f.result.pageText || '').trim()).filter(Boolean).join('\n\n---\n\n');
  let truncated = useful.some((f) => f.result.truncated);
  if (pageText.length > maxChars) {
    pageText = pageText.slice(0, maxChars);
    truncated = true;
  }

  return {
    title: main.title || '',
    host: main.host || '',
    questions,
    pageText,
    selection: frames.map((f) => f.result.selection || '').sort((a, b) => b.length - a.length)[0] || '',
    hasCode: useful.some((f) => f.result.hasCode),
    hasTable: useful.some((f) => f.result.hasTable),
    imageCount: useful.reduce((n, f) => n + (f.result.imageCount || 0), 0),
    truncated,
    frameCount: useful.length,
    errors,
  };
}

/** Escolhe a questão "atual": a que tem foco, senão a mais visível na tela. */
export function pickDefaultQuestion(questions) {
  if (!questions || !questions.length) return -1;
  const focused = questions.findIndex((q) => q.focused);
  if (focused !== -1) return focused;
  let best = 0;
  questions.forEach((q, i) => {
    if ((q.inView || 0) > (questions[best].inView || 0)) best = i;
  });
  return best;
}

export function summarizeQuestion(q, max = 140) {
  const s = String(q.statement || '').replace(/```[\s\S]*?```/g, ' [código] ').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s || '(sem enunciado)';
}
