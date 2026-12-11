# Mimo

Este contexto define como uma pessoa cria e usa Bots pessoais num app de desktop.

## Linguagem

**Bot**:
Um agente pessoal criado e nomeado pela pessoa, com Memória e Registro próprios. Seu Propósito se desenvolve pelo uso, sem especialidade predeterminada, e a pessoa pode criar quantos Bots quiser.
_Evitar_: Assistente, agente
_Dono_: em disco, `apps/agent/src/bots.ts` (`Bots.Service`, tabela `bots`); o formato, `packages/contracts/src/bot.ts`; quem está aberto e em que estado, `apps/agent/src/conversations.ts` (`state`, `forget`)

**Registro**:
A conversa inteira de um Bot, que só cresce e nunca perde nada. Sobrevive a reinícios e à troca de Bot, e é o que a pessoa rola na tela. A pessoa nunca começa outro Registro nem o compacta à mão. Ele guarda os fatos aceitos pela aplicação, separados da transcrição técnica do modelo. A tela recebe uma fotografia inicial com os Turnos mais recentes (inteiros, até cerca de 64 KB de fatos, no mínimo o último Turno) e depois os fatos seguintes, numerados; quando a pessoa rola até o começo do que veio ou abre uma mensagem antiga da Busca, a tela pede o trecho anterior (`Conversation.earlier`), também em Turnos inteiros, e ele se junta à frente do que já está. Os fatos de um Turno só mexem nas linhas do próprio Turno, e é por isso que cada trecho se dobra sozinho. Reabrir e acompanhar ao vivo mostram o mesmo Registro. Ele é gravado enquanto o Turno acontece, e não só no fim: uma queda no meio do Turno não apaga o que já foi feito. Um Bot tem o Registro da conversa com a pessoa e mais um por Conversa entre bots. O Registro é do mimo: a sessão do provedor é só cache dele.
_Evitar_: Sessão, chat, conversa nova, histórico arquivado
_Dono_: `apps/agent/src/records.ts` (`Records.Service`); as tabelas, `apps/agent/src/migrations.ts`; os fatos que a tela lê, `packages/contracts/src/conversation.ts` (`Event`, `Batch`, `Page`); onde a fotografia começa e o trecho anterior, `apps/agent/src/records.ts` (`watch`, `earlier`); o trecho fora da Janela, `apps/agent/src/history.ts`; na tela, `apps/desktop/src/renderer/feed.ts` (`joined`, `extend`) e `apps/desktop/src/renderer/transcript.ts`

**Selo**:
O que fecha uma ação que ficou sem resposta no Registro. Ao abrir o Bot, toda chamada de tool sem resultado ganha um resultado com o aviso de que o mimo fechou antes dela terminar e que ela pode ou não ter acontecido. A chamada de uma resposta cortada no meio fica sem Selo: ela nunca rodou e o modelo não recebe essa resposta de volta. O Bot lê esse aviso como qualquer outro resultado, a pessoa vê a linha `⚠` na tela, e a Janela volta válida para o modelo. O Selo não refaz a ação nem promete que ela falhou.
_Evitar_: Recuperar, retomar, replay
_Dono_: `apps/agent/src/transcript.ts` (`unanswered`, `CUT`); gravação, `apps/agent/src/records.ts` (`seal`)

**Janela**:
O trecho do Registro que vai para o modelo. Começa no Resumo mais novo. O prompt de sistema ocupa um piso dentro da janela que a Compactação não corta, então ela mede o que guardar pelo espaço que sobra e avisa quando esse piso passa da metade. Quando o Registro passa do teto do modelo, a Compactação anexa outro Resumo e a Janela encolhe; o resto do Registro continua no lugar, e o Bot alcança ele por `search_history`.
_Evitar_: Contexto, sessão
_Dono_: `apps/agent/src/records.ts` (`window`, `archive`, `compact`); onde cortar e quando está cheia, `apps/agent/src/passage.ts` (`cut`, `budget`, `crowded`, `COMPACT_AT`); quando roda, `apps/agent/src/conversations.ts` (`compact`)

**Resumo**:
O que a Compactação escreve no Registro quando a Janela chega a 80% do modelo: um texto que substitui o trecho antigo na Janela. Entra marcado com `[resumo]`, aparece na conversa como um bloco fechado "Resumo do que veio antes" e nunca como fala da pessoa. Uma Compactação que falha avisa e o Turno segue.
_Evitar_: Sumário, compactação manual
_Dono_: o pedido ao provedor, `apps/agent/src/passage.ts` (`SUMMARY_PROMPT`) e `apps/agent/src/conversations.ts` (`compact`); a marca, `apps/agent/src/transcript.ts`; na tela, `apps/desktop/src/renderer/transcript.ts`

**Turno**:
O trabalho iniciado por uma mensagem da pessoa, uma pergunta de outro Bot, uma resposta que chega depois ou um disparo de Rotina. Uma nova mensagem da pessoa interrompe o Turno atual em silêncio e começa outro, sem fila; Falas e ações já concluídas permanecem no Registro. Confirmar de novo o mesmo envio não cria outro Turno nem interrompe o atual. “Você parou” aparece apenas ao usar o botão Parar. Ao interromper, o mimo recusa a Aprovação pendente e pede ao Provedor que pare. No Claude, o pedido chega mesmo durante uma tool longa. Há um prazo para a resposta e outro para fechar a sessão da CLI. Fechar o app, reiniciar para atualizar ou uma queda interrompem o trabalho em aberto, e o Bot o continua na Retomada quando o mimo abre de novo. Ao sair, o app limita a espera pelos Turnos e aceita um segundo pedido de saída sem esperar.
_Evitar_: Rodada, requisição, tarefa em fila
_Dono_: `apps/agent/src/conversations.ts` (`send`, `cancel`, `submit`, `interrupt`, `run`); estado e entrega aceita, `apps/agent/src/records.ts` (`start`, `finish`, `recover`, `cancel`); a interrupção no Claude, `apps/agent/src/claude.ts` (`releaseTurn`, `RELEASE_WAIT`); o prazo ao fechar o app, `apps/desktop/src/main/app.ts` (`leave`, `LEAVE_WAIT`)

**Retomada**:
O Turno que o mimo começa sozinho, ao abrir, para cada Bot cujo último Turno ficou pela metade porque o app fechou, reiniciou para atualizar ou caiu. A entrega tem a marca `[retomada]` e pede ao Bot que continue de onde parou a partir do Registro: as ações sem resultado já têm o Selo, e as perguntas a outros Bots que esperavam resposta se perderam. A tela mostra a linha "Retomou o trabalho depois que o mimo abriu de novo". A Retomada leva junto os Anexos da entrega cortada. Um Turno parado pela pessoa ou trocado por outra mensagem não volta, mesmo que o app feche enquanto ele para; nem um Turno de Conversa entre bots, que quem perguntou refaz se ainda precisar; nem o disparo de uma Rotina, que fica como falha e roda de novo no próximo horário. Cada Turno cortado volta uma vez só, pelo identificador `resume:<turno>`; os Turnos presos de antes da Retomada foram encerrados por uma migração e não voltam.
_Evitar_: Replay, recuperar, refazer
_Dono_: quem volta, `apps/agent/src/records.ts` (`unfinished`, `recover`, o motivo `shutdown`); o disparo ao abrir, `apps/agent/src/conversations.ts` (`resume`); a marca e o pedido ao Bot, `apps/agent/src/transcript.ts`; na tela, `apps/desktop/src/renderer/transcript.ts`

**Busca**:
O diálogo que a pessoa abre pelo campo "Buscar" do topo da Barra de bots ou por Ctrl K (⌘K no Mac), para achar um Bot ou uma mensagem. Sem texto, lista os Bots abertos há pouco. Com texto, mostra os Bots cujo nome ou Propósito têm todas as palavras e as mensagens do Registro da conversa com a pessoa (o que a pessoa escreveu, as Falas do Bot e as de agentes externos) que também as têm, das mais novas para as mais antigas, no máximo 40, com o total. Mensagens de texto idêntico, do mesmo Bot e do mesmo autor (a pessoa, o Bot ou um agente externo), viram um resultado só, como as de uma Rotina que diz a mesma frase todo dia: o resultado mostra quantas são ("6 mensagens iguais"), traz a data da mais recente e abre ela, e o limite e o total contam resultados, não mensagens. Mensagens diferentes continuam cada uma no seu resultado. Ignora maiúsculas e acentos, tira a marcação de Markdown antes de comparar, e `@nome` limita a busca aos Bots cujo nome contém `nome`. Ações de tools, Resumos, Rotinas e Conversas entre bots ficam de fora. A busca olha o Registro inteiro, inclusive o que saiu da Janela. Escolher uma mensagem abre o Bot, mostra o trecho do Registro em que ela está e a destaca por alguns segundos.
_Evitar_: Filtro, `search_history` (essa é a busca do Bot no que saiu da Janela)
_Dono_: `apps/agent/src/search.ts` (`run`); as linhas que ela lê, `apps/agent/src/records.ts` (`spoken`); o formato, `packages/contracts/src/search.ts`; na tela, `apps/desktop/src/renderer/search.ts`; o salto e o destaque, `apps/desktop/src/renderer/transcript.ts` (`Found`) pela posição (`seq`) que cada fato do Registro leva em `Conversation.Recorded`

**Atualização**:
O mimo instalado é um clone da `main` compilado no lugar (`bun link` dá o comando `mimo`). Com o app aberto, ele procura commits novos na `main` a cada 5 minutos, começando 30 segundos depois de abrir, e só quando o clone está na `main`, sem mudanças locais, atrás da `origin` e com a Casa fora da pasta instalada. O ícone de atualizar fica sempre no rodapé da Barra de bots enquanto a Atualização existe: clicar nele procura na hora, com o ícone girando enquanto procura e compila. Quando não há nada novo, o botão mostra "Em dia" por 4 segundos; quando a busca falha, mostra "Falhou"; quando acha, vira o ícone de reiniciar. Quando acha, copia da própria instalação o commit que o `fetch` trouxe para `<instalação>.next`, roda `bun install` e `bun run build` lá e, só se compilou, troca o ícone de atualizar pelo de reiniciar, que entra escrito "Reiniciar" e se recolhe. O clique confere de novo que a instalação continua na mesma versão e sem mudanças, fecha o app como o fechar comum, troca as pastas (a anterior fica em `<instalação>.prev`) e abre a versão nova com os mesmos argumentos; os Turnos cortados voltam pela Retomada. No `bun run dev` não há Atualização.
_Evitar_: Auto-update, upgrade, deploy
_Dono_: `apps/desktop/src/main/updates.ts`; o formato, `packages/contracts/src/update.ts`; na tela, `apps/desktop/src/renderer/update.ts`

**Abertura assentada**:
O momento em que a tela pintou a primeira conversa, ou o estado vazio de quem ainda não tem Bot, e avisou o app com `Startup.settle`. Até lá o app só faz o que a conversa na tela precisa: o catálogo de modelos sai do que está guardado, e nada abre processo de `claude` ou `codex`, o servidor MCP, a API da CLI, o `import` do SDK do Claude nem a busca da raiz da Atualização. Ao assentar, cada um desses trabalhos começa, escalonado em poucas centenas de milissegundos, e a tela refaz as consultas de Contas e Modelos para trocar o catálogo guardado pelo ao vivo. Se a tela não avisar em 5 segundos, o app assenta sozinho.
_Evitar_: Boot, ready, carregado, timer de atraso
_Dono_: `apps/agent/src/startup.ts` (`Startup.Service`: `settle`, `done`, `after`); o aviso, `packages/contracts/src/rpcs.ts` (`Startup.settle`) tratado em `apps/agent/src/api.ts`; quando a tela avisa e o que ela refaz, `apps/desktop/src/renderer/app.ts` (`Painted`) e `apps/desktop/src/renderer/api.ts` (`Settle`); quem espera, `apps/agent/src/providers.ts`, `claude.ts`, `gateway.ts`, `agent.ts` e `apps/desktop/src/main/updates.ts`

**Provedor**:
Quem executa o modelo de um Bot: o Claude (Anthropic) ou o Codex (OpenAI, pela assinatura do ChatGPT). O mimo não guarda chave de modelo: usa a Conta que a pessoa tem logada. O catálogo de modelos de cada Conta é lido ao vivo do Provedor, e o agente o aquece depois da Abertura assentada, a primeira Conta conectada antes das outras; a ordem das mensagens, o prompt e as tools são do mimo.
_Evitar_: Harness, motor, backend, API
_Dono_: `apps/agent/src/providers.ts` (`Providers.Service`: catálogo, contas, limites, escolha do adaptador); o contrato e os eventos, `apps/agent/src/provider.ts`; os adaptadores, `apps/agent/src/claude.ts` e `apps/agent/src/codex.ts`; o cliente do protocolo do Codex, `packages/codex-app-server`

**Conta**:
Um login num Provedor. A Conta da máquina é o login que a pessoa já tem nas CLIs `claude` e `codex` (`~/.claude`, `~/.codex`), e tem o identificador do próprio provedor. Uma Conta encontrada é uma pasta `~/.claude-<nome>` que já tem login (como as do t3code): o mimo a descobre sozinho, usa a pasta como `CLAUDE_CONFIG_DIR`, tem o identificador `claude:<nome>` e esconde a que repete o e-mail de uma Conta anterior da lista. Uma Conta adicionada pelo mimo mora numa pasta sua, `accounts/<id>` na Casa, que vira o `CLAUDE_CONFIG_DIR` ou o `CODEX_HOME` dos Turnos dela. Toda Conta pode ter um nome da pessoa (tabela `account_names`), que aparece no lugar do e-mail na lista, no seletor de modelos e no Uso. No seletor de modelos a Conta também vira uma sigla de duas letras sobre o ícone do Provedor, as duas primeiras do nome ou, sem nome, do e-mail. Pode haver várias Contas por Provedor: adicionar uma nunca tira a que já está, e desconectar sai só daquela (a da máquina sai também da CLI do terminal, e a tela avisa antes). O catálogo é por Conta, e o Bot guarda em qual Conta roda. Um Bot cuja Conta saiu não perde o Registro: a pessoa escolhe outro modelo.
_Evitar_: Perfil, credencial, usuário
_Dono_: `apps/agent/src/accounts.ts` (`Accounts.Service`, tabela `accounts`, as pastas); entrar e sair, `apps/agent/src/providers.ts` (`add`, `disconnect`) e `apps/agent/src/logins.ts`; o formato e a sigla, `packages/contracts/src/model.ts` (`Account`, `AccountId`, `badgeOf`); na tela, `apps/desktop/src/renderer/accounts.ts`

**Sessão do provedor**:
A sessão que o Claude ou o Codex guarda para uma Conversa. É cache e nunca fonte: o mimo a retoma só quando o provedor e o modelo são os mesmos, e manda só o que a sessão perdeu desde o último Turno; com outro provedor ou outro modelo, ou depois de uma falha ou de um Resumo, abre uma sessão nova com a Passagem. Perder a sessão não perde nada da conversa.
_Evitar_: Thread, contexto
_Dono_: `apps/agent/src/records.ts` (`session`, `keepSession`, `dropSession`, tabela `provider_sessions`); quando retomar, `apps/agent/src/conversations.ts` (`run`)

**Passagem**:
A Janela escrita como texto, para abrir uma sessão nova num provedor: o Resumo mais novo e os Turnos seguintes, com as entregas, as Falas e as tools resumidas. Vai na frente da primeira mensagem, sob "A conversa até aqui", nos dois provedores. Quando a sessão é retomada e perdeu algo (uma Rotina, uma resposta de outro Bot), o que passou vai na frente da mensagem sob "Enquanto isso". É o jeito de o Registro, que é do mimo, caber em qualquer provedor.
_Evitar_: Handoff, contexto injetado, histórico
_Dono_: `apps/agent/src/passage.ts` (`render`, `tokens`); quem monta, `apps/agent/src/conversations.ts` (`run`)

**Gateway**:
O servidor MCP local por onde as tools do mimo chegam ao provedor: HTTP em `127.0.0.1`, numa porta efêmera, com um token por Conversa que só vale enquanto um Turno dela roda. As tools do mimo são as de `Toolkit.Tools` (`send_message`, Memória, Rotinas, Gmail, `browse`, `ask_bot` e as outras); o computador (shell, arquivos) e a busca na web são tools do próprio provedor, e rodam sem pedir permissão.
_Evitar_: Plugin, servidor de tools, API interna
_Dono_: as tools e seus erros, `apps/agent/src/toolkit.ts` (`Tools`, `handlers`, `Turn`); o servidor e a autenticação, `apps/agent/src/mcp.ts` (`start`, `Auth`), e o registro dos tokens, `apps/agent/src/gateway.ts` (`register`)

**Modelo do Bot**:
A escolha de Conta, modelo e esforço para as próximas respostas de um Bot. Permanece salva e pode mudar a qualquer momento, entre o Claude e o Codex inclusive: o Registro é do mimo, então a conversa continua. Um Bot novo nasce com o primeiro modelo da primeira Conta conectada, e criar o Bot (o primeiro também) só espera a lista dessa Conta: com o aquecimento do agente ela já está pronta, e quando não está o mimo usa o último catálogo guardado da Conta enquanto a lista ao vivo se refaz por trás. Uma resposta em andamento mantém a escolha com que começou, inclusive enquanto espera Aprovação. O seletor separa os modelos por Conta e tem Favoritos: a pessoa marca a estrela de um modelo (`<conta>|<modelo>`), e a lista de favoritos vale para todos os Bots.
_Evitar_: Modelo global, modelo da sessão
_Dono_: `apps/agent/src/providers.ts` (`catalog`, `describe`, `initial`); o formato, `packages/contracts/src/model.ts`; os favoritos, a preferência `mimo:favorites` em `packages/contracts/src/preferences.ts`; na tela, `apps/desktop/src/renderer/about.ts`

**Anexo**:
Um arquivo que viaja com uma mensagem, nos dois sentidos. A pessoa cola, solta ou escolhe (clipe) uma imagem ou um vídeo e manda junto com o texto, e as miniaturas ficam dentro do campo de mensagem, sobre o texto; um vídeo mostra o primeiro quadro e um play. O Bot anexa a uma Fala, pelo campo `attachments` de `send_message`, o caminho de uma imagem, de um vídeo, de uma página `.html` ou de qualquer outro arquivo. Imagem, vídeo e página são copiados e aparecem na conversa. Outro arquivo (md, json, pdf, planilha) não é copiado: a Fala guarda o caminho em `files`, e a conversa mostra uma linha com o nome dentro do balão, com Abrir e Mostrar na pasta ao passar o mouse; se o arquivo sumiu, a linha diz isso. Os bytes ficam em arquivo (`bots/<id>/images/<hash>.<ext>`) e o Registro guarda só o nome: a marca `[imagem: <hash>.png]` ou `[video: <hash>.mp4]` na frente do texto da pessoa, do mesmo jeito que `[resumo]` e `[rotina:]`, e a lista `media` na Fala. A imagem de verdade entra só na mensagem que vai ao provedor, montada a cada Turno; um vídeo entra como a linha `[vídeo anexado: <caminho>]`, para o Bot usar com as tools de terminal. Os limites são 20 MB por imagem, 64 MB por vídeo e 4 MB por página. Um Bot com Modelo que não lê imagem recusa antes de gravar qualquer coisa, e a pessoa recebe o texto e a imagem de volta no campo. A página `.html` do Bot é um arquivo único, copiado na hora do envio, que a conversa mostra num quadro isolado: sem rede, sem acesso ao mimo e com os scripts dela rodando, porque a resposta do protocolo `mimo-image://` leva uma política que proíbe o resto. O protocolo põe na frente da página um estilo base e um script que recebem da tela o tema (as cores como `--mimo-*`, a fonte e claro ou escuro) e devolvem a altura e o `<title>`: o quadro tem o tamanho do conteúdo até um teto, o nome vem do título, e a pessoa abre a página ao lado da conversa ou em tela cheia. Aberta ao lado, a página segue a versão mais nova que o Bot mandar na mesma conversa. O painel ao lado ocupa 48% da área da conversa (no máximo 40 rem) e, numa janela abaixo de 90 rem, 42%, para a conversa seguir confortável junto da Barra de bots encolhida.
_Evitar_: Upload, arquivo solto, preview
_Dono_: `apps/agent/src/images.ts` (`attach`, `save`, `keep`); a marca no Registro, `apps/agent/src/transcript.ts` (`markMedia`, `splitMedia`); a Fala com anexos, `apps/agent/src/records.ts` (`speak`) e `apps/agent/src/toolkit.ts` (`SendMessage`); na tela, `apps/desktop/src/renderer/composer.ts`, `apps/desktop/src/renderer/media.ts`, `apps/desktop/src/renderer/files.ts`, `apps/desktop/src/renderer/visual.ts` e `apps/desktop/src/renderer/transcript.ts`; quem serve o arquivo, impõe o isolamento e passa o tema, `apps/desktop/src/main/pictures.ts`; abrir e mostrar na pasta, `apps/desktop/src/main/window.ts` (`Window.openFile`, `Window.revealFile`)

**Conversa entre bots**:
O Registro que dois Bots têm à parte, um por direção. Nasce quando um Bot chama `ask_bot`, e a pessoa abre pela linha no meio da conversa: ela lê e não escreve. Todo Bot é igual, então qualquer um pergunta a qualquer outro. Por padrão a pergunta não segura o Turno: quem perguntou continua com a pessoa e a resposta chega depois, num Turno novo. Quando a pessoa muda o pedido ou para, as perguntas pendentes são interrompidas e respostas atrasadas não retomam o pedido anterior. Um Bot que já está na corrente de perguntas não pode ser perguntado de volta, e a corrente para em três.
_Evitar_: Bot filho, equipe, delegação, subagente
_Dono_: as tools, `apps/agent/src/toolkit.ts` (`AskBot`, `ListBots`); a conversa, `apps/agent/src/conversations.ts` (`ask`, `relay`); em disco, `apps/agent/src/records.ts`; na tela, `apps/desktop/src/renderer/watch.ts` e `apps/desktop/src/renderer/conversation.ts`

**Rotina**:
Um trabalho de um Bot, executado numa frequência escolhida enquanto o app está aberto e entregue em seu Registro. Tem um nome curto e único dentro do Bot, que as tools usam para tratá-la. Aparece na conversa como "Rotina <nome> começou", nunca como entrega da pessoa. Continua pertencendo ao mesmo Bot depois de uma Compactação.
_Evitar_: Agendamento, cron job, automação
_Dono_: `apps/agent/src/routines.ts` (`Routines.Service`, `isDue`, `later`); o disparo, `apps/agent/src/dispatcher.ts`; a entrega no Registro, `apps/agent/src/conversations.ts` (`routine`); a marca `[rotina: <nome>]`, `apps/agent/src/transcript.ts`

**Fala**:
O que o Bot manda para a pessoa com `send_message`, e o único jeito de ele falar com ela. Cada Fala vira um balão na conversa, com os Anexos dela logo abaixo, e cada tabela, imagem ou página dela sai numa mensagem própria, no lugar onde aparece, para o que se lê ficar separado do que se vê; o texto que o modelo escreve fora dessa tool é rascunho e não aparece em lugar nenhum, nem ao vivo, nem no Registro reaberto, nem na Barra de bots. O Bot fala durante o Turno para contar o que vai fazer e quanto leva, e no meio só quando algo muda o que a pessoa vai receber; a Fala aceita com `done: true` encerra o Turno depois do passo atual. A resposta começa pelo veredito, a de uma pergunta rápida cabe em uma ou duas frases, e nenhuma termina com oferta de próximo passo: uma decisão que falta vira Pergunta. Uma Fala longa ocupa a largura da coluna, e a tabela também. Os arquivos que o Bot entrega viajam na Fala como Anexos, e uma Fala pode ser um Alerta. A Fala e seu recibo são gravados juntos antes de aparecerem na tela. Uma tentativa recusada nunca vira Fala; repetir o mesmo identificador e conteúdo devolve o recibo já salvo, sem outro balão. Textos iguais enviados por chamadas diferentes continuam sendo Falas diferentes. A última Fala do Turno é o que outro Bot recebe de volta numa Conversa entre bots. Se o provedor termina o Turno sem uma Fala final, o texto que o modelo escreveu depois da última tool vira essa Fala; sem texto nenhum, o Turno falha.
_Evitar_: Resposta livre, texto do modelo, streaming
_Dono_: a tool, `apps/agent/src/toolkit.ts` (`SendMessage`); aceitação e Registro, `apps/agent/src/records.ts` (`speak`, `lastMessage`; tabela `speeches`, com `media`, `files` e `alert`); a Fala final sem a tool, `apps/agent/src/conversations.ts` (`settle`); como falar, `apps/agent/src/instructions/base.md`; na tela, `apps/desktop/src/renderer/transcript.ts` (`replyView`, `partsView`) e a divisão do texto, `apps/desktop/src/renderer/prose.ts` (`sections`)

**Alerta**:
Uma Fala marcada com `alert` para um problema grave que a pessoa precisa saber agora, como uma pasta que sumiu ou um pagamento que vence sem comprovante. Além do balão no lugar dela, o Alerta mais novo fica numa faixa fixa no topo da conversa, com a ação que resolve (`action`, escrita como a pessoa pediria) e um ✕. Clicar na ação manda esse texto como mensagem da pessoa e fecha a faixa; o ✕ só fecha. A faixa quebra em quantas linhas a largura pedir e a ação nunca é cortada; o texto é a primeira linha da Fala e, se passar de 240 caracteres, termina em reticências. A faixa fechada não volta (a preferência `mimo:dismissed` guarda, por Bot, o último Alerta fechado), e um Alerta novo a substitui. É a única coisa em âmbar na conversa.
_Evitar_: Notificação, banner, erro
_Dono_: o formato, `packages/contracts/src/conversation.ts` (`Alert`); a tool, `apps/agent/src/toolkit.ts` (`SendMessage`); quando usar, `apps/agent/src/instructions/base.md`; o Alerta anterior ao trecho inicial, `apps/agent/src/records.ts` (`priorAlert`), e a faixa, `apps/desktop/src/renderer/conversation.ts` (`alertOf`)

**Desde que você saiu**:
A linha que separa, ao abrir um Bot ou ao voltar para a janela, o que chegou desde a última vez que a pessoa viu aquela conversa: Falas, Rotinas, Perguntas e o trabalho entre elas. A preferência `mimo:seen` guarda, por Bot, até onde do Registro a pessoa já viu; ela avança quando o Turno para com a janela em foco. O que chega enquanto a pessoa olha não ganha a linha, e um Bot nunca visto também não.
_Evitar_: Não lidas, novidades, badge
_Dono_: o que já foi visto, `apps/desktop/src/renderer/app.ts` (`Saw`) e `apps/desktop/src/renderer/conversation.ts` (`since`, `until`); a linha, `apps/desktop/src/renderer/transcript.ts` (`newSince`)

**Detalhe**:
Tudo que aparece na conversa e não é a entrega da pessoa nem a Fala do Bot: a tool e o disparo de uma Rotina. A pessoa escolhe quanto ver em Configurações. Breve, o padrão, não mostra o trabalho: enquanto o Bot trabalha, só o botão de parar e a marca na Barra de bots dizem isso. Completo junta as tools seguidas numa linha de trabalho: enquanto roda, ela diz o que o Bot está fazendo e há quanto tempo, e no Claude já troca de "Pensando" para o que o Bot vai fazer ("Escrevendo um arquivo", "Rodando um comando") quando o modelo começa a chamada, antes de o comando ou o texto do arquivo terminar de ser escrito; o Codex só avisa quando a chamada já está pronta, então ali a troca vem nesse momento; quando acaba, vira uma linha fechada com o resumo, como "Fez 3 pesquisas na web e leu 2 arquivos · 2 min", que abre cada tool com a chamada e o resultado. O disparo de uma Rotina aparece nos dois níveis, com a hora; no Completo a linha abre o pedido da Rotina. O card do Gmail e o card do Navegador também, porque pedem uma resposta dela.
_Evitar_: Tool view, log, verbosidade
_Dono_: `apps/desktop/src/renderer/transcript.ts` (`verbose`, o filtro por nível, e `workView`, a linha de trabalho); o aviso passageiro de que o modelo começou uma tool, que nunca entra no Registro, `apps/agent/src/conversations.ts` (`preparing`), `packages/contracts/src/conversation.ts` (`Preparing`) e, na tela, `apps/desktop/src/renderer/watch.ts` (`Preparing`); o nome de cada tool e o resumo, `apps/desktop/src/renderer/tools.ts` (`label`, `doing`, `tally`); o relógio, `apps/desktop/src/renderer/status.ts` (`Progress`); a preferência, `apps/desktop/src/renderer/preferences.ts` (`Detail`)

**Barra de bots**:
A coluna da esquerda, sempre visível, com todos os Bots e a marca do estado de cada um: trabalhando, esperando a pessoa (Aprovação ou Pergunta), falhou, parado. Também é por onde se troca de Bot. Cada Bot mostra um rosto e a última mensagem, e o mais recente fica no topo. O clique direito num Bot abre Fixar e Apagar: os Bots fixados saem da lista e ficam no alto, só com o rosto e o nome, dois por linha (um fixado sozinho fica centralizado), separados da lista por uma linha. Os fixados ficam na preferência `mimo:pinned`. Numa janela abaixo de 90 rem, enquanto uma página do Bot está aberta ao lado da conversa, a coluna encolhe para uma faixa só de rostos, com a marca do estado de cada um, o Bot aberto destacado e os botões de buscar, novo bot, Configurações e Uso empilhados: o nome e a última mensagem passam a ser só o título e o nome acessível de cada rosto. Ela volta inteira quando a página fecha, quando a pessoa troca de Bot e quando clica em novo bot, para escrever o nome.
_Evitar_: sidebar, lista de bots, rail
_Dono_: `apps/desktop/src/renderer/bar.ts` (as duas formas da coluna), com `apps/desktop/src/renderer/app.ts` (`TIGHT`) decidindo quando ela encolhe, e o rosto em `apps/desktop/src/renderer/avatar.ts` (o gato animado da `miautar`; `apps/desktop/src/renderer/face.ts` desenha só o rosto da landing page e guarda os tipos `State` e `Look`); a lista com o estado e a última mensagem, `apps/agent/src/api.ts` (`Bots.watch`); o estado de cada Bot, `apps/agent/src/conversations.ts` (`state`); a última mensagem, `apps/agent/src/records.ts` (`lastMessages`)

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
A confirmação da pessoa antes de enviar um e-mail. É o único freio do app: o resto das ações acontece direto e fica no registro de ações. A resposta fica gravada antes de liberar a ação. Reiniciar encerra pedidos pendentes como recusados. O Turno para até a pessoa responder; ela não perde o pedido ao trocar de Bot, porque ele volta à tela quando o Bot reabre. A Aprovação e a Pergunta dividem a mesma fila, então a pessoa vê um cartão de cada vez.
_Evitar_: Permissão, consentimento, modo
_Dono_: quais tools pedem, `apps/agent/src/toolkit.ts` (`SendEmail`, que chama `approve`); a fila de pendentes, `apps/agent/src/approvals.ts`; quem pergunta, `apps/agent/src/conversations.ts` (`run`); na tela, `apps/desktop/src/renderer/cards.ts` (`Approval`)

**Pergunta**:
Um cartão que o Bot põe na conversa com `ask_user` quando precisa de uma escolha, de um dado que só a pessoa tem ou de uma senha, no lugar de adivinhar ou de pedir em texto solto. Tem um título e até seis campos: `text`, `choice` (uma entre as opções), `confirm` (sim ou não) e `secret`. Num `choice`, a opção `recommended` aparece com "recomendo" e já vem marcada, então a pessoa só confirma em Responder; ela também pode escrever outra resposta, que chega ao Bot como `{ "other": ... }`. O Turno espera a resposta sem prazo (a chamada da tool ao mimo tem limite de um dia nos dois provedores), e a pessoa pode recusar. Quando há um `choice`, os campos `text` podem ficar em branco. Respondido, o cartão vira uma linha à direita, "Você respondeu: …", com o que ela escolheu, sem os segredos. Um `secret` nunca chega ao Bot, ao Registro nem à transcrição como texto: o valor vai para `bots/<id>/secrets/<nome>` (modo 0600, pasta 0700) e o Bot recebe só o caminho, para ler dentro do comando que o usa. A Pergunta usa a fila da Aprovação, então o Bot de uma Conversa entre bots pergunta na tela da pessoa.
_Evitar_: Formulário, prompt, input
_Dono_: a tool, `apps/agent/src/toolkit.ts` (`AskUser`); o formato, `packages/contracts/src/conversation.ts` (`Form`, `Field`, `Answers`); o arquivo do segredo, `apps/agent/src/secrets.ts`; a fila, `apps/agent/src/approvals.ts`; na tela, `apps/desktop/src/renderer/cards.ts` (`Inquiry`); como perguntar, `apps/agent/src/instructions/chat.md`

**Agente externo**:
Um programa ou agente de fora do mimo que fala com um Bot pela CLI. A CLI `mimo` (`bots`, `ask`, `stop`) usa o app aberto: o main publica `control.json` na Casa (`url` e `token`, modo 0600) e serve uma API HTTP em `127.0.0.1`, numa porta efêmera, protegida pelo token. `mimo ask <bot> <mensagem>` manda uma mensagem, espera o Turno acabar e imprime a Fala final, mais os caminhos dos arquivos que ela anexou. A mensagem entra no Registro do Bot como `[agente externo: <nome>]` e aparece na conversa com o nome de quem falou, então a pessoa acompanha. Se o Bot está trabalhando, a CLI espera e tenta de novo, em vez de interromper o Turno. Com o app fechado a CLI diz isso e sai com erro.
_Evitar_: API pública, webhook, integração, bot externo
_Dono_: o contrato, `packages/contracts/src/control.ts`; o servidor, `apps/agent/src/control.ts`; a entrega no Registro, `apps/agent/src/conversations.ts` (`external`, `reply`) e `apps/agent/src/transcript.ts`; a CLI, `apps/desktop/src/cli/main.ts` e o despacho em `apps/desktop/bin/mimo`; como o Bot responde, `apps/agent/src/instructions/chat.md`

**Uso**:
O diálogo ao lado das Configurações, com o que os Bots gastam. Limites mostra, por Conta, as janelas do plano que o Provedor informa (a sessão de 5 horas e a semana, com o percentual e quando renovam), lidas ao vivo e guardadas por um minuto. Bots mostra os tokens de entrada e saída de cada Bot nos últimos 7 dias, do maior para o menor; o cache de contexto fica de fora da soma. O gasto é gravado a cada Turno, e Turnos de antes da contagem não aparecem.
_Evitar_: Custo, cobrança, dashboard
_Dono_: os limites, `apps/agent/src/providers.ts` (`limits`) e os adaptadores (`limits`); o gasto, `apps/agent/src/records.ts` (`spend`, `spent`, tabela `spends`) e `apps/agent/src/conversations.ts` (`conversation`); o formato, `packages/contracts/src/usage.ts`; na tela, `apps/desktop/src/renderer/usage.ts`

**Rascunho**:
Um e-mail escrito pelo Bot que fica no Gmail para a pessoa revisar e enviar por lá. O Bot não envia um Rascunho.
_Evitar_: Minuta
_Dono_: a tool, `apps/agent/src/toolkit.ts` (`CreateDraft`); o Gmail, `apps/agent/src/gmail.ts` (`draft`)

**Navegador**:
A página que um Bot abre e usa pela tool `browse`. Ele lê a página em texto, com um `ref` por elemento que aceita clique, e nunca vê uma foto. A pessoa acompanha pela prévia em Sobre o bot e, quando o Bot chama `handoff`, assume o Navegador em tela cheia pelo card da conversa.
_Evitar_: Browser, aba, webview
_Dono_: `apps/agent/src/browser.ts` (`Browser.Service`, `Views`); a tool, `apps/agent/src/toolkit.ts` (`Browse`); quem abre de verdade, `apps/desktop/src/main/page.ts`; na tela, `apps/desktop/src/renderer/preview.ts`, `apps/desktop/src/renderer/browsing.ts` e `apps/desktop/src/renderer/cards.ts` (`Handoff`)

**Perfil**:
Os logins de um Bot no Navegador. Cada Bot tem um ou mais Perfis, e cada Perfil guarda os próprios cookies e sites, sem enxergar os dos outros Perfis nem os de outros Bots. É assim que um Bot fica em duas contas do mesmo site, como duas contas da Shopee. Todo Bot nasce com o Perfil "Principal", a pessoa cria, renomeia, limpa e apaga os outros em Configurações avançadas, dentro de Sobre o bot (no máximo 12), e o Bot escolhe pelo nome ao chamar `browse` com `open`: com mais de um Perfil o nome é obrigatório, e abrir outro Perfil fecha a página do atual. Limpar tira os logins e mantém o Perfil; apagar um Bot apaga os Perfis dele. Cada Perfil é uma partição própria do Electron.
_Evitar_: Conta (é do provedor), sessão, usuário
_Dono_: em disco, `apps/agent/src/profiles.ts` (`Profiles.Service`, tabela `browser_profiles`); o formato, `packages/contracts/src/browser.ts` (`Profile`); qual está aberto, `apps/agent/src/browser.ts` (`Browser.Service`); a partição, `apps/desktop/src/main/page.ts`; na tela, `apps/desktop/src/renderer/profiles.ts` e `apps/desktop/src/renderer/advanced.ts`

**Sobre o bot**:
O painel da direita, com o Propósito, o Modelo do Bot, o esforço, a data de criação, a entrada para Configurações avançadas (uma vista só dela, com botão de voltar, onde ficam os Perfis) e, enquanto ele navega, a prévia do Navegador. Abre e fecha pelo ⓘ e lembra se ficou aberto.
_Evitar_: Sidebar, drawer, detalhes
_Dono_: `apps/desktop/src/renderer/info.ts` (abrir e fechar); o conteúdo, `apps/desktop/src/renderer/about.ts`; o que lembra, a preferência `mimo:info` em `packages/contracts/src/preferences.ts`

**Configurações**:
A janela da engrenagem, com Geral (tema, Detalhe e a largura do chat: confortável, larga ou total), Contas (entrar no Claude e na OpenAI, adicionar outra Conta de cada um sem tirar a atual, ver as Contas encontradas na máquina, dar um nome a cada Conta e desconectar qualquer Conta) e Aplicativos (entrar no Gmail e desconectar as caixas). É administração: o que vale para o app todo, não para um Bot. Tem o tamanho do diálogo do t3code (até 80 rem por 60 rem) e borra o app atrás; o Uso usa o mesmo esqueleto.
_Evitar_: Preferências, opções, painel
_Dono_: `apps/desktop/src/renderer/settings.ts`; o esqueleto dos dois diálogos, `apps/desktop/src/renderer/panel.ts`; as contas, `apps/desktop/src/renderer/accounts.ts`; os logins, `apps/agent/src/logins.ts` e `apps/desktop/src/renderer/logins.ts`; a largura, a preferência `mimo:width` em `packages/contracts/src/preferences.ts`

**Casa**:
Onde o mimo guarda tudo: `~/.mimo`, com o banco `mimo.sqlite`, os Anexos, os segredos das Perguntas, as pastas das Contas adicionadas (`accounts/`), as regras, as chaves em `.env`, o `control.json` da CLI (só existe com o app aberto) e o `CODEX_HOME` do Codex do mimo (`codex/`). Não depende da pasta de onde o mimo foi chamado. `MIMO_DATA_DIR` troca o lugar dos dados; as chaves e as credenciais seguem o `$HOME`, porque pertencem à pessoa e não ao Sandbox: o login do Claude e do Codex fica em `~/.claude` e `~/.codex`, onde as CLIs o guardam.
_Evitar_: Diretório de dados, data dir, raiz
_Dono_: `apps/agent/src/home.ts` (`Home.Service`: `data`, `personal`, `user`; `configLayer`, que lê o `.env`)

**Sandbox**:
Uma Casa separada (`MIMO_DATA_DIR`) usada para experimentar sem tocar nos dados reais.
_Evitar_: Máquina, VM, computador
_Dono_: `apps/agent/src/home.ts` (`data`); a receita, `.agents/skills/verify-mimo`

## Onde as coisas rodam

O mimo é um app Electron. A janela e o agente pertencem ao mesmo app, sem servidor externo: a entrada é `apps/desktop/src/main/index.ts`, que abre a janela com `early.ts` e depois carrega `app.ts` com as layers do agente, da janela, do Navegador, das imagens e do servidor RPC. `apps/desktop` é a tela e o processo principal, `apps/agent` é o agente e `packages/contracts` é o que os dois combinam: os `Schema` e o `RpcGroup`. O alias `@agent/*` aponta para `apps/agent/src` e só o processo principal o usa. A seta vai só num sentido: o processo principal importa do agente, a tela importa só de `packages/contracts`, e nada importa da tela. `apps/site` é a landing page, servida pelo Bun com `bun run --filter @mimo/site dev`; ela importa o rosto dos Bots de `apps/desktop/src/renderer/face.ts` e nada importa dela.

O agente roda no processo principal do Electron. A tela fala com ele por RPC do Effect sobre uma `MessagePort`: `apps/desktop/src/main/server.ts` serve o `Rpcs` de `packages/contracts/src/rpcs.ts`, e `apps/agent/src/api.ts` é a única porta para os services do agente. A tela abre a porta pelo preload (`apps/desktop/src/preload/index.ts`) e a usa por `apps/desktop/src/renderer/client.ts` e `api.ts`. `bun run dev` abre o app em desenvolvimento, sempre na Casa `.data-desktop`; `bun run build` compila e o comando `mimo` abre o app compilado, na Casa real.

O dispatcher de Rotinas vive dentro do processo principal e faz um tick por minuto. Com o app fechado, nenhuma Rotina dispara.

O mesmo processo serve a CLI: `apps/agent/src/control.ts` abre uma API HTTP tipada (`HttpApi`, descrita em `packages/contracts/src/control.ts`) em `127.0.0.1`, numa porta efêmera, e publica o endereço e o token em `control.json` na Casa. A CLI (`apps/desktop/src/cli/main.ts`, rodada com o Bun pelo `apps/desktop/bin/mimo` quando o primeiro argumento é `bots`, `ask`, `stop` ou `help`) lê esse arquivo e usa o mesmo contrato como cliente. `MIMO_DATA_DIR` vale para a CLI também.

Os blocos de instruções ficam em `apps/agent/src/instructions/*.md`, e `instructions` em `apps/agent/src/prompt.ts` junta todos com o Propósito, as Regras e a Memória, sempre os mesmos: todo Bot recebe o prompt inteiro e todas as tools.

Tudo o que dura fica na Casa (`MIMO_DATA_DIR`, padrão `~/.mimo`): `mimo.sqlite`, acessado por `effect/sql` com `@effect/sql-sqlite-node`. O schema e as migrações ficam em `apps/agent/src/migrations.ts`, e quem abre o banco é `apps/agent/src/database.ts`. O banco guarda Bots, Contas, Registros, transcrições técnicas, Turnos, entregas aceitas, Falas, Compactações, o gasto de tokens de cada Turno, Memória, Rotinas, ações, preferências da tela, os catálogos de modelos de cada Conta e as sessões do provedor. Anexos, segredos, `MIMO.md`, `.env` e credenciais continuam em arquivos. As chaves entram pelo `ConfigProvider` de `Home.configLayer`, que lê `~/.mimo/.env` e deixa valer a variável já definida no ambiente.

Quem está aberto agora mora em `apps/agent/src/conversations.ts`: ele guarda as conversas vivas por identificador de conversa, garante que dois pedidos para abrir a mesma conversa recebem a mesma, responde o que a Barra de bots mostra (`state`) e fecha as conversas de um Bot apagado (`forget`). Apagar o Bot é de `apps/agent/src/api.ts` (`Bots.delete`).

O desenho do agente e o que mudou do plano estão em `docs/arquitetura-effect.md`.

Algumas armadilhas do app. O build é electron-vite 5 com Vite 7: o electron-vite 5 não suporta o Vite 8 e, com ele, embute o próprio `electron` no bundle. A janela não tem moldura e usa a GPU para compor, como o t3code. O app já desligou a composição pela GPU no Wayland, porque a janela sem moldura parava de desenhar depois de maximizar com NVIDIA, mas isso deixava o desfoque dos diálogos e qualquer hover dentro deles pesados (quadros de 25 a 33 ms contra o orçamento de 8,3 ms a 120 Hz); com a GPU ligada o compositor gasta cerca de 0,5 ms por quadro. `MIMO_SOFTWARE_RENDERING=1` volta à composição por CPU, caso o travamento apareça em alguma máquina. O app nunca abre `--remote-debugging-port` por conta própria: com essa porta, qualquer processo local lê a janela do mimo, e o CDP do Navegador já é interno ao processo. Só o `verify-mimo` a abre, em desenvolvimento, numa porta livre de `127.0.0.1` e com o Electron sem janela (`--ozone-platform=headless`). A tela roda com uma política de segurança declarada em `apps/desktop/src/renderer/index.html`: um esquema novo, como o `mimo-image://` dos Anexos, só carrega depois de entrar nela, e o vídeo do compositor só gera o primeiro quadro porque `media-src` aceita `blob:`. `packages/codex-app-server` é o cliente do protocolo do Codex, vindo do t3code (MIT), e por isso fica fora do lint e das exportações do knip. O Codex do mimo roda com um `CODEX_HOME` próprio dentro da Casa e entra na conta pelos tokens de `~/.codex/auth.json`; o Claude usa só o login de `~/.claude` e não lê as configurações da pessoa.

A verificação não tem suíte: ela é dirigir o app de verdade. A receita por feature está em `.agents/skills/verify-mimo/features/`.
