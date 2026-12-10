# Mimo

Este contexto define como uma pessoa cria e usa Bots pessoais num app de desktop.

## Linguagem

**Bot**:
Um agente pessoal criado e nomeado pela pessoa, com Memória e Registro próprios. Seu Propósito se desenvolve pelo uso, sem especialidade predeterminada, e a pessoa pode criar quantos Bots quiser.
_Evitar_: Assistente, agente
_Dono_: em disco, `apps/agent/src/bots.ts` (`Bots.Service`, tabela `bots`); o formato, `packages/contracts/src/bot.ts`; quem está aberto e em que estado, `apps/agent/src/conversations.ts` (`state`, `forget`)

**Registro**:
A conversa inteira de um Bot, que só cresce e nunca perde nada. Sobrevive a reinícios e à troca de Bot, e é o que a pessoa rola na tela. A pessoa nunca começa outro Registro nem o compacta à mão. Ele guarda os fatos aceitos pela aplicação, separados da transcrição técnica do modelo. A tela recebe uma fotografia inicial e depois os fatos seguintes, numerados; reabrir e acompanhar ao vivo mostram o mesmo Registro. Ele é gravado enquanto o Turno acontece, e não só no fim: uma queda no meio do Turno não apaga o que já foi feito. Um Bot tem o Registro da conversa com a pessoa e mais um por Conversa entre bots. O Registro é do mimo: a sessão do provedor é só cache dele.
_Evitar_: Sessão, chat, conversa nova, histórico arquivado
_Dono_: `apps/agent/src/records.ts` (`Records.Service`); as tabelas, `apps/agent/src/migrations.ts`; os fatos que a tela lê, `packages/contracts/src/conversation.ts` (`Event`, `Batch`); o trecho fora da Janela, `apps/agent/src/history.ts`

**Selo**:
O que fecha uma ação que ficou sem resposta no Registro. Ao abrir o Bot, toda chamada de tool sem resultado ganha um resultado com o aviso de que o mimo fechou antes dela terminar e que ela pode ou não ter acontecido. A chamada de uma resposta cortada no meio fica sem Selo: ela nunca rodou e o modelo não recebe essa resposta de volta. O Bot lê esse aviso como qualquer outro resultado, a pessoa vê a linha `⚠` na tela, e a Janela volta válida para o modelo. O Selo não refaz a ação nem promete que ela falhou.
_Evitar_: Recuperar, retomar, replay
_Dono_: `apps/agent/src/transcript.ts` (`unanswered`, `SEAL_WARNING`); gravação, `apps/agent/src/records.ts` (`seal`)

**Janela**:
O trecho do Registro que vai para o modelo. Começa no Resumo mais novo. O prompt de sistema ocupa um piso dentro da janela que a Compactação não corta, então ela mede o que guardar pelo espaço que sobra e avisa quando esse piso passa da metade. Quando o Registro passa do teto do modelo, a Compactação anexa outro Resumo e a Janela encolhe; o resto do Registro continua no lugar, e o Bot alcança ele por `search_history`.
_Evitar_: Contexto, sessão
_Dono_: `apps/agent/src/records.ts` (`window`, `archive`, `compact`); onde cortar e quando está cheia, `apps/agent/src/passage.ts` (`cut`, `budget`, `crowded`, `COMPACT_AT`); quando roda, `apps/agent/src/conversations.ts` (`compact`)

**Resumo**:
O que a Compactação escreve no Registro quando a Janela chega a 80% do modelo: um texto que substitui o trecho antigo na Janela. Entra marcado com `[resumo]`, aparece na conversa como um bloco fechado "Resumo do que veio antes" e nunca como fala da pessoa. Uma Compactação que falha avisa e o Turno segue.
_Evitar_: Sumário, compactação manual
_Dono_: o pedido ao provedor, `apps/agent/src/passage.ts` (`SUMMARY_PROMPT`) e `apps/agent/src/conversations.ts` (`compact`); a marca, `apps/agent/src/transcript.ts`; na tela, `apps/desktop/src/renderer/transcript.ts`

**Turno**:
O trabalho iniciado por uma mensagem da pessoa, uma pergunta de outro Bot, uma resposta que chega depois ou um disparo de Rotina. Uma nova mensagem da pessoa interrompe o Turno atual em silêncio e começa outro, sem fila; Falas e ações já concluídas permanecem no Registro. Confirmar de novo o mesmo envio não cria outro Turno nem interrompe o atual. “Você parou” aparece apenas ao usar o botão Parar. Uma Aprovação pendente é recusada ao interromper, e o Turno no provedor é interrompido junto. Fechar o app encerra o trabalho em aberto, sem refazê-lo ao reabrir.
_Evitar_: Rodada, requisição, tarefa em fila
_Dono_: `apps/agent/src/conversations.ts` (`send`, `cancel`, `submit`, `interrupt`, `run`); estado e entrega aceita, `apps/agent/src/records.ts` (`start`, `finish`, `recover`, `cancel`)

**Provedor**:
Quem executa o modelo de um Bot: o Claude (Anthropic) ou o Codex (OpenAI, pela assinatura do ChatGPT). O mimo não guarda chave de modelo: usa a conta que a pessoa já tem logada nas CLIs `claude` e `codex` da máquina, e entra nelas por Configurações › Contas. O catálogo de modelos de cada Provedor é lido ao vivo dele, e a ordem das mensagens, o prompt e as tools são do mimo.
_Evitar_: Harness, motor, backend, API
_Dono_: `apps/agent/src/providers.ts` (`Providers.Service`: catálogo, contas, escolha do adaptador); o contrato e os eventos, `apps/agent/src/provider.ts`; os adaptadores, `apps/agent/src/claude.ts` e `apps/agent/src/codex.ts`; o cliente do protocolo do Codex, `packages/codex-app-server`

**Sessão do provedor**:
A sessão que o Claude ou o Codex guarda para uma Conversa. É cache e nunca fonte: o mimo a retoma só quando o provedor e o modelo são os mesmos, e manda só o que a sessão perdeu desde o último Turno; com outro provedor ou outro modelo, ou depois de uma falha ou de um Resumo, abre uma sessão nova com a Passagem. Perder a sessão não perde nada da conversa.
_Evitar_: Thread, contexto
_Dono_: `apps/agent/src/records.ts` (`session`, `keepSession`, `dropSession`, tabela `provider_sessions`); quando retomar, `apps/agent/src/conversations.ts` (`run`)

**Passagem**:
A Janela escrita como texto, para abrir uma sessão nova num provedor: o Resumo mais novo e os Turnos seguintes, com as entregas, as Falas e as tools resumidas. Vai na frente da primeira mensagem, sob "A conversa até aqui", nos dois provedores. Quando a sessão é retomada e perdeu algo (uma Rotina, uma resposta de outro Bot), o que passou vai na frente da mensagem sob "Enquanto isso". É o jeito de o Registro, que é do mimo, caber em qualquer provedor.
_Evitar_: Handoff, contexto injetado, histórico
_Dono_: `apps/agent/src/passage.ts` (`render`, `tokens`); quem monta, `apps/agent/src/conversations.ts` (`run`)

**Gateway**:
O servidor MCP local por onde as tools do mimo chegam ao provedor: HTTP em `127.0.0.1`, numa porta efêmera, com um token por Turno que deixa de valer quando o Turno acaba ou é interrompido. As tools do mimo são as de `Toolkit.Tools` (`send_message`, Memória, Rotinas, Gmail, `browse`, `ask_bot` e as outras); o computador (shell, arquivos) e a busca na web são tools do próprio provedor, e rodam sem pedir permissão.
_Evitar_: Plugin, servidor de tools, API interna
_Dono_: as tools e seus erros, `apps/agent/src/toolkit.ts` (`Tools`, `handlers`, `Turn`); o servidor e os tokens, `apps/agent/src/gateway.ts`

**Modelo do Bot**:
A escolha de provedor, modelo e esforço para as próximas respostas de um Bot. Permanece salva e pode mudar a qualquer momento, entre o Claude e o Codex inclusive: o Registro é do mimo, então a conversa continua. Um Bot novo nasce com o primeiro modelo do catálogo. Uma resposta em andamento mantém a escolha com que começou, inclusive enquanto espera Aprovação.
_Evitar_: Modelo global, modelo da sessão
_Dono_: `apps/agent/src/providers.ts` (`catalog`, `describe`, `initial`); o formato, `packages/contracts/src/model.ts`; na tela, `apps/desktop/src/renderer/about.ts`

**Imagem colada**:
Uma imagem que a pessoa cola no campo de mensagem e manda junto com o texto. Os bytes ficam em arquivo (`bots/<id>/images/<hash>.png`) e o Registro guarda só a marca `[imagem: <hash>.png]` na frente do texto, do mesmo jeito que `[resumo]` e `[rotina:]`; a imagem de verdade entra só na mensagem que vai ao provedor, montada a cada Turno, e não duplica seus bytes no Registro. Na conversa ela aparece acima do balão da pessoa, fora dele. Um Bot com Modelo que não lê imagem recusa antes de gravar qualquer coisa, e a pessoa recebe o texto e a imagem de volta no campo.
_Evitar_: Anexo, upload, arquivo
_Dono_: `apps/agent/src/images.ts`; a marca no Registro, `apps/agent/src/transcript.ts` (`markImages`, `splitImages`); na tela, `apps/desktop/src/renderer/composer.ts` e `apps/desktop/src/renderer/transcript.ts`; quem serve o arquivo, `apps/desktop/src/main/pictures.ts`

**Conversa entre bots**:
O Registro que dois Bots têm à parte, um por direção. Nasce quando um Bot chama `ask_bot`, e a pessoa abre pela linha no meio da conversa: ela lê e não escreve. Todo Bot é igual, então qualquer um pergunta a qualquer outro. Por padrão a pergunta não segura o Turno: quem perguntou continua com a pessoa e a resposta chega depois, num Turno novo. Quando a pessoa muda o pedido ou para, as perguntas pendentes são interrompidas e respostas atrasadas não retomam o pedido anterior. Um Bot que já está na corrente de perguntas não pode ser perguntado de volta, e a corrente para em três.
_Evitar_: Bot filho, equipe, delegação, subagente
_Dono_: as tools, `apps/agent/src/toolkit.ts` (`AskBot`, `ListBots`); a conversa, `apps/agent/src/conversations.ts` (`ask`, `relay`); em disco, `apps/agent/src/records.ts`; na tela, `apps/desktop/src/renderer/watch.ts` e `apps/desktop/src/renderer/conversation.ts`

**Rotina**:
Um trabalho de um Bot, executado numa frequência escolhida enquanto o app está aberto e entregue em seu Registro. Tem um nome curto e único dentro do Bot, que as tools usam para tratá-la. Aparece na conversa como "Rotina <nome> começou", nunca como entrega da pessoa. Continua pertencendo ao mesmo Bot depois de uma Compactação.
_Evitar_: Agendamento, cron job, automação
_Dono_: `apps/agent/src/routines.ts` (`Routines.Service`, `isDue`, `later`); o disparo, `apps/agent/src/dispatcher.ts`; a entrega no Registro, `apps/agent/src/conversations.ts` (`routine`); a marca `[rotina: <nome>]`, `apps/agent/src/transcript.ts`

**Fala**:
O que o Bot manda para a pessoa com `send_message`, e o único jeito de ele falar com ela. Cada Fala vira um balão na conversa; o texto que o modelo escreve fora dessa tool é rascunho e não aparece em lugar nenhum, nem ao vivo, nem no Registro reaberto, nem na Barra de bots. O Bot fala durante o Turno para contar o que vai fazer e o que muda o trabalho, não cada passo, e a Fala aceita com `done: true` encerra o Turno depois do passo atual. A Fala e seu recibo são gravados juntos antes de aparecerem na tela. Uma tentativa recusada nunca vira Fala; repetir o mesmo identificador e conteúdo devolve o recibo já salvo, sem outro balão. Textos iguais enviados por chamadas diferentes continuam sendo Falas diferentes. A última Fala do Turno é o que outro Bot recebe de volta numa Conversa entre bots. Se o provedor termina o Turno sem uma Fala final, o texto que o modelo escreveu depois da última tool vira essa Fala; sem texto nenhum, o Turno falha.
_Evitar_: Resposta livre, texto do modelo, streaming
_Dono_: a tool, `apps/agent/src/toolkit.ts` (`SendMessage`); aceitação e Registro, `apps/agent/src/records.ts` (`speak`, `lastMessage`); a Fala final sem a tool, `apps/agent/src/conversations.ts` (`settle`); como falar, `apps/agent/src/instructions/base.md`

**Detalhe**:
Tudo que aparece na conversa e não é a entrega da pessoa nem a Fala do Bot: a tool e o disparo de uma Rotina. A pessoa escolhe quanto ver em Configurações: Breve mostra uma linha por item e Completo acrescenta a chamada da tool e o conteúdo. O card do Gmail e o card do Navegador aparecem nos dois níveis, porque pedem uma resposta dela.
_Evitar_: Tool view, log, verbosidade
_Dono_: `apps/desktop/src/renderer/transcript.ts` (`verbose`, o filtro por nível); o nome de cada tool na tela, `apps/desktop/src/renderer/tools.ts`; a preferência, `apps/desktop/src/renderer/preferences.ts` (`Detail`)

**Barra de bots**:
A coluna da esquerda, sempre visível, com todos os Bots e a marca do estado de cada um: trabalhando, esperando Aprovação, falhou, parado. Também é por onde se troca de Bot. Cada Bot mostra um rosto e a última mensagem, e o mais recente fica no topo.
_Evitar_: sidebar, lista de bots, rail
_Dono_: `apps/desktop/src/renderer/bar.ts` e o rosto em `apps/desktop/src/renderer/avatar.ts` (desenhado por `apps/desktop/src/renderer/face.ts`); a lista com o estado e a última mensagem, `apps/agent/src/api.ts` (`Bots.watch`); o estado de cada Bot, `apps/agent/src/conversations.ts` (`state`); a última mensagem, `apps/agent/src/records.ts` (`lastMessages`)

**Regras**:
O `~/.mimo/MIMO.md`, que entra no prompt de todo Turno de um Bot. É só do mimo: as regras que a pessoa escreve para agentes de código não chegam aos Bots. É o único arquivo tratado como instrução da pessoa, e não como dado. Lido a cada Turno, então editar vale no Turno seguinte, sem reiniciar.
_Evitar_: Configuração, perfil, memória
_Dono_: `apps/agent/src/rules.ts` (`Rules.Service`); no prompt, `apps/agent/src/prompt.ts` (`instructions`)

**Memória**:
Fatos, preferências e decisões duráveis que um Bot guarda para os próximos turnos, inclusive depois de uma compactação. Pertence ao Bot e não é compartilhada automaticamente com outros Bots.
_Evitar_: Contexto, histórico
_Dono_: `apps/agent/src/memory.ts`; as tools, `apps/agent/src/toolkit.ts` (`SaveMemory`, `RemoveMemory`)

**Propósito**:
Para que a pessoa usa um Bot, em uma ou duas frases. Ao fechar cada Turno, o próprio Bot procura um padrão nos pedidos da pessoa e escreve ou ajusta o Propósito quando acha um que o texto ainda não diz, ou quando a pessoa diz para que quer o Bot; um pedido só não forma padrão. O Propósito diz o uso, não o jeito de uma tarefa, e não se repete na Memória. A pessoa lê e edita em Sobre o bot, e o Bot reescreve partindo do texto atual. Só a conversa com a pessoa muda o Propósito, nunca uma Conversa entre bots. Entra no prompt de todo Turno do Bot, e os outros Bots leem o Propósito para saber a quem perguntar. Cada troca feita pelo Bot aparece na conversa como Detalhe.
_Evitar_: Instrução, papel, descrição, perfil
_Dono_: as tools, `apps/agent/src/toolkit.ts` (`SetPurpose`, `ListBots`); em disco, `apps/agent/src/bots.ts` (`update`); o formato, `packages/contracts/src/bot.ts` (`Purpose`); como o Bot escreve, `apps/agent/src/instructions/base.md`; na tela, `apps/desktop/src/renderer/about.ts`

**Aprovação**:
A confirmação da pessoa antes de enviar um e-mail. É o único freio do app: o resto das ações acontece direto e fica no registro de ações. A resposta fica gravada antes de liberar a ação. Reiniciar encerra pedidos pendentes como recusados. O Turno para até a pessoa responder; ela não perde o pedido ao trocar de Bot, porque ele volta à tela quando o Bot reabre.
_Evitar_: Permissão, consentimento, modo
_Dono_: quais tools pedem, `apps/agent/src/toolkit.ts` (`SendEmail`, que chama `approve`); a fila de pendentes, `apps/agent/src/approvals.ts`; quem pergunta, `apps/agent/src/conversations.ts` (`run`); na tela, `apps/desktop/src/renderer/cards.ts` (`Approval`)

**Rascunho**:
Um e-mail escrito pelo Bot que fica no Gmail para a pessoa revisar e enviar por lá. O Bot não envia um Rascunho.
_Evitar_: Minuta
_Dono_: a tool, `apps/agent/src/toolkit.ts` (`CreateDraft`); o Gmail, `apps/agent/src/gmail.ts` (`draft`)

**Navegador**:
A página que um Bot abre e usa pela tool `browse`. Ele lê a página em texto, com um `ref` por elemento que aceita clique, e nunca vê uma foto. A pessoa acompanha pela prévia em Sobre o bot e, quando o Bot chama `handoff`, assume o Navegador em tela cheia pelo card da conversa.
_Evitar_: Browser, aba, webview
_Dono_: `apps/agent/src/browser.ts` (`Browser.Service`, `Views`); a tool, `apps/agent/src/toolkit.ts` (`Browse`); quem abre de verdade, `apps/desktop/src/main/page.ts`; na tela, `apps/desktop/src/renderer/preview.ts`, `apps/desktop/src/renderer/browsing.ts` e `apps/desktop/src/renderer/cards.ts` (`Handoff`)

**Sobre o bot**:
O painel da direita, com o Propósito, o Modelo do Bot, o esforço, a data de criação e, enquanto ele navega, a prévia do Navegador. Abre e fecha pelo ⓘ e lembra se ficou aberto.
_Evitar_: Sidebar, drawer, detalhes
_Dono_: `apps/desktop/src/renderer/info.ts` (abrir e fechar); o conteúdo, `apps/desktop/src/renderer/about.ts`; o que lembra, a preferência `mimo:info` em `packages/contracts/src/preferences.ts`

**Configurações**:
A janela da engrenagem, com Aplicativo (tema e Detalhe) e Contas (entrar no Claude, na OpenAI e no Gmail, ver o estado de cada conta e desconectar as contas de Gmail). É administração: o que vale para o app todo, não para um Bot.
_Evitar_: Preferências, opções, painel
_Dono_: `apps/desktop/src/renderer/settings.ts`; as contas, `apps/desktop/src/renderer/accounts.ts`; os logins, `apps/agent/src/logins.ts` e `apps/desktop/src/renderer/logins.ts`

**Casa**:
Onde o mimo guarda tudo: `~/.mimo`, com o banco `mimo.sqlite`, as imagens, as regras, as chaves em `.env` e o `CODEX_HOME` do Codex do mimo (`codex/`). Não depende da pasta de onde o mimo foi chamado. `MIMO_DATA_DIR` troca o lugar dos dados; as chaves e as credenciais seguem o `$HOME`, porque pertencem à pessoa e não ao Sandbox: o login do Claude e do Codex fica em `~/.claude` e `~/.codex`, onde as CLIs o guardam.
_Evitar_: Diretório de dados, data dir, raiz
_Dono_: `apps/agent/src/home.ts` (`Home.Service`: `data`, `personal`, `user`; `configLayer`, que lê o `.env`)

**Sandbox**:
Uma Casa separada (`MIMO_DATA_DIR`) usada para experimentar sem tocar nos dados reais.
_Evitar_: Máquina, VM, computador
_Dono_: `apps/agent/src/home.ts` (`data`); a receita, `.agents/skills/verify-mimo`

## Onde as coisas rodam

O mimo é um app Electron. A janela e o agente pertencem ao mesmo app, sem servidor externo: a entrada é `apps/desktop/src/main/index.ts`, que monta as layers (o agente de `apps/agent/src/agent.ts`, a janela, as vistas do Navegador, o protocolo das imagens e o servidor RPC) e só depois manda a janela carregar a tela. `apps/desktop` é a tela e o processo principal, `apps/agent` é o agente e `packages/contracts` é o que os dois combinam: os `Schema` e o `RpcGroup`. O alias `@agent/*` aponta para `apps/agent/src` e só o processo principal o usa. A seta vai só num sentido: o processo principal importa do agente, a tela importa só de `packages/contracts`, e nada importa da tela. `apps/site` é a landing page, servida pelo Bun com `bun run --filter @mimo/site dev`; ela importa o rosto dos Bots de `apps/desktop/src/renderer/face.ts` e nada importa dela.

O agente roda no processo principal do Electron. A tela fala com ele por RPC do Effect sobre uma `MessagePort`: `apps/desktop/src/main/server.ts` serve o `Rpcs` de `packages/contracts/src/rpcs.ts`, e `apps/agent/src/api.ts` é a única porta para os services do agente. A tela abre a porta pelo preload (`apps/desktop/src/preload/index.ts`) e a usa por `apps/desktop/src/renderer/client.ts` e `api.ts`. `bun run dev` abre o app em desenvolvimento, sempre na Casa `.data-desktop`; `bun run build` compila e o comando `mimo` abre o app compilado, na Casa real.

O dispatcher de Rotinas vive dentro do processo principal e faz um tick por minuto. Com o app fechado, nenhuma Rotina dispara.

Os blocos de instruções ficam em `apps/agent/src/instructions/*.md`, e `instructions` em `apps/agent/src/prompt.ts` junta todos com o Propósito, as Regras e a Memória, sempre os mesmos: todo Bot recebe o prompt inteiro e todas as tools.

Tudo o que dura fica na Casa (`MIMO_DATA_DIR`, padrão `~/.mimo`): `mimo.sqlite`, acessado por `effect/sql` com `@effect/sql-sqlite-node`. O schema e as migrações ficam em `apps/agent/src/migrations.ts`, e quem abre o banco é `apps/agent/src/database.ts`. O banco guarda Bots, Registros, transcrições técnicas, Turnos, entregas aceitas, Falas, Compactações, Memória, Rotinas, ações, preferências da tela, os catálogos de modelos de cada Provedor e as sessões do provedor. Imagens, `MIMO.md`, `.env` e credenciais continuam em arquivos. As chaves entram pelo `ConfigProvider` de `Home.configLayer`, que lê `~/.mimo/.env` e deixa valer a variável já definida no ambiente.

Quem está aberto agora mora em `apps/agent/src/conversations.ts`: ele guarda as conversas vivas por identificador de conversa, garante que dois pedidos para abrir a mesma conversa recebem a mesma, responde o que a Barra de bots mostra (`state`) e fecha as conversas de um Bot apagado (`forget`). Apagar o Bot é de `apps/agent/src/api.ts` (`Bots.delete`).

O desenho do agente e o que mudou do plano estão em `docs/arquitetura-effect.md`.

Algumas armadilhas do app. O build é electron-vite 5 com Vite 7: o electron-vite 5 não suporta o Vite 8 e, com ele, embute o próprio `electron` no bundle. A janela não tem moldura e, no Wayland, o app desliga a composição pela GPU, porque com NVIDIA a janela sem moldura para de desenhar depois de maximizar. O app nunca abre `--remote-debugging-port` por conta própria: com essa porta, qualquer processo local lê a janela do mimo, e o CDP do Navegador já é interno ao processo. Só o `verify-mimo` a abre, em desenvolvimento, numa porta livre de `127.0.0.1` e com o Electron sem janela (`--ozone-platform=headless`). A tela roda com uma política de segurança declarada em `apps/desktop/src/renderer/index.html`: um esquema novo, como o `mimo-image://` das imagens coladas, só carrega depois de entrar nela. `packages/codex-app-server` é o cliente do protocolo do Codex, vindo do t3code (MIT), e por isso fica fora do lint e das exportações do knip. O Codex do mimo roda com um `CODEX_HOME` próprio dentro da Casa e entra na conta pelos tokens de `~/.codex/auth.json`; o Claude usa só o login de `~/.claude` e não lê as configurações da pessoa.

A verificação não tem suíte: ela é dirigir o app de verdade. A receita por feature está em `.agents/skills/verify-mimo/features/`.
