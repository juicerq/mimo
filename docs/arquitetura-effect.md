# O mimo em Effect

Este documento descreve como o mimo é construído: todo o código que tem efeito colateral é Effect, os provedores são as assinaturas que a pessoa já tem nas CLIs do Claude e do Codex, a ponte entre o processo principal e a tela é o RPC do Effect, e a tela é `effect/ui`. As regras de como escrever esse código estão em [CODE_STANDARDS.md](../CODE_STANDARDS.md); o dono de cada palavra do domínio está em [CONTEXT.md](../CONTEXT.md); aqui fica o desenho.

O documento nasceu como plano e agora descreve o que foi feito. Onde o código seguiu outro caminho que o plano, a seção [O que mudou do plano](#o-que-mudou-do-plano) diz qual e por quê.

## Decisões

| Assunto | Decisão | Onde está |
| --- | --- | --- |
| Alcance | Agente, processo principal e tela, tudo em Effect 4 | `apps/agent`, `apps/desktop`, `packages/*` |
| Ponte main ↔ tela | RPC do Effect (`effect/rpc`) sobre um socket cujo transporte é uma `MessagePort`; o oRPC saiu | `packages/contracts/src/rpcs.ts`, `apps/desktop/src/main/server.ts` e `port.ts`, `apps/desktop/src/renderer/client.ts` |
| Tela | `effect/ui` e `effect/ui/kit`; React, TanStack Query, base-ui, shadcn e lucide-react saíram | `apps/desktop/src/renderer` |
| Motor dos Turnos | O Pi saiu. O Claude entra por `@anthropic-ai/claude-agent-sdk`; o Codex, por `codex app-server` com o cliente do pacote `@mimo/codex-app-server` | `apps/agent/src/claude.ts`, `codex.ts`, `packages/codex-app-server` |
| Dono da memória | O mimo. O Registro é a verdade; a sessão do provedor é cache | `records.ts`, tabela `provider_sessions` |
| Provedores | Claude e Codex, pelas assinaturas já autenticadas nas CLIs, com uma ou mais Contas de cada um. OpenCode Zen e Go saíram | `providers.ts`, `accounts.ts` |
| CLI | `mimo bots`, `ask` e `stop`, que falam com o app aberto por uma API HTTP local, tipada com `HttpApi` | `control.ts`, `packages/contracts/src/control.ts`, `apps/desktop/src/cli/main.ts` |
| Tools do mimo | Um `Toolkit` do Effect AI com 22 tools, servido aos dois provedores por um servidor MCP local | `toolkit.ts`, `gateway.ts` |
| Busca na web | A busca nativa do provedor. A Exa saiu | `claude.ts` (`WebSearch`, `WebFetch`), `codex.ts` (`webSearch`) |
| Banco | `effect/sql` com `@effect/sql-sqlite-node`; Drizzle, better-sqlite3 e o `electron-rebuild` saíram | `database.ts`, `migrations.ts` |
| Validação | `Schema` em todo lugar; zod saiu | |
| Lint | `.oxlintrc.json` proíbe importar o que saiu, com a mensagem de qual é o substituto; `checks/lint.js` guarda as fronteiras entre as três partes, o núcleo puro e a forma das tags e dos logs | `.oxlintrc.json`, `checks/lint.js` |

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
    AG --> GW[Gateway MCP]
    EL[Electron: janela, Page, Pictures] --> AG
  end
  subgraph CLIs [Assinaturas da pessoa]
    CL[claude]
    CX[codex app-server]
  end
  RC <-->|MessagePort| RS
  PV --> CL
  PV --> CX
  CL -->|HTTP 127.0.0.1| GW
  CX -->|HTTP 127.0.0.1| GW
```

- `packages/contracts`: só `Schema` e o `RpcGroup`. É o que a tela e o processo principal combinam; nada de Node nem de Electron entra aqui, então a tela importa sem arrastar o agente. `Rpcs` é a união de `AgentRpcs` (o que o agente atende), `WindowRpcs` (minimizar, maximizar, fechar e o `watch` da janela maximizada, que só o Electron atende), `UpdateRpcs` (a Atualização) e `SiteRpcs` (os Sites do Perfil, atendidos pelo Electron).
- `packages/codex-app-server`: o cliente do protocolo do `codex app-server`, vindo do `effect-codex-app-server` do t3code (MIT, com o aviso de licença no pacote). O lint e o knip ignoram os exports dele.
- `apps/agent`: o agente. Núcleo puro mais services, sem saber de Electron. Roda em Node (`engines.node >= 24`).
- `apps/desktop/src/main`: a borda do Electron. `index.ts` monta as layers e as roda numa fiber só; `window.ts` é o `BrowserWindow` como recurso mais os handlers do `WindowRpcs`; `page.ts` implementa as vistas do Navegador; `pictures.ts` serve o esquema `mimo-image:`; `updates.ts` é a Atualização; `server.ts` e `port.ts` são o `RpcServer`.
- `apps/desktop/src/renderer`: a tela em `effect/ui`, com um `RpcClient` sobre a `MessagePort`.
- `apps/site`: a landing page; importa só o rosto dos Bots de `renderer/face.ts`.

### O processo principal

`index.ts` espera `app.whenReady()` e abre a janela com `early.ts`. A tela começa a carregar antes da importação de `app.ts`, que monta as layers do runtime. Até que `port.ts` e `pictures.ts` assumam as portas RPC e os pedidos de imagens, `early.ts` guarda ambos em filas. Depois da primeira pintura, a tela avisa o agente com `Startup.settle`.

Ao fechar a última janela ou receber `before-quit`, `leave` em `app.ts` chama `runtime.dispose()`. As Conversas abertas interrompem seus Turnos com o motivo `shutdown` para a Retomada. O fechamento também cancela os logins em andamento, encerra o `codex app-server` e fecha o gateway e o SQLite. Uma falha ao abrir mostra um diálogo de erro e sai com a mensagem no `stderr`.

O app chama `app.quit()` quando o runtime termina ou ao vencer `LEAVE_WAIT`, que reserva tempo para a liberação de um Turno do Claude e para os outros finalizadores. Esse prazo vale para o conjunto. Um segundo `before-quit` passa sem espera. Se o Electron morrer sem executar os finalizadores, como num segundo SIGTERM, a CLI e a tool podem continuar rodando.

Os Sites do Perfil passam por `sites.ts` no processo principal. O serviço confere o Bot e o Perfil. O módulo `vault.ts` abre a exportação em memória, seleciona um login e protege os dados com `safeStorage`. Quando a pessoa exige uma chave, há ainda uma camada OpenPGP. O banco guarda a origem e o conteúdo cifrado. A ação `login` de `browse` usa apenas o registro automático do Perfil na origem aberta, uma vez por origem e vista. Quando precisa da pessoa, a vista esconde o site enquanto ela usa o formulário do mimo. A vista confere a origem HTTPS e envia o login ao preload isolado do quadro principal. Ele confere de novo a origem e o formulário. Para enviar, exige um formulário POST para a mesma origem e um botão que corresponda à ação. A ação `signup` entrega à tela os nomes dos campos reconhecidos. A tela oferece os endereços de `Gmail.accounts` para a pessoa escolher. Ao confirmar, `vault.ts` usa `SecureRandom` para gerar a senha, salvo quando a pessoa define a sua. O cadastro reserva o login cifrado antes de enviar e preserva um registro existente. Uma recusa local antes do envio desfaz a reserva. Uma resposta incerta mantém o login para recuperação. O Bot recebe a página resultante. A consulta de senha fica em `Sites.reveal`, um comando da tela sem cache de consulta nem tool correspondente.

A Atualização (`updates.ts`) também mora no processo principal, porque troca a pasta do próprio app: ela atende o `UpdateRpcs`, prepara a versão nova em `<instalação>.next` com `git` e `bun` pelo `ChildProcessSpawner` e, no clique, usa `app.relaunch` com um `sh` que espera o processo antigo sair, troca as pastas e abre o `bin/mimo` novo. O `app.relaunch` fecha os descritores herdados, então a versão nova não herda os sockets da antiga.

### O transporte

O `RpcServer` usa `RpcServer.layerProtocolSocketServer` com `RpcSerialization.layerJson`. O `SocketServer` do mimo (`port.ts`) não escuta rede: cada `MessagePort` que o preload entrega vira um `Socket` por `Socket.fromWebSocket`, com um adaptador que dá à porta a forma de um `WebSocketLike`. O caminho de uma porta:

1. a tela cria um `MessageChannel`, guarda a `port1` e faz `window.postMessage("rpc", "*", [port2])`;
2. o preload (`preload/index.ts`) repassa as portas por `ipcRenderer.postMessage("rpc", null, ports)`;
3. o main só aceita portas vindas do `webContents` da própria janela (`event.sender !== window.webContents` descarta) e as põe numa `Queue`;
4. o `SocketServer` tira cada porta da fila e roda o protocolo do RPC sobre ela, num escopo próprio que fecha quando a porta fecha.

O cliente (`renderer/client.ts`) monta o `RpcClient` com `RpcClient.layerProtocolSocket` sobre o mesmo adaptador, e `renderer/api.ts` expõe cada RPC como um serviço `UiRpc` (`QueryService`, `StreamService` ou `CommandService`) que os componentes usam. Os `watch` de hoje (Bots, Conversa, logins, Navegador, janela maximizada) são RPCs de `Stream`. A fotografia da Conversa traz só os Turnos mais recentes (`earlier: true` diz que há mais); o `Conversation.earlier` busca o trecho anterior, e a tela (`Transcript`) dobra cada trecho em linhas e as junta à frente das que já tem (`Feed.joined`), sem mexer no `Watch`.

Um erro com nome do agente chega à tela com o mesmo `_tag`. A tela decide o que mostrar por ele, e não lendo a mensagem.

## Núcleo puro e borda

O núcleo decide e a borda executa. São núcleo, sem o tipo `Effect`, só `Schema`, `Result` e `Option`:

| Decisão | Módulo |
| --- | --- |
| as marcas do Registro (`[resumo]`, `[rotina: x]`, `[pergunta de x]`, `[agente externo: x]`, `[imagem: h.png]`, `[video: h.mp4]`), a leitura delas e o Selo (quais chamadas ficaram sem resultado) | `transcript.ts` |
| a tradução do que o provedor fez em fatos do Registro | `facts.ts` |
| a Passagem (a Janela vira texto) e a Compactação (quando está cheia, onde cortar, quanto sobra) | `passage.ts` |
| a busca no que saiu da Janela | `history.ts` |
| a Busca da tela: separar `@bot` das palavras, comparar sem acento nem maiúscula e montar os trechos com o destaque | `search.ts` |
| a agenda das Rotinas: quando é o próximo disparo e se está vencida | `routines.ts` (`later`, `isDue`) |
| o prompt de sistema: os blocos de `instructions/*.md` mais Propósito e Regras | `prompt.ts` |
| o e-mail: cabeçalhos, corpo, HTML para texto, mensagem crua | `mail.ts` |

O catálogo de modelos deixou de ser núcleo: ele é lido ao vivo de cada provedor (veja [Provedores](#provedores)).

Todo o resto é borda e é Effect: o banco, os arquivos, o Gmail, o processo do `claude` e do `codex`, o gateway, o Navegador, as Rotinas, as Aprovações, a Conversa, a janela e a ponte com a tela.

## Os services do agente

Cada service é um módulo com `Interface`, `Service` e `layer`, como manda o CODE_STANDARDS. Os que existem:

| Service | Esconde |
| --- | --- |
| `Home` | onde ficam a Casa (`MIMO_DATA_DIR`, padrão `~/.mimo`), a pasta pessoal e o `.env`, que completa o ambiente como um `ConfigProvider` (a variável já definida no ambiente ganha) |
| `Database` | o `SqlClient` do SQLite (`mimo.sqlite`, modo `0600`, `foreign_keys` ligado, `synchronous = FULL`), o `Migrator` e o `Reactivity` |
| `Bots` | a tabela `bots`, nomes únicos sem diferenciar maiúsculas, apagar o Bot e a pasta dele |
| `Records` | as tabelas do Registro, das entregas, das Falas, dos Turnos, das Compactações e das sessões do provedor |
| `Conversations` | quais Conversas estão abertas, o Turno de cada uma, a Compactação e a Passagem que vai ao provedor |
| `Accounts` | a Conta da máquina, as encontradas (`~/.claude-*` com login), as adicionadas pelo mimo (tabela `accounts` e as pastas em `accounts/`) e os nomes (`account_names`) |
| `Providers` | qual adaptador atende um Modelo do Bot, o catálogo de modelos de cada Conta, o estado das contas e os limites de uso |
| `Claude`, `Codex` | o processo da CLI, o protocolo e a tradução dos eventos; cada um cumpre `Provider.Interface` |
| `Startup` | a Abertura assentada: um `Deferred` que a tela completa com `Startup.settle` depois de pintar a primeira conversa, com um prazo de 5 segundos; `after` faz um trabalho de fundo esperar por ele |
| `Gateway` | o servidor MCP local e os tokens de Turno, que sobe depois da Abertura assentada |
| `Browser` | as sessões do Navegador; a vista concreta (`Browser.Views`) vem do Electron por layer |
| `Gmail` | o OAuth com PKCE, os tokens em cache e a API, sobre `HttpClient` |
| `Logins` | os logins em andamento, o de cada provedor e o do Gmail |
| `Memory`, `Routines`, `Images`, `Secrets`, `Rules`, `Actions`, `Preferences` | cada um a sua tabela ou arquivo. `Images` guarda os Anexos (imagem, vídeo e página `.html`) e `Secrets` guarda as respostas secretas das Perguntas |
| `Dispatcher` | um tick por minuto que dispara as Rotinas vencidas; é um layer sem interface |
| `Control` | a API HTTP da CLI em `127.0.0.1`, o token e o arquivo `control.json` na Casa; é um layer sem interface |
| `Api` | os handlers do `AgentRpcs`, que ligam os services ao RPC |

Dois nomes do plano não são services. O `Toolkit` é um `Toolkit` do Effect AI (`Tools`) com o layer `handlers` e o service `Toolkit.Turn`, que carrega o Turno em andamento até as tools. As Aprovações são uma fábrica, `Approvals.make`, que cada Conversa chama uma vez; as Perguntas (`ask_user`) usam a mesma fila e voltam com `Approvals.Answer`, que leva o sim ou não e as respostas dos campos.

`Agent.layer` junta tudo e é a única coisa que o processo principal precisa conhecer do agente, além do `RpcGroup`. O processo principal o fornece com `Page.layer`, que dá ao `Browser` a vista do Electron.

## A Conversa como recurso

Cada Conversa aberta é um `Chat` guardado num mapa por chave (`Records.key`: o id do Bot, ou `bot:perguntou` numa Conversa entre bots). O que antes era `Promise`, `AbortController`, contadores e flags tem agora um dono:

| Antes | Agora |
| --- | --- |
| `openOnce` com dois `Map` | um `Ref` com o mapa das Conversas abertas e um `Semaphore` de uma licença em volta de abrir: abrir duas vezes devolve a mesma, e um Bot que está sendo apagado (`Bot.Deleting`) não abre |
| `running: Promise` e `execution.cancel()` | o Turno é uma fiber forkada no escopo da Conversa (`Effect.forkIn(chat.scope)`); parar é interromper essa fiber depois de gravar o motivo |
| `accepting` encadeado à mão | um `Semaphore` de uma licença em volta de aceitar uma entrega, mais um contador de paradas (`stops`) que descobre um cancelamento ocorrido enquanto a entrega esperava a vez |
| `watchers` e `watch()` com `Promise.withResolvers` | `Records.watch`: um `Stream` da fotografia (`reset: true`, só a cauda recente, que começa num `turn-started`) seguida dos lotes novos, acordado pelas invalidações do `Reactivity`; `Records.earlier` devolve o trecho anterior a um `seq`, também em Turnos inteiros |
| `Approvals` com `resolve` guardado | uma fila de `Deferred`; só a primeira pendente aparece na tela, e interromper o Turno recusa todas |
| `close()` | fechar o `Scope` da Conversa interrompe o Turno, as perguntas a outros Bots e o relé das respostas |
| `fault` | uma falha de gravação (`Records.Failed`) vira o `fault` da Conversa: novas entregas viram `Conversation.Broken` e o Bot aparece como `failed` |

O motivo de uma interrupção (`user`, `message`, `closed`) é gravado no Turno (`turns.interruptedBy`) antes de interromper a fiber, porque é fato do Registro e não do runtime. Cada Turno tem também um `Deferred` de parada que o gateway ouve, para abortar as chamadas de tool em voo.

Uma pergunta a outro Bot (`ask_bot`) abre a Conversa entre bots, aponta o `host` dela para a de quem perguntou (as Aprovações dela sobem para quem perguntou) e carrega a corrente de Bots (`chain`, no máximo três). Com `wait: false`, a resposta volta por um relé forkado no escopo de quem perguntou, e só vira Turno novo se o pedido de origem ainda é o atual (`request`). Parar o Turno interrompe as perguntas pendentes.

## Provedores

```mermaid
sequenceDiagram
  participant T as Turno (Conversations)
  participant G as Gateway
  participant P as Providers
  participant A as Adaptador
  participant C as CLI
  T->>G: register(chat, turn): URL e token da Conversa
  alt sessão guardada, mesmo provedor e mesmo modelo
    T->>T: texto = o que a sessão perdeu + mensagem
  else sessão nova
    T->>T: texto = Passagem + mensagem
  end
  T->>P: turn(modelo, instruções, sessão, texto, tools)
  P->>A: provedor do Bot
  A->>C: retoma a sessão ou abre uma nova com as instruções
  C-->>A: eventos nativos
  A-->>T: Stream de Provider.Event
  C->>G: chamada de tool do mimo (Bearer)
  G->>T: Toolkit executa com o Turno do token
```

`Provider.Interface` é o contrato que os dois adaptadores cumprem:

- `models`: o catálogo do provedor, cada modelo com nome, janela de contexto, se lê imagem e os esforços que aceita;
- `account`: se a CLI está autenticada e em qual conta;
- `turn(input)`: um `Stream<Provider.Event, Provider.Failed, Scope>`. Interromper o stream interrompe o Turno no provedor;
- `complete(input)`: uma resposta sem tools, para escrever o Resumo;
- `login(interaction)`: o login da conta, que fala com a tela por `Logins`.

`Provider.Event` é do mimo, não do Claude nem do Codex: `session` (o id da sessão), `draft` (texto do modelo), `call` e `result` (uma tool, com nome puro, sem o prefixo `mcp__mimo__`), `preparing` (o modelo começou a escrever uma chamada, com o nome da tool e antes da entrada ficar pronta) e `usage` (tokens de contexto). O Registro grava esses eventos e nunca o formato nativo de um provedor, e é isso que deixa trocar de modelo no meio da conversa. Dois eventos são passageiros. O `preparing` avisa sobre uma tool e o `preview` traz o texto acumulado da resposta final do Codex. A Conversa publica ambos em `Conversation.preparing` por um `SubscriptionRef`. A chamada da tool com o mesmo id limpa o aviso. O fim ou a interrupção do Turno limpa o estado passageiro.

`Providers` escolhe o adaptador, lê o catálogo e responde `describe` e `initial`. O catálogo vem ao vivo de cada provedor, com um `Cache` de 10 minutos para o que deu certo e de 30 segundos para o que falhou; quando o provedor não responde em 30 segundos, vale o último catálogo guardado em `model_catalogs`, e a falha aparece como um problema do provedor. Um Bot novo nasce com `MIMO_MODEL` (`provedor/modelo`) e `MIMO_EFFORT`, quando definidos, ou com o primeiro modelo do primeiro provedor conectado. Quando o agente sobe, `Providers` aquece em segundo plano o que `initial` precisa (o estado das Contas, em ordem, e a lista da primeira conectada) e depois o catálogo das demais. `initial` anda as Contas em ordem e só espera a lista da primeira conectada que tiver modelos; se a lista ao vivo dela ainda não está pronta e há um catálogo guardado em `model_catalogs`, usa esse e deixa a lista ao vivo se refazer por trás.

**Claude.** `claude.ts` chama `query()` do `@anthropic-ai/claude-agent-sdk`, que roda a CLI `claude` com o login que a pessoa já tem. Cada Turno abre um `Query` num escopo e o fecha ao terminar ou ser interrompido. O prompt de sistema é o do mimo, inteiro (`systemPrompt`), e o Claude não lê as configurações da pessoa (`settingSources: []`) nem usa a memória automática dele. As tools nativas habilitadas são `Bash`, `Read`, `Write`, `Edit`, `Glob`, `Grep`, `WebSearch` e `WebFetch`, com `permissionMode: "bypassPermissions"`, a partir da pasta pessoal. As tools do mimo entram como um servidor MCP HTTP apontando para o gateway, com o token da Conversa no cabeçalho `Authorization`. O Turno liga `includePartialMessages`, e o `content_block_start` de um `tool_use` vira o `preparing`, muito antes da mensagem completa com a entrada. A sessão é retomada por `resume` enquanto o provedor e o modelo não mudam. O catálogo vem de `supportedModels()`, a conta de `claude auth status --json` e o login de `claude auth login --claudeai`, que devolve o link e espera o código que a pessoa cola.

O SDK fecha a entrada da CLI quando acaba o prompt. Para que o pedido de interrupção chegue durante uma tool, `holdOpen` mantém essa entrada aberta até o escopo liberar o `Query`. A ordem vem de `acquireRelease`, que libera primeiro o último recurso adquirido. O stream em `messages` recebe só `next()`, porque o Effect pode chamar `return()` ao parar de ler e fechar a conexão antes do pedido.

Em um Turno interrompido, `releaseTurn` pede `interrupt()` e espera até `INTERRUPT_WAIT`. Todo Turno termina com `return()`, que inicia a limpeza no SDK e espera pela CLI por tempo limitado. O mimo aguarda essa chamada até `RETURN_WAIT`. Um prazo vencido gera o aviso `claude.release_timeout`. Uma rejeição, possível inclusive quando a CLI já saiu, fica no log de depuração `claude.release_rejected`. Em ambos os casos o fechamento prossegue. Para o Resumo (`complete`) e as consultas de catálogo e limites, basta `close()`.

**Codex.** `codex.ts` abre `codex app-server` como processo filho, atrás de um `RcRef` com dez minutos de ociosidade, e fala JSON-RPC por stdio pelo cliente de `@mimo/codex-app-server`. O app-server do mimo roda com um `CODEX_HOME` próprio dentro da Casa (`<Casa>/codex`), onde o mimo escreve um `config.toml` que desliga os recursos que não fazem parte do mimo (navegador, computer use, memórias, plugins, multiagente e geração de imagem). Ele entra na conta da pessoa com os tokens de `~/.codex/auth.json` (`account/login/start` com `chatgptAuthTokens`); quando o app-server pede renovação, o mimo abre outro `codex app-server` sobre o `CODEX_HOME` da pessoa, deixa a CLI renovar e devolve os tokens novos. Cada Turno usa `thread/start` ou `thread/resume` com `baseInstructions` (o prompt do mimo), `approvalPolicy: "never"`, `sandbox: "danger-full-access"` e o gateway declarado em `config.mcp_servers`, também com o token da Conversa em `http_headers`. O token é o mesmo em todos os Turnos da Conversa, porque o Codex guarda o cabeçalho da sessão retomada, e o gateway só o aceita enquanto um Turno dela roda. O Resumo da Compactação roda numa thread `read-only`, sem o gateway e sem busca na web. Se o processo do app-server sai no meio de um Turno, o Turno falha na hora. O que é nativo do Codex (`commandExecution`, `fileChange`, `webSearch`) aparece como as tools `bash`, `edit` e `web_search`. O app-server não avisa que o modelo está escrevendo uma chamada: o `item/started` de `commandExecution`, `fileChange` e `mcpToolCall` só chega com a chamada pronta (medido: 35 s sem nenhuma notificação enquanto o modelo escrevia um comando grande), então o Codex não emite `preparing`. Interromper o stream manda `turn/interrupt`.

**O gateway.** `gateway.ts` carrega `mcp.ts` para abrir um `McpServer` sobre HTTP em `127.0.0.1`, numa porta efêmera, com as tools de `Toolkit.Tools`. Cada Turno que usa um modelo chama `Gateway.register` com a chave da Conversa. Na primeira vez o gateway gera um token aleatório de 32 bytes para ela; depois reusa o mesmo. O Turno fica ligado ao token enquanto o escopo dele está aberto e sai quando o escopo fecha. O middleware de autenticação lê o `Bearer`, entrega o `Toolkit.Turn` do token aos handlers e corre contra o `Deferred` de parada do Turno. Um token sem Turno ativo responde que o Turno terminou, e uma chamada em voo quando o Turno é interrompido falha na hora.

**Tools nativas e tools do mimo.** O que o provedor já faz bem e não é do domínio do mimo vem do provedor: o computador (shell, ler, escrever e editar arquivos) e a busca na web. O que é do domínio do mimo vem do `Toolkit`: `send_message`, `current_time`, Memória (`save_memory`, `save_skill`, `search_memory`, `remove_memory`), `search_history`, `zoom_history` e `read_history`, Rotinas (`create_routine`, `list_routines`, `update_routine`, `delete_routine`), `list_bots`, `set_purpose`, `ask_bot`, Gmail (`list_accounts`, `connect_gmail`, `disconnect_gmail`, `list_unread`, `read_thread`, `create_draft`, `send_email`) e `browse`. As tools nativas rodam sem pedir permissão, a partir da pasta pessoal, como o computador sempre rodou. A Aprovação continua só no `send_email`, dentro do `Toolkit`.

**A Passagem.** Quando o mimo abre uma sessão nova (primeiro Turno, troca de provedor ou de modelo, sessão perdida ou depois de um Resumo), ele transforma a Janela em texto com `Passage.render`: o Resumo mais novo e os Turnos seguintes, com as entregas, as Falas e as tools resumidas e cortadas (600 caracteres a chamada, 1.500 o resultado). Nos dois provedores a Passagem vai na frente da primeira mensagem da sessão nova, sob o título "A conversa até aqui". Quando o mimo retoma uma sessão que perdeu o que aconteceu depois do último Turno (uma Rotina, uma resposta de outro Bot), o texto "Enquanto isso" leva só o que passou de `covered` na frente da mensagem. Se retomar a sessão falha antes de o provedor dizer qualquer coisa, o mimo descarta a sessão e abre uma nova com a Passagem.

**A sessão do provedor.** Ao fim de cada Turno com modelo, o mimo guarda em `provider_sessions` o id da sessão, o provedor, a Conta, o modelo, o SHA-256 das instruções com a revisão da Memória e `covered`, a última linha da transcrição que a sessão já viu. A sessão só volta se as instruções e a revisão ainda forem as mesmas. O Codex recebe `excludeTurns` na retomada para dispensar a cópia do histórico na resposta. É cache: sem ela, tudo continua no Registro. Uma falha do provedor descarta a sessão.

**A Memória por Turno.** `Memory.turn` procura fatos e Habilidades no índice FTS5 do Bot e completa a seleção com até quatro fatos e duas Habilidades recentes, dentro do orçamento de caracteres. O campo `memoryHash` em `provider_sessions` evita reenviar uma seleção idêntica. A seleção varia sem mudar as instruções. O Turno guarda as versões que o modelo viu, inclusive nas buscas. Uma escrita confere o item na transação e preserva a versão anterior de uma Habilidade em `skill_versions`. A migração `15_learning` preserva os fatos e os índices existentes.

**Aprendizado.** A migração `17_recall` inclui as expressões alternativas em `aliases`. O modelo as sugere ao salvar e o índice FTS5 dá mais peso ao nome e às expressões que ao texto. A recuperação continua local e textual. `History.recurring` compara o pedido com as últimas 200 linhas da Janela e sinaliza temas repetidos com Fala final. O modelo decide se há um procedimento reaproveitável. Numa união, as duas versões vistas são conferidas na transação. A segunda Habilidade fica ligada à versão anterior da primeira por `skill_merges` e sai da visão `current_memories` e do índice. Restaurar a versão desfaz a união e apagar a Habilidade remove também as versões e os itens reunidos.

**Correções e esquecimento.** Uma alteração que substitui ou remove conteúdo grava em `memory_changes` o instante e as assinaturas das palavras que saíram. O filtro compilado fica em cache por Bot e revisão por até cinco minutos, com limite de oito entradas. A revisão entra na identidade da sessão desde o início do Turno para que uma alteração durante a resposta também impeça a retomada na próxima mensagem. `Forgetting.review` filtra trechos antigos da Passagem, dos Resumos, das Experiências e das buscas do modelo, inclusive nas perguntas entre Bots. As chamadas e resultados de tools de Memória ficam fora da Passagem. O filtro é heurístico. A Busca da tela e o Registro original permanecem intactos.

**A Compactação.** Continua do mimo. Antes de cada Turno, quando o maior entre o tamanho estimado da Janela com o prompt e o último uso de tokens que o provedor informou passa de 80% da janela do modelo (`Passage.COMPACT_AT`), o mimo corta o Registro de modo a guardar um quarto do espaço que sobra depois do prompt, pede o Resumo por `complete` e grava a Compactação, descartando a sessão do provedor na mesma transação. O Turno seguinte abre outra com a Passagem. Um Resumo que ficou maior que o trecho que ele substitui, ou uma falha do provedor, vira um aviso na conversa e o Turno segue. Um prompt de sistema que passa de metade da janela também vira aviso.

**As Experiências.** O mesmo pedido de Compactação pede títulos curtos para o novo período e os pares que ele completa. A migração `16_archive` cria o índice e a árvore. `Archive` projeta uma vez os trechos compactados em `archive_entries`, com índices de mensagem por conversa, e guarda os períodos em `experiences`. Cada período aponta para um intervalo de mensagens com fim exclusivo. Cada Compactação é indexada em uma transação própria. Ao reabrir, o trabalho continua da última concluída. Se faltarem títulos, inclusive em Compactações antigas, o trecho usa o início do Resumo e os pares combinam os títulos dos filhos. A busca textual usa trigramas do FTS5, confere termos curtos sobre os candidatos e indica quando o resultado só cobre parte das palavras. As perguntas de outro Bot continuam no caminho separado de `History.dialogue`.

**Fala e fim do Turno.** `send_message` grava a Fala e, com `done: true`, marca o Turno como terminado: o texto que o modelo escrever depois disso é descartado. O mimo não corta a CLI; quem encerra é o próprio provedor, quando o modelo para depois da tool. Se o provedor termina sem uma Fala final mas com texto depois da última tool, esse texto vira a Fala final do Turno; se não há nem texto, o Turno falha com "O bot terminou sem enviar uma resposta final".

## O Registro

As tabelas do Registro continuam: o que a tela mostra (`records`), as entregas, as Falas, os Turnos e as Compactações. Muda o formato da transcrição técnica: a tabela `messages` deixou de guardar o `AgentMessage` do Pi e guarda `Transcript.Item`, um `Schema.Union` do mimo:

| `kind` | O que guarda |
| --- | --- |
| `entry` | a entrega (pessoa, pergunta, resposta, Rotina, Resumo), com as marcas de hoje |
| `assistant` | o que o modelo fez numa passada: o texto de rascunho que veio antes, as chamadas de tool (id, nome e entrada) e `cut`, que diz se a resposta foi cortada |
| `result` | o resultado de uma chamada: id da chamada, nome, saída e se falhou |

No Codex, a resposta em texto dispensa a chamada de `send_message`. Só um `item/started` com fase `final_answer` habilita a prévia. Os trechos seguintes precisam pertencer ao mesmo item, à mesma thread e ao mesmo Turno. Nas respostas diretas, a Conversa que perguntou acompanha a prévia só enquanto espera pelo outro Bot. A tela vincula a prévia ao identificador do Turno até a primeira Fala ou o fim dele. O texto completo de `item/completed` é o que vale para a Fala. Comentários ficam fora dela. No fim, a sessão do provedor avança até a última mensagem gravada, incluindo essa Fala, para que a Passagem seguinte não repita a resposta.

O banco que já está em `~/.mimo` é um contrato. As migrações passam pelo `Migrator` do `effect/sql`, que guarda o que já rodou em `effect_sql_migrations`:

1. `1_baseline` cria o schema num banco novo e, num banco que veio do Drizzle (reconhecido pela tabela `bots`), só completa o que faltava (`interruptedBy`, `model_catalogs`, `bots.purpose`), sem recriar nada;
2. `2_transcript` converte cada linha de `AgentMessage` em `Transcript.Item` e deixa como `entry`, com o texto que tiverem, as que não entende; tira o prefixo `[resumo]` dos Resumos; troca o provedor `openai-codex` por `codex`, o esforço `off` por `none` e a coluna `bots.reasoning` por `bots.effort`; e esvazia `model_catalogs`, que se refaz ao vivo;
3. `3_provider_sessions` cria `provider_sessions`;
4. `4_accounts` cria `accounts`, dá aos Bots e às sessões do provedor a coluna `account` e refaz `model_catalogs` por Conta (o catálogo se lê ao vivo de novo);
5. `5_speech_media` põe a lista de Anexos em `speeches`;
6. `6_spends` cria `spends`, o gasto de tokens de cada Turno.

Nada do que a pessoa escreveu é apagado.

## A tela em effect/ui

Cada parte da tela é um componente com `Schema` de props, Model, mensagens e eventos, e `init`, `update` e `view` puros. O que fala com o processo principal é uma query, um stream ou um command sobre o `RpcClient`, declarados em `renderer/api.ts`.

O visual não mudou: o Tailwind e o `styles.css` continuam, e cada componente novo usa as classes do que substituiu. Os componentes do `effect/ui/kit` e os primitivos próprios (`renderer/ui.ts`) ocupam o lugar do shadcn.

## O que mudou do plano

1. **A Passagem é texto nos dois provedores.** O plano mandava a do Codex por `thread/inject_items`. O código manda a Passagem na frente da primeira mensagem nos dois: um caminho só, que não depende de um método experimental do protocolo.
2. **A busca na web é a do provedor.** Não há service `WebSearch`, `HttpClient` para a Exa nem `EXA_API_KEY`.
3. **As tools do mimo chegam por um gateway MCP local.** O plano previa `createSdkMcpServer` no Claude e `dynamicTools` no Codex. Um servidor MCP HTTP em `127.0.0.1` atende os dois com as mesmas tools e a mesma autenticação por Turno.
4. **O transporte é um socket sobre `MessagePort`, com JSON.** O plano falava de RPC sem serialização, como no protocolo de workers. O código usa `RpcServer.layerProtocolSocketServer` e `RpcSerialization.layerJson`, com a `MessagePort` no papel de `WebSocket`, e as portas passam pelo preload e por um `ipcMain`.
5. **A janela carrega depois do servidor.** A tela só começa a carregar quando o `RpcServer` já está escutando.
6. **`Transcript.Item` tem três variantes, não quatro.** A chamada de tool mora dentro do item `assistant`, e o rascunho é o texto desse mesmo item. Não existem `draft` nem `call` soltos.
7. **A Conversa usa `Ref`, `Semaphore`, `Scope.fork` e `Deferred`, e não `LayerMap`, `FiberHandle` nem `PubSub`.** O `watch` acorda pelo `Reactivity`, que também alimenta a lista de Bots.
8. **O catálogo de modelos é vivo.** Em vez de uma tabela pura, cada provedor lista os modelos pelos próprios meios, e o mimo guarda o último resultado.
9. **O Codex roda com um `CODEX_HOME` próprio.** O plano não dizia isso: é o que permite desligar os recursos que o mimo não usa sem mexer na configuração da pessoa, que entra só pelos tokens.
10. **O texto final sem `send_message` vira a Fala final.** O plano mandava falhar o Turno.
11. **A sessão do provedor guarda `covered`.** Isso permite retomar uma sessão e mandar só o que ela perdeu, em vez de descartá-la.

## Etapas

O trabalho foi feito em etapas, uma por commit da branch `effect/migracao`.

1. **Fundação.** Effect 4, `@effect/tsgo` com as regras do arbor, `CODE_STANDARDS.md`, este documento como plano e o lint que proíbe o índice `"effect"`.
2. **Dados e provedores.** `Database`, `Migrator`, `Transcript.Item` e a migração do banco que existe; `Bots`, `Records`, `Memory`, `Routines`, `Images`, `Rules` e `Actions` como services; `packages/contracts`; `packages/codex-app-server`; os adaptadores do Claude e do Codex.
3. **Agente.** `Toolkit` e `Gateway`, `Approvals`, `Browser`, `Gmail`, `Logins`, `Providers`, a Conversa como recurso, o `Dispatcher` e `Agent.layer`.
4. **Ponte e processo principal.** O `RpcGroup` servido sobre `MessagePort`, o Electron em Effect (`Window`, `Page`, `Pictures`, `Server`) e a saída do agente antigo: Pi, Drizzle, better-sqlite3, zod, oRPC e as dependências do React saem dos `package.json`.
5. **Tela.** A tela inteira em `effect/ui`, com os módulos, os contratos e as primitivas de visão compartilhadas. O lint passa a proibir importar o que saiu, e o `verify-mimo` passa a dirigir o app headless.

## O que fica para depois

- OpenCode como terceiro adaptador, pelo `opencode serve`, se voltar a ser usado.
- `@effect/ui-devtools` para inspecionar as mensagens da tela.
