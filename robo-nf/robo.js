// Robô de notas fiscais da Coquin — clica em "gerar nota" venda por venda no site da Stone.
//
// Uso:
//   node robo.js --teste     só mostra (e destaca na tela) as vendas que receberiam nota. Não emite nada.
//   node robo.js             emite de verdade, até o "limiteDeNotas" do config.json.
//   node robo.js --limite 5  emite no máximo 5 nesta rodada.
//
// O login é sempre feito por você, no navegador que o robô abre. O robô não guarda senha;
// o navegador guarda a sessão na pasta perfil-navegador/ (apague a pasta para sair da conta).

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const MODO_TESTE = args.includes('--teste');
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, process.env.ROBO_CONFIG || 'config.json'), 'utf8'));
const iLimite = args.indexOf('--limite');
const LIMITE = iLimite >= 0 ? Number(args[iLimite + 1]) : cfg.limiteDeNotas;

const re = (s) => new RegExp(s, 'i');
const RE_GERAR = re(cfg.botaoGerarNota);
const RE_CONFIRMAR = re(cfg.botaoConfirmar);
const RE_SUCESSO = re(cfg.textoSucesso);
const RE_ERRO = re(cfg.textoErro);
const RE_FECHAR = re(cfg.botaoFechar);
const RE_PROXIMA = cfg.botaoProximaPagina ? re(cfg.botaoProximaPagina) : null;

const pasta = path.join(__dirname, 'relatorios');
fs.mkdirSync(pasta, { recursive: true });
const carimbo = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const arquivoRelatorio = path.join(pasta, `notas-${carimbo}${MODO_TESTE ? '-teste' : ''}.csv`);
fs.writeFileSync(arquivoRelatorio, '﻿horario;venda;resultado;detalhe\n');
const registrar = (venda, resultado, detalhe = '') => {
  const limpa = (t) => String(t).replace(/[;\n\r]+/g, ' ').trim();
  fs.appendFileSync(arquivoRelatorio, `${new Date().toLocaleString('pt-BR')};${limpa(venda)};${resultado};${limpa(detalhe)}\n`);
  console.log(`  ${resultado.padEnd(10)} ${venda}${detalhe ? ' — ' + detalhe : ''}`);
};

const perguntar = (texto) => new Promise((ok) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question(texto, (r) => { rl.close(); ok(r); });
});
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Acha, na página e em iframes, os botões visíveis de "gerar nota" e o texto da linha da venda de cada um.
async function acharBotoesGerar(page) {
  const achados = [];
  for (const frame of page.frames()) {
    const itens = await frame.evaluate((fonte) => {
      const rx = new RegExp(fonte, 'i');
      const visivel = (el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
      };
      const candidatos = [...document.querySelectorAll('button, a, [role=button], [role=menuitem]')]
        .filter((el) => visivel(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true'
          && rx.test((el.innerText || el.getAttribute('aria-label') || '').trim()));
      return candidatos.map((el, i) => {
        // A "linha" da venda: o ancestral mais próximo que tenha mais texto que o botão.
        let linha = el.closest('tr, li, [role=row], article');
        if (!linha) {
          linha = el;
          for (let n = 0; n < 6 && linha.parentElement; n++) {
            linha = linha.parentElement;
            if ((linha.innerText || '').length > (el.innerText || '').length + 15) break;
          }
        }
        el.setAttribute('data-robo-nf', String(i));
        return { indice: i, venda: (linha.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 160) };
      });
    }, RE_GERAR.source).catch(() => []);
    for (const it of itens) achados.push({ ...it, frame });
  }
  return achados;
}

async function botaoVisivel(page, rx) {
  for (const frame of page.frames()) {
    const loc = frame.getByRole('button', { name: rx });
    const n = await loc.count().catch(() => 0);
    for (let i = n - 1; i >= 0; i--) {
      if (await loc.nth(i).isVisible().catch(() => false)) return loc.nth(i);
    }
  }
  return null;
}

async function textoNaTela(page) {
  const partes = [];
  for (const frame of page.frames()) partes.push(await frame.evaluate(() => document.body?.innerText || '').catch(() => ''));
  return partes.join('\n');
}

// Depois de clicar em "gerar nota": confirma se pedir e espera a mensagem de sucesso/erro.
async function concluirEmissao(page, textoAntes) {
  const fim = Date.now() + cfg.esperaMaximaPorNotaSegundos * 1000;
  let confirmou = false;
  while (Date.now() < fim) {
    await espera(700);
    if (!confirmou) {
      const conf = await botaoVisivel(page, RE_CONFIRMAR);
      if (conf) { await conf.click(); confirmou = true; continue; }
    }
    // Só conta mensagens que apareceram depois do clique.
    const novo = (await textoNaTela(page)).split('\n').filter((l) => l.trim() && !textoAntes.has(l.trim()));
    const erro = novo.find((l) => RE_ERRO.test(l));
    if (erro) return { ok: false, detalhe: erro.trim().slice(0, 200) };
    const ok = novo.find((l) => RE_SUCESSO.test(l));
    if (ok) return { ok: true, detalhe: ok.trim().slice(0, 200) };
  }
  return { ok: false, detalhe: 'sem confirmação de sucesso dentro do tempo — confira no site' };
}

async function fecharAvisos(page) {
  for (let i = 0; i < 3; i++) {
    const b = await botaoVisivel(page, RE_FECHAR);
    if (!b) return;
    await b.click().catch(() => {});
    await espera(500);
  }
}

(async () => {
  console.log(`\n=== Robô de notas Coquin — ${MODO_TESTE ? 'MODO TESTE (não emite nada)' : `EMISSÃO REAL (até ${LIMITE} notas)`} ===\n`);

  const opcoes = { headless: !!process.env.HEADLESS, viewport: null };
  let ctx;
  try {
    ctx = await chromium.launchPersistentContext(path.join(__dirname, 'perfil-navegador'), { ...opcoes, channel: 'chrome' });
  } catch {
    ctx = await chromium.launchPersistentContext(path.join(__dirname, 'perfil-navegador'), opcoes);
  }
  const page = ctx.pages()[0] || await ctx.newPage();
  await page.goto(process.env.ROBO_URL || cfg.urlInicial).catch(() => {});

  if (!process.env.ROBO_SEM_PAUSA) {
    await perguntar('1) Faça o login na Stone no navegador que abriu.\n2) Vá até a tela com a lista de vendas (com os botões de gerar nota).\n3) Volte aqui e aperte ENTER. ');
  }
  const urlLista = page.url();

  const feitas = new Set();   // vendas já tratadas nesta rodada (evita nota duplicada)
  let emitidas = 0, erros = 0;

  while (emitidas < LIMITE) {
    let botoes = (await acharBotoesGerar(page)).filter((b) => !feitas.has(b.venda));

    if (MODO_TESTE) {
      await Promise.all(page.frames().map((f) => f.evaluate(() =>
        document.querySelectorAll('[data-robo-nf]').forEach((el) => { el.style.outline = '3px solid #ff3b6b'; })).catch(() => {})));
      botoes.forEach((b) => registrar(b.venda, 'emitiria'));
      await page.screenshot({ path: path.join(pasta, `teste-${carimbo}.png`), fullPage: true }).catch(() => {});
      console.log(`\nEncontrei ${botoes.length} venda(s) com botão de gerar nota nesta tela (destacadas em rosa no navegador).`);
      if (!botoes.length) console.log('Nenhum botão encontrado: ajuste "botaoGerarNota" no config.json com o texto exato do botão.');
      break;
    }

    if (!botoes.length) {
      const prox = RE_PROXIMA && await botaoVisivel(page, RE_PROXIMA);
      if (prox) { await prox.click(); await espera(2500); continue; }
      console.log('\nNão há mais vendas sem nota nesta tela.');
      break;
    }

    const alvo = botoes[0];
    feitas.add(alvo.venda);
    const textoAntes = new Set((await textoNaTela(page)).split('\n').map((l) => l.trim()));
    await alvo.frame.locator(`[data-robo-nf="${alvo.indice}"]`).click();
    const r = await concluirEmissao(page, textoAntes);

    if (r.ok) { emitidas++; registrar(alvo.venda, 'emitida', r.detalhe); }
    else {
      erros++;
      registrar(alvo.venda, 'ERRO', r.detalhe);
      await page.screenshot({ path: path.join(pasta, `erro-${carimbo}-${erros}.png`), fullPage: true }).catch(() => {});
      if (cfg.pararNoPrimeiroErro) { console.log('\nParei no primeiro erro (pararNoPrimeiroErro = true). Veja o print na pasta relatorios/.'); break; }
    }

    await fecharAvisos(page);
    if (page.url() !== urlLista) await page.goto(urlLista).catch(() => {});
    await espera(cfg.pausaEntreNotasSegundos * 1000);
  }

  if (!MODO_TESTE) console.log(`\nResumo: ${emitidas} emitida(s), ${erros} erro(s). Limite desta rodada: ${LIMITE}.`);
  console.log(`Relatório: ${arquivoRelatorio}\n`);
  if (!process.env.ROBO_SEM_PAUSA) await perguntar('Aperte ENTER para fechar o navegador. ');
  await ctx.close();
})().catch((e) => { console.error('\nO robô parou com erro:', e.message); process.exit(1); });
