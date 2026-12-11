# Configurações

Um diálogo com Geral, Contas e Aplicativos. Em Geral, as escolhas do app inteiro: o Tema (Claro ou Escuro) e o Detalhe da conversa (Breve ou Completo), que ficam na tabela `preferences` de `mimo.sqlite`. Em Contas, o estado dos provedores (Claude e OpenAI). Em Aplicativos, as contas de Gmail.

## Sub-features

- `settings-open` a engrenagem no pé da barra de bots abre o diálogo; `Esc` fecha.
- `settings-theme` troca entre Claro e Escuro na hora.
- `settings-detail` `Breve` mostra mensagens, confirmações, avisos, erros, rotinas e conversas entre bots; `Completo` soma as linhas de tool com entrada e resultado.
- `settings-accounts` Contas mostra o Claude e a OpenAI com o estado de cada um (conectado, desconectado ou ausente), a conta e o plano, e as contas encontradas na máquina, cada uma com um menu `⋯` (Renomear, Desconectar).
- `settings-apps` Aplicativos lista o Gmail e as caixas conectadas, com o botão de desconectar.

## How to get to it (user POV)

- Clique na engrenagem (`Configurações`) no canto de baixo, à esquerda.

## Driving it with control-mimo

Preconditions:

- App pronto. Para provar o Detalhe, a conversa aberta precisa ter um turno com tool (veja [chat.md](./chat.md)).

- **Abrir.** `$CONTROL browser click '[aria-label="Configurações"]'`. A árvore mostra `dialog "Configurações"` com `group "Tema"` e `group "Detalhe"`.
- **Tema.** Tire um `snapshot` e clique na referência de `button "Claro"`. `$CONTROL capture 06-tema-claro`: o fundo da janela fica claro. Volte com `button "Escuro"`.
- **Detalhe.** Clique na referência de `button "Completo"` e feche com `$CONTROL browser press Escape`. `$CONTROL browser snapshot | grep -c current_time` é maior que zero numa conversa que usou essa tool. Repita com `Breve`: a contagem cai para `0` e as bolhas continuam.
- **Aplicativos.** Abra a aba Aplicativos: a árvore mostra o Gmail com `Entrar` e as caixas conectadas.
- **Contas.** Abra a seção Contas no diálogo. Para cada provedor conectado na máquina, a árvore mostra o e-mail da conta; confira com `HOME="$($CONTROL home)" claude auth status --json` (só o campo `email` e `loggedIn` importam; não imprima mais que isso). Entrar numa conta (Claude, OpenAI, Gmail) abre um link que uma pessoa precisa seguir num navegador: a verificação headless só confere o estado, e reporta o login como não verificado. Desconectar Gmail só com uma conta de teste.
- **Prova.** Um `capture` por nível de Detalhe, com a mesma conversa na tela, e outro da seção Contas.

## Gotchas

- Os botões do diálogo não têm `aria-label` e a árvore não marca qual está escolhido. Prove a escolha pelo efeito: a cor da captura e as linhas de tool na árvore.
- O HOME novo não apaga preferências: use `launch --data` com os mesmos dados. `$CONTROL db 'select * from preferences'` e a tela devem conservar Tema e Detalhe.
