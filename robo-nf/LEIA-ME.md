# Robô de notas fiscais (Stone)

Clica em **"gerar nota"** venda por venda no **site da Stone**, no seu computador.
Você faz o login; o robô só repete os cliques e anota tudo numa planilha.

## Instalar (uma vez só)

1. Instale o **Node.js** (versão LTS): https://nodejs.org
2. Baixe esta pasta `robo-nf` para o computador.
3. Abra o terminal **dentro da pasta** e rode:
   ```
   npm install
   ```
   O robô usa o **Google Chrome** já instalado. Se não tiver Chrome, rode também
   `npx playwright install chromium`.

## Antes de tudo: os 2 produtos

No `config.json`, em `"produtos"`, troque os textos `TROQUE: ...` pelo **nome de cada
produto exatamente como aparece na tela da Stone** ao gerar a nota:

```json
"produtos": [
  { "preco": 30, "textoNaTela": "nome do produto de 30" },
  { "preco": 35, "textoNaTela": "nome do produto de 35" }
]
```

O robô lê o valor da venda (R$) e escolhe sozinho:

| Venda | O robô faz |
|---|---|
| R$ 35 | 1× produto de 35 |
| R$ 30 | 1× produto de 30 |
| R$ 70 | 2× produto de 35 (preenche a quantidade) |
| R$ 60 | 2× produto de 30 |
| R$ 65 (30 + 35), R$ 35,50, desconto… | **pula** e marca `PULADA` no relatório para fazer à mão |

Ele só confirma a nota **depois** de clicar no produto certo. Se não achar o produto
na tela, não confirma nada. Sem os nomes preenchidos, ele não emite (só o teste roda).

## Usar

**Sempre comece pelo teste** (não emite nada):
```
npm run teste
```
1. Abre um navegador → faça o login na Stone (senha + código).
2. Vá até a **lista de vendas** onde aparece o botão de gerar nota.
3. Volte ao terminal e aperte **ENTER**.
4. O robô **destaca em rosa** os botões que ele clicaria e lista cada venda com o
   **produto e a quantidade** que escolheria. Confira se está tudo certo.

**Emitir de verdade:**
```
npm run emitir
```
Emite até o `limiteDeNotas` do `config.json` (começa em **20**). Para uma rodada
menor: `node robo.js --limite 3`. **Na primeira vez, use `--limite 1`** e confira no
site da Stone se a nota saiu certinha.

O login fica salvo na pasta `perfil-navegador/` (só no seu computador). Apague a pasta
para sair da conta.

## Relatório

Cada rodada gera em `relatorios/` uma planilha `notas-....csv` (abre no Excel) com
cada venda, o produto escolhido e o resultado: `emitida`, `PULADA` (fazer à mão) ou `ERRO`. Em erro, salva um print da tela.

## Segurança contra nota duplicada

- Cada venda é clicada **no máximo uma vez** por rodada.
- Só conta como emitida quando aparece a mensagem de sucesso na tela.
- **Para no primeiro erro** (`pararNoPrimeiroErro`), para você olhar antes de seguir.
- Se algo der errado, **feche o navegador** — o robô para na hora.

## Se o robô não achar os botões

Os textos da tela ficam no `config.json` e podem ser ajustados:

| Campo | O que é |
|---|---|
| `botaoGerarNota` | texto do botão em cada venda (ex.: "Gerar nota") |
| `botaoConfirmar` | botão da janelinha de confirmação (ex.: "Emitir") |
| `textoSucesso` / `textoErro` | mensagens que a Stone mostra depois |
| `botaoFechar` | botão para fechar o aviso (ex.: "Fechar", "OK") |
| `botaoProximaPagina` | botão de próxima página / carregar mais |

Separe opções com `|`. Se ainda assim não funcionar, rode `npm run gravar`, faça
**uma** emissão manualmente na janela que abrir e mande o código que aparecer
(e um print da tela, sem dados sensíveis) — com isso dá para ajustar o robô.
