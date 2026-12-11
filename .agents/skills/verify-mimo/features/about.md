# Sobre o bot

A barra da direita mostra e muda o bot aberto: Propósito, Memória, Modelo e Esforço, mais a data de criação. As memórias ficam em `memories` e os demais dados em `bots`.

## Sub-features

- `about-toggle` o botão `Sobre o bot` abre e fecha a barra; em janela estreita (menos de 960 px) ela vira uma gaveta por cima da conversa, e `Esc` ou um clique fora fecha.
- `about-memory` permite consultar e editar as memórias do bot aberto.
- `about-purpose` o campo Propósito grava ao sair dele e mostra sozinho, em até 1 s, o texto que o próprio Bot escreve com `set_purpose`.
- `about-model` o seletor Modelo tem busca e agrupa por provedor (`Claude` e `OpenAI`, os dois que o mimo usa); o botão fechado mostra o modelo e o provedor.
- `about-effort` o Esforço lista só os níveis do modelo escolhido, e trava quando há um só.
- `about-error` uma gravação que falha mostra o erro em vermelho no fim da barra.

## How to get to it (user POV)

- Clique no `i` (`Sobre o bot`) no topo da conversa. A barra já vem aberta numa instalação nova.

## Driving it with control-mimo

Preconditions:

- Um bot aberto. A árvore tem `complementary "Sobre <nome>"`; se não tiver, `$CONTROL browser click '[aria-label="Sobre o bot"]'`.
- **Memória.** Abra `Memória` e `Adicionar memória` pelas referências de `$CONTROL browser snapshot -i`. Use `$CONTROL browser fill '[aria-label="Texto da memória"]' 'Prefiro queijo prato'` e clique em `Salvar`. Confira `$CONTROL db 'select botId, position, text from memories'`. Edite e confira a mesma posição. Peça a preferência pelo chat. Clique em `Remover`, cancele, confira o texto e repita confirmando. A mensagem antiga continua na conversa.
- Consulte o bot por `$CONTROL db 'select id, name, provider, modelId, effort, purpose from bots'`. `provider` é `claude` ou `codex`.
- Pelo menos um provedor conectado; para provar a troca entre provedores, os dois. `$CONTROL db 'select provider, entry from model_catalogs'` lista os modelos que cada um devolveu.

- **Propósito.** `$CONTROL browser fill '[aria-label="Propósito"]' 'MIMO-PURPOSE-<run>'` e `$CONTROL browser press Tab`. A linha do bot tem `purpose` igual ao token.
- **Buscar modelo.** `$CONTROL browser click '[aria-label="Modelo"]'` e `$CONTROL browser fill '[placeholder="Procurar modelo"]' '<trecho do nome>'`, com um trecho de um nome que a consulta a `model_catalogs` mostrou. O `snapshot` mostra um `group "<provedor>"` por provedor que tem o modelo, cada um com as suas `option`.
- **Escolher.** Clique na referência da `option` debaixo do `group` do provedor que a receita pede (`group "OpenAI"` ou `group "Claude"`): `$CONTROL browser click @eN`. `$CONTROL wait 'combobox "Modelo".*<nome do modelo> <provedor>' 10`. Na linha do bot, `provider` e `modelId` são os do modelo escolhido (`codex` ou `claude`) e `effort` é o esforço padrão dele.
- **Trocar de provedor.** Escolha um modelo do outro provedor e mande `$CONTROL send 'responda apenas com MIMO-TROCA-<run>'`. A resposta chega, e `$CONTROL db 'select conversationId, provider, modelId from provider_sessions'` passa a ter a sessão do provedor novo: o mimo abriu outra sessão e mandou a Passagem, em vez de reaproveitar a do modelo anterior. Peça então algo que dependa do que foi dito antes da troca (`qual código eu pedi para guardar?`): a resposta vem certa, porque o Registro é do mimo.
- **Busca vazia.** Preencha `zzzz`: a árvore mostra `Nenhum modelo com esse nome.` `$CONTROL browser press Escape` fecha sem mudar a linha do bot.
- **Esforço.** `$CONTROL browser click '[aria-label="Esforço"]'`, tire um `snapshot` e clique na `option "Alto"`. A linha do bot passa a ter `"effort": "high"`. A lista abre embaixo do botão, não por cima do topo da janela.
- **Esforço travado.** Escolha um modelo que aceita um nível só (no Claude, um modelo sem suporte a esforço aparece só com `none`; veja `efforts` na consulta a `model_catalogs`). A árvore mostra `combobox "Esforço" [expanded=false, disabled]`. Se nenhum modelo do catálogo atual tem um nível só, reporte como não verificado.
- **Fechar e abrir.** `$CONTROL browser click '[aria-label="Sobre o bot"]'`: a `complementary "Sobre <nome>"` some da árvore. Clique de novo para voltar.
- **Prova.** `$CONTROL capture 03-sobre`, com a lista de modelos aberta e outra com a barra final, mais o consulta do bot.

## Gotchas

- O catálogo vem ao vivo de cada provedor (`model/list` do `codex app-server` e `supportedModels()` do SDK do Claude) e é guardado em `model_catalogs`. Um provedor que não responde em 30 s mostra um problema no seletor, e o último catálogo guardado continua valendo. Escolha sempre a `option` pelo `group` do provedor, nunca a primeira com aquele nome.
- O texto do modelo não prova qual provedor respondeu; compare provedor e modelo na linha do bot.
- A troca vale para a próxima resposta. Um turno em curso termina com o modelo anterior.
- Deixe o bot como achou quando usar dados que não são do sandbox.
- Trocar de Modelo faz a próxima resposta abrir uma sessão nova no provedor, com a Passagem; o Registro não muda.
