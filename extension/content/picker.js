/**
 * Study Assistant AI — Seletor manual de área.
 *
 * Injetado sob demanda quando o usuário clica em "Selecionar área". Destaca o
 * elemento sob o cursor; ao clicar, extrai o conteúdo do elemento com o
 * extrator (globalThis.__SAA__) e envia o resultado ao painel lateral.
 *
 * Teclas: ↑ expande a seleção para o elemento pai, ↓ volta, Enter confirma,
 * Esc cancela. O clique é interceptado para que nenhuma alternativa da página
 * seja marcada por engano durante a seleção.
 */
(function () {
  'use strict';

  if (globalThis.__SAA_PICKER__) globalThis.__SAA_PICKER__.stop();

  const doc = document;
  const opts = globalThis.__SAA_PICKER_OPTS__ || {};
  let isTop = false;
  try {
    isTop = window.top === window;
  } catch (_) {
    isTop = false;
  }

  const overlay = doc.createElement('div');
  overlay.id = '__saa_overlay';
  overlay.setAttribute('data-saa-ignore', '');
  Object.assign(overlay.style, {
    position: 'fixed',
    zIndex: '2147483646',
    pointerEvents: 'none',
    border: '2px solid #6366f1',
    background: 'rgba(99, 102, 241, 0.12)',
    borderRadius: '6px',
    boxShadow: '0 0 0 4000px rgba(15, 23, 42, 0.18)',
    transition: 'all 60ms ease-out',
    display: 'none',
  });
  (doc.body || doc.documentElement).appendChild(overlay);

  let banner = null;
  if (isTop) {
    banner = doc.createElement('div');
    banner.id = '__saa_banner';
    banner.setAttribute('data-saa-ignore', '');
    banner.textContent =
      'Study Assistant AI — clique na área da questão · ↑ expandir · ↓ reduzir · Enter confirmar · Esc cancelar';
    Object.assign(banner.style, {
      position: 'fixed',
      top: '12px',
      left: '50%',
      transform: 'translateX(-50%)',
      zIndex: '2147483647',
      background: '#1e1b4b',
      color: '#fff',
      font: '13px/1.4 system-ui, -apple-system, Segoe UI, sans-serif',
      padding: '8px 14px',
      borderRadius: '999px',
      boxShadow: '0 4px 16px rgba(0,0,0,.25)',
      pointerEvents: 'none',
    });
    (doc.body || doc.documentElement).appendChild(banner);
  }

  let current = null;
  const trail = [];

  function highlight(el) {
    if (!el || !el.getBoundingClientRect) return;
    current = el;
    const r = el.getBoundingClientRect();
    Object.assign(overlay.style, {
      display: 'block',
      top: `${r.top - 2}px`,
      left: `${r.left - 2}px`,
      width: `${r.width + 4}px`,
      height: `${r.height + 4}px`,
    });
  }

  function targetFrom(event) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    const el = path.find((n) => n && n.nodeType === 1) || event.target;
    if (!el || el === overlay || el === banner) return null;
    return el;
  }

  function onMove(event) {
    const el = targetFrom(event);
    if (el && el !== current) {
      trail.length = 0;
      highlight(el);
    }
  }

  function block(event) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  }

  function confirm(el) {
    const target = el || current;
    stop();
    if (!target) return;
    let data;
    try {
      data = globalThis.__SAA__.extractFromElement(target, opts);
    } catch (err) {
      data = { error: String((err && err.message) || err) };
    }
    chrome.runtime.sendMessage({ type: 'saa:picked', data }).catch(() => {});
  }

  function onClick(event) {
    block(event);
    confirm(current || targetFrom(event));
  }

  function onKey(event) {
    if (event.key === 'Escape') {
      block(event);
      stop();
      chrome.runtime.sendMessage({ type: 'saa:pick-cancelled' }).catch(() => {});
    } else if (event.key === 'ArrowUp' && current && current.parentElement &&
               current.parentElement !== doc.documentElement) {
      block(event);
      trail.push(current);
      highlight(current.parentElement);
    } else if (event.key === 'ArrowDown' && trail.length) {
      block(event);
      highlight(trail.pop());
    } else if (event.key === 'Enter' && current) {
      block(event);
      confirm(current);
    }
  }

  const listeners = [
    ['mousemove', onMove],
    ['click', onClick],
    ['mousedown', block],
    ['mouseup', block],
    ['pointerdown', block],
    ['pointerup', block],
    ['keydown', onKey],
  ];
  listeners.forEach(([type, fn]) => window.addEventListener(type, fn, true));

  function stop() {
    listeners.forEach(([type, fn]) => window.removeEventListener(type, fn, true));
    overlay.remove();
    if (banner) banner.remove();
    delete globalThis.__SAA_PICKER__;
  }

  globalThis.__SAA_PICKER__ = { stop };
})();
