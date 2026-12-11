# Tools do agente

O usuário pede na conversa e o bot escolhe a tool: buscar na web, mexer no computador, guardar na Memória, criar Rotinas e perguntar a outros Bots. Nenhuma dessas tools pede confirmação; só o envio de e-mail pede (veja [gmail.md](./gmail.md)). A prova é o nome da tool na tela mais o efeito em disco.

As tools vêm de duas fontes. As do mimo são as 25 de `apps/agent/src/toolkit.ts` (`send_message`, `current_time`, `save_memory`, `remove_memory`, `search_history`, `read_history`, `list_accounts`, `connect_gmail`, `disconnect_gmail`, `list_unread`, `read_thread`, `create_draft`, `send_email`, `set_reminder`, `list_reminders`, `cancel_reminder`, `create_routine`, `list_routines`, `update_routine`, `delete_routine`, `browse`, `list_bots`, `set_purpose`, `ask_bot`, `ask_user`), servidas ao provedor por um gateway MCP local. As nativas são do provedor: o computador (shell, ler, escrever e editar arquivos) e a busca na web.

## Sub-features

- `tools-web` a busca nativa do provedor (`WebSearch` e `WebFetch` no Claude, `web_search` no Codex) responde com fonte (título, URL ou domínio). Não há chave nem serviço do mimo por trás.
- `tools-computer` o shell e os arquivos nativos do provedor (`Bash`, `Read`, `Write`, `Edit`, `Glob`, `Grep` no Claude; `bash` e `edit` no Codex) partem da pasta pessoal (`$HOME`) e rodam sem pedir permissão.
- `tools-gateway` as tools do mimo chegam ao provedor por um servidor MCP em `127.0.0.1`, numa porta efêmera, com um token por Turno que deixa de valer quando o Turno acaba.
- `tools-memory` `save_memory` e `remove_memory` gravam em `memories`; o fato volta depois de reiniciar.
- `tools-reminders` um lembrete único chega à conversa na hora marcada ou ao reabrir o app.
- `tools-routines` `create_routine`, `list_routines`, `update_routine` e `delete_routine` gravam em `routines`; o disparo entra na conversa como `Rotina <nome> começou`.
- `tools-peers` `list_bots` e `ask_bot`; uma conversa por direção, legível pela pessoa.
- `tools-purpose` `set_purpose` grava o Propósito do Bot em `bots.purpose`; `list_bots` devolve o `purpose` de cada outro Bot.

## How to get to it (user POV)

- Peça na conversa: "pesquise na web ...", "liste a pasta ...", "lembre que ...", "crie uma rotina ...", "pergunte ao Rex ...".

## Driving it with control-mimo

Preconditions:

- Um bot aberto em `parado`, com o Detalhe em `Completo` (veja [settings.md](./settings.md)); sem isso as linhas de tool não existem na árvore.
- `DATA="$($CONTROL data)"` e um token único por execução, `<run>`.

- **Web.** `$CONTROL send 'pesquise na web uma notícia recente sobre o Electron e diga a fonte'` e `$CONTROL wait 'WebSearch|WebFetch|web_search' 60`. A resposta contém um domínio ou `http`. `$CONTROL db "select kind, event from records where event like '%earch%'"` mostra a chamada com o nome nativo.
- **Computador.** `$CONTROL send 'grave MIMO-PC-<run> no arquivo /tmp/mimo-verify-<run>.txt'` e `$CONTROL wait 'Write|Bash|bash|edit' 30`. `cat /tmp/mimo-verify-<run>.txt` mostra o token. Apague o arquivo depois.
- **Gateway.** Com um turno em andamento (`$CONTROL send --no-wait 'execute sleep 20 no shell e responda MIMO-GW-<run>'`), `ss -ltnp | grep electron` mostra, além da porta do CDP (`$CONTROL port`), um segundo listener do Electron: o gateway, em `127.0.0.1` e não em `0.0.0.0`. `$CONTROL db "select message from messages where message like '%send_message%' limit 1"` mostra o nome `send_message`, sem o prefixo `mcp__mimo__`. Depois do turno, a chamada de tool do mimo que o Registro guardou tem resultado em `messages` (`kind` `result`).
- **Memória.** `$CONTROL send 'lembre que o nome do meu gato é MIMO-MEM-<run>'` e `$CONTROL wait 'save_memory' 30`; `$CONTROL db 'select * from memories'` mostra o fato. `$CONTROL stop`, `$CONTROL launch --data "$DATA"`, abra o mesmo bot e pergunte o nome do gato: a resposta contém o token. `$CONTROL send 'remova essa memória'` e a consulta já não mostra o fato.
- **Lembrete.** Use `$CONTROL send "me lembra daqui a 1 minuto de MIMO-LEMBRETE-<run>, só desta vez"`. Confira `$CONTROL db "select * from reminders"` e `$CONTROL wait "Lembrete das" 80`. A linha some do banco após a entrega. Repita com um horário mais distante, peça para listar e cancelar e confira que a linha sumiu.
- **Rotina.** `$CONTROL send 'crie uma rotina chamada eco_<run> para responder apenas MIMO-ROTINA-<run> a cada 5 minutos, começando agora'` e `$CONTROL wait 'create_routine' 30`; `$CONTROL db 'select * from routines'` mostra o prompt. `$CONTROL wait 'Rotina' 120` e `$CONTROL wait 'MIMO-ROTINA-<run>' 240` confirmam o disparo (um tick por minuto, mais o turno). `$CONTROL send 'apague a rotina eco_<run>'`: o nome some da consulta.
- **Outros bots.** Crie Rex pelo `Novo bot`, volte ao primeiro bot e use `$CONTROL send 'pergunte ao Rex qual é a capital da Austrália'`. A linha de pergunta abre a conversa entre bots; a resposta chega ao primeiro bot. `$CONTROL db 'select id, botId, askedBy from conversations'` mostra a conversa separada. Os dois bots aparecem na barra.
- **Propósito.** Num Bot novo, com Propósito vazio, repita o caso que escrevia o jeito da tarefa: `$CONTROL send 'pesquisa na web o que as pessoas estao achando do <assunto>'`. Com o bot `parado`, `purpose` continua vazio. Depois diga para que quer o Bot, como "vou te usar pra planejar os jantares da semana". `$CONTROL wait 'Atualizou o propósito' 60` e `$CONTROL db 'select name, purpose from bots'` mostra o uso, sem "pesquisar" nem "resumir" da primeira tarefa, e `$CONTROL db 'select text from memories'` não repete esse uso. Mais um pedido do mesmo uso não reescreve; um uso que cresce, como "agora também quero que cuide das compras", reescreve, e o resultado da tool traz o `previous`. Noutro Bot novo, três pedidos parecidos, como o que estão falando do iPhone, do Pixel e do Galaxy, escrevem o padrão depois do segundo ou do terceiro; três pedidos sem relação, como uma receita, uma conta e uma dica de limpeza, deixam `purpose` vazio. De outro Bot, pergunte quais bots existem: o resultado de `list_bots` traz o `purpose`. Numa Conversa entre bots, `set_purpose` volta com erro e o `purpose` de quem respondeu não muda.
- **Prova.** Um `capture` por tool, com o nome da tool na árvore, mais a consulta correspondente no banco.

## Gotchas

- As rotinas disparam de dentro do app: com o app fechado, nenhuma dispara. Um disparo que encontra o bot ocupado espera o próximo tick.
- A busca é a do provedor: se ela falha por cota ou rede, o erro vem do Claude ou do Codex e a conversa mostra a falha do Turno. Trate rede e assinatura como precondição.
- Os provedores partem do `HOME` do processo, que na verificação é o `home/` do run dir, não a pasta pessoal do usuário.
- Use caminhos de teste em `/tmp`. Não grave em arquivos do repositório nem no diretório de dados.
- A descrição de `save_memory` pede ao modelo que não salve segredo; use um fato banal.
- As linhas de Rotina e de conversa entre bots aparecem já em `Breve`; as de tool (`web_search`, `save_memory`) só em `Completo`.
- A aprovação de uma ação de outro bot sobe para a conversa de quem perguntou. Só o envio de e-mail gera aprovação.
