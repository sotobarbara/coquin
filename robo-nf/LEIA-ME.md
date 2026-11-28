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

## Usar

**Sempre comece pelo teste** (não emite nada):
```
npm run teste
```
1. Abre um navegador → faça o login na Stone (senha + código).
2. Vá até a **lista de vendas** onde aparece o botão de gerar nota.
3. Volte ao terminal e aperte **ENTER**.
4. O robô **destaca em rosa** os botões que ele clicaria e lista as vendas.
   Confira se são as vendas certas.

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
cada venda e o resultado: `emitida` ou `ERRO`. Em erro, salva um print da tela.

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
