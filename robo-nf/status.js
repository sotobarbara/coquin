// Resumo por dia do que o robô já fez.  Uso:  node status.js   (ou: node status.js 11  para escolher o mês)
const fs = require('fs');
const path = require('path');

const arq = path.join(__dirname, 'registro-notas.json');
const reg = fs.existsSync(arq) ? JSON.parse(fs.readFileSync(arq, 'utf8')) : {};
const MESES = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };

const dias = {};
for (const [chave, v] of Object.entries(reg)) {
  const m = chave.match(/(\d{1,2}) (jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\w* (\d{4})/i);
  if (!m) continue;
  const id = `${m[3]}-${String(MESES[m[2].toLowerCase()]).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = (dias[id] = dias[id] || { emitida: 0, ja: 0, mao: 0, outro: 0 });
  if (v.resultado === 'emitida') d.emitida++;
  else if (v.resultado === 'ja-tinha-nota') d.ja++;
  else if (v.resultado === 'pulada' || v.resultado === 'erro') d.mao++;
  else d.outro++;
}

const hoje = new Date();
const mes = Number(process.argv[2]) || (Object.keys(dias).sort().pop() || '').slice(5, 7) * 1 || hoje.getMonth() + 1;
const ano = Number((Object.keys(dias).find((k) => Number(k.slice(5, 7)) === mes) || `${hoje.getFullYear()}`).slice(0, 4));
const ultimo = new Date(ano, mes, 0).getDate();

console.log(`\nResumo do robô — ${String(mes).padStart(2, '0')}/${ano}`);
console.log('(compare a coluna "vistas" com o "Total de vendas" da Stone filtrando o mesmo dia)\n');
console.log('dia    | vistas | emitidas | já tinham | fazer à mão | situação');
console.log('-------+--------+----------+-----------+-------------+------------------------');
let tot = { v: 0, e: 0, j: 0, m: 0 };
for (let dia = 1; dia <= ultimo; dia++) {
  const id = `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
  const d = dias[id];
  const nome = `${String(dia).padStart(2, '0')}/${String(mes).padStart(2, '0')}`;
  if (!d) { console.log(`${nome}  |      - |        - |         - |           - | NÃO COMEÇADO`); continue; }
  const vistas = d.emitida + d.ja + d.mao + d.outro;
  tot.v += vistas; tot.e += d.emitida; tot.j += d.ja; tot.m += d.mao;
  const sit = d.mao ? `${d.mao} p/ fazer à mão` : 'ok (confira o total)';
  console.log(`${nome}  | ${String(vistas).padStart(6)} | ${String(d.emitida).padStart(8)} | ${String(d.ja).padStart(9)} | ${String(d.mao).padStart(11)} | ${sit}`);
}
console.log('-------+--------+----------+-----------+-------------+------------------------');
console.log(`total  | ${String(tot.v).padStart(6)} | ${String(tot.e).padStart(8)} | ${String(tot.j).padStart(9)} | ${String(tot.m).padStart(11)} |`);
console.log('\nPara ver quais vendas fazer à mão: veja o comando do pendentes.txt.\n');
