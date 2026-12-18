# Study Assistant AI

Extensão para o Google Chrome (Manifest V3) que lê a questão aberta numa plataforma de curso online, envia-a para um modelo de IA da sua escolha e mostra no **painel lateral** a resposta sugerida, a justificativa e uma explicação dos conceitos. Você não precisa copiar e colar nada.

> **Uso responsável.** A extensão nunca marca alternativas, nunca preenche campos e nunca envia atividades: quem revisa e decide é você. Algumas instituições proíbem o uso de IA em provas e atividades avaliativas; consulte as regras do seu curso e da plataforma antes de usar.

---

## Sumário

1. [Funcionalidades](#1-funcionalidades)
2. [Instalação no Chrome (modo desenvolvedor)](#2-instalação-no-chrome-modo-desenvolvedor)
3. [Configuração de um provedor de IA](#3-configuração-de-um-provedor-de-ia)
4. [Como usar](#4-como-usar)
5. [Testando com a página de exemplo](#5-testando-com-a-página-de-exemplo)
6. [Custos estimados](#6-custos-estimados)
7. [Privacidade e segurança](#7-privacidade-e-segurança)
8. [Arquitetura e estrutura de arquivos](#8-arquitetura-e-estrutura-de-arquivos)
9. [Testes automatizados](#9-testes-automatizados)
10. [Solução de problemas](#10-solução-de-problemas)
11. [Roteiro (próximas fases)](#11-roteiro-próximas-fases)

---

## 1. Funcionalidades

| Recurso | Situação |
|---|---|
| Painel lateral (Side Panel API) com tema claro/escuro | ✅ |
| **Analisar questão**: detecta a questão da página, ou mostra uma lista quando há várias | ✅ |
| **Analisar página**: todas as questões e o texto visível | ✅ |
| **Texto selecionado**: analisa o trecho que você selecionou | ✅ |
| **Selecionar área**: você clica no bloco da questão (↑/↓ ajustam a seleção) | ✅ |
| **Analisar imagem**: você clica na figura/gráfico e só essa parte da tela é enviada (ou a tela inteira) a um modelo multimodal | ✅ |
| Tipos: múltipla escolha, múltiplas corretas, V/F, discursiva, programação, associação (listas suspensas) | ✅ |
| Código-fonte (com indentação), tabelas, imagens sinalizadas, Shadow DOM, iframes e SPAs | ✅ |
| Modos **Rápida**, **Detalhada** e **Aprendizado** | ✅ |
| Perguntas complementares (chat sobre a análise) | ✅ |
| Provedores: **Gemini, Claude, OpenAI, OpenRouter e Ollama (local)** | ✅ |
| Histórico local com pesquisa, filtro por curso, exclusão e exportação (JSON/CSV) | ✅ |
| **Flashcards para o Anki** a partir do histórico (frente = questão, verso = resposta + justificativa) | ✅ |
| **Reaproveitar respostas**: a mesma questão no mesmo modo é respondida do histórico, na hora e sem custo | ✅ |
| **Segunda opinião**: envia a questão a outra IA e diz se as duas concordam (automática quando a confiança é baixa, se ativado) | ✅ |
| **Repetição automática** em erros temporários (429, 503…) e **IA reserva** se a principal falhar | ✅ |
| **Plataforma A (Grupo A / etepead)**: reconhece os Desafios discursivos e os Exercícios de múltipla escolha; ignora o editor de resposta, o menu lateral e os comentários de correção | ✅ |
| Aviso de **imagem sem descrição**: baixa a imagem da própria questão e a envia junto (ou captura da tela) antes de gastar uma chamada | ✅ |
| Estimativa de tokens e custo por análise | ✅ |
| Senha mestra opcional para as chaves (AES-GCM) | ✅ |
| Proteção contra *prompt injection* e mascaramento de dados pessoais | ✅ |
| Base de conhecimento / RAG com seus materiais | 🔜 Fase 4 |

---

## 2. Instalação no Chrome (modo desenvolvedor)

O projeto não tem etapa de compilação: a pasta `extension/` já é a extensão pronta.

1. Abra o Chrome e acesse **`chrome://extensions`**.
2. Ative o **Modo do desenvolvedor** (chave no canto superior direito).
3. Clique em **Carregar sem compactação**.
4. Selecione a pasta **`study-assistant-ai\extension`** (a pasta que contém `manifest.json`).
5. A página de Configurações abre automaticamente. Fixe o ícone 🎓 na barra: clique no ícone de quebra-cabeça e depois no alfinete ao lado de "Study Assistant AI".

Atalhos de teclado (podem ser alterados em `chrome://extensions/shortcuts`):

| Atalho | Ação |
|---|---|
| `Alt+Shift+S` | Abre o painel lateral |
| `Alt+Shift+Q` | Abre o painel e analisa a questão da aba atual |

**Para atualizar** depois de alterar o código, clique em ⟳ no cartão da extensão em `chrome://extensions`.

---

## 3. Configuração de um provedor de IA

Basta configurar **um** provedor. Abra ⚙ **Configurações**, cole a chave no cartão do provedor, clique em **Salvar chave** e depois em **Testar conexão**.

| Provedor | Indicado para | Como obter acesso |
|---|---|---|
| **Google Gemini** (padrão) | Começar **sem custo** (plano gratuito com limites diários) | Crie uma chave em <https://aistudio.google.com/app/apikey> |
| **Anthropic Claude** | Melhor raciocínio pelo menor custo pago (Haiku 5.5) | <https://console.anthropic.com/settings/keys> (créditos pré-pagos) |
| **OpenAI** | Alternativa paga (GPT-5.4 mini/nano) | <https://platform.openai.com/api-keys> |
| **OpenRouter** | Uma chave para centenas de modelos, inclusive gratuitos (`:free`) | <https://openrouter.ai/settings/keys> |
| **Ollama** | Uso **offline, gratuito e privado** (roda no seu PC) | Veja abaixo |

**Modelos:** o botão **↻ / Buscar modelos** lista os modelos que a sua chave tem disponíveis. Use-o se o modelo padrão tiver sido descontinuado; os nomes de modelos mudam com frequência.

### Ollama (modelos locais no Windows)

1. Instale: <https://ollama.com/download>.
2. No terminal: `ollama pull gemma3:4b`. É multimodal (aceita imagens) e precisa de cerca de 4 GB de RAM. Com uma GPU melhor, use `gemma3:12b` ou `qwen3:8b`.
3. Na extensão, selecione **Ollama (local)**. A URL padrão é `http://localhost:11434`.
4. Se aparecer **erro 403**, libere a origem da extensão: em *Configurações do Windows → Variáveis de ambiente*, crie `OLLAMA_ORIGINS` com o valor `chrome-extension://*` e reinicie o Ollama.

> A qualidade dos modelos locais pequenos é inferior à dos modelos na nuvem, especialmente em cálculos e programação.

---

## 4. Como usar

1. Abra a atividade no navegador e clique no ícone da extensão (ou use `Alt+Shift+S`).
2. Escolha o **modo**: ⚡ Rápida · 🔍 Detalhada · 🎓 Aprendizado.
3. Opcional: informe o **curso/disciplina**. Isso dá contexto à IA e organiza o histórico.
4. Clique em **🎯 Analisar questão**. Se houver várias questões na página, escolha uma ou **Analisar todas**. A questão que está visível na tela já aparece destacada.
5. Leia a resposta sugerida, a **confiança** (alta/média/baixa), a justificativa e as incertezas. Use **📋 Copiar resposta** se precisar.
6. Ficou com dúvida? Pergunte no campo **Perguntas complementares**.

**Quando a detecção automática falhar:**
- selecione o enunciado e as alternativas com o mouse e use **✂️ Texto selecionado** (ou clique com o botão direito → *Study Assistant AI → Analisar texto selecionado*);
- use **🖱️ Selecionar área** e clique no bloco da questão;
- se a questão for uma imagem, um gráfico ou uma fórmula renderizada, use **🖼️ Analisar imagem**.

### Permissão de acesso aos sites

Por padrão a extensão **não tem acesso permanente a nenhum site**. Ela lê uma aba somente quando você a aciona:
- pelo atalho `Alt+Shift+Q` ou pelo menu do botão direito → *Study Assistant AI*. Isso concede acesso **temporário** àquela aba (permissão `activeTab`);
- ou depois que você autoriza o domínio da sua plataforma em **Configurações → 6. Acesso aos sites** (ex.: `ava.minhafaculdade.edu.br`).

Se um botão do painel informar falta de permissão, ele oferece **Permitir neste site** / **Permitir em todos os sites**. Essas permissões podem ser revogadas a qualquer momento. A captura de imagem precisa do acesso temporário (atalho/menu) ou da opção "todos os sites".

---

## 5. Testando com a página de exemplo

O arquivo [`examples/questoes-exemplo.html`](examples/questoes-exemplo.html) reúne todos os formatos: múltipla escolha, múltiplas corretas, V/F, código Python, tabela, gráfico em SVG (que só pode ser lido pela imagem), widget ARIA no estilo Google Forms, associação com listas suspensas, discursiva, texto corrido, questão carregada dinamicamente (SPA) e uma **tentativa de prompt injection**. Ela também contém um formulário de login com senha e um CPF, para você conferir que esses dados não são enviados.

A forma recomendada de abrir a página é por um servidor local (exige [Node.js](https://nodejs.org) 20+):

```powershell
cd study-assistant-ai
npm run example
# abra http://localhost:8080 no Chrome
```

Como alternativa, abra o arquivo diretamente (`file:///...`). Nesse caso, em `chrome://extensions` → **Detalhes** da extensão, ative **Permitir acesso aos URLs de arquivo**.

---

## 6. Custos estimados

Preços em **US$ por 1 milhão de tokens**, levantados em **dezembro de 2026** (fontes no fim desta seção). Os preços mudam: confira os valores oficiais e, se necessário, ajuste-os em *Configurações → 7. Preços personalizados*. O painel mostra os tokens e o custo estimado de cada análise.

| Modelo | Entrada | Saída |
|---|---:|---:|
| Claude Haiku 5.5 | 0,10 | 0,50 (×5 acima de 100 mil tokens de entrada por chamada) |
| Claude Sonnet 5.5 | 2,00 | 10,00 |
| GPT-5.4 mini | 0,75 | 4,50 |
| GPT-5.4 nano | 0,20 | 1,25 |
| Gemini Flash / Flash-Lite | **grátis** no plano gratuito (com limites) | — |
| Ollama (local) | **grátis** | — |

**Consumo típico medido nos prompts da extensão:** cerca de 1.800 tokens de entrada por questão (instruções de cerca de 900 mais a questão). A saída fica em torno de 350 tokens no modo rápido, 1.200 no detalhado e 2.000 no aprendizado. Uma captura de tela acrescenta cerca de 1.500 a 2.000 tokens de entrada.

| Custo por **1.000 questões** | Rápida | Detalhada | Aprendizado |
|---|---:|---:|---:|
| Claude Haiku 5.5 | US$ 0,36 | US$ 0,78 | US$ 1,18 |
| GPT-5.4 nano | US$ 0,80 | US$ 1,86 | US$ 2,86 |
| GPT-5.4 mini | US$ 2,93 | US$ 6,75 | US$ 10,35 |
| Claude Sonnet 5.5 | US$ 7,10 | US$ 15,60 | US$ 23,60 |
| Gemini (plano gratuito) / Ollama | US$ 0 | US$ 0 | US$ 0 |

**Exemplo:** 300 questões por mês no modo detalhado com Claude Haiku 5.5 custam **cerca de US$ 0,25 por mês**. Modelos com "raciocínio" (GPT-5.x, Gemini) podem gastar tokens extras de saída, que também são cobrados.

**Recomendação:** comece pelo **Gemini gratuito**. Se precisar de mais qualidade ou de limites maiores, use o **Claude Haiku 5.5**. Para privacidade total, use o **Ollama**.

Fontes consultadas: [preços da Anthropic](https://platform.claude.com/docs/en/about-claude/pricing), [lançamento do Haiku 5.5](https://www.vktr.com/ai-platforms/anthropic-cuts-smallmodel-pricing-90-with-claude-haiku-55/), [preços do Sonnet 5.5](https://www.newsbytesapp.com/news/science/anthropic-launches-claude-sonnet-55-keeps-210-per-million-pricing/tldr), [preços da OpenAI](https://developers.openai.com/api/docs/pricing), [modelo GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini), [preços do Gemini](https://ai.google.dev/gemini-api/docs/pricing), [modelos do Gemini](https://ai.google.dev/gemini-api/docs/models).

---

## 7. Privacidade e segurança

- **Sem servidor intermediário.** O navegador conversa diretamente com a API do provedor escolhido. Nenhum dado passa por servidores do projeto.
- **Chaves de API** ficam no `chrome.storage.local`, que é inacessível a páginas web, e são enviadas somente ao respectivo provedor. Com a **senha mestra** ativada, elas são cifradas com AES-GCM 256 (chave derivada por PBKDF2-SHA256 com 310 mil iterações). A chave de sessão fica só na memória e é apagada quando o navegador fecha.
- **Captura mínima.** O extrator só é injetado quando você pede uma análise. Ele nunca lê o valor de campos, ignora senhas, campos ocultos, formulários de login, cabeçalhos e menus, ignora elementos invisíveis e envia apenas o domínio da página, sem a URL completa (que pode conter tokens).
- **Mascaramento** de e-mail, CPF, CNPJ, telefone e tokens/chaves antes do envio. Pode ser desligado nas Configurações.
- **Prompt injection.** O conteúdo da página vai para a IA dentro de um bloco delimitado por um identificador aleatório, que a página não consegue "fechar". Caracteres invisíveis são removidos, o modelo é instruído a nunca seguir ordens contidas nesse bloco e trechos suspeitos geram um alerta 🛡️ no painel. A resposta é exibida com um renderizador Markdown que escapa todo HTML e não cria links nem imagens, o que impede o vazamento de dados por URLs.
- **Permissões mínimas:** `sidePanel`, `storage`, `activeTab`, `scripting` e `contextMenus`, mais o acesso às APIs de IA. O acesso a sites é opcional e revogável.
- **Atenção:** no **plano gratuito do Gemini** o Google pode usar o conteúdo enviado para melhorar seus produtos. Para material sensível, prefira um plano pago ou o Ollama.

---

## 8. Arquitetura e estrutura de arquivos

Detalhes e justificativas das decisões estão em [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md).

```
study-assistant-ai/
├── extension/                      ← pasta carregada no Chrome
│   ├── manifest.json               Manifest V3 (permissões mínimas)
│   ├── background.js               service worker: painel, menu de contexto, atalhos
│   ├── content/
│   │   ├── extractor.js            extrai questões/texto do DOM (injetado sob demanda)
│   │   └── picker.js               seletor manual de área
│   ├── sidepanel/                  interface principal (HTML/CSS/JS)
│   ├── options/                    página de configurações
│   ├── shared/
│   │   ├── providers/              Anthropic, OpenAI, OpenRouter, Gemini, Ollama
│   │   ├── prompts.js              prompts por modo + defesas contra injection
│   │   ├── analyzer.js             orquestra prompt → provedor → resposta → custo
│   │   ├── response-parser.js      interpreta o JSON do modelo (tolerante a falhas)
│   │   ├── markdown.js             renderizador Markdown seguro
│   │   ├── history.js              histórico, pesquisa, exportação, Anki e reaproveitamento
│   │   ├── compare.js              comparação da segunda opinião
│   │   ├── image.js                recorte e redimensionamento da captura
│   │   ├── pricing.js              tabela de preços e estimativa de custo
│   │   ├── settings.js / secrets.js / crypto.js
│   │   ├── page-data.js / format.js / dom.js
│   │   └── ui.css                  tema claro/escuro
│   └── icons/
├── examples/questoes-exemplo.html  página para validar a extensão
├── tests/                          testes unitários (node:test + jsdom) e e2e/smoke.mjs (Chrome real)
├── scripts/                        ícones, servidor de exemplo, verificação e empacotamento
└── docs/ARQUITETURA.md
```

**Dependências:** nenhuma em tempo de execução (JavaScript puro + APIs do Chrome). Para desenvolvimento: Node.js 20+, `jsdom` (testes unitários) e `puppeteer` (teste no navegador).

---

## 9. Testes e scripts

```powershell
cd study-assistant-ai
npm install          # jsdom e puppeteer (apenas para desenvolvimento)
npm test             # 149 testes unitários (~3 s)
npm run check        # sintaxe, imports e arquivos citados no manifest/HTML
npm run test:e2e     # 44 verificações num Chrome real, com IAs simuladas
npm run package      # gera dist/study-assistant-ai-<versão>.zip
```

Os **testes unitários** cobrem: o extrator (incluindo a página de exemplo, marcação no estilo Moodle, Shadow DOM, estruturas "planas", texto corrido e mascaramento de dados pessoais), os prompts e a defesa contra injection, o parser de respostas (JSON cortado, chaves em português, etc.), os cinco provedores (formato das requisições, erros HTTP, repetição automática, `Retry-After`, tempo limite, cancelamento), a IA reserva, a segunda opinião, o recorte de imagem, o reaproveitamento do histórico, os flashcards do Anki, o Markdown seguro (XSS), o histórico/CSV, os preços, as configurações, as chaves cifradas e o fluxo completo de análise com `fetch` simulado.

O **teste no navegador** (`npm run test:e2e`) carrega a extensão num Chrome de testes, simula o Ollama e a API da OpenAI num servidor local e percorre: configurações, análise, reaproveitamento do histórico, pergunta complementar, segunda opinião, repetição + IA reserva, histórico, a página de exemplo (11 + 1 questões), a seleção de área e a seleção para imagem. Se o Chrome de testes não estiver instalado: `npx puppeteer browsers install chrome`.

---

## 10. Solução de problemas

| Sintoma | Solução |
|---|---|
| "A extensão ainda não tem permissão para ler esta página" | Use `Alt+Shift+Q` ou o menu do botão direito, ou autorize o site nas Configurações |
| Não funciona em `chrome://` ou na Chrome Web Store | O Chrome bloqueia extensões nessas páginas |
| Arquivo local (`file://`) não é lido | Ative "Permitir acesso aos URLs de arquivo" nos detalhes da extensão, ou use `npm run example` |
| Nenhuma questão detectada | Use **Texto selecionado** ou **Selecionar área** |
| Plataforma A: a seção Exercícios não aparece | A plataforma só carrega cada seção quando você rola até ela: role até os Exercícios e analise de novo |
| "Imagem sem descrição" | Clique em **Incluir a imagem**: a extensão baixa a imagem da própria questão (na primeira vez o Chrome pede permissão para o servidor de imagens) e a envia junto com o enunciado. Se não conseguir, pede que você clique na imagem para capturá-la da tela |
| "O Chrome não deixou a extensão tirar print desta aba" | Autorizar o site não basta para captura de tela. Use o atalho **Alt+Shift+Q** (ou o menu do botão direito) nessa aba e tente de novo, ou clique em **Permitir capturas de tela** |
| Questão dentro de um iframe de outro domínio | Autorize o domínio do iframe ou use **Selecionar área** dentro dele |
| Erro 404 / modelo não encontrado | Clique em **↻ Buscar modelos** e escolha um modelo disponível |
| Erro 429 | Limite do plano (comum no Gemini gratuito). A extensão já repete sozinha quando a espera é curta; configure uma **IA reserva** em Configurações → Geração para trocar automaticamente |
| Resposta antiga aparecendo | É o reaproveitamento do histórico: clique em **Analisar novamente** ou desative a opção em Configurações → Geração |
| "Resposta cortada pelo limite de tokens" | Aumente "Máx. tokens de saída" ou analise menos questões por vez |
| Ollama: erro 403 | Defina `OLLAMA_ORIGINS=chrome-extension://*` e reinicie o Ollama |
| "O modelo não retornou o formato estruturado" | Comum em modelos locais pequenos: a resposta é exibida como texto. Tente um modelo maior |

---

## 11. Roteiro (próximas fases)

- **Fase 2 (evolução):** detecção específica para Moodle, Canvas, Blackboard e Google Forms; respostas em streaming.
- **Fase 3 (multimodalidade):** envio das imagens da própria questão (além da captura recortada, já disponível); OCR local opcional.
- **Fase 4 (base de conhecimento / RAG):** importação de PDFs, apostilas e slides, com embeddings guardados localmente no navegador (IndexedDB, sem backend) ou num backend opcional em Python/FastAPI com ChromaDB. As respostas passariam a citar o material do curso e a organizar tudo por curso e disciplina. Veja o plano em [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md#6-fase-4--base-de-conhecimento-rag).
