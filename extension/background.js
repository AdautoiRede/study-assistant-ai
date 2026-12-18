/**
 * Study Assistant AI — Service worker (Manifest V3).
 *
 * Responsabilidades (propositalmente mínimas):
 *  - abrir o painel lateral ao clicar no ícone;
 *  - criar o menu de contexto e o atalho de teclado;
 *  - repassar ao painel a ação escolhida (via chrome.storage.session).
 *
 * As chamadas às APIs de IA são feitas pelo painel lateral, não aqui: assim o
 * worker não precisa ficar ativo durante análises longas.
 *
 * O clique no menu de contexto e o atalho de teclado concedem a permissão
 * temporária "activeTab" para a aba atual — por isso a extensão não precisa de
 * acesso permanente a todos os sites.
 */

const PENDING_KEY = 'saa:pendingAction';

const MENU_ITEMS = [
  { id: 'saa-question', title: 'Analisar questão desta página', contexts: ['page', 'frame'], action: 'question' },
  { id: 'saa-selection', title: 'Analisar texto selecionado', contexts: ['selection'], action: 'selection' },
  { id: 'saa-area', title: 'Selecionar área para analisar', contexts: ['page', 'frame', 'image'], action: 'area' },
  { id: 'saa-image', title: 'Analisar imagem da tela', contexts: ['page', 'frame', 'image'], action: 'image' },
  { id: 'saa-page', title: 'Analisar página inteira', contexts: ['page', 'frame'], action: 'page' },
];

async function setupPanelBehavior() {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (err) {
    console.warn('[Study Assistant AI] setPanelBehavior falhou:', err);
  }
}

async function restrictStorageAccess() {
  // Garante que content scripts não leiam o armazenamento da extensão
  for (const area of [chrome.storage.local, chrome.storage.session]) {
    try {
      await area.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
    } catch (_) { /* nem todas as áreas/versões suportam */ }
  }
}

function createMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'saa-root',
      title: 'Study Assistant AI',
      contexts: ['page', 'frame', 'selection', 'image'],
    });
    for (const item of MENU_ITEMS) {
      chrome.contextMenus.create({ id: item.id, parentId: 'saa-root', title: item.title, contexts: item.contexts });
    }
  });
}

function queueAction(action, tab, extra = {}) {
  return chrome.storage.session.set({
    [PENDING_KEY]: {
      action,
      tabId: tab?.id ?? null,
      windowId: tab?.windowId ?? null,
      ts: Date.now(),
      nonce: Math.random().toString(36).slice(2),
      ...extra,
    },
  });
}

function openPanel(tab) {
  // sidePanel.open precisa ser chamado de forma síncrona dentro do gesto do usuário
  if (tab && tab.windowId != null) {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch((err) => {
      console.warn('[Study Assistant AI] Não foi possível abrir o painel:', err);
    });
  }
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await setupPanelBehavior();
  await restrictStorageAccess();
  createMenus();
  if (reason === 'install') chrome.runtime.openOptionsPage();
});

chrome.runtime.onStartup.addListener(async () => {
  await setupPanelBehavior();
  await restrictStorageAccess();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const item = MENU_ITEMS.find((m) => m.id === info.menuItemId);
  if (!item || !tab) return;
  openPanel(tab);
  queueAction(item.action, tab, { selectionText: info.selectionText || '' });
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== 'analyze-question' || !tab) return;
  openPanel(tab);
  queueAction('question', tab);
});
