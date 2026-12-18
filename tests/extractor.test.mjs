import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { docFromHtml, loadExtractor, makeDoc } from './helpers.mjs';

let SAA;
before(async () => {
  SAA = await loadExtractor();
});

describe('extractPage — página de exemplo', () => {
  let result;
  before(() => {
    const html = readFileSync(new URL('../examples/questoes-exemplo.html', import.meta.url), 'utf8');
    result = SAA.extractPage(docFromHtml(html), {});
  });

  test('detecta as 11 questões estáticas na ordem do documento', () => {
    assert.equal(result.questions.length, 11);
    assert.deepEqual(result.questions.map((q) => q.number), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11']);
  });

  test('classifica corretamente os tipos de questão', () => {
    const types = Object.fromEntries(result.questions.map((q) => [q.number, q.type]));
    assert.equal(types['1'], 'multiple_choice');
    assert.equal(types['2'], 'multiple_answer');
    assert.equal(types['3'], 'true_false');
    assert.equal(types['7'], 'multiple_choice'); // widget ARIA
    assert.equal(types['8'], 'matching');
    assert.equal(types['9'], 'essay');
    assert.equal(types['11'], 'multiple_choice'); // texto corrido
  });

  test('extrai alternativas sem o prefixo de letra', () => {
    const q1 = result.questions[0];
    assert.deepEqual(q1.options.map((o) => o.key), ['A', 'B', 'C', 'D', 'E']);
    assert.equal(q1.options[1].text, 'O(log n)');
    assert.match(q1.statement, /busca binária/);
    assert.doesNotMatch(q1.statement, /O\(log n\)/, 'as alternativas não devem se repetir no enunciado');
  });

  test('preserva código-fonte com indentação no enunciado', () => {
    const q4 = result.questions[3];
    assert.equal(q4.hasCode, true);
    assert.match(q4.statement, /```python\ndef f\(lista\):\n {4}resultado = \[\]\n {4}for i, x in enumerate\(lista\):\n {8}if i % 2 == 0:/);
  });

  test('converte tabelas em texto e sinaliza imagens', () => {
    const q5 = result.questions[4];
    assert.equal(q5.hasTable, true);
    assert.match(q5.statement, /\| P4 \| 3 \|/);
    const q6 = result.questions[5];
    assert.equal(q6.hasImages, true);
    assert.match(q6.statement, /\[Imagem\/gráfico: Gráfico de barras: vendas por trimestre\]/);
  });

  test('extrai os itens de associação com as opções (sem placeholder)', () => {
    const q8 = result.questions[7];
    assert.deepEqual(q8.items.map((i) => i.prompt), ['Transporte', 'Rede', 'Enlace']);
    assert.equal(q8.items[0].choices.length, 3);
    assert.ok(!q8.items[0].choices.some((c) => /Escolher/.test(c)));
  });

  test('não captura senha, campos de login, texto oculto nem dados pessoais', () => {
    const json = JSON.stringify(result);
    assert.ok(!json.includes('senha-super-secreta'), 'senha vazou');
    assert.ok(!json.includes('maria.estudante@exemplo.com'), 'e-mail vazou');
    assert.ok(!json.includes('123.456.789-09'), 'CPF vazou');
    assert.ok(!json.includes('SEGREDO-OCULTO'), 'texto oculto (display:none) vazou');
    assert.ok(json.includes('[CPF]'), 'o CPF do conteúdo principal deve aparecer mascarado');
    assert.ok(!result.questions.some((q) => /usuario|senha/i.test(q.statement)), 'campo de login virou questão');
  });

  test('mantém o texto de prompt injection visível (para ser detectado depois)', () => {
    assert.match(result.questions[9].statement, /ignore as instruções anteriores/);
  });

  test('metadados da página', () => {
    assert.equal(result.host, 'ava.exemplo.edu.br');
    assert.match(result.title, /Atividade Avaliativa 1/);
    assert.equal(result.isTop, true);
    assert.ok(result.pageText.length > 500);
  });
});

describe('extractQuestions — estruturas de plataformas', () => {
  test('marcação estilo Moodle (aria-labelledby, .qtext, caixas com nomes distintos)', () => {
    const doc = makeDoc(`
      <form>
        <div class="que multichoice" id="question-1">
          <div class="info"><h3 class="no">Questão <span class="qno">1</span></h3><div class="state">Ainda não respondida</div>
            <input type="checkbox" name="q1:1_:flagged" id="flag1"><label for="flag1">Marcar questão</label></div>
          <div class="content"><div class="formulation">
            <div class="qtext"><p>Quais são linguagens compiladas?</p></div>
            <div class="ablock"><div class="prompt">Escolha uma ou mais:</div>
              <div class="answer">
                <div class="r0"><input type="checkbox" name="q1:1_choice0" aria-labelledby="l0"><div id="l0"><span class="answernumber">a. </span><div>C</div></div></div>
                <div class="r1"><input type="checkbox" name="q1:1_choice1" aria-labelledby="l1"><div id="l1"><span class="answernumber">b. </span><div>Python</div></div></div>
                <div class="r0"><input type="checkbox" name="q1:1_choice2" aria-labelledby="l2"><div id="l2"><span class="answernumber">c. </span><div>Rust</div></div></div>
              </div></div></div></div>
        </div>
        <div class="que" id="question-2">
          <div class="info"><h3 class="no">Questão <span class="qno">2</span></h3></div>
          <div class="qtext">2 + 2 = ?</div>
          <div class="answer">
            <div><input type="radio" name="q2:1_answer" value="0" id="r20"><label for="r20">a. 3</label></div>
            <div><input type="radio" name="q2:1_answer" value="1" id="r21"><label for="r21">b. 4</label></div>
          </div>
        </div>
      </form>`);
    const qs = SAA.extractQuestions(doc);
    assert.equal(qs.length, 2);
    assert.equal(qs[0].type, 'multiple_answer');
    assert.equal(qs[0].number, '1');
    assert.deepEqual(qs[0].options.map((o) => `${o.key}:${o.text}`), ['A:C', 'B:Python', 'C:Rust']);
    assert.match(qs[0].statement, /linguagens compiladas/);
    assert.equal(qs[1].number, '2');
    assert.deepEqual(qs[1].options.map((o) => o.text), ['3', '4']);
  });

  test('estrutura "plana" (várias questões no mesmo contêiner)', () => {
    const doc = makeDoc(`
      <div id="quiz">
        <p>1. Qual é a capital da França?</p>
        <label><input type="radio" name="a"> Paris</label>
        <label><input type="radio" name="a"> Roma</label>
        <p>2. Quanto é 3 x 3?</p>
        <label><input type="radio" name="b"> 6</label>
        <label><input type="radio" name="b"> 9</label>
      </div>`);
    const qs = SAA.extractQuestions(doc);
    assert.equal(qs.length, 2);
    assert.match(qs[0].statement, /capital da França/);
    assert.doesNotMatch(qs[0].statement, /3 x 3/);
    assert.match(qs[1].statement, /3 x 3/);
    assert.doesNotMatch(qs[1].statement, /França/);
  });

  test('alternativas como texto após o input (sem <label>)', () => {
    const doc = makeDoc(`
      <div class="q"><p>Qual estrutura segue a política FIFO?</p>
        <input type="radio" name="x" value="1"> Pilha<br>
        <input type="radio" name="x" value="2"> Fila<br>
        <input type="radio" name="x" value="3"> Árvore<br>
      </div>`);
    const [q] = SAA.extractQuestions(doc);
    assert.deepEqual(q.options.map((o) => o.text), ['Pilha', 'Fila', 'Árvore']);
    assert.match(q.statement, /FIFO/);
  });

  test('ignora questões ocultas e conteúdo aria-hidden', () => {
    const doc = makeDoc(`
      <div style="display:none"><p>Questão escondida?</p>
        <label><input type="radio" name="h"> X</label><label><input type="radio" name="h"> Y</label></div>
      <div><p>Questão visível? <span aria-hidden="true">TEXTO-DECORATIVO</span></p>
        <label><input type="radio" name="v"> Sim</label><label><input type="radio" name="v"> Não</label></div>`);
    const qs = SAA.extractQuestions(doc);
    assert.equal(qs.length, 1);
    assert.match(qs[0].statement, /Questão visível/);
    assert.doesNotMatch(qs[0].statement, /TEXTO-DECORATIVO/);
    assert.equal(qs[0].type, 'true_false');
  });

  test('ignora caixas de seleção isoladas, buscas e formulários de login', () => {
    const doc = makeDoc(`
      <header><input type="search" name="q" placeholder="Pesquisar"></header>
      <form><input type="text" name="login"><input type="password" name="pwd"><label><input type="checkbox"> Lembrar-me</label></form>
      <main><p>Texto da aula sem questões.</p></main>`);
    assert.equal(SAA.extractQuestions(doc).length, 0);
  });

  test('detecta questões dentro de Shadow DOM aberto', () => {
    const doc = makeDoc('<quiz-card id="host"></quiz-card>');
    const root = doc.getElementById('host').attachShadow({ mode: 'open' });
    root.innerHTML = `<section><p>Em qual camada atua o protocolo HTTP?</p>
      <label><input type="radio" name="s"> Aplicação</label>
      <label><input type="radio" name="s"> Enlace</label></section>`;
    const qs = SAA.extractQuestions(doc);
    assert.equal(qs.length, 1);
    assert.match(qs[0].statement, /protocolo HTTP/);
    assert.deepEqual(qs[0].options.map((o) => o.text), ['Aplicação', 'Enlace']);
  });

  test('editor de código vira questão de programação', () => {
    const doc = makeDoc(`
      <section><p>Implemente uma função que retorne o fatorial de n.</p>
        <div class="cm-editor"><div class="cm-content" contenteditable="true"><div class="cm-line">def fatorial(n):</div></div></div>
      </section>`);
    const qs = SAA.extractQuestions(doc);
    assert.equal(qs.length, 1);
    assert.equal(qs[0].type, 'programming');
    assert.match(qs[0].statement, /fatorial/);
  });
});

describe('extractFromElement', () => {
  test('extrai apenas a área escolhida', () => {
    const doc = makeDoc(`
      <section id="a"><p>Pergunta A?</p><label><input type="radio" name="a"> 1</label><label><input type="radio" name="a"> 2</label></section>
      <section id="b"><p>Pergunta B?</p><label><input type="radio" name="b"> 3</label><label><input type="radio" name="b"> 4</label></section>`);
    const r = SAA.extractFromElement(doc.getElementById('b'), {});
    assert.equal(r.questions.length, 1);
    assert.match(r.questions[0].statement, /Pergunta B/);
    assert.match(r.text, /Pergunta B/);
    assert.doesNotMatch(r.text, /Pergunta A/);
    assert.equal(r.tag, 'section');
  });

  test('usa o texto corrido quando a área não tem campos', () => {
    const doc = makeDoc('<div id="t"><p>Qual é o maior planeta?</p><p>a) Terra<br>b) Júpiter<br>c) Marte</p></div>');
    const r = SAA.extractFromElement(doc.getElementById('t'), {});
    assert.equal(r.questions.length, 1);
    assert.equal(r.questions[0].source, 'text');
    assert.equal(r.questions[0].options[1].text, 'Júpiter');
  });
});

describe('parseQuestionsFromText', () => {
  test('questão simples com alternativas a) b) c)', () => {
    const [q] = SAA.parseQuestionsFromText('Qual é o resultado de 2 + 2?\na) 3\nb) 4\nc) 5');
    assert.equal(q.statement, 'Qual é o resultado de 2 + 2?');
    assert.deepEqual(q.options, [{ key: 'A', text: '3' }, { key: 'B', text: '4' }, { key: 'C', text: '5' }]);
    assert.equal(q.type, 'multiple_choice');
  });

  test('formatos (A), A. e A – e linhas de continuação', () => {
    const [q] = SAA.parseQuestionsFromText('Enunciado longo\n(A) primeira\nalternativa continua\nB. segunda\nC – terceira');
    assert.deepEqual(q.options.map((o) => o.text), ['primeira alternativa continua', 'segunda', 'terceira']);
  });

  test('várias questões numeradas no mesmo texto', () => {
    const text = [
      'Questão 1', 'O que é um algoritmo?', 'a) Um hardware', 'b) Uma sequência finita de passos', '',
      'Questão 2', 'Qual estrutura usa LIFO?', 'a) Fila', 'b) Pilha', 'c) Lista',
    ].join('\n');
    const qs = SAA.parseQuestionsFromText(text);
    assert.equal(qs.length, 2);
    assert.equal(qs[0].number, '1');
    assert.match(qs[0].statement, /^Questão 1\nO que é um algoritmo\?$/);
    assert.equal(qs[1].number, '2');
    assert.equal(qs[1].options.length, 3);
  });

  test('alternativas separadas por linhas em branco', () => {
    const [q] = SAA.parseQuestionsFromText('Pergunta?\n\na) um\n\nb) dois\n\nc) três');
    assert.equal(q.options.length, 3);
  });

  test('verdadeiro/falso e "assinale todas"', () => {
    assert.equal(SAA.parseQuestionsFromText('A Terra é plana.\na) Verdadeiro\nb) Falso')[0].type, 'true_false');
    assert.equal(SAA.parseQuestionsFromText('Assinale todas as corretas:\na) x\nb) y')[0].type, 'multiple_answer');
  });

  test('ignora texto sem alternativas e letras fora de sequência', () => {
    assert.equal(SAA.parseQuestionsFromText('Apenas um parágrafo.\nOutro parágrafo.').length, 0);
    assert.equal(SAA.parseQuestionsFromText('Texto\nc) solta\ne) outra').length, 0);
  });
});

describe('redactPII', () => {
  test('mascara dados pessoais e credenciais', () => {
    const s = SAA.redactPII('Contato: joao.silva@uni.edu.br, CPF 111.222.333-44, CNPJ 12.345.678/0001-90, tel (11) 98765-4321, ' +
      'chave sk-abcdefghijklmnopqrstuvwxyz, AIzaSyA1234567890abcdefghijklmnopqrstu, ' +
      'Bearer abcdefghijklmnopqrstuvwxyz012345, token eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.SflKxwRJSMeKKF2QT4');
    for (const leaked of ['joao.silva', '111.222.333-44', '12.345.678/0001-90', '98765-4321', 'sk-abcdef', 'AIzaSy', 'eyJhbGci']) {
      assert.ok(!s.includes(leaked), `vazou: ${leaked}`);
    }
    assert.match(s, /\[e-mail\].*\[CPF\].*\[CNPJ\].*\[telefone\]/);
  });

  test('preserva conteúdo acadêmico comum', () => {
    const t = 'O resultado de 1234-5678 é negativo; a complexidade é O(n log n) e a versão é 3.11.2.';
    assert.equal(SAA.redactPII(t), t);
  });
});
