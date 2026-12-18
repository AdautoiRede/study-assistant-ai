/**
 * Study Assistant AI — Extrator de conteúdo da página.
 *
 * Este arquivo é injetado SOB DEMANDA (chrome.scripting.executeScript) somente
 * quando o usuário aciona uma análise. Ele não fica rodando em segundo plano e
 * não observa a navegação. Por ler o DOM no momento do clique, funciona com
 * aplicações SPA (React, Angular, Vue...) sem precisar de MutationObserver.
 *
 * Também é carregado pelo painel lateral (para reaproveitar parseQuestionsFromText
 * e redactPII) e pelos testes automatizados (Node + jsdom). Por isso usa uma IIFE
 * e expõe a API em globalThis.__SAA__.
 *
 * Privacidade:
 *  - nunca lê o VALOR de campos (input/textarea/select) — apenas rótulos e enunciados;
 *  - ignora campos de senha, campos ocultos, formulários de login e elementos invisíveis;
 *  - mascara e-mails, CPF/CNPJ, telefones e tokens (redactPII).
 */
(function (root) {
  'use strict';

  const VERSION = '0.1.0';

  /* ------------------------------------------------------------------ *
   * Constantes
   * ------------------------------------------------------------------ */

  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'TITLE',
    'IFRAME', 'FRAME', 'OBJECT', 'EMBED', 'CANVAS', 'VIDEO', 'AUDIO', 'MAP',
    'INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'DATALIST', 'DIALOG',
  ]);

  const BLOCK_TAGS = new Set([
    'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'CAPTION', 'DD', 'DETAILS', 'DIV',
    'DL', 'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2',
    'H3', 'H4', 'H5', 'H6', 'HEADER', 'LEGEND', 'LI', 'MAIN', 'NAV', 'OL', 'P',
    'SECTION', 'SUMMARY', 'TABLE', 'TBODY', 'TFOOT', 'THEAD', 'UL',
  ]);

  const CHOICE_SELECTOR = 'input[type="radio"], input[type="checkbox"]';
  const ARIA_CHOICE_SELECTOR =
    '[role="radio"], [role="checkbox"], [role="menuitemradio"], [role="menuitemcheckbox"]';
  const TEXT_ANSWER_SELECTOR = [
    'textarea', 'input[type="text"]', 'input[type="number"]', 'input:not([type])',
    '[contenteditable=""]', '[contenteditable="true"]', '[role="textbox"]',
  ].join(', ');
  const CODE_EDITOR_SELECTOR = '.CodeMirror, .cm-editor, .monaco-editor, .ace_editor';
  const STATEMENT_SELECTOR = [
    '.qtext', '.question-text', '.questionText', '.question_text', '.enunciado',
    '[class*="enunciado"]', '[class*="question-text"]', '[class*="questionText"]',
    '[class*="question_text"]', '[data-testid*="question-text"]', 'legend',
  ].join(', ');
  /** Textos alternativos que não descrevem nada (a IA não "vê" a imagem). */
  const USELESS_ALT =
    /^(?:imagem|image|img|foto|figura|picture|banner|sem descri[cç][aã]o|descri[cç][aã]o da imagem n[aã]o dispon[ií]vel\.?)?$/i;
  const PAGE_CHROME_SELECTOR =
    'header, nav, footer, [role="search"], [role="banner"], [role="navigation"], [role="contentinfo"]';

  /** Nomes/atributos que indicam campos pessoais ou de autenticação. */
  const SENSITIVE_NAME =
    /(pass|senha|user|usu[aá]rio|login|e-?mail|cpf|\brg\b|phone|telefone|celular|cart[aã]o|card|cvv|token|search|busca|pesquis)/i;
  const PERSONAL_AUTOCOMPLETE =
    /(name|email|tel|address|postal|country|cc-|username|password|one-time-code|bday|sex|organization|street|photo)/i;
  const PLACEHOLDER_OPTION = /^(escolh|selecion|choose|select|--|—|\.\.\.)/i;

  /** Prefixo de alternativa em rótulos: "a) ", "(B) ", "C. ", "d - ". */
  const OPTION_PREFIX = /^\s*(?:\(\s*([a-jA-J])\s*\)|([a-jA-J])\s*[).:\-–—])\s+/;
  /** Linha de alternativa em texto corrido. */
  const TEXT_OPTION_LINE = /^\s*(?:\(\s*([a-jA-J])\s*\)|([a-jA-J])\s*[).:\-–—])\s+(\S.*)$/;
  /** Início de questão: "Questão 3", "Pergunta nº 2", "3) ...", "4. ...". */
  const QUESTION_START =
    /^\s*(?:(?:quest[aã]o|pergunta|question|exerc[ií]cio)\s*(?:n[º°o]?\.?\s*)?(\d{1,3})\b|(\d{1,3})\s*[).\-–—]\s+\S)/i;
  const TRUE_FALSE_OPTION =
    /^(v|f|verdadeir[oa]|fals[oa]|true|false|certo|errado|corret[oa]|incorret[oa]|sim|n[aã]o|yes|no)$/i;
  const MULTI_ANSWER_HINT =
    /(assinale|marque|selecione|escolha)\s+(todas|as\s+alternativas\s+corretas|mais\s+de\s+uma)|select\s+all|choose\s+all|mais de uma (alternativa|resposta)/i;

  const PII_PATTERNS = [
    [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[e-mail]'],
    [/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, '[CPF]'],
    [/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g, '[CNPJ]'],
    [/(?:\+55\s?)?\(\d{2}\)\s?9?\d{4}-?\d{4}\b/g, '[telefone]'],
    [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[token]'],
    [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, '[chave]'],
    [/\bAIza[0-9A-Za-z_-]{30,}/g, '[chave]'],
    [/\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi, 'Bearer [token]'],
  ];

  /* ------------------------------------------------------------------ *
   * Utilitários
   * ------------------------------------------------------------------ */

  function clean(s) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  }

  function redactPII(text) {
    let out = String(text == null ? '' : text);
    for (const [re, rep] of PII_PATTERNS) out = out.replace(re, rep);
    return out;
  }

  /** Pai "composto": atravessa a fronteira de Shadow DOM. */
  function parentOf(n) {
    if (!n) return null;
    if (n.parentElement) return n.parentElement;
    const p = n.parentNode;
    if (p && p.nodeType === 11 && p.host) return p.host;
    return null;
  }

  function containsDeep(ancestor, node) {
    for (let n = node; n; n = parentOf(n)) if (n === ancestor) return true;
    return false;
  }

  function ancestors(el) {
    const list = [];
    for (let n = el; n; n = parentOf(n)) list.push(n);
    return list;
  }

  function commonAncestor(els) {
    if (!els.length) return null;
    let common = ancestors(els[0]);
    for (let i = 1; i < els.length; i++) {
      const set = new Set(ancestors(els[i]));
      common = common.filter((a) => set.has(a));
    }
    return common[0] || null;
  }

  function closestDeep(el, selector) {
    for (let n = el; n; n = parentOf(n)) {
      if (n.nodeType === 1 && n.matches && n.matches(selector)) return n;
    }
    return null;
  }

  function getStyle(el) {
    const view = el.ownerDocument && el.ownerDocument.defaultView;
    try {
      return view && view.getComputedStyle ? view.getComputedStyle(el) : null;
    } catch (_) {
      return null;
    }
  }

  /** Coleta raízes de Shadow DOM abertas dentro do escopo. */
  function collectShadowRoots(scope) {
    const roots = [];
    const visit = (r) => {
      const all = r.querySelectorAll ? r.querySelectorAll('*') : [];
      for (const el of all) {
        if (el.shadowRoot) {
          roots.push(el.shadowRoot);
          visit(el.shadowRoot);
        }
      }
    };
    visit(scope);
    return roots;
  }

  function queryAllDeep(scope, selector, shadowRoots) {
    const out = [];
    if (scope.matches && scope.matches(selector)) out.push(scope);
    out.push(...scope.querySelectorAll(selector));
    for (const r of shadowRoots) out.push(...r.querySelectorAll(selector));
    return out;
  }

  /** Elemento escondido para o usuário (não deve ser enviado à IA). */
  function isElementHidden(el) {
    if (el.hidden) return true;
    if (el.getAttribute('aria-hidden') === 'true') return true;
    if (el.id && el.id.indexOf('__saa') === 0) return true; // UI do seletor de área
    if (el.hasAttribute('data-saa-ignore')) return true;
    if (typeof el.checkVisibility === 'function') {
      if (el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
      const st = getStyle(el); // display: contents não gera caixa, mas é visível
      return !(st && st.display === 'contents');
    }
    const st = getStyle(el);
    if (!st) return false;
    return st.display === 'none' || st.visibility === 'hidden' ||
      st.visibility === 'collapse' || st.opacity === '0';
  }

  /** Verifica se o elemento é exibido (considera ancestrais). */
  function isDisplayed(el) {
    if (!el || el.nodeType !== 1) return true;
    if (typeof el.checkVisibility === 'function') {
      if (el.checkVisibility()) return true;
      const st = getStyle(el);
      return !!(st && st.display === 'contents');
    }
    for (let n = el; n && n.nodeType === 1; n = parentOf(n)) {
      if (n.hidden) return false;
      const st = getStyle(n);
      if (st && (st.display === 'none' || st.visibility === 'hidden')) return false;
    }
    return true;
  }

  /* ------------------------------------------------------------------ *
   * Extração de texto legível (preserva código, tabelas e quebras)
   * ------------------------------------------------------------------ */

  /** Endereço absoluto (http/https/data:image) da imagem carregada, ou '' */
  function imageUrl(el) {
    try {
      const src = String(el.currentSrc || el.src || '');
      return /^(https?:|data:image\/)/i.test(src) && src.length < 2000000 ? src : '';
    } catch (_) {
      return '';
    }
  }

  /** Imagem grande o bastante para conter conteúdo (e não um ícone). Sem layout (testes), assume que sim. */
  function isSubstantialImage(el) {
    let w = 0;
    let hgt = 0;
    try {
      const r = el.getBoundingClientRect();
      w = r.width;
      hgt = r.height;
    } catch (_) { /* sem layout */ }
    if (!w) {
      w = Number(el.getAttribute('width')) || 0;
      hgt = Number(el.getAttribute('height')) || 0;
    }
    if (!w) return true;
    return w >= 120 && hgt >= 60;
  }

  function createCtx(opts) {
    return {
      opaqueImages: 0,
      opaqueImageUrls: [],
      parts: [],
      len: 0,
      max: (opts && opts.maxChars) || 50000,
      exclude: (opts && opts.exclude) || null,
      blocks: [],
      images: [],
      hasCode: false,
      hasTable: false,
      nodes: 0,
      maxNodes: (opts && opts.maxNodes) || 80000,
      truncated: false,
    };
  }

  function push(ctx, s) {
    if (ctx.len >= ctx.max) {
      ctx.truncated = true;
      return;
    }
    ctx.parts.push(s);
    ctx.len += s.length;
  }

  /** Quebra de linha simples (sem linha em branco), usada entre itens de lista. */
  function newline(ctx) {
    let i = ctx.parts.length - 1;
    while (i >= 0 && /^ *$/.test(ctx.parts[i])) i--;
    if (i >= 0 && !ctx.parts[i].endsWith('\n')) push(ctx, '\n');
  }

  function codeLanguage(el) {
    const cls = `${el.className || ''} ${(el.firstElementChild && el.firstElementChild.className) || ''}`;
    const m = /(?:language|lang)-([\w+#-]+)/i.exec(String(cls));
    return m ? m[1].toLowerCase() : '';
  }

  function pushCodeBlock(ctx, el) {
    const code = String(el.textContent || '').replace(/\u0000/g, '').replace(/\s+$/, '');
    if (!code.trim()) return;
    ctx.blocks.push({ lang: codeLanguage(el), code });
    ctx.hasCode = true;
    push(ctx, `\n\u0000${ctx.blocks.length - 1}\u0000\n`);
  }

  function walkChildren(node, ctx) {
    for (let c = node.firstChild; c; c = c.nextSibling) {
      walk(c, ctx);
      if (ctx.len >= ctx.max) {
        ctx.truncated = true;
        return;
      }
    }
  }

  function walk(node, ctx) {
    if (ctx.len >= ctx.max) {
      ctx.truncated = true;
      return;
    }
    if (++ctx.nodes > ctx.maxNodes) {
      ctx.truncated = true;
      return;
    }
    if (ctx.exclude && ctx.exclude.has(node)) return;

    const type = node.nodeType;
    if (type === 3) {
      const v = node.nodeValue;
      if (v) {
        const t = v.replace(/\u0000/g, '').replace(/\s+/g, ' ');
        if (t) push(ctx, t);
      }
      return;
    }
    if (type === 9 || type === 11) {
      walkChildren(node, ctx);
      return;
    }
    if (type !== 1) return;

    const el = node;
    const tag = String(el.tagName).toUpperCase();

    if (tag === 'IMG') {
      if (!isElementHidden(el)) {
        let alt = clean(el.getAttribute('alt') || el.getAttribute('title') || el.getAttribute('aria-label'));
        if (USELESS_ALT.test(alt)) alt = '';
        ctx.images.push(alt);
        if (!alt && isSubstantialImage(el)) {
          ctx.opaqueImages++;
          const src = imageUrl(el);
          if (src && ctx.opaqueImageUrls.length < 6 && ctx.opaqueImageUrls.indexOf(src) < 0) ctx.opaqueImageUrls.push(src);
        }
        push(ctx, alt ? ` [Imagem: ${alt}] ` : ' [Imagem sem descrição] ');
      }
      return;
    }
    if (tag === 'SVG') {
      if (!isElementHidden(el)) {
        const titleEl = el.querySelector('title');
        const label = clean(el.getAttribute('aria-label') || (titleEl && titleEl.textContent));
        if (label || el.getAttribute('role') === 'img' || el.querySelectorAll('*').length > 10) {
          ctx.images.push(label);
          if (!label) ctx.opaqueImages++;
          push(ctx, label ? ` [Imagem/gráfico: ${label}] ` : ' [Imagem/gráfico sem descrição] ');
        }
      }
      return;
    }
    if (SKIP_TAGS.has(tag)) return;
    if (isElementHidden(el)) return;

    if (tag === 'BR') {
      push(ctx, '\n');
      return;
    }
    if (tag === 'HR') {
      push(ctx, '\n---\n');
      return;
    }
    if (tag === 'PRE') {
      pushCodeBlock(ctx, el);
      return;
    }
    if (tag === 'CODE') {
      const code = String(el.textContent || '');
      if (code.indexOf('\n') !== -1) {
        pushCodeBlock(ctx, el);
      } else if (code.trim()) {
        ctx.hasCode = true;
        push(ctx, '`' + code.replace(/\s+/g, ' ') + '`');
      }
      return;
    }
    if (tag === 'SLOT') {
      const assigned = typeof el.assignedNodes === 'function' ? el.assignedNodes({ flatten: true }) : [];
      if (assigned.length) assigned.forEach((n) => walk(n, ctx));
      else walkChildren(el, ctx);
      return;
    }
    if (tag === 'TABLE') ctx.hasTable = true;

    const compact = tag === 'LI' || tag === 'DT' || tag === 'DD';
    const block = BLOCK_TAGS.has(tag);
    if (compact) newline(ctx);
    else if (block) push(ctx, '\n');
    if (tag === 'LI') {
      const parent = el.parentElement;
      if (parent && parent.tagName === 'OL') {
        const idx = Array.prototype.indexOf.call(parent.children, el);
        const start = parseInt(parent.getAttribute('start') || '1', 10) || 1;
        push(ctx, `${start + idx}. `);
      } else {
        push(ctx, '- ');
      }
    }
    if (tag === 'TD' || tag === 'TH') push(ctx, ' | ');

    if (el.shadowRoot) walkChildren(el.shadowRoot, ctx);
    else walkChildren(el, ctx);

    if (tag === 'TR') push(ctx, ' |\n');
    if (compact) newline(ctx);
    else if (block) push(ctx, '\n');
  }

  function finishText(ctx) {
    let s = ctx.parts.join('');
    s = s
      .replace(/[\u200b-\u200d\u2060\ufeff]/g, '') // espaços de largura zero (comuns em editores de conteúdo)
      .replace(/[ \t\f\v\u00a0]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/^(?:-|\d{1,3}\.)$/gm, '') // marcadores de lista sem conteúdo (rótulos excluídos)
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => {
      const b = ctx.blocks[Number(i)];
      return b ? '```' + b.lang + '\n' + b.code + '\n```' : '';
    });
    if (s.length > ctx.max) {
      s = s.slice(0, ctx.max);
      ctx.truncated = true;
    }
    return s;
  }

  /**
   * Extrai o texto visível de um nó.
   * @returns {{text:string, hasCode:boolean, hasTable:boolean, images:string[], truncated:boolean}}
   */
  function extractText(node, opts) {
    const ctx = createCtx(opts);
    if (node) walk(node, ctx);
    const text = finishText(ctx);
    return {
      text, hasCode: ctx.hasCode, hasTable: ctx.hasTable, images: ctx.images, opaqueImages: ctx.opaqueImages,
      opaqueImageUrls: ctx.opaqueImageUrls, truncated: ctx.truncated,
    };
  }

  function textOf(node, opts) {
    return extractText(node, opts).text;
  }

  /* ------------------------------------------------------------------ *
   * Alternativas (rótulos)
   * ------------------------------------------------------------------ */

  function labelForInput(input) {
    const doc = input.ownerDocument;
    const labelledBy = input.getAttribute('aria-labelledby');
    if (labelledBy) {
      const els = labelledBy.split(/\s+/).map((id) => doc.getElementById(id)).filter(Boolean);
      const t = clean(els.map((e) => textOf(e)).join(' '));
      if (t) return { text: t, els };
    }
    if (input.labels && input.labels.length) {
      const ls = Array.from(input.labels);
      const t = clean(ls.map((l) => textOf(l)).join(' '));
      if (t) return { text: t, els: ls };
    }
    const aria = input.getAttribute('aria-label');
    if (aria && aria.trim()) return { text: aria, els: [] };

    // Pai que contém somente esta alternativa (ex.: <li><input> Texto</li>)
    let p = input.parentElement;
    for (let i = 0; p && i < 3; i++, p = p.parentElement) {
      if (p.querySelectorAll(CHOICE_SELECTOR).length > 1) break;
      const t = clean(textOf(p));
      if (t) return { text: t, els: [p] };
    }

    // Irmãos seguintes até a próxima alternativa (ex.: <input> Texto<br>)
    const parts = [];
    const els = [];
    for (let s = input.nextSibling; s; s = s.nextSibling) {
      if (s.nodeType === 1 && (s.matches(CHOICE_SELECTOR) || s.querySelector(CHOICE_SELECTOR))) break;
      if (s.nodeType === 1 && s.tagName === 'BR') {
        if (parts.length) break;
        continue;
      }
      const t = s.nodeType === 3 ? s.nodeValue : s.nodeType === 1 ? textOf(s) : '';
      if (t && t.trim()) {
        parts.push(t);
        els.push(s);
      }
    }
    return { text: clean(parts.join(' ')), els };
  }

  function finalizeOption(rawText, el, labelEls, displayEl) {
    const text = clean(rawText);
    const m = OPTION_PREFIX.exec(text);
    return {
      el,
      labelEls: labelEls || [],
      displayEl: displayEl || el,
      key: m ? (m[1] || m[2]).toUpperCase() : null,
      text: m ? text.slice(m[0].length).trim() : text,
    };
  }

  function describeOption(item) {
    const el = item.el;
    if (item.aria) {
      const doc = el.ownerDocument;
      let t = el.getAttribute('aria-label') || '';
      const lb = el.getAttribute('aria-labelledby');
      if (!t && lb) {
        t = lb.split(/\s+/).map((id) => doc.getElementById(id)).filter(Boolean).map((e) => textOf(e)).join(' ');
      }
      if (!clean(t)) t = textOf(el) || el.getAttribute('data-value') || '';
      return finalizeOption(t, el, [el], el);
    }
    const lb = labelForInput(el);
    let text = lb.text;
    if (!text) {
      const v = el.getAttribute('value');
      if (v && v !== 'on') text = v;
    }
    const displayEl = lb.els.find((e) => e.nodeType === 1) || el.parentElement || el;
    return finalizeOption(text, el, lb.els, displayEl);
  }

  function inferChoiceType(kind, options, statement) {
    if (options.length === 2 && options.every((o) => TRUE_FALSE_OPTION.test(clean(o.text).replace(/[.\s]+$/, '')))) {
      return 'true_false';
    }
    if (kind === 'checkbox') return 'multiple_answer';
    if (MULTI_ANSWER_HINT.test(statement || '')) return 'multiple_answer';
    return 'multiple_choice';
  }

  function assignKeys(options) {
    const used = new Set();
    const allHaveKeys = options.every((o) => o.key);
    return options.map((o, i) => {
      let key = allHaveKeys ? o.key : String.fromCharCode(65 + i);
      if (used.has(key)) key = String.fromCharCode(65 + i);
      used.add(key);
      return { key, text: o.text };
    });
  }

  /* ------------------------------------------------------------------ *
   * Agrupamento e contêiner de cada questão
   * ------------------------------------------------------------------ */

  const uidMap = new WeakMap();
  let uidCounter = 0;
  function uid(obj) {
    if (!obj) return '';
    if (!uidMap.has(obj)) uidMap.set(obj, ++uidCounter);
    return String(uidMap.get(obj));
  }

  /** Ancestral mais próximo (até 6 níveis) que contém mais de um elemento do mesmo tipo. */
  function clusterKey(el, selector, bound) {
    let n = parentOf(el);
    for (let i = 0; n && i < 6; i++, n = parentOf(n)) {
      if (n.nodeType !== 1 || n.tagName === 'BODY' || n.tagName === 'HTML') break;
      if (n.querySelectorAll(selector).length > 1) return n;
      if (n === bound) break;
    }
    return el;
  }

  function resolveContainer(seeds, isOther, bound, exclude) {
    let c = seeds.length > 1 ? commonAncestor(seeds) : parentOf(seeds[0]);
    if (!c || c.nodeType !== 1) c = seeds[0];
    if (isOther(c)) return { container: c, flat: true };

    const cache = new Map();
    const lenOf = (el) => {
      if (!cache.has(el)) cache.set(el, textOf(el, { exclude, maxChars: 8000 }).length);
      return cache.get(el);
    };
    for (let i = 0; i < 10; i++) {
      if (c === bound) break;
      const p = parentOf(c);
      if (!p || p.nodeType !== 1 || p.tagName === 'BODY' || p.tagName === 'HTML') break;
      if (isOther(p)) break;
      const cur = lenOf(c);
      const next = lenOf(p);
      if (next > 5000) break;
      if (cur >= 40 && next - cur > 400) break;
      c = p;
    }
    return { container: c, flat: false };
  }

  /** Texto anterior ao elemento (enunciado em estruturas "planas"). */
  function precedingText(startEl, isOther, stopAt, maxLevels) {
    const parts = [];
    let total = 0;
    let node = startEl;
    let levels = 0;
    while (node) {
      for (let s = node.previousSibling; s; s = s.previousSibling) {
        if (s.nodeType === 1 && isOther(s)) return parts.join('\n');
        let t = '';
        if (s.nodeType === 3) t = clean(s.nodeValue);
        else if (s.nodeType === 1) t = textOf(s, { maxChars: 3000 });
        if (t) {
          parts.unshift(t);
          total += t.length;
          if (total > 2500) return parts.join('\n');
        }
      }
      const p = parentOf(node);
      if (!p || p === stopAt || p.nodeType !== 1 || p.tagName === 'BODY' || levels >= maxLevels) break;
      node = p;
      levels++;
    }
    return parts.join('\n');
  }

  function topChildUnder(el, container) {
    let n = el;
    while (n && parentOf(n) && parentOf(n) !== container) n = parentOf(n);
    return n || el;
  }

  function detectNumber(text) {
    const m = QUESTION_START.exec(String(text || '').slice(0, 160));
    return m ? m[1] || m[2] : null;
  }

  function viewportInfo(el) {
    try {
      const doc = el.ownerDocument;
      const view = doc.defaultView;
      const r = el.getBoundingClientRect();
      const vh = (view && view.innerHeight) || 0;
      const visible = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
      const ratio = r.height > 0 ? visible / r.height : 0;
      const active = doc.activeElement;
      const focused = !!(active && active !== doc.body && containsDeep(el, active));
      return { inView: Math.round(ratio * 100) / 100, focused };
    } catch (_) {
      return { inView: 0, focused: false };
    }
  }

  function isCandidateTextAnswer(el) {
    if (el.tagName === 'INPUT') {
      const t = (el.getAttribute('type') || 'text').toLowerCase();
      if (t !== 'text' && t !== 'number') return false;
    }
    const ac = el.getAttribute('autocomplete') || '';
    if (ac && ac !== 'off' && PERSONAL_AUTOCOMPLETE.test(ac)) return false;
    const ident = [el.getAttribute('name'), el.id, el.getAttribute('placeholder'), el.getAttribute('aria-label')]
      .filter(Boolean).join(' ');
    if (SENSITIVE_NAME.test(ident)) return false;
    if (closestDeep(el, PAGE_CHROME_SELECTOR)) return false;
    const form = el.form || (el.closest && el.closest('form'));
    if (form && form.querySelector('input[type="password"]')) return false;
    // contenteditable aninhado: mantém apenas o mais externo
    const parent = parentOf(el);
    if (el.tagName !== 'TEXTAREA' && el.tagName !== 'INPUT' && parent &&
        closestDeep(parent, '[contenteditable=""], [contenteditable="true"]')) {
      return false;
    }
    if (!isDisplayed(el)) {
      // Editores ricos (TinyMCE/Atto) escondem o textarea original ao lado do editor visível
      const p = el.parentElement;
      if (!(el.tagName === 'TEXTAREA' && p && p.querySelector('iframe, .tox, .editor_atto, [contenteditable="true"]'))) {
        return false;
      }
    }
    return true;
  }

  /**
   * Identifica questões estruturadas (alternativas, listas suspensas,
   * campos discursivos e editores de código) dentro do escopo.
   */
  function extractQuestions(scopeNode, opts) {
    const o = opts || {};
    const scope = scopeNode && scopeNode.nodeType === 9 ? (scopeNode.body || scopeNode.documentElement) : scopeNode;
    if (!scope || !scope.querySelectorAll) return [];
    const bound = o.bound !== undefined
      ? o.bound
      : (scope.tagName === 'BODY' || scope.tagName === 'HTML' ? null : scope);
    const shadowRoots = collectShadowRoots(scope);
    const qa = (sel) => queryAllDeep(scope, sel, shadowRoots);

    /* 1) Alternativas: inputs nativos e widgets ARIA */
    const groupMap = new Map();
    const groups = [];
    const addToGroup = (key, item) => {
      let g = groupMap.get(key);
      if (!g) {
        g = { items: [] };
        groupMap.set(key, g);
        groups.push(g);
      }
      g.items.push(item);
    };
    for (const input of qa(CHOICE_SELECTOR)) {
      const kind = String(input.type).toLowerCase();
      const key = kind === 'radio' && input.name
        ? `radio:${uid(input.form)}:${input.name}`
        : clusterKey(input, CHOICE_SELECTOR, bound);
      addToGroup(key, { el: input, kind });
    }
    for (const el of qa(ARIA_CHOICE_SELECTOR)) {
      if (el.tagName === 'INPUT' || el.querySelector(CHOICE_SELECTOR)) continue;
      const kind = /checkbox/.test(el.getAttribute('role')) ? 'checkbox' : 'radio';
      const owner = closestDeep(el, '[role="radiogroup"], [role="group"], [role="listbox"]');
      addToGroup(owner || clusterKey(el, ARIA_CHOICE_SELECTOR, bound), { el, kind, aria: true });
    }

    const units = [];
    for (const g of groups) {
      const options = g.items.map(describeOption).filter((op) => op.text && isDisplayed(op.displayEl));
      if (options.length < 2) continue; // caixas isoladas (ex.: "lembrar-me", "marcar questão")
      if (closestDeep(options[0].el, PAGE_CHROME_SELECTOR) && !closestDeep(options[0].el, 'main, [role="main"]')) continue;
      const exclude = new Set();
      options.forEach((op) => op.labelEls.forEach((e) => exclude.add(e)));
      units.push({
        kind: 'choice',
        inputKind: g.items[0].kind,
        options,
        markers: options.map((op) => op.el),
        seeds: options.map((op) => op.displayEl).concat(options.map((op) => op.el)),
        exclude,
      });
    }

    /* 2) Listas suspensas (dropdown / associação de colunas) */
    const selects = qa('select').filter((s) =>
      isDisplayed(s) &&
      !SENSITIVE_NAME.test(`${s.name || ''} ${s.id || ''}`) &&
      !closestDeep(s, PAGE_CHROME_SELECTOR) &&
      !(s.form && s.form.querySelector('input[type="password"]')));
    const selectGroups = new Map();
    for (const s of selects) {
      const choices = Array.from(s.options || []).map((op) => clean(op.textContent))
        .filter((t) => t && !PLACEHOLDER_OPTION.test(t));
      if (choices.length < 2) continue;
      const key = clusterKey(s, 'select', bound);
      if (!selectGroups.has(key)) selectGroups.set(key, []);
      selectGroups.get(key).push({ el: s, choices });
    }
    for (const list of selectGroups.values()) {
      const items = list.map(({ el, choices }) => {
        let prompt = '';
        if (el.labels && el.labels.length) prompt = textOf(el.labels[0]);
        if (!prompt) prompt = el.getAttribute('aria-label') || '';
        if (!prompt) {
          const row = el.closest('tr') || el.parentElement;
          prompt = row ? textOf(row, { maxChars: 400 }) : '';
        }
        return { prompt: clean(prompt.replace(/\|/g, ' ')), choices };
      });
      const exclude = new Set(list.map((x) => x.el));
      list.forEach((x) => { if (x.el.labels) Array.from(x.el.labels).forEach((l) => exclude.add(l)); });
      units.push({
        kind: 'select',
        items,
        markers: list.map((x) => x.el),
        seeds: list.map((x) => x.el),
        exclude,
      });
    }

    /* 3) Respostas abertas e editores de código */
    const editors = qa(CODE_EDITOR_SELECTOR).filter((e) => !closestDeep(parentOf(e), CODE_EDITOR_SELECTOR));
    let textAnswers = qa(TEXT_ANSWER_SELECTOR)
      .filter((el, i, arr) => arr.indexOf(el) === i)
      .filter((el) => !editors.some((ed) => containsDeep(ed, el)))
      .filter(isCandidateTextAnswer);
    // remove o textarea escondido quando há um editor visível ao lado
    textAnswers = textAnswers.filter((el) =>
      !(el.tagName === 'TEXTAREA' && !isDisplayed(el) &&
        textAnswers.some((other) => other !== el && el.parentElement && containsDeep(el.parentElement, other))));
    for (const el of textAnswers) {
      units.push({ kind: 'text', markers: [el], seeds: [el], exclude: new Set([el]) });
    }
    for (const ed of editors) {
      units.push({ kind: 'code', markers: [ed], seeds: [ed], exclude: new Set() });
    }

    // Partes já tratadas por um adaptador de plataforma
    if (o.skipWithin && o.skipWithin.length) {
      for (let i = units.length - 1; i >= 0; i--) {
        if (units[i].markers.every((m) => o.skipWithin.some((root) => containsDeep(root, m)))) units.splice(i, 1);
      }
    }

    if (!units.length) return [];

    /* 4) Contêiner e enunciado de cada unidade */
    const allMarkers = [];
    units.forEach((u) => u.markers.forEach((m) => allMarkers.push(m)));
    const results = [];
    const choiceContainers = [];

    for (const u of units) {
      const own = new Set(u.markers);
      const isOther = (node) => allMarkers.some((m) => !own.has(m) && containsDeep(node, m));

      // campo aberto dentro de uma questão de alternativas (ex.: "Outro: ___")
      if ((u.kind === 'text') && choiceContainers.some((c) => containsDeep(c, u.markers[0]))) continue;

      const { container, flat } = resolveContainer(u.seeds, isOther, bound, u.exclude);
      let statement = '';
      let info = { hasCode: false, hasTable: false, images: [] };
      let headerText = '';

      if (!flat) {
        const all = extractText(container, { exclude: u.exclude, maxChars: 8000 });
        headerText = all.text;
        info = all;
        let stEl = null;
        const candidates = container.querySelectorAll(STATEMENT_SELECTOR);
        for (const cand of candidates) {
          if (!u.markers.some((m) => containsDeep(cand, m)) && !isOther(cand) && clean(cand.textContent).length > 5) {
            stEl = cand;
            break;
          }
        }
        statement = all.text;
        if (stEl) {
          // O bloco "enunciado" só substitui o texto completo do contêiner quando este
          // tem muito ruído; caso contrário, código, tabelas e imagens fora dele se perderiam.
          const stText = textOf(stEl, { exclude: u.exclude, maxChars: 8000 });
          if (all.text.length - stText.length > 1500) statement = stText;
        }
      }

      if (clean(statement).length < 15) {
        const start = flat ? topChildUnder(u.seeds[0], container) : container;
        const pre = precedingText(start, isOther, flat ? parentOf(container) : null, flat ? 0 : 3);
        statement = [pre, statement].filter(Boolean).join('\n').trim();
        if (!headerText) headerText = statement;
      }
      statement = statement.slice(0, 8000);
      if (!clean(statement) && u.kind !== 'choice' && u.kind !== 'select') continue;

      const anchor = flat ? u.seeds[0] : container;
      const vp = viewportInfo(anchor);
      const q = {
        number: detectNumber(headerText) || detectNumber(statement),
        statement,
        options: [],
        items: [],
        hasCode: !!info.hasCode,
        hasTable: !!info.hasTable,
        hasImages: !!(info.images && info.images.length),
        imageAlts: (info.images || []).filter(Boolean).slice(0, 10),
        needsImage: (info.opaqueImages || 0) > 0,
        imageUrls: (info.opaqueImageUrls || []).slice(),
        inView: vp.inView,
        focused: vp.focused,
        _anchor: anchor,
      };

      if (u.kind === 'choice') {
        q.options = assignKeys(u.options);
        q.type = inferChoiceType(u.inputKind, u.options, statement);
        q.source = 'form';
        if (!flat) choiceContainers.push(container);
      } else if (u.kind === 'select') {
        q.items = u.items;
        q.type = u.items.length > 1 ? 'matching' : 'dropdown';
        q.source = 'form';
      } else if (u.kind === 'code') {
        q.type = 'programming';
        q.hasCode = true;
        q.source = 'editor';
      } else {
        q.type = q.hasCode ? 'programming' : 'essay';
        q.source = 'form';
      }
      results.push(q);
    }

    /* 5) Ordem do documento e identificadores */
    results.sort((a, b) => {
      if (a._anchor === b._anchor) return 0;
      try {
        return a._anchor.compareDocumentPosition(b._anchor) & 4 ? -1 : 1;
      } catch (_) {
        return 0;
      }
    });
    return results.map((q, i) => {
      delete q._anchor;
      q.id = `q${i + 1}`;
      if (!q.number) q.number = String(i + 1);
      return q;
    });
  }

  /* ------------------------------------------------------------------ *
   * Questões em texto corrido ("a) ... b) ...")
   * ------------------------------------------------------------------ */

  function makeTextQuestion(statement, options) {
    const isTF = options.length === 2 && options.every((o) => TRUE_FALSE_OPTION.test(clean(o.text).replace(/[.\s]+$/, '')));
    return {
      number: detectNumber(statement),
      type: isTF ? 'true_false' : (MULTI_ANSWER_HINT.test(statement) ? 'multiple_answer' : 'multiple_choice'),
      statement,
      options,
      items: [],
      hasCode: /```/.test(statement),
      hasTable: /\|.*\|/.test(statement),
      hasImages: /\[Imagem/.test(statement),
      imageAlts: [],
      needsImage: /\[Imagem(?:\/gráfico)? sem descrição\]/.test(statement),
      inView: 0,
      focused: false,
      source: 'text',
    };
  }

  function parseQuestionsFromText(text) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let stmt = [];
    let opts = [];
    let gap = false;

    const finalize = () => {
      if (opts.length >= 2) {
        let start = 0;
        for (let i = stmt.length - 1; i >= 0; i--) {
          if (QUESTION_START.test(stmt[i])) {
            start = i;
            break;
          }
        }
        let s = stmt.slice(start);
        if (start === 0) {
          const nonEmpty = s.filter((l) => l.trim());
          if (nonEmpty.length > 12) s = nonEmpty.slice(-12);
        }
        const statement = s.join('\n').replace(/\n{3,}/g, '\n\n').trim();
        out.push(makeTextQuestion(statement, opts));
      }
      stmt = [];
      opts = [];
      gap = false;
    };

    for (const raw of lines) {
      const line = raw.replace(/\s+$/, '');
      const m = TEXT_OPTION_LINE.exec(line);
      if (m) {
        const letter = (m[1] || m[2]).toUpperCase();
        const expected = opts.length
          ? String.fromCharCode(opts[opts.length - 1].key.charCodeAt(0) + 1)
          : 'A';
        if (letter === expected) {
          opts.push({ key: letter, text: m[3].trim() });
          gap = false;
          continue;
        }
        if (letter === 'A' && opts.length) {
          finalize();
          opts.push({ key: 'A', text: m[3].trim() });
          continue;
        }
      }
      if (!line.trim()) {
        if (opts.length) gap = true;
        else if (stmt.length) stmt.push('');
        continue;
      }
      if (opts.length) {
        if (gap || QUESTION_START.test(line)) {
          finalize();
          stmt.push(line);
        } else {
          opts[opts.length - 1].text += ' ' + line.trim();
        }
        continue;
      }
      stmt.push(line);
      if (stmt.length > 60) stmt = stmt.slice(-60);
    }
    finalize();
    return out.map((q, i) => Object.assign(q, { id: `t${i + 1}`, number: q.number || String(i + 1) }));
  }

  /* ------------------------------------------------------------------ *
   * API pública
   * ------------------------------------------------------------------ */

  function hostOf(doc) {
    try {
      return (doc.location && doc.location.hostname) || '';
    } catch (_) {
      return '';
    }
  }

  function isTopFrame(doc) {
    try {
      const v = doc.defaultView;
      return !!v && v === v.top;
    } catch (_) {
      return false;
    }
  }

  function getSelectionText(doc) {
    try {
      const sel = doc.getSelection ? doc.getSelection() : null;
      return sel ? String(sel).slice(0, 20000) : '';
    } catch (_) {
      return '';
    }
  }

  function pickMainRoot(doc, adapter) {
    const fromAdapter = adapter && adapter.textRoot ? adapter.textRoot(doc) : null;
    if (fromAdapter && clean(fromAdapter.textContent).length > 200) return fromAdapter;
    const main = doc.querySelector('main, [role="main"]');
    if (main && clean(main.textContent).length > 200) return main;
    return doc.body || doc.documentElement;
  }

  /**
   * Quadro de editor de texto rico (TinyMCE, CKEditor…): contém o rascunho do
   * próprio estudante, não a questão. Não é lido.
   */
  function isEditorDocument(doc) {
    const b = doc && doc.body;
    if (!b) return false;
    return b.id === 'tinymce' || /\b(mce-content-body|cke_editable)\b/.test(b.className || '') ||
      b.getAttribute('contenteditable') === 'true' || b.getAttribute('contenteditable') === '';
  }

  /* ------------------------------------------------------------------ *
   * Adaptadores de plataformas específicas
   * ------------------------------------------------------------------ */

  /**
   * Cada adaptador reconhece uma plataforma e extrai as questões que a heurística
   * genérica interpretaria mal. As partes que ele "reivindica" (claim) são
   * ignoradas pela heurística genérica; o restante da página segue o fluxo normal.
   */
  const ADAPTERS = [
    {
      id: 'grupoa',
      name: 'Plataforma A (Grupo A)',
      match(doc) {
        return /(^|\.)grupoa\.education$/i.test(hostOf(doc)) ||
          !!doc.querySelector('.maisa-container .runtime_template_wrapper, .discursive_exercise');
      },
      /** Área de conteúdo, sem o menu lateral das Unidades de Aprendizagem. */
      textRoot(doc) {
        return doc.querySelector('.page-content-wrapper');
      },
      /**
       * Fora do texto enviado: comentários de correção e selos "Você acertou!"
       * (aparecem depois de responder) e o editor de resposta.
       */
      textExclude(root) {
        return Array.from(root.querySelectorAll('.quiz-feedback__wrapper, .option__feedback, .option__status, .tox, .answer-pattern-container'));
      },
      /**
       * Desafio (questão discursiva): o enunciado fica em .discursive_exercise e o
       * editor de resposta (TinyMCE) fica ao lado, com "Detalhes da avaliação".
       */
      extract(scope) {
        const list = [];
        if (scope.matches && scope.matches('.discursive_exercise')) list.push(scope);
        else if (scope.closest && scope.closest('.discursive_exercise')) list.push(scope.closest('.discursive_exercise'));
        else list.push(...Array.from(scope.querySelectorAll('.discursive_exercise')));
        const out = [];
        for (const ex of list) {
          if (!isDisplayed(ex)) continue;
          const t = extractText(ex, { maxChars: 8000 });
          if (clean(t.text).length < 15) continue;
          const topic = ex.closest('.topic-container');
          const titleEl = topic && topic.querySelector('.topic__title');
          const title = clean(titleEl ? titleEl.textContent : '') || 'Desafio';
          const vp = viewportInfo(topic || ex);
          out.push({
            number: title,
            type: 'essay',
            statement: t.text,
            options: [],
            items: [],
            hasCode: t.hasCode,
            hasTable: t.hasTable,
            hasImages: t.images.length > 0,
            imageAlts: t.images.filter(Boolean).slice(0, 10),
            needsImage: t.opaqueImages > 0,
            imageUrls: t.opaqueImageUrls.slice(),
            inView: vp.inView,
            focused: vp.focused,
            source: 'adapter:grupoa',
            _claim: topic || ex,
          });
        }
        return out.concat(this.extractExercises(scope));
      },
      /**
       * Exercícios (múltipla escolha): uma questão por vez em .question-wrapper,
       * número no cabeçalho, enunciado no primeiro bloco de conteúdo e alternativas
       * no radiogroup (letra + .question-option). Comentários de correção são ignorados.
       */
      extractExercises(scope) {
        let wrappers = Array.from(scope.querySelectorAll('.question-wrapper'));
        if (!wrappers.length && scope.closest && scope.closest('.question-wrapper')) wrappers = [scope.closest('.question-wrapper')];
        const out = [];
        for (const w of wrappers) {
          if (!isDisplayed(w)) continue;
          const group = w.querySelector('[role="radiogroup"], [role="group"]');
          const stmtEl = Array.from(w.querySelectorAll('.runtime_template_wrapper'))
            .find((el) => !(group && containsDeep(group, el)));
          if (!stmtEl) continue;
          const exclude = new Set(this.textExclude(w));
          const st = extractText(stmtEl, { maxChars: 8000, exclude });
          const optionEls = group ? Array.from(group.querySelectorAll('.option-wrapper, [id^="option-"]'))
            .filter((el, i, arr) => !arr.some((other) => other !== el && containsDeep(other, el))) : [];
          let opaque = st.opaqueImages;
          const urls = st.opaqueImageUrls.slice();
          const alts = st.images.filter(Boolean);
          const options = optionEls.map((el, i) => {
            const letterEl = el.querySelector('.letter-text');
            const bodyEl = el.querySelector('.question-option') || el.querySelector('.wrapper-html-renderer') || el;
            const t = extractText(bodyEl, { maxChars: 2000, exclude });
            opaque += t.opaqueImages;
            t.opaqueImageUrls.forEach((u) => { if (urls.indexOf(u) < 0) urls.push(u); });
            const letter = clean(letterEl ? letterEl.textContent : '').toUpperCase();
            return { key: /^[A-J]$/.test(letter) ? letter : String.fromCharCode(65 + i), text: t.text.replace(/\n+/g, ' ').trim() };
          }).filter((o) => o.text);
          if (!clean(st.text) && !options.length) continue;
          const head = w.querySelector('.question-header__question-number, .question-header h3');
          const numMatch = /(\d+)/.exec(clean(head ? head.textContent : ''));
          const kind = w.querySelector('input[type="checkbox"]') ? 'checkbox' : 'radio';
          const vp = viewportInfo(w);
          out.push({
            number: numMatch ? numMatch[1] : '',
            type: options.length ? inferChoiceType(kind, options, st.text) : 'essay',
            statement: st.text,
            options,
            items: [],
            hasCode: st.hasCode,
            hasTable: st.hasTable,
            hasImages: st.images.length > 0,
            imageAlts: alts.slice(0, 10),
            needsImage: opaque > 0,
            imageUrls: urls.slice(0, 6),
            inView: vp.inView,
            focused: vp.focused,
            source: 'adapter:grupoa',
            _claim: w,
          });
        }
        return out;
      },
    },
  ];

  function findAdapter(doc) {
    for (const a of ADAPTERS) {
      try {
        if (a.match(doc)) return a;
      } catch (_) { /* adaptador com defeito não deve quebrar a extração */ }
    }
    return null;
  }

  /** Questões do adaptador + questões genéricas fora das áreas reivindicadas. */
  function collectQuestions(scope, doc, o) {
    const adapter = findAdapter(doc);
    let adapted = [];
    if (adapter) {
      try {
        adapted = adapter.extract(scope);
      } catch (_) {
        adapted = [];
      }
    }
    const generic = extractQuestions(scope, Object.assign({}, o, { skipWithin: adapted.map((q) => q._claim) }));
    const questions = adapted.concat(generic).map((q, i) => {
      delete q._claim;
      q.id = `q${i + 1}`;
      return q;
    });
    return { adapter, questions };
  }

  function redactQuestion(q) {
    q.statement = redactPII(q.statement);
    q.options = (q.options || []).map((op) => Object.assign({}, op, { text: redactPII(op.text) }));
    q.items = (q.items || []).map((it) => ({ prompt: redactPII(it.prompt), choices: it.choices.map(redactPII) }));
    return q;
  }

  function normalizeForCompare(s) {
    return clean(s).toLowerCase();
  }

  /** Acrescenta questões em texto corrido que não foram capturadas como formulário. */
  function mergeTextQuestions(structured, textQs) {
    const known = new Set();
    structured.forEach((q) => (q.options || []).forEach((op) => known.add(normalizeForCompare(op.text))));
    const extra = textQs.filter((tq) => !tq.options.some((op) => known.has(normalizeForCompare(op.text))));
    const merged = structured.concat(extra);
    return merged.map((q, i) => Object.assign(q, { id: `q${i + 1}` }));
  }

  /**
   * Extrai os dados de análise de um documento (uma aba ou um iframe).
   * @param {Document} doc
   * @param {{maxChars?:number, redact?:boolean}} [opts]
   */
  function extractPage(doc, opts) {
    const o = Object.assign({ maxChars: 15000, redact: true }, opts || {});
    if (isEditorDocument(doc)) {
      return {
        version: VERSION, title: '', host: hostOf(doc), isTop: isTopFrame(doc), questions: [], pageText: '',
        truncated: false, hasCode: false, hasTable: false, imageCount: 0, selection: '', editorFrame: true,
      };
    }
    const { adapter, questions: structured } = collectQuestions(doc.body || doc.documentElement, doc, o);
    const textRoot = pickMainRoot(doc, adapter);
    const textExclude = adapter && adapter.textExclude ? new Set(adapter.textExclude(textRoot)) : null;
    const page = extractText(textRoot, { maxChars: o.maxChars, exclude: textExclude });
    const textQs = parseQuestionsFromText(page.text);
    const questions = mergeTextQuestions(structured, textQs);
    const out = {
      version: VERSION,
      title: clean(doc.title || ''),
      host: hostOf(doc),
      platform: adapter ? adapter.name : '',
      isTop: isTopFrame(doc),
      questions,
      pageText: page.text,
      truncated: page.truncated,
      hasCode: page.hasCode,
      hasTable: page.hasTable,
      imageCount: page.images.length,
      selection: getSelectionText(doc),
    };
    if (o.redact) {
      out.title = redactPII(out.title);
      out.pageText = redactPII(out.pageText);
      out.selection = redactPII(out.selection);
      out.questions = out.questions.map(redactQuestion);
    }
    return out;
  }

  /**
   * Extrai os dados de um elemento escolhido manualmente (seletor de área).
   */
  function extractFromElement(el, opts) {
    const o = Object.assign({ maxChars: 15000, redact: true }, opts || {});
    const doc = el.ownerDocument;
    const t = extractText(el, { maxChars: o.maxChars });
    let { questions } = collectQuestions(el, doc, Object.assign({}, o, { bound: el }));
    if (!questions.length) questions = parseQuestionsFromText(t.text);
    let rect = null;
    try {
      const r = el.getBoundingClientRect();
      rect = { x: r.left, y: r.top, width: r.width, height: r.height };
    } catch (_) { /* sem layout */ }
    const out = {
      version: VERSION,
      title: clean(doc.title || ''),
      host: hostOf(doc),
      questions,
      text: t.text,
      hasCode: t.hasCode,
      hasTable: t.hasTable,
      imageCount: t.images.length,
      rect,
      dpr: (doc.defaultView && doc.defaultView.devicePixelRatio) || 1,
      // tamanho da janela e se é o frame principal: necessários para recortar a captura de tela
      viewport: doc.defaultView ? { width: doc.defaultView.innerWidth, height: doc.defaultView.innerHeight } : null,
      isTop: (function () {
        try { return !!doc.defaultView && doc.defaultView.top === doc.defaultView; } catch (_) { return false; }
      })(),
      tag: String(el.tagName || '').toLowerCase(),
    };
    if (o.redact) {
      out.title = redactPII(out.title);
      out.text = redactPII(out.text);
      out.questions = out.questions.map(redactQuestion);
    }
    return out;
  }

  const api = {
    version: VERSION,
    extractPage,
    extractFromElement,
    extractQuestions,
    extractText,
    textOf,
    parseQuestionsFromText,
    redactPII,
    getSelectionText,
  };

  root.__SAA__ = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
