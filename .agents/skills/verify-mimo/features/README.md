# Mapa de verificação do mimo

Este diretório é a fonte mantida para verificar o comportamento visível do app desktop do mimo. Leia o índice antes de dirigir e use o arquivo da feature como receita.

## Precondições de linha de base

- Rode tudo da raiz do repo com `CONTROL=.agents/skills/verify-mimo/scripts/control-mimo`.
- Uma instância de verificação por checkout: `$CONTROL launch` recusa se a anterior ainda está no ar.
- `launch` roda em sandbox de dados e de HOME (`.verify/runs/<id>/data` e `/home`); `$CONTROL data` imprime o caminho. Um sandbox novo não tem bots nem `localStorage`.
- O Electron roda sem janela (`--ozone-platform=headless`): nada aparece na tela do usuário, e a prova é a captura pelo CDP. `$CONTROL doctor` confirma `janela: headless`.
- `$CONTROL doctor` precisa confirmar processo, CDP, janela headless, HEAD e `main: igual ao do launch`.
- Nunca dirija uma instância que este `launch` não iniciou. O app de dev do usuário costuma estar aberto ao lado, em outra porta.
- O modelo é remoto, vem da assinatura do Claude ou do ChatGPT (Codex) que já está logada na máquina; turnos levam segundos e a redação varia. Um bot novo nasce com o primeiro modelo do catálogo (o da OpenAI, quando a conta do Codex está conectada, senão o do Claude) e o esforço padrão dele. `MIMO_MODEL=<provedor>/<modelo>` (como `codex/gpt-5.5`) e `MIMO_EFFORT` fixam outro antes do `launch`; ou troque pela barra Sobre quando a receita pedir.
- Precisa de pelo menos um provedor conectado: sem conta, `Bots.create` recusa com `Nenhum provedor conectado` e o app não cria bot. `$CONTROL db 'select provider, entry from model_catalogs'` mostra o que cada provedor listou.

## Convenções de condução

- Comece cada receita do estado de linha de base, salvo precondição em contrário.
- Seletor CSS por `aria-label` primeiro; referência `@eN` de um `snapshot` novo quando o elemento não tem rótulo. `agent-browser find` não funciona aqui.
- Prefira marcadores únicos (`MIMO-...-<run>`, ids, nomes de tool) a frases do modelo.
- `send` espera o turno terminar; `send --no-wait` permite interromper com outra mensagem ou com o botão Parar.
- O estado do bot vem de uma consulta a cada segundo. Logo depois de um evento, `state` pode atrasar 1 s; use `wait` no marcador em vez de ler `state` na hora.
- Capture os passos-chave com `$CONTROL capture NN-nome`.
- Termine com `$CONTROL stop`; a evidência fica no run dir.

## Prova e skips

- Prova = ação do usuário na janela + estado resultante + efeito colateral observável onde ele vive.
- Não chame o `RpcClient`, o gateway MCP nem módulos do agente como atalho quando a feature é da janela.
- Se uma precondição faltar (conta Gmail, rede, credencial), reporte o caminho tentado e a precondição não atendida; não marque como verificado por outro caminho.
- Aprovação de envio de e-mail: a prova padrão recusa; envio real é opt-in, só para endereço próprio e com assunto `VERIFICACAO`.
- Nunca envie e-mail para terceiros durante verificação.

## Contrato de cada feature

Cada arquivo começa com um H1 e um parágrafo com o comportamento visível. Depois usa exatamente quatro H2, nesta ordem: `Sub-features`, `How to get to it (user POV)`, `Driving it with control-mimo` (começa com `Preconditions:` e pareia cada ação do usuário com o comando exato e o resultado observável) e `Gotchas`.

## Features

- [Bots](./bots.md) cobre o primeiro bot, criar outro, trocar de bot, a prévia na lista e a persistência.
- [Conversa](./chat.md) cobre envio, resposta, o rótulo do turno, parar, o nível de Detalhe e falha de turno.
- [Interrupção](./interruption.md) cobre uma nova mensagem durante o trabalho do bot, inclusive com Aprovação pendente.
- [Sobre o bot](./about.md) cobre a barra lateral: Propósito, Modelo (Claude e OpenAI) e Esforço.
- [Configurações](./settings.md) cobre Geral, Contas e Aplicativos.
- [Tools do agente](./agent-tools.md) cobre as tools do mimo (memória, rotinas, conversas entre bots, Propósito) e as nativas do provedor (web e computador), pedidas na conversa.
- [Gmail](./gmail.md) cobre leitura, rascunho e a confirmação de envio.

## Persistência e recuperação

Use `$CONTROL db '<consulta SELECT>'` para conferir `mimo.sqlite` sem escrever nele. O comando devolve JSON. Capture a tela antes e depois de reiniciar com o mesmo `--data`: o HOME muda, mas a conversa, a seleção do bot, o tema e o detalhe permanecem.

Para reproduzir a duplicação antiga, peça uma chamada `send_message` sem `done` e uma nova tentativa com `done: true`. Só a aceita aparece em `speeches` e como `reply` em `records`, tanto ao vivo quanto depois de reabrir.

Para verificar queda, pare a instância com uma tool de shell executando `sleep 30` em andamento (`Bash` no Claude, `bash` no Codex). Reabra com os mesmos dados: o Turno fica interrompido, a ação sem resultado recebe Selo. Nenhuma dessas ações é repetida.

A sessão do provedor é só cache: `provider_sessions` guarda o id dela e até onde ela viu (`covered`). Depois de reabrir, o primeiro Turno retoma a sessão se o provedor e o modelo são os mesmos e manda só o que ela perdeu; se a sessão sumiu ou o modelo mudou, o mimo abre uma nova e manda a Passagem, o Registro em texto. A conversa tem que continuar com o contexto nos dois casos: peça um fato dito antes de reiniciar (`$CONTROL send 'qual código eu pedi para guardar?'`) e confira a resposta.
