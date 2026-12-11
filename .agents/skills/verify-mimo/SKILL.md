---
name: verify-mimo
description: Drive the mimo desktop app (Electron, apps/desktop) like a user to prove behavior end to end — launch it headless in a sandbox, click and type through CDP with agent-browser, and keep screenshots, accessibility trees and on-disk state as evidence. Use for changes under apps/desktop, apps/agent or packages/contracts.
---

# Verificar o mimo

O mimo é um app desktop Electron (`apps/desktop`). O processo main roda o agente (`apps/agent`, em Effect) e serve o `RpcGroup` de `packages/contracts` por RPC do Effect, sobre uma `MessagePort` por janela. A tela (`apps/desktop/src/renderer`) é `effect/ui` e fala com o main pelo `RpcClient` sobre essa mesma `MessagePort`. O usuário clica e digita na janela; toda prova atravessa esse caminho e termina em estado observável: a tela e o banco do diretório de dados. Não há suíte de testes: verificação é rodar de verdade.

Carregue a skill **agent-browser** antes de dirigir. Rode os comandos a partir da raiz do repositório:

```sh
CONTROL=.agents/skills/verify-mimo/scripts/control-mimo
```

## Launch

```sh
$CONTROL launch
$CONTROL doctor
```

- O `launch` roda `electron-vite dev` em `apps/desktop`, o mesmo comando de `bun run dev`, com `REMOTE_DEBUGGING_PORT` numa porta livre entre 9340 e 9399. É essa variável que faz o electron-vite abrir o CDP.
- **Nenhuma janela abre na tela do usuário.** O `launch` passa `--ozone-platform=headless` ao Electron (`electron-vite dev -- --ozone-platform=headless`: o electron-vite entrega tudo depois do `--` ao binário do Electron, junto com o `--remote-debugging-port`) e tira `DISPLAY` e `WAYLAND_DISPLAY` do ambiente do processo, então um Electron que ignorasse a flag falharia em vez de abrir uma janela. Depois que o app fica pronto, o `launch` confere que o processo do Electron está mesmo com a flag e, se não estiver, encerra a instância. O `doctor` repete essa conferência.
- Os dados ficam num sandbox em `.verify/runs/<UTC>/data` (`MIMO_DATA_DIR`). O `.data-desktop` do dev e o `~/.mimo` real não são tocados. O helper recusa `--data` apontado para `~/.mimo`.
- O HOME também é sandbox (`.verify/runs/<UTC>/home`), com `XDG_CONFIG_HOME` dentro dele: o perfil do Electron e o `localStorage` nascem vazios a cada execução. As credenciais dos provedores entram como symlink para as reais, para o app ler a conta que já está logada na máquina:
  - Claude: `~/.claude/.credentials.json` e `~/.claude.json`;
  - Codex (ChatGPT): `~/.codex/auth.json`.
  O `~/.mimo/.env` (chaves do Gmail) entra do mesmo jeito, quando existe. Um programa que escreve por arquivo temporário e `rename` troca o symlink por um arquivo dentro do run dir, e o real fica intacto; um que abre o arquivo para escrita atravessa o symlink e muda o real. Por isso o `launch` grava o hash dos arquivos reais em `linked.sha256`, e o `doctor` e o `stop` avisam quando um arquivo real mudou ou quando uma credencial foi substituída na sandbox. Nunca digite uma chave real numa verificação.
- Os provedores precisam das CLIs no `PATH` do usuário: `claude` (o mimo roda `claude auth status --json`) e `codex` (o mimo abre `codex app-server`). Sem a conta logada, Configurações › Contas mostra o provedor desconectado e o app não cria bot, porque não tem modelo para dar a ele.
- Por isso duas instâncias convivem: o app de dev do usuário (`bun run dev`) e a instância da verificação têm porta, dados e perfil próprios. O helper mantém uma instância de verificação por checkout e recusa um segundo `launch`.
- Pronto significa: o log tem `DevTools listening`, a árvore de acessibilidade tem `complementary "Bots"` e o Electron está com `--ozone-platform=headless`. O `launch` espera até 90 s por isso. A janela só carrega depois que o servidor RPC do main sobe, então uma árvore vazia quer dizer que o main falhou: leia `$CONTROL log`.
- Num sandbox novo, a primeira mensagem cria o bot. Sem conta conectada, a primeira tela oferece o login. Para reusar dados entre duas execuções (persistência), use `$CONTROL launch --data <dir>` com o `data` de um run anterior.
- Não clique em link externo (`https://...` que abre fora da janela): o main chama `shell.openExternal`, e isso pode abrir o navegador do usuário mesmo com o Electron headless.

Se o app não subir, o `launch` imprime o fim de `app.log`. Conserte a precondição antes de gerar prova. Um erro na abertura do main aparece no log como `O Mimo não conseguiu abrir` mais a causa.

## Doctor

`$CONTROL doctor` é somente leitura e responde "vale dirigir esta instância?":

- o processo é o que este `launch` iniciou (confere o pid e o `MIMO_DATA_DIR` dele), a porta CDP responde e o Electron está headless;
- HEAD atual igual ao do launch;
- **main desatualizado**: o processo main não recarrega. Se algum arquivo de `apps/desktop/src/main`, `apps/desktop/src/preload`, `apps/agent/src`, `packages/contracts/src`, `packages/codex-app-server/src` ou o `electron.vite.config.ts` mudou depois do launch, o doctor lista os arquivos e manda reiniciar. O renderer recarrega sozinho;
- credenciais dos provedores presentes, e se a execução escreveu em alguma delas ou mudou o arquivo real;
- estado do bot aberto e quantos bots existem no diretório de dados.

Rode o doctor antes de qualquer receita e de novo quando algo parecer errado.

## Drive

Harness: `agent-browser` ligado ao CDP da instância. `$CONTROL browser <args>` já passa a sessão e a porta certas.

```sh
$CONTROL browser snapshot
$CONTROL browser fill '[aria-label="Nome do novo bot"]' 'Ana'
$CONTROL browser press Enter
$CONTROL send 'responda apenas com MIMO-CHAT-OK'
$CONTROL wait 'MIMO-CHAT-OK' 30
$CONTROL capture 02-chat
```

- Use seletor CSS pelo `aria-label`: `[aria-label="Mensagem"]`, `[aria-label="Modelo"]`, `[aria-label="Sobre o bot"]`.
- O que não tem `aria-label` (opções de lista, botões de texto como `Não` e `Completo`) sai do `snapshot`: clique na referência, `$CONTROL browser click @e30`. A referência muda a cada snapshot; tire um novo antes de clicar.
- `agent-browser find role|label ...` **não acha nada** nesta instância. Não use.
- Quando um bot abre o navegador (`browse`), a página dele vira um segundo alvo CDP e o agent-browser pode se prender a ela: o `snapshot` mostra o site, não o mimo. Liste com `$CONTROL browser tab` e volte com `$CONTROL browser tab t1` (o alvo de título `mimo`). A captura da janela não inclui a página nativa do navegador, só o cabeçalho do Viewer por cima dela.
- `send` preenche o campo `Mensagem`, aperta Enter e só retorna quando o turno termina, imprimindo o estado final. `send --no-wait` retorna na hora; permite enviar outra mensagem enquanto o bot trabalha.
- `state` lê o estado do bot aberto no título da conversa: `parado`, `trabalhando`, `esperando aprovação` ou `falhou`. O título sai na árvore como `heading "<nome> , <estado>"`, com espaço antes da vírgula.
- `wait <regex> [seg]` procura na árvore de acessibilidade. Linhas de tool só aparecem na árvore com o Detalhe em `Completo` (veja `features/chat.md`).
- A tela é `effect/ui`: cada componente tem `init`, `update` e `view` puros, e o que fala com o main são queries e commands sobre o `RpcClient`. Quando a árvore não muda depois de uma ação, olhe o console e os erros da página (`$CONTROL browser console`, `$CONTROL browser errors`) e o `app.log`: uma falha de RPC chega à tela com o `_tag` do erro do agente, como `Conversation.Refused`, e não como texto solto.

## Evidence

Tudo fica em `.verify/runs/<UTC>/` (fora do git) e sobrevive ao `stop`. `$CONTROL capture <nome>` grava `<nome>.png` e `<nome>.aria.txt`. Numere os passos: `00-launch`, `01-bot-criado`, …

Padrões de prova:

- exercite o caminho real do usuário pela janela, não o cliente RPC nem módulos internos;
- capture a ação e o estado resultante, não só a tela final;
- confirme efeitos colaterais onde eles vivem, no diretório de `$CONTROL data`: `mimo.sqlite`, consultado em modo somente leitura por `$CONTROL db 'select * from bots'`. Mensagem de sucesso sozinha não conta. As tabelas (todas criadas por `apps/agent/src/migrations.ts`):

  | Tabela | O que guarda |
  | --- | --- |
  | `bots` | `id`, `name`, `createdAt`, `provider`, `modelId`, `effort`, `purpose` |
  | `conversations` | `id`, `botId`, `askedBy`: uma por Bot com a pessoa e uma por Conversa entre bots |
  | `records` | o Registro que a tela mostra: `seq`, `conversationId`, `id`, `turnId`, `at`, `kind`, `event` (JSON de `Conversation.Event`) |
  | `messages` | a transcrição técnica, `Transcript.Item` em JSON: `entry`, `assistant` (com as chamadas de tool) e `result` |
  | `turns` | cada Turno: `status` (`running`, `stopping`, `finished`, `failed`, `interrupted`), `finalSpeech`, `failure`, `interruptedBy` |
  | `deliveries` | a entrega aceita de cada Turno, por `conversationId` e `id` |
  | `speeches` | as Falas aceitas (`send_message`): `callId`, `text`, `done` |
  | `compactions` | os Resumos: `start` (onde a Janela passa a começar) e `summary` |
  | `provider_sessions` | a sessão do provedor, que é cache: `provider`, `modelId`, `sessionId` e `covered` (até qual linha de `messages` ela já viu) |
  | `memories` | a Memória do Bot |
  | `reminders` | os Lembretes pendentes com texto e instante de entrega |
  | `routines` | as Rotinas |
  | `actions` | o registro de ações (`send_email`, `delete_routine`, `delete_bot`) |
  | `preferences` | `mimo:theme`, `mimo:detail`, `mimo:bot`, `mimo:info` |
  | `model_catalogs` | o último catálogo de modelos que cada provedor devolveu |
  | `effect_sql_migrations` | as migrações aplicadas |

- o modelo é remoto e a redação varia: asserte tokens únicos, ids, nomes de tool e caminhos, não frases. As tools do mimo (as 25 de `apps/agent/src/toolkit.ts`) chegam ao Registro com o nome puro, como `send_message` e `save_memory`; as tools nativas do provedor têm o nome dele: `Bash`, `Read`, `Write`, `Edit`, `Glob`, `Grep`, `WebSearch`, `WebFetch` no Claude, e `bash`, `edit` e `web_search` no Codex;
- Gmail, rascunhos e envios são reais. A prova padrão de aprovação é **recusar** (`Não`); envio aprovado só para endereço próprio, com assunto `VERIFICACAO ...`, e limpeza manual depois.

## Cleanup

```sh
$CONTROL stop
```

- `stop` encerra só o grupo de processos que o `launch` iniciou e fecha a sessão do agent-browser. Nunca mate por nome de processo: o app de dev do usuário também se chama `electron`.
- O run dir inteiro fica: capturas, `app.log`, `data/` e `home/`. O estado em disco do sandbox é parte da prova.
- Rode o `stop` também depois de uma tentativa que falhou, para não deixar processo nem porta presos.
- Rascunhos e e-mails enviados não são desfeitos; registre os ids e apague no Gmail.

## Helpers

`scripts/control-mimo` é executável:

| Comando | Efeito |
| --- | --- |
| `launch [--data <dir>]` | sobe o app headless com CDP, dados e HOME em sandbox, e registra run dir, porta, pid e HEAD |
| `db <sql>` | consulta o banco da instância em modo somente leitura; requer Python 3 |
| `doctor` | checagem somente leitura (processo, CDP, headless, HEAD, main desatualizado, credenciais, bots) |
| `data` / `home` / `port` / `log` | imprime o diretório de dados, o HOME, a porta CDP ou o caminho do log |
| `state` | estado do bot aberto |
| `send [--no-wait] <texto>` | escreve, envia e espera o turno terminar |
| `wait <regex> [seg]` | espera o padrão na árvore de acessibilidade (padrão 180 s) |
| `capture <nome>` | grava `<nome>.png` e `<nome>.aria.txt` no run dir |
| `browser <args...>` | repassa ao `agent-browser` ligado a esta instância |
| `stop` | encerra o que o `launch` iniciou e mantém a evidência |

## Mapa de features

`features/README.md` é a fonte de verificação por feature. Leia o índice antes de dirigir e use o arquivo da feature como receita.
