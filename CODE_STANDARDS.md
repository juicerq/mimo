# Padrões de código

O lint, o typecheck com o language service do Effect e o resto do `bun run check` cobram o que é mecânico, e cada erro deles aponta a seção daqui que explica o porquê. O que este arquivo diz e nenhum check cobra é julgamento: vale do mesmo jeito. As regras vêm do arbor, adaptadas ao mimo. O desenho do app está em [docs/arquitetura-effect.md](docs/arquitetura-effect.md).

Tire a forma de cada API do Effect do pacote instalado, não da memória: leia `node_modules/effect/AGENTS.md`, `node_modules/effect/ai-docs/` e, quando não bastar, `node_modules/effect/src/`. O mimo usa Effect 4, em que muitos nomes do Effect 3 mudaram ou sumiram. Onde os exemplos do pacote divergem deste arquivo, este arquivo decide o estilo.

## Quem é dono

- Cada regra, número, tipo e fórmula tem um dono, e o resto importa dele. O `CONTEXT.md` diz o dono de cada palavra do domínio.
- Escolha o dono pelo conceito, não por quem chama. A Barra de bots, Sobre o bot e a tool `set_purpose` mudam o Propósito, então a regra do Propósito mora em `bots.ts`, não em cada um deles.
- Código que calcula uma resposta a partir dos campos de outro módulo pertence a esse módulo: o dono exporta a resposta, não os campos.
- Um valor ou evento que vários sistemas leem diz o que é verdade nos termos do dono, e cada leitor guarda a sua reação. Um `Provider.Event` diz que uma tool foi chamada, com nome e entrada; como ela aparece na conversa é da tela, e quanto mostrar é do Detalhe.
- Um helper com um só chamador mora com ele. Não existe `utils`.
- Os imports vão num sentido só, tipos incluídos. Um ciclo fechado por `import type` quer dizer que um tipo está alto demais: ele desce para o módulo que o aplica.

## O que um módulo exporta

- Um módulo é fundo: poucas exportações na frente de muito comportamento. A interface é tudo o que quem chama precisa aprender: cada exportação, a ordem das chamadas, os valores a passar e as falhas que podem voltar.
- Um módulo que exporta mais de sete funções e não esconde mais do que exporta é raso. Só funções contam: uma constante que nomeia um limite do conceito, como `Compaction.COMPACT_AT`, faz parte da interface mas não deixa o módulo raso.
- Cada módulo esconde uma decisão que pode mudar, como um formato, uma tabela, um protocolo ou um caminho em disco. Mude essa decisão na cabeça e conte os arquivos fora do módulo que mudariam junto: cada um é um vazamento. `Codex` esconde que o Codex fala JSON-RPC por stdio; `Records` esconde em quais tabelas o Registro mora.
- Antes de criar um módulo ou um invólucro, apague ele na cabeça. Se a complexidade some, ele só repassava chamadas, e quem chama usa a biblioteca direto. Se ela se espalha pelos chamadores, ele merece existir.
- Aprofunde um módulo trazendo o trabalho para dentro: uma chamada que todo chamador faz no mesmo momento pertence ao módulo, e um parâmetro que todo chamador preenche igual é lido do dono.
- Escolhas independentes ficam separadas, cada uma num campo com nome. Booleanos posicionais como `open(id, true, false)` viram `open(id, { wait, quiet })`. Em Effect, retry, timeout e concorrência são valores compostos na chamada (`Schedule`, `Effect.timeoutOrElse`, a opção `concurrency`), não laços nem variantes da função.
- Desenhe a partir das chamadas reais: escreva a chamada com dados reais, inclusive a falha e a espera, antes da implementação e dos tipos.

## Como um módulo é escrito

Um módulo é um arquivo com o nome do conceito em minúsculas com hífen, e quem usa importa o arquivo inteiro com o nome do conceito, do jeito que os módulos do Effect são importados:

```ts
import * as Records from "./records.ts";
import * as Transcript from "./transcript.ts";

const batch = yield* Records.snapshot(chat);
```

O tipo principal leva o nome do módulo, como `Effect.Effect`: `Bot.Bot`, `Transcript.Item`. Uma função é `Records.snapshot(...)`, o schema principal de um módulo é `schema` e um erro é `Records.Failed`:

```ts
import * as Schema from "effect/Schema";

export const Operation = Schema.Literals(["read", "write"]);
export type Operation = typeof Operation.Type;

export class Failed extends Schema.TaggedError<Failed>()("Records.Failed", {
	operation: Operation,
	cause: Schema.Defect(),
}) {}
```

- Sem `namespace` do TypeScript. O que não tem `export` fica escondido.
- O arquivo não termina com `export * as X from "./x.ts"`, e nenhum `index.ts` reexporta uma pasta.
- O verbo está no membro e diz o que volta: `make` monta um valor, `create` devolve estado ou uma interface, `read` decodifica o que foi guardado, `list` devolve vários.
- O schema principal se chama `schema`, e o tipo com o nome do módulo é derivado dele. Todo outro schema tem um tipo com o mesmo nome ao lado. O tipo vem do schema, nunca de uma declaração paralela que pode divergir.
- Dados são `Schema.Struct`, nunca `Schema.Class`: o estado é copiado com spread, e a cópia perde a classe. A única classe de schema é o erro, com `Schema.TaggedError`.
- Toda tag tem a forma `Modulo.Nome`, o mesmo caminho que o código usa para chegar nela: `"Records.Failed"`, tratado com `Effect.catchTag("Records.Failed", ...)`. Vale para erros, services e `Context.Reference`.
- Sem classes, a não ser as que estendem uma da biblioteca ou da plataforma: `Context.Service`, `Schema.TaggedError`. Nada com estado é criado quando o módulo carrega; o estado vem de um `Layer`, de um `Scope` ou de quem chama.

## Dados e tipos

### Uma fonte de verdade

Guarde cada fato uma vez e derive o resto. Para decidir, pergunte: se as entradas mudarem depois, este valor precisa mudar junto? Se sim, calcule onde é lido. Se não, é um fato histórico e é guardado. A última mensagem de um Bot é lida do Registro; um campo `last` guardado ao lado poderia discordar.

### Decodifique na borda

- Tudo que vem de fora é `unknown` até um schema decodificar, uma vez, na borda: uma linha do banco, um arquivo da Casa, um evento do Claude ou do Codex, uma resposta do Gmail ou da Exa, uma mensagem da tela. Dentro do agente só viaja o tipo decodificado. Um predicado escrito à mão ou um `as` não checa a forma.
- Um leitor que precisa salvar o que puder de um valor ruim decodifica cada campo com o seu fallback, não a mensagem inteira. Um campo que um registro antigo não tem ganha um valor padrão no schema.
- O que está guardado em `~/.mimo` é um contrato com os dados que já existem. Quando um formato muda, o decodificador também lê o formato anterior, ou uma migração converte o que existe. Um registro que não decodifica não é trocado por um novo: ele fica como está, porque sobrescrever apaga a conversa de alguém.

### Estado

- Um conceito que passa por situações que se excluem é uma união com um discriminante de nome claro (`kind`, `status`), e cada variante carrega só os dados que existem nela. O motivo de uma interrupção existe só no Turno interrompido, não num campo anulável ao lado. O atalho a evitar é mais um booleano ou campo anulável ao lado dos que já descrevem a situação.
- Consuma a união com um `switch` sem `default`, para que uma variante nova quebre o build em vez de cair num caso genérico. Uma união que é guardada ou enviada é um schema: `Schema.Union` de structs cujo `kind` é um `Schema.Literal`.
- O que pertence a um item mora num registro. Duas listas pareadas por posição viram uma lista de registros.

## Núcleo puro e borda

Uma decisão com regra ou com estado é uma função pura que recebe valores e devolve um valor simples, um `Result` ou uma união fechada. A borda busca os dados, chama o núcleo e executa o que ele decidiu. Cola trivial fica como está.

O núcleo do mimo é o que a arquitetura lista: as marcas do Registro, o Selo, a Compactação, a tradução de eventos do provedor, a agenda das Rotinas, o catálogo e a Passagem. O núcleo não usa o tipo `Effect`, `Layer` nem service; pode usar `Schema`, `Result` e `Option`. O motivo é poder ler e testar cada decisão com valores, sem montar um runtime.

- O núcleo recebe o tempo como argumento, sem padrão. Uma regra que lê o relógio esconde uma entrada que quem chama não controla.
- Uma transição de estado guardado tem um dono, que decide a partir da situação atual e recusa a transição que não vale. Uma Fala só é aceita num Turno que ainda está rodando, e quem decide é `Records`.

## A borda com Effect

Toda operação com efeito colateral que falha de um jeito que alguém trata, ou com um tempo de vida a fechar, é Effect: o banco, os arquivos da Casa, o processo do `claude` e do `codex`, o Gmail, a Exa, o Navegador, as Rotinas, as Aprovações, a Conversa, a janela do Electron e a ponte com a tela. Fora do seu service, ninguém chama a biblioteca. Um service é um módulo com uma `Interface`, uma classe `Service` e um `layer` solto; uma API de Promise entra por `Effect.tryPromise`, e uma que lança, por `Effect.try`, que transformam a falha no erro do service:

```ts
export interface Interface {
	readonly read: (id: Bot.Id) => Effect.Effect<Option.Option<Bot.Bot>, Failed>;
	readonly create: (draft: Bot.Draft) => Effect.Effect<Bot.Bot, Failed | Taken>;
}

export class Service extends Context.Service<Service, Interface>()("Bots.Service") {}

export const layer = Layer.effect(Service, make);
```

- Quem chama escreve `const bots = yield* Bots.Service`, ou `Bots.Service.use((it) => it.read(id))` para uma chamada só. Funções exportadas que devolvem efeitos usam `Effect.fn("Modulo.nome")`, que nomeia o span; helpers dentro de um módulo usam `Effect.fnUntraced`.
- O layer esconde armazenamento, transporte, cache e política de retry. `Layer.provide` esconde a dependência de um layer; use `Layer.provideMerge` só quando os layers de cima também precisam dela.
- O canal de erro guarda só falhas que alguém trata, cada uma um `Schema.TaggedError` com os dados que quem trata precisa, levantada com `return yield* new X(...)`. Uma ausência permitida não é falha: ler um Bot que não existe devolve `Option.none()`.
- Uma leitura que falhou não vira ausência. `Effect.option` ou `Effect.orElseSucceed` numa leitura fazem um banco quebrado parecer um Bot que não existe, e a pessoa perde a conversa sem saber. Trate a falha só onde ela tem uma resposta de verdade.
- Trate um erro onde uma decisão é tomada, pelo nome, com `Effect.catchTag`, `Effect.catchTags` ou `Effect.catchIf`. Sem `try/catch` dentro de código Effect, e sem `Effect.catchCause`, que pega também bugs.
- Só repita uma operação que pode rodar duas vezes sem efeito duplo, e cada tentativa nova passa pelos mesmos limites da primeira. Quando as tentativas acabam sem alternativa de verdade, a falha continua visível. Enviar um e-mail nunca é repetido.
- Desistir é interrupção, não uma recusa inventada. Parar um Turno interrompe a fiber dele, e o que precisa acontecer ao parar (recusar Aprovações, fechar o Navegador, avisar o provedor) acontece em `Effect.onInterrupt` ou num finalizador.
- Um recurso é adquirido com `Effect.acquireRelease` ou liberado com `Effect.addFinalizer` num `Scope`, nunca por um `close` que quem chama precisa lembrar. Cada Conversa aberta é um escopo, e o processo do `codex app-server` é outro. Um escopo fecha seus finalizadores na ordem inversa em que foram adicionados, então adicione primeiro o que precisa fechar por último.
- `ScopedRef.set` adquire o valor novo antes de soltar o velho. Quando o novo não pode existir junto com o velho, como duas sessões do mesmo provedor para a mesma Conversa, guarde um `Scope` num `SynchronizedRef` e feche o velho antes de abrir o novo.
- Um `Context.Reference` que carrega uma credencial, uma política ou um service obrigatório não tem padrão: um layer que esqueceu de fornecer rodaria em silêncio com o padrão.
- Um cache assíncrono diz o que guarda de uma falha. Dentro do Effect é `Cache.make` ou `Cache.makeWith` com `timeToLive` explícito, porque sem ele o cache guarda falhas para sempre.
- Um log tem um nome de evento em minúsculas com pontos, como `"record.decode_failed"`, e seus dados em `Effect.annotateLogs`.
- Importe de cada submódulo, como `import * as Effect from "effect/Effect"`, nunca do índice `"effect"`. Assim cada arquivo diz exatamente o que usa, e a tela não carrega o que não usa.
- O typecheck roda o language service do Effect (`@effect/tsgo`) com as regras do `tsconfig.json`: o conjunto do arbor, com desligadas as regras que julgam código fora do Effect (`globalConsole`, `globalDate`, `globalTimers`, `globalRandom`, `globalFetch`, `nodeBuiltinImport`, `cryptoRandomUUID`, `extendsNativeError`), porque o núcleo fica sem Effect. Dentro do Effect, tempo, timers, acaso e HTTP vêm do Effect (`DateTime`, `Effect.sleep`, `Random`, `HttpClient`). `deterministicKeys` fica desligada porque uma tag é `Modulo.Nome`.

### Rodando efeitos

- Cada processo monta seus services uma vez, na entrada: o processo principal num `ManagedRuntime` a partir do `AgentLayer` com as layers do Electron, e a tela com `Layer.launch` sobre o mount do `effect/ui` e o `RpcClient`, como o `effect/ui` ensina. Um service novo entra nesse layer. `Effect.runPromise` com `Effect.provide(layer)` no meio do código reconstrói os services a cada chamada.
- Código que não é Effect roda efeitos só por esse runtime. `runSync` só onde quem chama precisa terminar na hora, e só para efeitos cujos layers montam de forma síncrona; `runPromise` ou `runPromiseExit` onde quem chama pode esperar.
- Um efeito chega a código que não é Effect com o canal de erro `never`: todo erro esperado já virou uma recusa, um aviso ou um fato do Registro. Um erro esquecido então não compila, em vez de estourar num callback do Electron.
- Código fora do Effect que entrega trabalho a uma fiber a partir de um callback, como um evento da janela, pega um executor de `FiberSet.makeRuntime()` no escopo, para que as fibers parem quando o escopo fecha. Cada efeito que ele roda tem o canal de erro `never`: uma fiber num `FiberSet` que falha não mostra nada.

## Mudanças de estado

- Quando um dono guarda o valor inteiro, troque o valor inteiro em vez de aplicar passos: uma repetição não duplica nada e não deixa meio estado. Dentro do Effect, o mesmo vale para `Ref.set` e `SynchronizedRef`.
- Quando vários escritores mudam a mesma coisa, mande eventos com um identificador escolhido por quem manda, que podem chegar repetidos sem efeito duplo. Uma entrega tem o id escolhido pela tela, e confirmar de novo o mesmo envio devolve o Turno que já existe.
- Um Turno muda só pela Conversa dele. A tela, uma Rotina ou outro Bot pedem uma entrega; ninguém escreve o Registro por fora.

## Fluxo e sintaxe

- Retorne cedo em vez de aninhar, e deixe o caminho normal no último `return`.
- Uma decisão com efeito é um `if`, não um ternário usado como instrução. O ternário mora dentro de uma expressão, como valor de uma propriedade ou argumento.
- Falhe onde algo obrigatório falta, em vez de seguir com `null`. Quando a ausência é válida, ela está no tipo e quem chama trata.
- Omita argumentos finais e campos ausentes em vez de passar `undefined`.
- Passe o objeto que você já tem, estreitado ao que a função lê, como `Pick<Bot.Bot, "id" | "name">`.
- Ao renomear algo ou mudar um formato, atualize quem chama e apague o antigo. Compatibilidade só com o que está guardado em `~/.mimo`.
- Sem comentários no código. O nome, o tipo e a forma dizem o que o código faz; o porquê vai no commit, aqui ou no `CONTEXT.md`. Uma diretiva que desliga um check (`@ts-expect-error`, a de desligar o oxlint) também não entra: a exceção mora na configuração, onde aparece no diff das regras.
