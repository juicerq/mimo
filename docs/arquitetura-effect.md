# O mimo em Effect

Este documento descreve para onde o mimo vai: todo o código que tem efeito colateral passa a ser Effect, os provedores passam a ser as assinaturas que a pessoa já tem nas CLIs do Claude e do Codex, a ponte entre o processo principal e a tela passa a ser o RPC do Effect, e a tela passa a ser `effect/ui`. As regras de como escrever esse código estão em [CODE_STANDARDS.md](../CODE_STANDARDS.md); aqui fica o desenho.

## Decisões fechadas

| Assunto | Decisão |
| --- | --- |
| Alcance | Agente, processo principal e tela, tudo em Effect 4 |
| Ponte main ↔ tela | RPC do Effect (`effect/rpc`) sobre `MessagePort`; o oRPC sai |
| Tela | `effect/ui` e `effect/ui/kit`; React, TanStack Query e base-ui saem |
| Motor dos Turnos | Pi sai; entram um adaptador do Claude (`@anthropic-ai/claude-agent-sdk`) e um do Codex (`codex app-server`), no modelo do t3code |
| Dono da memória | O mimo. O Registro é a verdade; a sessão do provedor é cache |
| Provedores | Claude e Codex, pelas assinaturas já autenticadas nas CLIs. OpenCode Zen e Go saem |
| Banco | `effect/sql` com `@effect/sql-sqlite-node`; Drizzle sai |
| Validação | `Schema` em todo lugar; zod sai |
| Entrega | Em etapas, uma branch por etapa, entregues juntas no fim |

## As três partes

```mermaid
flowchart LR
  subgraph Tela [Tela: effect/ui]
    UI[componentes] --> RC[RpcClient]
  end
  subgraph Main [Processo principal]
    RS[RpcServer] --> AG[Agente: services e layers]
    AG --> PV[Provedores]
    AG --> DB[(mimo.sqlite)]
    EL[Electron: janela, Navegador, imagens] --> AG
  end
  subgraph CLIs [Assinaturas da pessoa]
    CL[claude]
    CX[codex app-server]
  end
  RC <-->|MessagePort| RS
  PV --> CL
  PV --> CX
```

- `packages/contracts`: só `Schema` e o `RpcGroup`. É o que a tela e o processo principal combinam; nada de Node nem de Electron entra aqui, então a tela importa sem arrastar o agente.
- `apps/agent`: o agente. Núcleo puro mais services, sem saber de Electron. Roda em Node.
- `apps/desktop/src/main`: a borda do Electron. Monta o `ManagedRuntime` do processo, fornece as layers que só existem no Electron (a vista do Navegador, o protocolo de imagens, a janela) e serve o `RpcGroup`.
- `apps/desktop/src/renderer`: a tela em `effect/ui`, com um `RpcClient` sobre a `MessagePort`.

## Núcleo puro e borda

O núcleo decide e a borda executa. São núcleo, sem o tipo `Effect`, só `Schema`, `Result` e `Option`:

- as marcas do Registro (`[resumo]`, `[rotina: x]`, `[pergunta de x]`, `[imagem: h.png]`) e a leitura delas;
- o Selo: quais chamadas ficaram sem resultado;
- a Compactação: onde cortar a Janela, quando está cheia, quando o prompt passa da metade;
- a tradução de um evento do provedor em fatos do Registro;
- a agenda das Rotinas: quando é o próximo disparo;
- o catálogo: quais esforços um modelo aceita e qual é o padrão;
- a Passagem: como a Janela vira texto para abrir uma sessão nova num provedor.

Todo o resto é borda e é Effect: o banco, os arquivos, o Gmail, a Exa, o processo do `claude` e do `codex`, o Navegador, as Rotinas, as Aprovações, a Conversa, a janela e a ponte com a tela.

## Os services do agente

Cada service é um módulo com `Interface`, `Service` e `layer`, como manda o CODE_STANDARDS. Os principais:

| Service | Esconde |
| --- | --- |
| `Home` | onde fica a Casa, o `.env`, o `MIMO_DATA_DIR` |
| `Database` | o `SqlClient` do SQLite, os pragmas e as migrações |
| `Bots` | a tabela de Bots, nomes únicos, apagar com tudo que pertence ao Bot |
| `Records` | as tabelas do Registro, das entregas, das Falas e das Compactações |
| `Conversations` | quais Conversas estão abertas; cada uma é um recurso com escopo próprio |
| `Providers` | qual adaptador atende um Modelo do Bot, o catálogo de modelos e o estado das contas |
| `Claude`, `Codex` | o processo da CLI, o protocolo e a tradução dos eventos |
| `Toolkit` | as tools do mimo, com entrada e saída em `Schema` e erros com nome |
| `Approvals` | a fila de Aprovações de uma Conversa |
| `Browser` | as sessões do Navegador; a vista concreta vem do Electron por layer |
| `Gmail` | o OAuth, os tokens em cache e a API, sobre `HttpClient` |
| `WebSearch` | a busca na Exa, sobre `HttpClient` |
| `Memory`, `Routines`, `Images`, `Rules`, `Actions` | cada um a sua tabela ou pasta |
| `Logins` | os logins em andamento (Gmail e o login do Codex pelo app-server) |

`AgentLayer` junta todos e é a única coisa que o processo principal precisa conhecer do agente, além do `RpcGroup`.

## A Conversa como recurso

Hoje a `Conversation` controla o Turno com `Promise`, `AbortController`, contadores e flags (`stopped`, `closed`, `fault`, `accepting`, `running`). Em Effect, cada uma dessas coisas tem um dono natural:

| Hoje | Em Effect |
| --- | --- |
| `openOnce` com dois `Map` | `LayerMap` com chave na Conversa, ou um `RcMap`: abrir duas vezes devolve a mesma, fechar libera |
| `running: Promise` e `execution.cancel()` | o Turno é uma fiber num `FiberHandle`; parar é `Fiber.interrupt` |
| `accepting` encadeado à mão | um `Semaphore` de uma licença em volta de aceitar uma entrega |
| `watchers` e `watch()` com `Promise.withResolvers` | um `PubSub` de mudanças; `watch` é um `Stream` da fotografia seguida dos fatos novos |
| `Approvals` com `resolve` guardado | uma fila de `Deferred`; interromper o Turno recusa todas no finalizador |
| `close()` | fechar o `Scope` da Conversa interrompe o Turno, as perguntas a outros Bots e o Navegador, na ordem inversa |
| `fault` | uma falha de gravação vira um erro com nome (`Records.Failed`) que derruba a Conversa e aparece na tela |

O motivo de uma interrupção (`user`, `message`, `closed`) continua gravado no Turno antes de interromper a fiber, porque é fato do Registro e não do runtime.

Uma pergunta a outro Bot (`ask_bot`) abre a Conversa entre bots no escopo de quem perguntou. Quando a pessoa muda o pedido, interromper o Turno interrompe a fiber da pergunta, e a resposta que chega depois só vira Turno novo se o pedido de origem ainda é o atual, como hoje.

## Provedores

```mermaid
sequenceDiagram
  participant T as Turno
  participant P as Providers
  participant A as Adaptador
  participant C as CLI
  T->>P: run(bot, janela, tools)
  P->>A: sessão para (Conversa, modelo)
  alt sessão viva e mesmo modelo
    A->>C: retoma e manda só a entrega nova
  else sessão nova
    A->>C: abre com prompt de sistema e a Passagem
  end
  C-->>A: eventos nativos
  A-->>T: Stream de Provider.Event
  C->>A: chamada de tool do mimo
  A->>T: Toolkit executa e devolve
```

`Provider.Interface` é o contrato que os dois adaptadores cumprem:

- `models`: o catálogo do provedor, cada modelo com nome, janela de contexto, se lê imagem e os esforços que aceita;
- `account`: se a CLI está autenticada e em qual conta;
- `turn(input)`: um `Stream<Provider.Event, Provider.Failed, Scope>` com texto de rascunho, chamada de tool, resultado de tool, uso de tokens e o fim. Interromper o stream interrompe o Turno no provedor;
- `complete(input)`: uma resposta sem tools, para escrever o Resumo.

`Provider.Event` é do mimo, não do Claude nem do Codex. O Registro grava esses eventos e nunca o formato nativo de um provedor, e é isso que deixa trocar de modelo no meio da conversa.

**Claude.** O adaptador usa `query()` do `@anthropic-ai/claude-agent-sdk`, que roda a CLI `claude` com o login que a pessoa já tem. As tools do mimo entram por `createSdkMcpServer`, no mesmo processo. O prompt de sistema é o do mimo, inteiro. A sessão é retomada por `resume` enquanto o modelo não muda.

**Codex.** O adaptador abre `codex app-server` como processo filho, fala JSON-RPC por stdio e usa `thread/start` com `baseInstructions` e `dynamicTools` para as tools do mimo. A Passagem entra por `thread/inject_items`. O cliente do protocolo vem do pacote `effect-codex-app-server` do t3code, que é MIT; ele entra em `packages/codex-app-server` com o aviso de licença.

**Tools nativas e tools do mimo.** O que o provedor já faz bem e não é do domínio do mimo vem do provedor: o computador (bash, ler, escrever e editar arquivos) e a busca na web. O que é do domínio do mimo vem do `Toolkit`: `send_message`, Memória, `search_history`, Rotinas, `list_bots`, `set_purpose`, `ask_bot`, Gmail e `browse`. As tools nativas rodam sem pedir permissão, a partir da pasta pessoal, como o computador roda hoje. A Aprovação continua só no `send_email`, dentro do `Toolkit`.

**A Passagem.** Quando o mimo abre uma sessão nova (primeiro Turno, troca de modelo, sessão perdida ou depois de um Resumo), ele transforma a Janela em texto: o Resumo mais novo e os Turnos seguintes, com as entregas, as Falas e as tools resumidas, dentro de um limite de tokens. É a mesma ideia do `ContextHandoffService` do t3code. O Claude recebe a Passagem no começo da primeira mensagem; o Codex, por `thread/inject_items`.

**A Compactação.** Continua do mimo. Quando o uso de tokens que o provedor informa passa de 80% da janela do modelo, o mimo pede o Resumo por `complete`, grava no Registro e descarta a sessão do provedor. O Turno seguinte abre outra com a Passagem. O mimo compacta antes que o provedor chegue ao limite dele.

**Fala e fim do Turno.** `send_message` com `done: true` grava a Fala e marca o Turno para terminar. O adaptador encerra o Turno no provedor depois que essa tool responde. Se o provedor terminar sem uma Fala final, o Turno falha com o aviso de hoje.

## O Registro

As tabelas do Registro continuam: o que a tela mostra (`records`), as entregas, as Falas, os Turnos e as Compactações. Muda o formato da transcrição técnica: a tabela `messages` deixa de guardar o `AgentMessage` do Pi e passa a guardar `Transcript.Item`, um `Schema.Union` do mimo:

| `kind` | O que guarda |
| --- | --- |
| `entry` | a entrega (pessoa, pergunta, resposta, Rotina, Resumo), com as marcas de hoje |
| `draft` | o texto do modelo fora de `send_message`; não aparece na tela, mas entra na Passagem |
| `call` | uma chamada de tool: id, nome e entrada |
| `result` | o resultado de uma chamada: id, saída e se falhou |

O banco que já está em `~/.mimo` é um contrato. Uma migração converte as linhas de `AgentMessage` em `Transcript.Item`, e as linhas que ela não entende ficam como `entry` com o texto que tiverem, sem apagar nada. As migrações passam do Drizzle para o `Migrator` do `effect/sql`. A primeira migração do `Migrator` reconhece um banco que já veio do Drizzle e não recria nada que já existe.

## A ponte com a tela

O `RpcGroup` em `packages/contracts` define cada chamada com `Schema` de entrada, saída e erro. Os `watch` de hoje (conversa, logins, Navegador, janela maximizada) viram RPCs de `Stream`. O transporte é uma `MessagePort` por janela, aberta pelo preload como hoje. Como `MessagePort` copia por clone estruturado, o protocolo usa o RPC sem serialização, igual ao protocolo de workers do Effect.

Um erro com nome do agente chega à tela com o mesmo nome. A tela decide o que mostrar por `_tag`, e não lendo a mensagem.

## A tela em effect/ui

Cada parte da tela vira um componente com `Schema` de props, Model, mensagens e eventos, e `init`, `update` e `view` puros. O que fala com o processo principal é `Command` ou query sobre o `RpcClient`.

| Hoje (React) | Em effect/ui |
| --- | --- |
| `app.tsx` | `App`, que monta a Barra de bots, a conversa e Sobre o bot |
| `bar.tsx`, `bots.ts`, `avatar.tsx`, `face.ts` | `Bar`; o rosto continua desenhado por `face.ts` |
| `conversation.ts`, `transcript.tsx`, `prose.tsx` | `Transcript`, com stream query sobre o `watch` e `Markdown` do `effect/ui/html` |
| `composer.tsx` | `Composer`, com a Imagem colada por `HtmlFiles` |
| `about.tsx`, `info.tsx`, `preview.tsx` | `About`, com o `Combobox` do kit no Modelo do Bot |
| `settings.tsx`, `accounts.tsx`, `logins.ts` | `Settings`, com o `Dialog` do kit |
| `browsing.tsx` | `BrowsingCard` |
| `components/ui/*` (shadcn sobre base-ui) | componentes do `effect/ui/kit` com as mesmas classes do Tailwind |

O visual não muda: o Tailwind e o `styles.css` continuam, e cada componente novo usa as classes do componente que substitui.

## Etapas

Cada etapa é uma branch sobre a anterior, com `bun run check` passando no fim. O mimo inteiro roda e é verificado na última.

1. **Fundação.** Effect 4, `@effect/tsgo` com as regras do arbor, `CODE_STANDARDS.md` e o lint que proíbe o índice `"effect"`. O lint que proíbe zod, Drizzle e o oRPC entra quando o último uso de cada um sai.
2. **Dados.** `Database`, `Migrator`, `Transcript.Item` e a migração do banco que existe; `Bots`, `Records`, `Memory`, `Routines`, `Images`, `Rules` e `Actions` como services.
3. **Provedores.** `packages/codex-app-server`, os adaptadores do Claude e do Codex, o catálogo e as contas. O Pi sai.
4. **Agente.** `Toolkit`, `Approvals`, `Browser`, `Gmail`, `WebSearch`, `Logins` e a Conversa como recurso. `AgentLayer`.
5. **Ponte.** `packages/contracts`, o `RpcGroup`, o protocolo sobre `MessagePort` e o processo principal em `ManagedRuntime`. O oRPC sai.
6. **Tela.** A tela inteira em `effect/ui`. O React sai. Verificação de ponta a ponta com a skill `verify-mimo`.

## O que fica para depois

- OpenCode como terceiro adaptador, pelo `opencode serve`, se voltar a ser usado.
- `@effect/ui-devtools` para inspecionar as mensagens da tela.
