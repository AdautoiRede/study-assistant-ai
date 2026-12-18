# Arquitetura — Study Assistant AI

## 1. Visão geral

```
┌──────────────────────── Google Chrome ────────────────────────┐
│                                                               │
│  Aba do curso (não confiável)        Painel lateral (confiável)│
│  ┌───────────────────────┐  injeta   ┌──────────────────────┐ │
│  │ extractor.js / picker │◄──────────│ sidepanel.js         │ │
│  │  (sob demanda)        │──dados───►│  ├ prompts.js        │ │
│  └───────────────────────┘           │  ├ analyzer.js       │ │
│                                      │  ├ response-parser   │ │
│  background.js (service worker)      │  ├ markdown (seguro) │ │
│   · abre o painel                    │  └ history / pricing │ │
│   · menu de contexto / atalhos ─────►│                      │ │
│     (ação via storage.session)       └──────────┬───────────┘ │
│                                                 │ fetch HTTPS │
│  chrome.storage.local: configurações, histórico,│             │
│  chaves (opcionalmente cifradas)                │             │
└─────────────────────────────────────────────────┼─────────────┘
                                                  ▼
             Gemini · Anthropic · OpenAI · OpenRouter · Ollama (localhost)
```

## 2. Decisões principais e justificativas

| Decisão | Justificativa |
|---|---|
| **Sem backend no MVP** | Todos os provedores aceitam chamadas diretas do navegador. Sem servidor, não há o que hospedar, manter ou pagar, e os dados não passam por terceiros. O backend Python só entra na Fase 4, e é opcional. |
| **JavaScript puro, sem build** | A instalação fica em "Carregar sem compactação". Não há bundler para quebrar e é fácil de manter. O tipo dos dados é documentado com JSDoc. Migrar para TypeScript continua possível depois. |
| **Extrator injetado sob demanda** (`chrome.scripting`) em vez de content script permanente | Precisa de menos permissões (`activeTab` + permissões opcionais por site), não consome recursos em segundo plano e sempre lê o DOM atual, o que faz funcionar com SPAs sem precisar de `MutationObserver`. |
| **Chamadas de IA no painel, não no service worker** | O service worker do MV3 pode ser encerrado. O painel vive enquanto o usuário espera a resposta, cancela facilmente (`AbortController`) e não precisa trocar mensagens. |
| **Interface única de provedor** (`buildRequest` / `parseResponse`) | Funções puras são testáveis sem rede. Um provedor novo é um arquivo novo; OpenAI e OpenRouter compartilham a mesma fábrica "compatível com OpenAI", que também serve para Groq, DeepSeek, LM Studio e outros. |
| **Resposta em JSON com parser tolerante** | Estruturar a resposta permite exibir cartões, guardar a alternativa no histórico e copiar texto formatado. O parser recupera respostas cercadas por texto, com vírgulas sobrando, com chaves em português ou cortadas pelo limite de tokens. Se mesmo assim falhar, o texto bruto é exibido. |
| **Extrator também roda no Node (jsdom)** | O componente mais frágil, a heurística de DOM, tem testes automatizados reais, inclusive contra a página de exemplo. |

## 3. Pipeline de extração (`content/extractor.js`)

1. **Unidades de resposta**:
   - grupos de `radio` (agrupados por `name`) e `checkbox` (agrupados pelo contêiner comum);
   - widgets ARIA (`role=radio/checkbox` dentro de `radiogroup`);
   - `select` (lista simples ou associação de colunas);
   - campos abertos (`textarea`, `contenteditable`);
   - editores de código (CodeMirror, Monaco, Ace).
2. **Rótulos**: `aria-labelledby` → `<label for>`/rótulo envolvente → `aria-label` → texto do contêiner exclusivo → texto que vem depois do input. O prefixo "a)", "(B)", "C." é removido e usado como letra.
3. **Contêiner do enunciado**: parte do ancestral comum das alternativas e sobe enquanto o pai **não contiver alternativas de outra questão** e o texto continuar razoável. Em estruturas "planas" (todas as questões no mesmo `div`), usa o texto que vem antes da primeira alternativa.
4. **Texto legível**: percorre o DOM (inclusive Shadow DOM) e ignora elementos ocultos (`checkVisibility`), `aria-hidden`, scripts e campos. Preserva blocos de código (com a linguagem), converte tabelas para `| a | b |` e sinaliza imagens e gráficos (`[Imagem: alt]`).
5. **Questões em texto corrido**: um parser de linhas reconhece "Questão N" e alternativas sequenciais (a, b, c…), inclusive com linhas de continuação.
6. **Privacidade**: ignora senhas, formulários de login, cabeçalhos e menus, e mascara dados pessoais (`redactPII`).
7. **Iframes**: a injeção é feita em todos os frames acessíveis e os resultados são combinados em `page-data.js`.

## 4. Segurança contra prompt injection

1. O conteúdo da página fica dentro de `<dados_da_pagina id="NONCE">…</dados_da_pagina id="NONCE">`, e o nonce é aleatório a cada análise.
2. Ocorrências da tag dentro do conteúdo são neutralizadas, e caracteres de largura zero e de controle bidirecional são removidos.
3. O prompt de sistema define o bloco como dados não confiáveis e proíbe seguir instruções contidas nele.
4. Uma heurística (`detectPromptInjection`) mostra um alerta ao usuário e avisa o modelo.
5. Texto oculto não é extraído, o que impede o truque de "texto branco" ou `display:none`.
6. A saída passa por um Markdown que escapa HTML e não renderiza links nem imagens, para que uma resposta manipulada não consiga exfiltrar dados.
7. O modelo não tem ferramentas nem ações: no pior caso, uma injeção bem-sucedida produz uma sugestão errada, que o usuário revisa.

## 5. Dados armazenados

| Chave (`chrome.storage`) | Área | Conteúdo |
|---|---|---|
| `saa:settings` | local | provedor, modelos, modo, tema, limites, preços personalizados, IA reserva, IA da segunda opinião |
| `saa:secrets` | local | chaves de API (texto simples ou `{iv, ct}` cifrado) |
| `saa:history` | local | até N análises (padrão 500), sem imagens; cada uma guarda a análise completa e a impressão digital da questão |
| `saa:sessionKey` | session | chave AES derivada da senha mestra (somente memória) |
| `saa:pendingAction` | session | ação vinda do menu de contexto ou do atalho |

## 5.0 Adaptadores de plataforma (`content/extractor.js → ADAPTERS`)

Cada adaptador tem três funções:
- `match(doc)`: reconhece a plataforma pelo domínio ou pela estrutura, o que também funciona em páginas salvas.
- `textRoot(doc)`: indica a área de conteúdo de onde o texto é lido.
- `extract(scope)`: devolve as questões que a heurística genérica interpretaria mal.

As áreas que o adaptador reivindica (`_claim`) são ignoradas pela heurística genérica. O resto da página segue o fluxo normal. Assim, um adaptador só precisa tratar o que é especial na plataforma.

**Plataforma A (Grupo A):**
- As Unidades de Aprendizagem ficam em blocos `.topic-container`, com o título em `.topic__title`.
- O Desafio discursivo tem o enunciado em `.discursive_exercise`. Ao lado ficam "Detalhes da avaliação" e o editor TinyMCE. Sem o adaptador, o editor ancorava a questão e o enunciado virava "Detalhes da avaliação… Enviado em".
- O menu lateral fica fora de `.page-content-wrapper`.
- Os Exercícios mostram uma questão por vez em `.question-wrapper`: o número fica no `h3` do cabeçalho, o enunciado no primeiro `.runtime_template_wrapper` e as alternativas no `radiogroup` (`.letter-text` + `.question-option`). Depois de respondida, cada alternativa mostra "Comentários da resposta" e "Você acertou!", que ficam fora do envio (`textExclude`) para a IA analisar a questão sem copiar o gabarito.
- Os Exercícios são carregados sob demanda (`v-lazy`), só quando o estudante rola até eles.

**Regras gerais adicionadas junto:**
- Quadros de editor de texto rico (`body#tinymce`, `.cke_editable`, `contenteditable`) contêm o rascunho do estudante e não são lidos.
- Imagens grandes com `alt` vazio ou genérico (por exemplo, "Descrição da imagem não disponível") marcam a questão com `needsImage`. O painel então oferece incluir o recorte da imagem.

## 5.1 Resiliência, reaproveitamento e segunda opinião

- **Repetição automática** (`providers/index.js`): os erros 408, 429, 5xx e 529, e as falhas de rede (exceto no Ollama, onde normalmente indicam o serviço desligado), são repetidos até 2 vezes com espera exponencial (1,5 s e 3 s). A espera respeita `Retry-After` e o `retryDelay` do Gemini. Se o servidor pedir mais de 30 s (cota diária esgotada), a extensão não espera e desiste na hora.
- **IA reserva** (`analyzer.js → completeWithFallback`): se o provedor principal ainda falhar, a mesma requisição vai para o provedor reserva configurado. Isso não acontece quando o usuário cancela. O painel mostra qual IA respondeu e por quê.
- **Reaproveitamento** (`history.js`): `questionFingerprint` normaliza o enunciado e as alternativas (sem acentos, pontuação nem numeração) e calcula um FNV-1a de 64 bits mais o tamanho. Uma questão única com a mesma impressão digital, analisada no mesmo modo, é respondida do histórico sem chamar a IA. A conversa é recriada para que as perguntas complementares continuem funcionando. Imagens e análises de página inteira nunca são reaproveitadas.
- **Segunda opinião** (`compare.js`): reenvia a mesma entrada a outra IA e compara as alternativas questão a questão, primeiro pelo número e depois pela posição. Questões sem alternativas aparecem como "não comparáveis". O resultado não é gravado no histórico.
- **Recorte da imagem** (`image.js`): o seletor de área informa o retângulo do elemento, o tamanho da janela e se está no frame principal. A escala é deduzida da largura da captura em relação à janela, o que já cobre o zoom e as telas de alta densidade. Em iframes, o retângulo é relativo ao frame, então a tela inteira é enviada com um aviso.

## 6. Fase 4 — Base de conhecimento (RAG)

Proposta que segue a mesma filosofia: local primeiro e sem custo fixo.

- **Ingestão**: PDF (pdf.js), DOCX (mammoth.js), PPTX (texto dos slides), TXT/MD e "salvar conteúdo da aula" (reaproveitando o extrator).
- **Fragmentação**: blocos de cerca de 800 tokens com sobreposição, guardando os metadados (curso, disciplina, arquivo, página ou slide).
- **Embeddings**: o provedor ativo (Gemini `text-embedding`, OpenAI `text-embedding-3-small` ou Ollama `nomic-embed-text`, este último offline).
- **Índice**:
  - *opção A, sem backend*: IndexedDB mais busca por similaridade de cosseno em JavaScript (suficiente para milhares de fragmentos);
  - *opção B*: backend opcional em Python/FastAPI com ChromaDB e SQLite em `localhost`, para acervos grandes.
- **Geração**: os k fragmentos mais relevantes do curso selecionado entram no prompt, num bloco próprio de "material do curso". O modelo passa a ser instruído a priorizar esse material e a citar `[arquivo, p. X]`, e o painel mostra as referências clicáveis.
- A interface `shared/providers` ganharia `embed(texts)`, e a orquestração (`analyzer.js`) ganharia uma etapa `retrieve()` antes de montar o prompt.
