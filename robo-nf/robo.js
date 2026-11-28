// Robô de notas fiscais da Coquin — site da Stone (conta.stone.com.br).
//
// Caminho que ele faz em cada venda (igual você faz à mão):
//   Vendas > Vendas feitas > clica na venda > "Emitir nota fiscal" > NFC-e > Continuar
//   > marca o(s) produto(s) certo(s) pelo valor > confere "Valor bate com a venda" > Continuar
//   > Dados do consumidor (Continuar) > Revisão (Emitir) > espera a confirmação.
//
// Uso:
//   node robo.js --teste      vai até a tela de PRODUTOS em algumas vendas, marca os produtos e volta.
//                             NUNCA emite. Serve para conferir se ele escolhe certo.
//   node robo.js              emite de verdade (até "limiteDeNotas" do config.json).
//   node robo.js --limite 1   emite no máximo 1 nesta rodada.
//
// O login é sempre feito por você no navegador que o robô abre. O robô não guarda senha.

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const MODO_TESTE = args.includes('--teste');
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, process.env.ROBO_CONFIG || 'config.json'), 'utf8'));
const argNum = (nome, padrao) => { const i = args.indexOf(nome); return i >= 0 ? Number(args[i + 1]) : padrao; };
const LIMITE = argNum('--limite', MODO_TESTE ? cfg.vendasNoTeste : cfg.limiteDeNotas);

// Textos da tela da Stone
const RE_ABRIR_NOTA = /^\s*emitir nota fiscal\s*$/i;
const RE_JA_TEM_NOTA = /ver nota|visualizar nota|baixar nota|consultar nota|nota fiscal emitida|nota emitida|danfe/i;
const RE_DETALHE = /comprovante de pagamento|dados da venda|previsão de recebimento/i;
const RE_TELA_TIPO =/tipo de nota fiscal/i;
const RE_TELA_PRODUTOS = /quais produtos foram vendidos/i;
const RE_VALOR_BATE = /valor bate com a venda/i;
const RE_CONTINUAR = /^\s*(continuar|pular|avançar|próximo|proximo)\s*$/i;
const RE_EMITIR_FINAL = /^\s*(emitir|emitir nota|emitir nota fiscal|emitir nfc-e|confirmar|confirmar emissão|finalizar|finalizar emissão)\s*$/i;
const RE_SUCESSO = /nota (fiscal )?(emitida|autorizada|gerada)|emitida com sucesso|autorizada com sucesso|sucesso/i;
const RE_ERRO = /erro|falha|não foi possível|nao foi possivel|rejeitad|recusad/i;
const RE_SAIR = /^\s*(sair|descartar|sim, sair|sair sem emitir|confirmar saída)\s*$/i;

// ---------- cronômetro (mostra onde o tempo vai) ----------
let marcas = {};
const marca = (nome) => { marcas[nome] = Date.now(); };
const somas = { abrir: 0, produtos: 0, emitir: 0, voltar: 0, total: 0, n: 0 };
function fecharCronometro() {
  const m = marcas, seg = (a, b) => (m[a] && m[b] ? (m[b] - m[a]) / 1000 : 0);
  if (!m.emitiu || !m.fim) return '';
  const t = { abrir: seg('inicio', 'nota'), produtos: seg('nota', 'emitir'), emitir: seg('emitir', 'emitiu'), voltar: seg('volta', 'fim'), total: seg('inicio', 'fim') };
  Object.keys(t).forEach((k) => { somas[k] += t[k]; });
  somas.n++;
  return `${t.total.toFixed(0)}s`;
}
function mediaCronometro() {
  const n = somas.n || 1, f = (k) => (somas[k] / n).toFixed(1) + 's';
  return `Média por nota (${somas.n}): total ${f('total')} = abrir venda ${f('abrir')} + telas/produtos ${f('produtos')} + Stone emitindo ${f('emitir')} + voltar à lista ${f('voltar')}`;
}

// ---------- utilidades ----------
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
const perguntar = (texto) => new Promise((ok) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question(texto, (r) => { rl.close(); ok(r); });
});
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const centavos = (txt) => Math.round(Number(String(txt).replace(/[^\d,]/g, '').replace(',', '.')) * 100);
const reais = (c) => 'R$ ' + (c / 100).toFixed(2).replace('.', ',');

async function ate(fn, segundos, intervalo = 250) {
  const fim = Date.now() + segundos * 1000;
  while (Date.now() < fim) {
    const r = await fn().catch(() => null);
    if (r) return r;
    await espera(intervalo);
  }
  return null;
}
async function primeiroVisivel(loc) {
  const n = await loc.count().catch(() => 0);
  for (let i = 0; i < n; i++) if (await loc.nth(i).isVisible().catch(() => false)) return loc.nth(i);
  return null;
}
async function botao(page, rx) {
  const b = await primeiroVisivel(page.getByRole('button', { name: rx }));
  return b && (await b.isEnabled().catch(() => false)) ? b : null;
}
async function acharClicavel(page, rx) {
  for (const role of ['button', 'link', 'menuitem']) {
    const l = await primeiroVisivel(page.getByRole(role, { name: rx }));
    if (l) return l;
  }
  return primeiroVisivel(page.getByText(rx));
}
const textoDaTela = (page) => page.evaluate(() => document.body.innerText || '').catch(() => '');

// ---------- registro (evita nota duplicada entre rodadas) ----------
const ROBO = argNum('--robo', 1);
const arquivoRegistro = path.join(__dirname, 'registro-notas.json');
const lerRegistro = () => { try { return JSON.parse(fs.readFileSync(arquivoRegistro, 'utf8')); } catch { return {}; } };
let registro = lerRegistro();
// Vários robôs podem rodar juntos: relê o arquivo antes de gravar para não apagar o que o outro salvou.
const salvarRegistro = (chave, dados) => {
  registro = lerRegistro();   // o arquivo é a fonte da verdade (outro robô pode ter gravado)
  registro[chave] = { ...dados, robo: ROBO, quando: new Date().toLocaleString('pt-BR') };
  const tmp = `${arquivoRegistro}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(registro, null, 1));
  fs.renameSync(tmp, arquivoRegistro);
};
const removerRegistro = (chave) => {
  const disco = lerRegistro();
  delete disco[chave];
  registro = disco;
  const tmp = `${arquivoRegistro}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(registro, null, 1));
  fs.renameSync(tmp, arquivoRegistro);
};
// --repetir-erros: libera as vendas em que a Stone respondeu "não foi possível emitir", para tentar de novo.
// É seguro: se a nota tiver saído, a Stone some com o botão "Emitir nota fiscal" e o robô marca JÁ TEM NOTA.
if (args.includes('--repetir-erros')) {
  const erros = Object.entries(registro).filter(([, v]) => v.resultado === 'erro');
  for (const [k] of erros) removerRegistro(k);
  console.log(`\n${erros.length} venda(s) com erro liberada(s) para tentar de novo.`);
}
// Reservas deste robô que ficaram de uma rodada interrompida (antes do clique em Emitir) são liberadas.
for (const [k, v] of Object.entries(registro)) if (v.resultado === 'em-andamento' && v.robo === ROBO) removerRegistro(k);

// ---------- relatório ----------
const pasta = path.join(__dirname, 'relatorios');
fs.mkdirSync(pasta, { recursive: true });
const carimbo = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + (ROBO > 1 ? `-robo${ROBO}` : '');
const arquivoRelatorio = path.join(pasta, `notas-${carimbo}${MODO_TESTE ? '-teste' : ''}.csv`);
fs.writeFileSync(arquivoRelatorio, '﻿horario;venda;resultado;produtos;detalhe\n');
const registrar = (venda, resultado, produtos = '', detalhe = '') => {
  const limpa = (t) => String(t).replace(/[;\n\r]+/g, ' ').trim();
  fs.appendFileSync(arquivoRelatorio, [new Date().toLocaleString('pt-BR'), venda, resultado, produtos, detalhe].map(limpa).join(';') + '\n');
  console.log(`  ${resultado.padEnd(11)} ${venda}${produtos ? '  →  ' + produtos : ''}${detalhe ? '  (' + detalhe + ')' : ''}`);
};
let nPrint = 0;
const print = async (page, nome) => {
  const arq = path.join(pasta, `${nome}-${carimbo}-${++nPrint}.png`);
  await page.screenshot({ path: arq, fullPage: true }).catch(() => {});
  return path.basename(arq);
};

// ---------- cálculo: valor da venda → produtos ----------
// Acha a ÚNICA combinação dos produtos do config que dá o valor exato.
// 30 → 1× 2 bolas | 35 → 1× 3 bolas | 65 → 1× 2 bolas + 1× 3 bolas | 70 → 2× 3 bolas.
// Se não existir combinação, ou existir mais de uma (ex.: 210 = 7×30 ou 6×35), a venda é pulada.
// "acessorio": true (ex.: Embalagem) = no máximo 1 por item principal (gelato).
const PRODUTOS = cfg.produtos.map((p) => ({ nome: p.nome, cent: Math.round(Number(p.preco) * 100), acessorio: !!p.acessorio }));
function planejar(valorCent) {
  const sols = [];
  const rec = (i, resto, qtds) => {
    if (sols.length > 200) return;
    if (i === PRODUTOS.length) { if (resto === 0) sols.push([...qtds]); return; }
    for (let q = 0; q * PRODUTOS[i].cent <= resto && q <= 60; q++) { qtds.push(q); rec(i + 1, resto - q * PRODUTOS[i].cent, qtds); qtds.pop(); }
  };
  rec(0, valorCent, []);
  const principais = (s) => s.reduce((t, q, i) => t + (PRODUTOS[i].acessorio ? 0 : q), 0);
  const acessorios = (s) => s.reduce((t, q, i) => t + (PRODUTOS[i].acessorio ? q : 0), 0);
  // válidas: pelo menos 1 gelato e no máximo 1 acessório por gelato; prefere a com menos acessórios
  const validas = sols.filter((s) => principais(s) > 0 && acessorios(s) <= principais(s));
  if (validas.length === 0) return { erro: `${reais(valorCent)} não fecha com os produtos — fazer à mão` };
  const menor = Math.min(...validas.map(acessorios));
  const melhores = validas.filter((s) => acessorios(s) === menor);
  if (melhores.length > 1) return { erro: `${reais(valorCent)} pode ser mais de uma combinação — fazer à mão` };
  const itens = PRODUTOS.map((p, i) => ({ ...p, qtd: melhores[0][i] })).filter((p) => p.qtd > 0);
  return { itens, texto: itens.map((p) => `${p.qtd}× ${p.nome}`).join(' + ') };
}

// ---------- tela: lista de vendas ----------
// Cada linha da tabela tem exatamente 1 horário (22:46) e 1 valor (R$ 30,00).
async function linhasDaLista(page) {
  return page.evaluate(() => {
    const reHora = /\b\d{1,2}:\d{2}\b/g, reRS = /R\$\s*[\d.]+,\d{2}/g;
    const unica = (el) => {
      const t = el.innerText || '';
      return (t.match(reHora) || []).length === 1 && (t.match(reRS) || []).length === 1;
    };
    // Rápido: parte de cada texto de horário e sobe até a "linha" (usa textContent, que não recalcula a tela).
    const conta = (t, re) => (t.match(re) || []).length;
    const achadas = new Set();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let no;
    while ((no = walker.nextNode())) {
      if (!/\d{1,2}:\d{2}/.test(no.nodeValue)) continue;
      let el = no.parentElement, melhor = null;
      while (el && el !== document.body) {
        const t = el.textContent || '';
        const h = conta(t, reHora), r = conta(t, reRS);
        if (h > 1 || r > 1) break;
        if (h === 1 && r === 1) melhor = el;
        el = el.parentElement;
      }
      if (melhor) achadas.add(melhor);
    }
    let els = [...achadas].filter((el) => el.getBoundingClientRect().height > 0 && unica(el));
    if (!els.length) {
      // jeito antigo (lento), caso o rápido não ache nada
      els = [...document.querySelectorAll('body *')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.height > 0 && unica(el) && !(el.parentElement && unica(el.parentElement));
      });
    }
    document.querySelectorAll('[data-robo-linha]').forEach((e) => e.removeAttribute('data-robo-linha'));
    const cont = {};
    return els.map((el, i) => {
      el.setAttribute('data-robo-linha', String(i));
      const texto = el.innerText.replace(/\s+/g, ' ').trim();
      const a = el.closest('a[href]') || el.querySelector('a[href]');
      const base = a ? a.getAttribute('href') : texto;
      cont[base] = (cont[base] || 0) + 1;
      return { i, texto, chave: a ? base : `${base} #${cont[base]}`, aprovada: /aprovad/i.test(texto), valor: (texto.match(reRS) || [''])[0] };
    });
  }).catch(() => []);
}

// A Stone carrega a lista aos poucos. Tenta de vários jeitos fazer aparecer mais vendas:
// rolar a página e qualquer área rolável até o fim, rodinha do mouse, tecla End,
// botão "carregar mais" ou "próxima página".
async function carregarMais(page, linhasAntes) {
  const assinatura = (ls) => `${ls.length}|${ls[0] ? ls[0].chave : ''}|${ls.length ? ls[ls.length - 1].chave : ''}`;
  const antes = assinatura(linhasAntes);
  const mudou = async (seg) => !!(await ate(async () => assinatura(await linhasDaLista(page)) !== antes, seg, 500));

  const tentativas = [
    async () => {
      await page.evaluate(() => {
        const linhas = [...document.querySelectorAll('[data-robo-linha]')];
        const ult = linhas[linhas.length - 1];
        if (ult) ult.scrollIntoView({ block: 'start' });
        for (const el of [document.scrollingElement, ...document.querySelectorAll('*')]) {
          if (!el) continue;
          const st = getComputedStyle(el);
          if (el === document.scrollingElement || (/(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 10)) el.scrollTop = el.scrollHeight;
        }
      });
    },
    async () => {
      const ult = page.locator('[data-robo-linha]').last();
      const box = await ult.boundingBox().catch(() => null);
      if (box) await page.mouse.move(box.x + box.width / 2, Math.max(5, box.y));
      for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, 1500); await espera(150); }
    },
    async () => { await page.keyboard.press('End'); },
    async () => {
      const b = (await botao(page, /carregar mais|ver mais|mostrar mais|próxima|proxima|next|avançar/i))
        || (await primeiroVisivel(page.locator('button[aria-label*="próxima" i], button[aria-label*="proxima" i], button[aria-label*="next" i], [aria-label*="próxima página" i]')))
        || (await botao(page, /^\s*[›>»]\s*$/));
      if (b && await b.isEnabled().catch(() => false)) await b.click();
    },
  ];
  // Começa pelo jeito que funcionou da última vez (não perde 8 s por tentativa que não serve).
  const ordem = [jeitoQueFunciona, ...tentativas.keys()].filter((v, i, a) => v != null && a.indexOf(v) === i);
  for (const k of ordem) {
    await tentativas[k]().catch(() => {});
    if (await mudou(k === jeitoQueFunciona ? 10 : 6)) { jeitoQueFunciona = k; return true; }
  }
  return false;
}
let jeitoQueFunciona = null;

let urlLista = '';
let histLista = 0;
async function voltarParaLista(page) {
  marca('volta');
  const d = (await page.evaluate(() => history.length).catch(() => 0)) - histLista;
  if (d > 0 && page.url() !== urlLista) {
    await page.evaluate((n) => history.go(-n), d).catch(() => {});
    await ate(async () => page.url() === urlLista, 6, 150);
    const sair = await botao(page, RE_SAIR);
    if (sair) { await sair.click().catch(() => {}); await ate(async () => page.url() === urlLista, 4, 150); }
  }
  for (let i = 0; i < 6 && page.url() !== urlLista; i++) {
    await page.goBack({ timeout: 8000 }).catch(() => {});
    await espera(400);
    const sair = await botao(page, RE_SAIR);
    if (sair) { await sair.click().catch(() => {}); await espera(800); }
  }
  if (page.url() !== urlLista) await page.goto(urlLista).catch(() => {});
  await ate(async () => (await linhasDaLista(page)).length > 0, 20);
  marca('fim');
}

// ---------- tela: produtos ----------
async function lerProdutos(page) {
  return page.evaluate(() => {
    const reRS = /R\$\s*[\d.]+,\d{2}/;
    ['data-robo-chk', 'data-robo-cbx', 'data-robo-mais', 'data-robo-menos', 'data-robo-qtd'].forEach((a) =>
      document.querySelectorAll(`[${a}]`).forEach((e) => e.removeAttribute(a)));
    const seletor = document.querySelector('[role=checkbox]') ? '[role=checkbox]' : 'input[type=checkbox]';
    const out = [];
    [...document.querySelectorAll(seletor)].forEach((cb, i) => {
      let row = cb.parentElement;
      for (let n = 0; n < 8 && row && !reRS.test(row.innerText || ''); n++) row = row.parentElement;
      if (!row || row.querySelectorAll(seletor).length !== 1) return;
      const folhas = [...row.querySelectorAll('*')].filter((e) => {
        const t = (e.innerText || '').trim();
        return e.children.length === 0 && t && !reRS.test(t) && !/^[\d\s+−\-–]+$/.test(t);
      });
      const nome = folhas.length ? folhas[0].innerText.trim() : '';
      const preco = ((row.innerText || '').match(reRS) || [''])[0];
      const marcado = cb.checked === true || cb.getAttribute('aria-checked') === 'true' || cb.getAttribute('data-state') === 'checked';
      let alvo = cb;
      const r = cb.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) alvo = cb.closest('label') || cb.parentElement;
      alvo.setAttribute('data-robo-chk', String(i));
      cb.setAttribute('data-robo-cbx', String(i));

      let qtd = null, temInput = false;
      let qEl = row.querySelector('input[type=number], input[inputmode=numeric], input[type=text], input[type=tel], input:not([type])');
      if (qEl) { qtd = Number(qEl.value); temInput = true; qEl.setAttribute('data-robo-qtd', String(i)); }
      else {
        qEl = [...row.querySelectorAll('*')].find((e) => e.children.length === 0 && /^\d+$/.test((e.innerText || '').trim()));
        if (qEl) qtd = Number(qEl.innerText.trim());
      }
      const botoes = [...row.querySelectorAll('button, [role=button]')];
      const txt = (b) => `${b.innerText || ''} ${b.getAttribute('aria-label') || ''} ${b.getAttribute('title') || ''}`.trim().toLowerCase();
      let mais = botoes.find((b) => /^\+$|mais|aument|adicion|increment|plus/.test(txt(b)));
      let menos = botoes.find((b) => /^[−\-–]$|menos|diminu|remov|decrement|minus/.test(txt(b)));
      if (qEl && (!mais || !menos) && qEl.parentElement) {
        const irmaos = [...qEl.parentElement.children];
        const k = irmaos.indexOf(qEl);
        const comoBotao = (e) => e && (e.matches('button,[role=button]') ? e : e.querySelector('button,[role=button]'));
        menos = menos || comoBotao(irmaos.slice(0, k).reverse().find(comoBotao));
        mais = mais || comoBotao(irmaos.slice(k + 1).find(comoBotao));
      }
      if (mais) mais.setAttribute('data-robo-mais', String(i));
      if (menos) menos.setAttribute('data-robo-menos', String(i));
      const html = row.outerHTML.replace(/<svg[\s\S]*?<\/svg>/g, '<svg/>').replace(/<img[^>]*>/g, '<img/>').replace(/\s(class|style)="[^"]*"/g, '').slice(0, 1500);
      out.push({ i, nome, preco, marcado, qtd, temInput, temMais: !!mais, temMenos: !!menos, html });
    });
    return out;
  }).catch(() => []);
}

const mesmoNome = (a, b) => norm(a) === norm(b);

async function ajustarProdutos(page, itens) {
  let ultima = '', repeticoes = 0;
  const historico = [];
  for (let passo = 0; passo < 40; passo++) {
    const lista = await lerProdutos(page);
    if (!lista.length) return { erro: 'não achei a lista de produtos na tela' };
    for (const it of itens) {
      const l = lista.find((x) => mesmoNome(x.nome, it.nome));
      if (!l) return { erro: `o produto "${it.nome}" não aparece na tela`, diag: diagnostico(lista, historico) };
      if (l.preco && centavos(l.preco) !== it.cent) return { erro: `preço de "${it.nome}" na Stone é ${l.preco}, no config.json é ${reais(it.cent)}` };
    }
    let acao = null;
    for (const l of lista) {
      const quer = (itens.find((x) => mesmoNome(x.nome, l.nome)) || { qtd: 0 }).qtd;
      if ((quer === 0 && l.marcado) || (quer > 0 && !l.marcado)) { acao = { tipo: 'chk', i: l.i, nome: l.nome }; break; }
      if (quer > 0 && l.qtd !== quer) {
        if (l.qtd == null) return { erro: `não consegui ler a quantidade de "${l.nome}"`, diag: diagnostico(lista, historico) };
        if (l.temInput) { acao = { tipo: 'qtd', i: l.i, valor: quer, nome: l.nome }; break; }
        const tipo = l.qtd < quer ? 'mais' : 'menos';
        if (!(tipo === 'mais' ? l.temMais : l.temMenos)) return { erro: `não achei o botão ${tipo === 'mais' ? '+' : '−'} de "${l.nome}"`, diag: diagnostico(lista, historico) };
        acao = { tipo, i: l.i, nome: l.nome }; break;
      }
    }
    if (!acao) return { ok: true };

    // Se a mesma ação não muda nada, tenta outro jeito de clicar.
    const chave = `${acao.tipo}:${acao.nome}`;
    repeticoes = chave === ultima ? repeticoes + 1 : 0;
    ultima = chave;
    if (repeticoes >= 4) return { erro: 'não consegui acertar os produtos', diag: diagnostico(lista, historico) };
    historico.push(`${acao.tipo} "${acao.nome}" (jeito ${repeticoes + 1})`);

    const sel = (t) => page.locator(`[data-robo-${t}="${acao.i}"]`).first();
    try {
      if (acao.tipo === 'qtd') {
        const q = sel('qtd');
        if (repeticoes === 0) await q.fill(String(acao.valor));
        else { await q.click({ clickCount: 3 }); await q.pressSequentially(String(acao.valor)); }
        await q.press('Tab').catch(() => {});
      } else if (acao.tipo === 'chk') {
        if (repeticoes === 0) await sel('chk').click();
        else if (repeticoes === 1) await sel('cbx').click({ force: true });
        else if (repeticoes === 2) await sel('cbx').dispatchEvent('click');
        else await page.getByText(acao.nome, { exact: true }).first().click();
      } else {
        if (repeticoes % 2 === 0) await sel(acao.tipo).click();
        else await sel(acao.tipo).dispatchEvent('click');
      }
    } catch (e) { historico.push(`  falhou: ${e.message.split('\n')[0]}`); }
    await espera(300);
  }
  return { erro: 'não consegui acertar os produtos', diag: diagnostico(await lerProdutos(page), historico) };
}

function diagnostico(lista, historico) {
  const linhas = lista.map((l) => `  - "${l.nome}" ${l.preco} | marcado=${l.marcado} qtd=${l.qtd} campo=${l.temInput} +=${l.temMais} −=${l.temMenos}`);
  const html = lista.map((l) => `\n----- ${l.nome}\n${l.html}`).join('\n');
  const arq = path.join(pasta, `diagnostico-${carimbo}.txt`);
  fs.writeFileSync(arq, `O que o robô leu:\n${linhas.join('\n')}\n\nO que tentou:\n${historico.join('\n')}\n\nHTML das linhas:${html}\n`);
  return `O que o robô leu na tela de produtos:\n${linhas.join('\n')}\nO que ele tentou:\n  ${historico.slice(-8).join('\n  ')}\n(detalhes em relatorios/${path.basename(arq)})`;
}

// ---------- uma venda ----------
async function processarVenda(page, linha) {
  const nome = linha.texto.slice(0, 90);

  // Detalhes da venda → "Emitir nota fiscal"
  // Espera a página da venda carregar; se ela carregou e não tem o botão, a nota já foi emitida
  // (a Stone some com o botão depois da emissão).
  const carregou = await ate(async () => RE_DETALHE.test(await textoDaTela(page)), 15);
  const abrir = carregou ? await ate(() => acharClicavel(page, RE_ABRIR_NOTA), 5) : null;
  if (!abrir) {
    const t = await textoDaTela(page);
    if (carregou || RE_JA_TEM_NOTA.test(t)) { salvarRegistro(linha.chave, { resultado: 'ja-tinha-nota' }); registrar(nome, 'JÁ TEM NOTA'); await voltarParaLista(page); return 'jatem'; }
    removerRegistro(linha.chave);
    registrar(nome, 'PULADA', '', `não achei "Emitir nota fiscal" — print ${await print(page, 'sem-botao')}`);
    await voltarParaLista(page);
    return 'pulada';
  }
  await abrir.click();
  marca('nota');

  // 1. Tipo de nota: NFC-e
  if (!(await ate(async () => RE_TELA_TIPO.test(await textoDaTela(page)) || RE_TELA_PRODUTOS.test(await textoDaTela(page)), 15))) {
    return falha(page, nome, 'a tela "Tipo de nota fiscal" não abriu', '', linha.chave);
  }
  if (RE_TELA_TIPO.test(await textoDaTela(page))) {
    const nfce = await primeiroVisivel(page.getByRole('radio', { name: /^nfc-e$/i }));
    if (nfce) await nfce.check({ force: true }).catch(() => {});
    else { const l = await primeiroVisivel(page.getByText(/^\s*nfc-e\s*$/i)); if (l) await l.click(); }
    const cont = await ate(() => botao(page, /^\s*continuar\s*$/i), 10);
    if (!cont) return falha(page, nome, 'não achei "Continuar" no tipo de nota', '', linha.chave);
    await cont.click();
  }

  // 2. Produtos
  if (!(await ate(async () => RE_TELA_PRODUTOS.test(await textoDaTela(page)), 15))) return falha(page, nome, 'a tela de produtos não abriu', '', linha.chave);
  await ate(async () => (await lerProdutos(page)).length > 0, 8, 200);
  const m = (await textoDaTela(page)).match(/valor da venda\s*R\$\s*([\d.]+,\d{2})/i);
  const valor = m ? centavos(m[1]) : centavos(linha.valor);
  const plano = planejar(valor);
  if (plano.erro) { salvarRegistro(linha.chave, { resultado: 'pulada', detalhe: plano.erro }); registrar(nome, 'PULADA', '', plano.erro); await voltarParaLista(page); return 'pulada'; }

  const aj = await ajustarProdutos(page, plano.itens);
  if (aj.erro) { if (aj.diag) console.log('\n' + aj.diag + '\n'); return falha(page, nome, aj.erro, plano.texto, linha.chave); }
  if (!(await ate(async () => RE_VALOR_BATE.test(await textoDaTela(page)), 6))) {
    return falha(page, nome, 'a Stone não mostrou "Valor bate com a venda"', plano.texto, linha.chave);
  }

  if (MODO_TESTE) {
    removerRegistro(linha.chave);
    registrar(nome, 'OK (teste)', plano.texto, `print ${await print(page, 'teste-produtos')}`);
    await voltarParaLista(page);
    return 'teste';
  }

  // 3 e 4. Continuar até a revisão e emitir. A partir do clique final a venda vai pro registro
  // (mesmo se der erro), para o robô nunca tentar de novo sozinho e duplicar.
  const antes = new Set((await textoDaTela(page)).split('\n').map((l) => l.trim()));
  let emitiu = false;
  for (let etapa = 0; etapa < 4 && !emitiu; etapa++) {
    const prox = await ate(async () => (await botao(page, RE_EMITIR_FINAL)) || (await botao(page, RE_CONTINUAR)), 15);
    if (!prox) return falha(page, nome, 'travou antes de emitir (nenhum botão para seguir)', plano.texto, linha.chave);
    const rotulo = (await prox.innerText().catch(() => '')).trim();
    if (RE_EMITIR_FINAL.test(rotulo)) emitiu = true;
    const telaAntes = await textoDaTela(page);
    await prox.click();
    if (!emitiu) await ate(async () => (await textoDaTela(page)) !== telaAntes, 10);
  }
  marca('emitir');
  if (!emitiu) return falha(page, nome, 'não achei o botão de emitir na revisão', plano.texto, linha.chave);
  salvarRegistro(linha.chave, { resultado: 'clicou-emitir', produtos: plano.texto });

  const fim = Date.now() + cfg.esperaMaximaEmissaoSegundos * 1000;
  while (Date.now() < fim) {
    await espera(300);
    const novas = (await textoDaTela(page)).split('\n').map((l) => l.trim()).filter((l) => l && !antes.has(l));
    const erro = novas.find((l) => RE_ERRO.test(l));
    if (erro) { salvarRegistro(linha.chave, { resultado: 'erro', produtos: plano.texto, detalhe: erro }); return falha(page, nome, erro, plano.texto, linha.chave); }
    const ok = novas.find((l) => RE_SUCESSO.test(l));
    if (ok) {
      marca('emitiu');
      salvarRegistro(linha.chave, { resultado: 'emitida', produtos: plano.texto });
      registrar(nome, 'EMITIDA', plano.texto, ok);
      await voltarParaLista(page);
      return 'emitida';
    }
  }
  salvarRegistro(linha.chave, { resultado: 'incerto', produtos: plano.texto });
  return falha(page, nome, 'cliquei em emitir mas não vi confirmação — confira em Notas Fiscais', plano.texto, linha.chave);
}

async function falha(page, nome, detalhe, produtos = '', chave = null) {
  if (chave && registro[chave] && registro[chave].resultado === 'em-andamento') removerRegistro(chave);
  registrar(nome, 'ERRO', produtos, `${detalhe} — print ${await print(page, 'erro')}`);
  await voltarParaLista(page);
  return 'erro';
}

// ---------- principal ----------
(async () => {
  console.log(`\n=== Robô ${ROBO} de notas Coquin — ${MODO_TESTE ? `TESTE em ${LIMITE} venda(s) (não emite nada)` : `EMISSÃO REAL (até ${LIMITE} notas)`} ===`);
  console.log(`Produtos: ${PRODUTOS.map((p) => `${p.nome} = ${reais(p.cent)}`).join(' | ')}\n`);

  const perfil = path.join(__dirname, ROBO > 1 ? `perfil-navegador-${ROBO}` : 'perfil-navegador');
  const opcoes = { headless: !!process.env.HEADLESS, viewport: null };
  let ctx;
  try { ctx = await chromium.launchPersistentContext(perfil, { ...opcoes, channel: 'chrome' }); }
  catch (e1) {
    try { ctx = await chromium.launchPersistentContext(perfil, opcoes); }
    catch {
      console.log(`\nNão consegui abrir o Chrome do robô ${ROBO}.`);
      console.log('Quase sempre é porque o Chrome deste robô ainda está aberto (de uma rodada anterior).');
      console.log(`→ Feche esse Chrome (Cmd + Q) e rode:  rm -f ${path.basename(perfil)}/Singleton*   e depois o comando do robô de novo.`);
      console.log(`→ Ou use outro número:  caffeinate -dims node robo.js --robo ${ROBO + 1} --limite 5000`);
      console.log(`\n(detalhe técnico: ${String(e1.message).split('\n')[0]})`);
      process.exit(1);
    }
  }
  const page = ctx.pages()[0] || await ctx.newPage();
  page.on('dialog', (d) => d.accept().catch(() => {}));
  await page.goto(process.env.ROBO_URL || cfg.urlInicial).catch(() => {});

  if (!process.env.ROBO_SEM_PAUSA) {
    await perguntar('1) Faça o login na Stone no navegador que abriu.\n' +
      '2) Vá em Vendas > Vendas feitas e escolha o período (ex.: Este mês).\n' +
      '3) Volte aqui e aperte ENTER. ');
  }
  urlLista = page.url();
  if (!(await ate(async () => (await linhasDaLista(page)).length > 0, 20))) {
    console.log('\nNão achei a lista de vendas nesta tela. Confira se está em Vendas > Vendas feitas.');
    await print(page, 'sem-lista');
  }

  const vistas = new Set();
  let errosSeguidos = 0;
  const cont = { emitida: 0, erro: 0, pulada: 0, teste: 0, jatem: 0 };
  const feitas = () => (MODO_TESTE ? cont.teste + cont.erro : cont.emitida);

  while (feitas() < LIMITE) {
    const linhas = await linhasDaLista(page);
    registro = lerRegistro();
    const alvo = linhas.find((l) => l.aprovada && !registro[l.chave] && !vistas.has(l.chave));
    if (!alvo) {
      if (await carregarMais(page, linhas)) continue;
      await print(page, 'fim-da-lista');
      console.log('\nNão há mais vendas para emitir nesta lista.');
      if (process.env.ROBO_SEM_PAUSA) break;
      const r = await perguntar('\n>>> Troque o período no navegador (ex.: o dia anterior), espere a lista carregar e aperte ENTER.\n>>> Para terminar, digite "sair" e ENTER. ');
      if (/^\s*sair/i.test(r)) break;
      urlLista = page.url();
      await ate(async () => (await linhasDaLista(page)).length > 0, 20);
      continue;
    }
    vistas.add(alvo.chave);
    salvarRegistro(alvo.chave, { resultado: 'em-andamento' });   // reserva: outro robô não pega esta venda
    marcas = {}; marca('inicio');
    histLista = await page.evaluate(() => history.length).catch(() => 0);
    await page.locator(`[data-robo-linha="${alvo.i}"]`).first().click();
    const r = await processarVenda(page, alvo);
    const tempo = fecharCronometro();
    if (tempo) console.log(`              ⏱ ${tempo}`);
    if (somas.n && somas.n % 20 === 0 && tempo) console.log('  ' + mediaCronometro());
    cont[r]++;
    errosSeguidos = r === 'erro' ? errosSeguidos + 1 : (r === 'emitida' || r === 'teste' ? 0 : errosSeguidos);
    if (r === 'erro' && cfg.pararNoPrimeiroErro) { console.log('\nParei no primeiro erro. Veja o print na pasta relatorios/.'); break; }
    if (errosSeguidos >= 5) {
      process.stdout.write('\x07');
      if (process.env.ROBO_SEM_PAUSA) break;
      const resp = await perguntar('\n>>> 5 erros seguidos. Confira o Chrome deste robô (a Stone deslogou? tela travada?).\n>>> Arrume, deixe na lista de vendas e aperte ENTER para continuar (ou digite "sair"). ');
      if (/^\s*sair/i.test(resp)) break;
      errosSeguidos = 0;
      urlLista = page.url();
    }
    await espera(cfg.pausaEntreNotasSegundos * 1000);
  }

  console.log(MODO_TESTE
    ? `\nResumo do teste: ${cont.teste} ok, ${cont.erro} erro(s), ${cont.pulada} pulada(s), ${cont.jatem} já tinham nota. Nada foi emitido.`
    : `\nResumo: ${cont.emitida} emitida(s), ${cont.erro} erro(s), ${cont.pulada} pulada(s) para fazer à mão, ${cont.jatem} já tinham nota.`);
  if (somas.n) console.log(mediaCronometro());
  console.log(`Relatório: ${arquivoRelatorio}\n`);
  if (!process.env.ROBO_SEM_PAUSA) await perguntar('Aperte ENTER para fechar o navegador. ');
  await ctx.close();
})().catch((e) => { console.error('\nO robô parou com erro:', e.message); process.exit(1); });
