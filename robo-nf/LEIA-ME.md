# Robô de notas fiscais (Stone)

Emite as notas no **site da Stone**, venda por venda, fazendo o mesmo caminho que você:

**Vendas › Vendas feitas › venda › Emitir nota fiscal › NFC-e › Produtos › Dados do consumidor › Revisão › Emitir**

## Produto certo pelo valor

Configurado no `config.json` (já vem preenchido):

| Venda | O robô marca |
|---|---|
| R$ 30 | 1× Gelato 2 bolas |
| R$ 35 | 1× Gelato 3 bolas |
| R$ 65 | 1× Gelato 2 bolas + 1× Gelato 3 bolas |
| R$ 70 | 2× Gelato 3 bolas |
| R$ 60 | 2× Gelato 2 bolas |
| R$ 33, R$ 35,50, desconto… | **pula** (`PULADA` no relatório) — fazer à mão |

Ele desmarca o que a Stone sugeriu errado, ajusta a quantidade no **+ / −** e só segue
quando a Stone mostra **"Valor bate com a venda"**. Se o preço de um produto mudar na
Stone, ele para e avisa (atualize o `config.json`).

## Instalar (uma vez)

Node.js instalado → no Terminal, dentro da pasta `robo-nf`:
```
npm install
```

## Usar

1. **Teste** (não emite nada — vai até a tela de produtos em 3 vendas, marca e volta):
   ```
   npm run teste
   ```
   Faça o login, vá em **Vendas › Vendas feitas**, escolha o período e aperte ENTER.
   Confira no relatório/prints se os produtos estão certos.
2. **Primeira emissão real: só 1 nota**, e confira em **Notas Fiscais** na Stone:
   ```
   node robo.js --limite 1
   ```
3. Daí em diante:
   ```
   npm run emitir
   ```
   (até 20 por rodada — mude `limiteDeNotas` no `config.json`, ou use `--limite 50`).

Para parar a qualquer momento: feche o navegador ou aperte `Ctrl + C` no Terminal.

## Contra nota duplicada

- Toda venda em que o robô clicou em **Emitir** fica anotada em `registro-notas.json`
  e **nunca é tentada de novo** pelo robô (mesmo se deu erro — aí você confere à mão).
- Se na venda não aparecer **"Emitir nota fiscal"** (ex.: aparece "Ver nota"), ele
  marca `JÁ TEM NOTA` e pula.
- Para no primeiro erro (`pararNoPrimeiroErro`) e salva um print em `relatorios/`.

## Relatório

`relatorios/notas-....csv` (abre no Excel): cada venda, os produtos marcados e o
resultado — `EMITIDA`, `PULADA`, `JÁ TEM NOTA` ou `ERRO`.

## Vários robôs ao mesmo tempo (mais rápido)

Abra uma aba do Terminal para cada robô (`Cmd + T`), entre na pasta e rode:
```
caffeinate -dims node robo.js --robo 1 --limite 500
caffeinate -dims node robo.js --robo 2 --limite 500
caffeinate -dims node robo.js --robo 3 --limite 500
```
- Cada robô abre o seu próprio Chrome (faça o login em cada um na primeira vez).
- **Escolha um dia diferente em cada um** (ex.: robô 1 = dia 24, robô 2 = dia 23, robô 3 = dia 22).
- Eles dividem o mesmo registro: cada venda é reservada por quem pegou primeiro, então
  um não emite a nota do outro.
- Total emitido (todos os robôs): `grep -c '"emitida"' registro-notas.json`
