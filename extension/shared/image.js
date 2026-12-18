/**
 * Cálculos de imagem (puros, testáveis): recorte da captura de tela na área
 * escolhida e redimensionamento para reduzir o custo de envio.
 */

/**
 * Converte o retângulo de um elemento (pixels CSS da janela) em um recorte da
 * captura (pixels da imagem). A escala é deduzida da largura da imagem em
 * relação à janela, o que já cobre zoom e telas de alta densidade.
 *
 * @param {{x:number,y:number,width:number,height:number}} rect
 * @param {{width:number,height:number}} viewport  innerWidth/innerHeight
 * @param {number} imgW  largura da captura
 * @param {number} imgH  altura da captura
 * @param {number} [pad=12]  margem em pixels CSS
 * @returns {{sx:number, sy:number, sw:number, sh:number}|null}  null se o recorte não fizer sentido
 */
export function computeCrop(rect, viewport, imgW, imgH, pad = 12) {
  if (!rect || !viewport || !(viewport.width > 0) || !(imgW > 0) || !(imgH > 0)) return null;
  const scaleX = imgW / viewport.width;
  const scaleY = viewport.height > 0 ? imgH / viewport.height : scaleX;
  const x0 = Math.max(0, (rect.x - pad) * scaleX);
  const y0 = Math.max(0, (rect.y - pad) * scaleY);
  const x1 = Math.min(imgW, (rect.x + rect.width + pad) * scaleX);
  const y1 = Math.min(imgH, (rect.y + rect.height + pad) * scaleY);
  const sw = Math.round(x1 - x0);
  const sh = Math.round(y1 - y0);
  if (sw < 16 || sh < 16) return null; // área fora da tela ou minúscula
  // Recorte praticamente igual à tela inteira: não vale a pena
  if (sw >= imgW * 0.95 && sh >= imgH * 0.95) return null;
  return { sx: Math.round(x0), sy: Math.round(y0), sw, sh };
}

/** Dimensões finais mantendo a proporção, com o maior lado limitado a maxEdge. */
export function fitWithin(w, h, maxEdge = 1600) {
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}
