import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadExtractor, makeDoc, docFromHtml } from './helpers.mjs';

const SAA = await loadExtractor();

/**
 * Página sintética com a mesma estrutura da "Plataforma A" (Grupo A):
 * menu lateral das Unidades de Aprendizagem, tópicos em .topic-container,
 * Desafio discursivo (.discursive_exercise) com imagem sem descrição e
 * editor TinyMCE, e um tópico Exercícios com alternativas.
 */
const PLATAFORMA_A = `
<div id="app">
  <aside class="v-navigation-drawer">
    <div class="v-list-item__title">UNIDADES DE APRENDIZAGEM</div>
    <div class="list-item-topic v-list-item">Apresentação</div>
    <div class="list-item-topic v-list-item">Desafio</div>
    <div class="list-item-topic v-list-item">Exercícios</div>
  </aside>
  <div class="page-content-wrapper">
    <h1>Unidade de teste</h1>
    <div id="1001"><div class="topic-container">
      <div class="maisa-container">
        <div class="topic__title"><section class="underlined-title"><h2 class="text-title">Apresentação</h2></section></div>
        <div class="v-lazy"><div class="runtime_template_wrapper"><div class="html">
          <p>Nesta unidade você vai estudar a noção de conjuntos e as suas representações, com exemplos do cotidiano.</p>
          <p>Bons estudos e aproveite os materiais complementares disponíveis em cada seção desta unidade.</p>
        </div></div></div>
      </div>
    </div></div>
    <div id="1002"><div class="topic-container">
      <div class="maisa-container">
        <div class="topic__title"><section class="underlined-title"><h2 class="text-title">Desafio</h2></section></div>
        <div class="v-lazy"><div>
          <div class="wrapper-render-container"><div class="runtime_template_wrapper">
            <div class="discursive_exercise">
              <div class="challenge">\u200b\u200b
                <p>Uma pesquisa registrou os gêneros de livros preferidos pelos alunos de uma escola.</p>
                <figure><div><img class="banner-img" src="grafico.png" width="800" height="400" alt="Descrição da imagem não disponível"></div></figure>
                <p>\u200b\u200b\u200b</p>
                <p>Com base nos resultados, proponha quais gêneros a escola deve comprar.</p>
              </div>
            </div>
          </div></div>
          <div class="row">
            <span class="section-title">Detalhes da avaliação</span>
            <div class="answer-pattern-container"><b>Padrão de resposta esperado</b><span>- O que esperamos da sua resposta</span><button>Visualizar</button></div>
            <div class="response-container">
              <div id="taskRenderEditor" class="editorContainer"><div class="containerEditor">
                <textarea id="tiny-vue_1" style="display:none"></textarea>
                <div class="tox tox-tinymce"><div class="tox-edit-area"><iframe class="tox-edit-area__iframe" title="Área de texto rico"></iframe></div></div>
              </div></div>
              <b>Enviado em:</b> 03/12/2026
            </div>
          </div>
        </div></div>
      </div>
    </div></div>
    <div id="1003"><div class="topic-container">
      <div class="maisa-container">
        <div class="topic__title"><section class="underlined-title"><h2 class="text-title">Exercícios</h2></section></div>
        <div class="v-lazy"><div class="autoScrollBar">
          <div class="questions-container"><div class="question-container">
            <div id="question-wrapper_1" class="question"><div class="question-wrapper">
              <div class="row question-header"><div class="question-header__question-number"><h3>Questão 1</h3></div></div>
              <hr class="question-divider">
              <div class="runtime_template_wrapper content-wrapper"><div class="question autoScrollBar"><div class="question">
                <p><strong>Considere os conjuntos da figura abaixo.</strong></p>
                <figure><div><img class="banner-img" src="conjuntos.jpg" width="600" height="300" alt="Descrição da imagem não disponível"></div></figure>
                <p><strong>Qual conjunto contém todos os números inteiros?</strong></p>
              </div></div></div>
              <div><span class="question-text">Selecione a resposta:</span></div>
              <div class="pa-0" role="radiogroup" aria-label="Opções de resposta da questão 1">
                <div><div id="option-0" class="option-wrapper"><li>
                  <div class="option-card-render is-disabled-option"><input class="option-card-render__radio-input" type="radio" aria-label="a">
                    <div class="letter-container"><span class="letter-text">a</span></div>
                    <div class="wrapper-html-renderer"><div class="runtime_template_wrapper"><div class="question-option"><p>Naturais</p></div></div></div></div>
                  <div class="quiz-feedback__wrapper"><span class="option__status status__incorrect"></span>
                    <div class="option__feedback"><p class="feedback__title">Comentários da resposta</p><div class="question-feedback"><p>GABARITO-OCULTO: os racionais contêm os inteiros.</p></div></div></div>
                </li></div></div>
                <div><div id="option-1" class="option-wrapper"><li>
                  <div class="option-card-render is-correct-option"><input class="option-card-render__radio-input" type="radio" aria-label="b">
                    <div class="letter-container"><span class="letter-text">b</span></div>
                    <div class="wrapper-html-renderer"><div class="runtime_template_wrapper"><div class="question-option"><p>Racionais</p></div></div></div></div>
                  <div class="quiz-feedback__wrapper"><span class="option__status status__correct">Você acertou!</span></div>
                </li></div></div>
                <div><div id="option-2" class="option-wrapper"><li>
                  <div class="option-card-render is-disabled-option"><input class="option-card-render__radio-input" type="radio" aria-label="c">
                    <div class="letter-container"><span class="letter-text">c</span></div>
                    <div class="wrapper-html-renderer"><div class="runtime_template_wrapper"><div class="question-option"><p>Primos</p></div></div></div></div>
                </li></div></div>
              </div>
            </div></div>
          </div></div>
        </div></div>
      </div>
    </div></div>
  </div>
</div>`;

const URL_A = 'https://etepead.grupoa.education/plataforma/';

describe('adaptador: Plataforma A (Grupo A)', () => {
  test('reconhece a plataforma e extrai o Desafio pelo bloco do enunciado, não pelo editor', () => {
    const r = SAA.extractPage(makeDoc(PLATAFORMA_A, { url: URL_A }));
    assert.equal(r.platform, 'Plataforma A (Grupo A)');
    const desafio = r.questions.find((q) => q.source === 'adapter:grupoa');
    assert.ok(desafio, JSON.stringify(r.questions.map((q) => q.statement.slice(0, 60))));
    assert.equal(desafio.number, 'Desafio');
    assert.equal(desafio.type, 'essay');
    assert.match(desafio.statement, /pesquisa registrou os gêneros/);
    assert.match(desafio.statement, /proponha quais gêneros/);
    assert.doesNotMatch(desafio.statement, /Detalhes da avaliação|Enviado em|Padrão de resposta/);
    assert.doesNotMatch(desafio.statement, /\u200b/);
  });

  test('sinaliza a imagem sem descrição', () => {
    const r = SAA.extractPage(makeDoc(PLATAFORMA_A, { url: URL_A }));
    const desafio = r.questions.find((q) => q.source === 'adapter:grupoa');
    assert.equal(desafio.needsImage, true);
    assert.match(desafio.statement, /\[Imagem sem descrição\]/);
    assert.deepEqual(desafio.imageAlts, []);
  });

  test('o editor de resposta não vira uma questão falsa', () => {
    const r = SAA.extractPage(makeDoc(PLATAFORMA_A, { url: URL_A }));
    assert.equal(r.questions.length, 2, JSON.stringify(r.questions.map((q) => [q.number, q.type])));
    assert.deepEqual(r.questions.map((q) => q.id), ['q1', 'q2']);
    assert.ok(!r.questions.some((q) => /Detalhes da avaliação/.test(q.statement)));
  });

  test('Exercícios: número, enunciado, alternativas com letras e imagem sem descrição', () => {
    const r = SAA.extractPage(makeDoc(PLATAFORMA_A, { url: URL_A }));
    const ex = r.questions.find((q) => q.type === 'multiple_choice');
    assert.equal(ex.number, '1');
    assert.equal(ex.source, 'adapter:grupoa');
    assert.deepEqual(ex.options, [{ key: 'A', text: 'Naturais' }, { key: 'B', text: 'Racionais' }, { key: 'C', text: 'Primos' }]);
    assert.match(ex.statement, /Considere os conjuntos[\s\S]*\[Imagem sem descrição\][\s\S]*números inteiros/);
    assert.doesNotMatch(ex.statement, /Selecione a resposta|Questão 1/);
    assert.equal(ex.needsImage, true);
  });

  test('Exercícios já respondidos: comentários de correção e "Você acertou!" não são enviados', () => {
    const r = SAA.extractPage(makeDoc(PLATAFORMA_A, { url: URL_A }));
    const all = JSON.stringify(r.questions) + r.pageText;
    assert.doesNotMatch(all, /GABARITO-OCULTO|Comentários da resposta|Você acertou/);
  });

  test('seleção de área: clicar numa alternativa devolve a questão inteira', () => {
    const doc = makeDoc(PLATAFORMA_A, { url: URL_A });
    const r = SAA.extractFromElement(doc.getElementById('option-1'), {});
    assert.equal(r.questions.length, 1);
    assert.equal(r.questions[0].options.length, 3);
    assert.match(r.questions[0].statement, /números inteiros/);
  });

  test('o texto da página ignora o menu lateral', () => {
    const r = SAA.extractPage(makeDoc(PLATAFORMA_A, { url: URL_A }));
    assert.doesNotMatch(r.pageText, /UNIDADES DE APRENDIZAGEM/);
    assert.match(r.pageText, /Unidade de teste/);
  });

  test('seleção de área: clicar na imagem ou no tópico devolve o Desafio completo', () => {
    const doc = makeDoc(PLATAFORMA_A, { url: URL_A });
    for (const el of [doc.querySelector('.banner-img'), doc.getElementById('1002')]) {
      const r = SAA.extractFromElement(el, {});
      assert.equal(r.questions.length, 1, el.tagName);
      assert.equal(r.questions[0].number, 'Desafio');
      assert.match(r.questions[0].statement, /proponha quais gêneros/);
    }
  });

  test('a estrutura é reconhecida mesmo fora do domínio (ex.: página salva)', () => {
    const r = SAA.extractPage(makeDoc(PLATAFORMA_A, { url: 'file:///C:/salvo/pagina.html' }));
    assert.equal(r.platform, 'Plataforma A (Grupo A)');
  });

  test('outras plataformas não são afetadas', () => {
    const r = SAA.extractPage(makeDoc('<main><p>Questão 1: Quanto é 2+2?</p><p>a) 3</p><p>b) 4</p></main>'));
    assert.equal(r.platform, '');
  });
});

describe('quadros de editor de texto e imagens', () => {
  test('o quadro do TinyMCE (rascunho do estudante) não é lido', () => {
    const doc = docFromHtml('<!DOCTYPE html><html><body id="tinymce" class="mce-content-body" contenteditable="true"><p>Minha resposta pessoal ao desafio, com várias frases.</p></body></html>');
    const r = SAA.extractPage(doc);
    assert.equal(r.editorFrame, true);
    assert.equal(r.pageText, '');
    assert.equal(r.questions.length, 0);
  });

  test('alt inútil vira "sem descrição"; ícones pequenos não pedem imagem', () => {
    const doc = makeDoc(`<main>
      <p>Questão 1. Observe o gráfico e responda qual foi o mês de maior venda do ano.</p>
      <img src="g.png" width="640" height="300" alt="imagem">
      <img src="icone.png" width="16" height="16" alt="">
      <label><input type="radio" name="q1"> Janeiro</label><label><input type="radio" name="q1"> Março</label>
    </main>`);
    const q = SAA.extractPage(doc).questions[0];
    assert.equal(q.needsImage, true);
    const descr = makeDoc(`<main>
      <p>Questão 1. Observe o gráfico e responda qual foi o mês de maior venda do ano.</p>
      <img src="g.png" width="640" height="300" alt="Gráfico de vendas: março lidera com 120 unidades">
      <img src="icone.png" width="16" height="16" alt="">
      <label><input type="radio" name="q1"> Janeiro</label><label><input type="radio" name="q1"> Março</label>
    </main>`);
    assert.equal(SAA.extractPage(descr).questions[0].needsImage, false);
  });
});

describe('imagens da questão para download', () => {
  test('guarda o endereço absoluto das imagens sem descrição (não das descritas nem de ícones)', () => {
    const doc = makeDoc(PLATAFORMA_A, { url: URL_A });
    const r = SAA.extractPage(doc);
    const desafio = r.questions.find((q) => q.number === 'Desafio');
    const ex = r.questions.find((q) => q.type === 'multiple_choice');
    assert.deepEqual(desafio.imageUrls, ['https://etepead.grupoa.education/plataforma/grafico.png']);
    assert.deepEqual(ex.imageUrls, ['https://etepead.grupoa.education/plataforma/conjuntos.jpg']);
    const other = makeDoc('<main><p>Questão 1. Veja a figura e responda qual é o valor correto de x.</p><img src="https://cdn.ex.com/a.png" width="500" height="300" alt="Triângulo com lados 3, 4 e x"><img src="/i.png" width="16" height="16"><label><input type="radio" name="a"> 5</label><label><input type="radio" name="a"> 6</label></main>');
    assert.deepEqual(SAA.extractPage(other).questions[0].imageUrls, []);
  });
});
