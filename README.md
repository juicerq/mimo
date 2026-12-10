<div align="center">

<img src="docs/images/icon.svg" width="112" alt="Rosto de um Bot do mimo">

# mimo

**Um bot para cada coisa da sua vida.**<br>
Bots pessoais num app de desktop. Cada um tem nome, memória e uma conversa que nunca se perde. O propósito aparece com o uso.

![Electron](https://img.shields.io/badge/Electron-desktop-141414?style=flat-square&logo=electron&logoColor=white)
![Bun](https://img.shields.io/badge/Bun-1.4-141414?style=flat-square&logo=bun&logoColor=white)
![Effect](https://img.shields.io/badge/Effect-4-141414?style=flat-square)
![SQLite](https://img.shields.io/badge/SQLite-local-141414?style=flat-square&logo=sqlite&logoColor=white)

<br>

<img src="docs/images/hero.png" alt="mimo com o Bot Contas da casa aberto: ele compara as faturas de luz numa tabela, pergunta ao Bot Viagem pra Lisboa quando a casa fica vazia e cria uma rotina. À direita, o Propósito, o Modelo e o esforço do Bot">

</div>

<br>

## Destaques

- **O propósito se escreve sozinho.** Você cria o Bot só com um nome. Quando ele vê um padrão nos seus pedidos, escreve o Propósito, e você edita em Sobre o bot.
- **A conversa nunca recomeça.** O Registro só cresce. Quando passa de 80% do modelo, a parte antiga vira um Resumo e continua pesquisável pelo Bot.
- **O Registro é seu, não do modelo.** O mimo guarda a conversa e conta ela de novo para o modelo que você escolher, então dá para trocar do Claude para o ChatGPT no meio da conversa sem perder o fio.
- **Sem chave de API.** Os Bots usam a assinatura do Claude e a do ChatGPT que você já tem logadas nas CLIs `claude` e `codex`.
- **Um freio só.** O Bot age direto e registra cada ação. Só o envio de e-mail espera o seu ok.
- **Tudo local.** Bots, conversas, memória e rotinas ficam em `~/.mimo`, sem servidor.

## O que um Bot faz

| Parte | O que faz |
| --- | --- |
| Computador | Roda `bash`, lê e edita arquivos a partir da sua pasta pessoal |
| Navegador | Abre páginas, clica e preenche. Quando o site pede senha ou captcha, ele te passa o Navegador e espera |
| Pesquisa web | Usa a busca do próprio Claude ou do ChatGPT, sem chave nem serviço à parte |
| Gmail | Lê os não lidos, escreve Rascunhos e responde. Enviar pede Aprovação |
| Rotinas | Roda um pedido a cada tantos minutos enquanto o app está aberto |
| Memória | Guarda fatos e preferências que valem depois de um Resumo |
| Imagens | Você cola uma imagem no campo de mensagem e ela vai junto com o texto |

## Bots conversam entre si

Qualquer Bot pergunta a outro pelo nome com `ask_bot`. Quem perguntou continua com você, e a resposta chega depois num Turno novo. Os Bots leem o Propósito dos outros para saber a quem perguntar.

A linha "Perguntou para" no meio da conversa abre a Conversa entre bots. Você lê e não escreve.

<p align="center"><img src="docs/images/conversa-entre-bots.png" alt="Conversa entre bots: Contas da casa pergunta em que datas a casa fica vazia, e Viagem pra Lisboa responde de 12 a 19 de outubro"></p>

A corrente de perguntas para em três Bots, e um Bot que já está nela não pode ser perguntado de volta.

## Instalar

Precisa do [Bun](https://bun.sh) e de pelo menos uma assinatura já logada na máquina: o Claude Code (`claude`) ou o Codex (`codex`, com a conta do ChatGPT). O mimo não pede chave de API para os modelos: ele usa a conta que a CLI já tem.

```sh
git clone https://github.com/juicerq/mimo
cd mimo
bun install
bun run build
cd apps/desktop && bun link
mimo
```

O `bun install` só baixa o binário do Electron: o banco usa o `node:sqlite` que o Electron já traz, então não há módulo nativo para compilar. O `bun link` dá o comando `mimo`. Para atualizar, puxe o repo e rode `bun run build` de novo.

Os modelos aparecem em Configurações › Contas e no Sobre o bot, lidos ao vivo de cada assinatura. Se faltar uma conta, Configurações › Contas mostra o estado e leva ao login. `MIMO_MODEL` (como `codex/gpt-5.5`) e `MIMO_EFFORT` escolhem o modelo dos Bots novos.

As chaves ficam em `~/.mimo/.env`, no formato do [`.env.example`](.env.example). O Gmail precisa de um cliente OAuth do tipo App para computador, criado no Google Cloud com a Gmail API ativa; a autorização volta para `127.0.0.1:53682`.

O `~/.mimo/MIMO.md` é a instrução que vale para todos os Bots. O mimo lê o arquivo a cada Turno, então uma edição vale no Turno seguinte.

## Desenvolvimento

```sh
bun run dev
bun run check
```

O `dev` usa dados próprios em `.data-desktop`, separados dos seus Bots reais. O `check` roda o oxlint, o typecheck com o language service do Effect e o knip; o CI roda o mesmo comando e exige a árvore limpa. O [`CONTEXT.md`](CONTEXT.md) explica o domínio e diz qual arquivo é dono de cada parte: leia antes de mexer no código. O desenho do app está em [`docs/arquitetura-effect.md`](docs/arquitetura-effect.md) e as regras de escrita em [`CODE_STANDARDS.md`](CODE_STANDARDS.md). Para mudar o banco, escreva uma migração nova em `apps/agent/src/migrations.ts`: o banco que já está em `~/.mimo` é um contrato.

A verificação não tem suíte: ela é dirigir o app de verdade, sem janela na sua tela. A receita por feature está em [`.agents/skills/verify-mimo`](.agents/skills/verify-mimo).

<details>
<summary>Como funciona por dentro</summary>

<br>

| Parte | Como |
| --- | --- |
| Agente | Services em [Effect](https://effect.website) no processo principal do Electron (`apps/agent`) |
| Modelos | O Claude pelo `@anthropic-ai/claude-agent-sdk` e o Codex pelo `codex app-server`, ambos com a assinatura já logada. As tools do mimo chegam a eles por um servidor MCP local, em `127.0.0.1` |
| Tela | `effect/ui` em `apps/desktop`, falando com o agente por RPC do Effect sobre `MessagePort` (`packages/contracts`) |
| Dados | `~/.mimo/mimo.sqlite` por `effect/sql`, sobre o `node:sqlite` do Electron. `MIMO_DATA_DIR` troca o lugar |
| Landing page | `apps/site`, servida com `bun run --filter @mimo/site dev` |

</details>

<br>

<div align="center">
<sub>As imagens usam a interface real do mimo com dados de exemplo.</sub>
</div>
