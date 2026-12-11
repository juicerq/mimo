# Conversa

O usuário escreve no campo `Mensagem`, aperta Enter e vê a resposta chegar aos poucos numa bolha. Enquanto o bot trabalha, o botão de enviar vira Parar. Em Breve, aparecem o rosto e três pontos. Em Completo, há detalhes do trabalho e um relógio.

## Sub-features

- `chat-mention` o início `@` oferece outros bots. Uma única menção sem anexos envia a pergunta direto ao bot escolhido. Aceita `@Nome, pedido`, `@Nome: pedido` e `@Nome pedido` sem ambiguidade.
- `chat-send` envia com Enter ou com o botão `Enviar`; `Shift+Enter` quebra a linha.
- `chat-reply` mostra a resposta em markdown numa bolha do bot, com o rosto do bot ao lado da primeira bolha de cada sequência. Um bloco de código mostra a linguagem, um botão para copiar e o código com cores (`lowlight`, só as linguagens comuns; o resto fica em texto puro).
- `chat-status` mantém a atividade acessível ao leitor de tela em Breve e exibe o progresso em Completo.
- `chat-stop` para o turno pelo botão `Parar`; a conversa ganha `Você parou`.
- `chat-tools` mostra a linha de cada tool, só com o Detalhe em `Completo`. Cada linha é recolhível: fechada traz o verbo e o alvo (`Rodou um comando · sleep 12`), aberta traz os campos da chamada e o resultado; a ferramenta em curso gira.
- `chat-context` mantém o contexto entre turnos.
- `chat-error` mostra a falha do turno na conversa, sem derrubar o app; o bot fica `falhou`.

## How to get to it (user POV)

- Abra um bot na barra e escreva no campo `Mensagem para <nome>`.

## Driving it with control-mimo

Preconditions:

- Um bot aberto e `$CONTROL state` em `parado`.

- **Resposta local.** Num bot sem Memória e sem regras pessoais, envie `$CONTROL send --no-wait 'Quanto é 15% de 340?'` e confira `$CONTROL wait '51' 10`. Confira o Turno completo em `$CONTROL db "select status, finalSpeech from turns order by seq desc limit 1"`. A fala começa com `instant:`. Peça uma explicação e confira se o modelo recebeu a conta.
- **Menção.** Com Ana e outro bot, abra o outro. Use `$CONTROL browser fill '[aria-label="Mensagem"]' '@An'`, `$CONTROL browser press Tab`, `$CONTROL browser keyboard inserttext 'qual é a capital da Bolívia?'` e `$CONTROL browser press Enter`. Confira `$CONTROL wait 'Ana respondeu' 45`. Abra a linha pelo snapshot e confira a conversa. Repita interrompendo com Parar. Confira os dois cancelamentos em `$CONTROL db "select seq, kind from records order by seq desc limit 12"`.
- **Prévia no ChatGPT.** Envie `$CONTROL send --no-wait 'Escreva uma crônica longa sobre a feira de domingo'`. Capture durante a escrita e ao terminar. Confira que o texto cresce em um balão e só o texto completo chega a `$CONTROL db "select text from speeches"`. Repita com `@Ana, ` no começo, clique em Parar durante a escrita e confira que a prévia desaparece e continua ausente ao reabrir.
- **Enviar.** `$CONTROL send 'responda apenas com MIMO-CHAT-OK'`. O comando imprime `estado: parado` quando o turno termina. `$CONTROL wait 'MIMO-CHAT-OK' 30` confirma a resposta na árvore.
- **No disco.** `$CONTROL db 'select text from speeches'` mostra `MIMO-CHAT-OK` uma vez; `records` contém seu evento `reply`.
- **Rótulo do turno.** `$CONTROL send --no-wait 'escreva um texto de 800 palavras sobre rios'` e `$CONTROL wait 'Pensando|Trabalhando|Respondendo' 20`. A árvore também mostra `button "Parar"`.
- **Parar.** `$CONTROL browser click '[aria-label="Parar"]'` e `$CONTROL wait 'Você parou' 20`. Um segundo depois, `$CONTROL state` volta a `parado`.
- **Tool na tela.** Ponha o Detalhe em `Completo` (veja [settings.md](./settings.md)). `$CONTROL send 'que horas são? use a tool e responda em uma linha'`; `$CONTROL wait 'current_time' 30` acha o nome da tool na árvore.
- **Contexto.** `$CONTROL send 'nesta conversa, guarde o código 73'` e `$CONTROL send 'qual código eu pedi para guardar?'`. A última resposta contém `73`.
- **Falha.** Com o bot num modelo do Claude, apague só o symlink da credencial na sandbox (`test -L "$($CONTROL home)/.claude/.credentials.json" && rm "$($CONTROL home)/.claude/.credentials.json"`; o arquivo real em `~/.claude` não é tocado) e envie qualquer mensagem: o Claude abre sem login e o Turno falha. A conversa mostra a linha de erro, `$CONTROL state` imprime `falhou` e `$CONTROL db 'select status, failure from turns order by seq desc limit 1'` traz `failed` com o motivo. Recrie o link (`ln -s ~/.claude/.credentials.json "$($CONTROL home)/.claude/.credentials.json"`) e envie `continue`: o estado volta ao normal. Reporte como não verificado quando não puder provocar a falha.
- **Prova.** `$CONTROL capture 02-chat`.

## Gotchas

- Com o Detalhe em `Breve` (padrão), a árvore acessível mantém `Pensando` ou `Esperando Ana` para o leitor de tela. Na captura, confira os três pontos sem texto ao lado. As linhas individuais de tool ficam ocultas. `wait` num nome de tool falha por isso, não porque a tool não rodou.
- Em `Completo`, as tools seguidas viram uma linha de trabalho. Enquanto roda, ela é um `status` com o que o Bot faz e o relógio (`Pesquisando na web · …`); quando acaba, é um `DisclosureTriangle` com o resumo (`Rodou 3 comandos · 5 s`) que abre cada tool. No Claude, o `status` já troca de `Pensando` para `Rodando um comando` (ou `Escrevendo um arquivo`) quando o modelo começa a chamada, antes de a tool aparecer no Registro: tire um `snapshot` por segundo durante um comando grande (`wait 'Rodando um comando'`). No Codex a troca só vem com a chamada pronta, porque o app-server não avisa antes.
- Um arquivo anexado (`files` na Fala) é um botão com o caminho no `title`. Não clique em Abrir nem em Mostrar na pasta: os dois abrem programas na tela da pessoa. Para provar o caminho de erro, mova o arquivo e clique no nome: a linha mostra "Esse arquivo não está mais lá.".
- Uma página `.html` anexada vira um quadro com "Abrir ao lado" e "Tela cheia"; aberta ao lado, a conversa mostra "<título> · aberto ao lado". Escape fecha a tela cheia.
- `send` decide o fim do turno pelo estado do título, que atualiza a cada segundo. Um turno muito curto pode nem aparecer como `trabalhando`; o `send` avisa e retorna depois de 8 s.
- No ChatGPT, o texto só aparece aos poucos quando o modelo sinaliza a resposta final desde o início e ainda não houve Fala naquele turno. Uma `send_message` aparece inteira. Espere o fim do turno antes de contar as Falas gravadas.
- O campo guarda o rascunho por bot enquanto o app está aberto.
