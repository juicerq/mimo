# Interrupção

Enviar outra mensagem interrompe o trabalho atual e começa um novo Turno. A pessoa vê seu texto no Registro, sem Fila nem aviso “Você parou”. Esse aviso aparece apenas quando ela clica em Parar. Falas e ações concluídas continuam salvas.

## Sub-features

- `replace-working` interrompe uma ação demorada e responde ao novo pedido.
- `replace-approval` recusa uma Aprovação pendente e responde ao novo pedido.
- `replace-repeated` aceita várias mudanças de pedido sem sobrepor execuções.
- `replace-peer` impede uma resposta atrasada de outro Bot de retomar o pedido anterior.
- `replace-reopen` preserva as mensagens e a interrupção depois de reabrir.
- `resume-reopen` continua, ao reabrir, o Turno que o app fechou ou que caiu no meio.

## How to get to it (user POV)

- Abra um Bot, peça um trabalho e envie outra mensagem enquanto ele trabalha.
- O campo continua com `Mensagem para <nome>`. O botão `Parar` encerra o trabalho sem enviar nada.

## Driving it with control-mimo

Preconditions:

- Um Bot aberto e Detalhe Completo para acompanhar a ação demorada.

- **Trabalhar.** `$CONTROL send --no-wait 'Envie MIMO-ANTES com done false. Execute sleep 45 no shell. Só depois envie MIMO-ANTIGO com done true.'`. Aguarde a linha do comando e capture com `$CONTROL capture 01-antes`.
- **Interromper.** `$CONTROL send --no-wait 'Mudei o pedido. Responda apenas MIMO-NOVO.'`. Espere o marcador na resposta. Não existe `Na fila` nem um novo aviso `Você parou`; MIMO-ANTIGO não vira Fala.
- **No disco.** `$CONTROL db 'select id, status, failure, interruptedBy from turns order by seq'` mostra o primeiro Turno `interrupted`, com `interruptedBy` igual a `message`, e o segundo `finished`. `$CONTROL db 'select id, turnId, entry from deliveries'` mostra uma entrega por Turno. `$CONTROL db 'select text from speeches'` preserva MIMO-ANTES e contém MIMO-NOVO, sem MIMO-ANTIGO.
- **Provedor.** Logo depois de interromper, o processo do provedor daquele Turno não fica para trás: com `PID="$(cat "$(dirname "$($CONTROL log)")/pid.txt")"`, `pgrep -g "$PID" -fa claude` não lista um `claude` do Turno interrompido (o Claude abre um por Turno). O `codex app-server` é um só e fica vivo, ocioso, por até 10 minutos: o que some é o Turno dentro dele, e `$CONTROL db 'select status from turns order by seq desc limit 1'` não fica em `running`.
- **Confirmação.** Peça envio para example@example.com, sem aprovar. Quando o card abrir, envie `Não envie. Responda MIMO-CANCELADO.`. O card fica recusado, a resposta chega e nenhum envio é executado.
- **Outro Bot.** Crie Buko, peça uma consulta com espera e faça Buko executar sleep 45. Envie outro pedido a quem perguntou. Os dois Turnos são interrompidos, a nova resposta chega e a antiga não reaparece.
- **Reabrir.** Capture, pare a instância e rode `launch --data` com a mesma Casa. As mensagens aparecem uma vez, sem Fila e sem reiniciar o trabalho interrompido.
- **Retomada ao fechar.** Peça `python3 -c "import time; time.sleep(45); print(\"MIMO-SONO\")"` em primeiro plano e a resposta MIMO-RETOMADA-OK. Quando a chamada aparecer em `messages`, clique `$CONTROL browser click '[aria-label="Fechar o app"]'` e espere o processo sair. `turns` mostra o Turno `interrupted` com `interruptedBy` igual a `shutdown`. Rode `launch --data` com a mesma Casa: `deliveries` ganha `resume:<turno>`, a conversa mostra `Retomou o trabalho depois que o mimo abriu de novo` e `speeches` recebe MIMO-RETOMADA-OK.
- **Retomada depois de uma queda.** Repita com `kill -9` só no processo principal do Electron (o que tem `--remote-debugging-port` na linha de comando, achado com `pgrep -g` no pid do `pid.txt`). O Turno fica `running`; no `launch --data` ele vira `interrupted` com `shutdown` e volta do mesmo jeito.
- **Sem Retomada.** Reabrir sem trabalho em aberto não cria Turno, e um Turno parado com `Parar` fica `interrupted` com `user` e não volta.

## Gotchas

- O marcador escrito no pedido não prova a resposta: confira `speeches`.
- Espere a ação demorada começar antes de interromper; só o estado trabalhando não prova que a tool iniciou.
- Uma ação já concluída não é desfeita pela interrupção.
- Nunca aprove envio de e-mail nesta verificação.
- O `$CONTROL stop` manda o sinal ao grupo inteiro, então o `claude` morre junto com o app e o Turno pode terminar antes de ser cortado. Para provar a Retomada, feche pelo botão ou mate só o processo principal.
- O Claude recusa `sleep 45` em primeiro plano e roda em segundo plano; o `python3 -c` com `time.sleep` segura o Turno.
