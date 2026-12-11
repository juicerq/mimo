import * as Home from "@agent/home.ts";
import * as Control from "@mimo/contracts/control";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import * as HttpApiMiddleware from "effect/http-api/HttpApiMiddleware";

class Failed extends Schema.TaggedError<Failed>()("Cli.Failed", {
	message: Schema.String,
}) {}

const NOT_RUNNING = "O Mimo não está aberto. Abra o app e tente de novo.";
const DEFAULT_AGENT = "agente externo";
const BUSY_WAIT = Duration.seconds(2);

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const printJson = (value: unknown) => encodeJson(value).pipe(Effect.flatMap(Console.log), Effect.orDie);

const decodeEndpoint = Schema.decodeEffect(Schema.fromJsonString(Control.Endpoint));

const connect = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem;
	const home = yield* Home.Service;
	const text = yield* fs.readFileString(home.data(Control.FILE)).pipe(
		Effect.mapError(() => new Failed({ message: NOT_RUNNING })),
	);
	const endpoint = yield* decodeEndpoint(text).pipe(Effect.mapError(() => new Failed({ message: NOT_RUNNING })));
	const authorization = HttpApiMiddleware.layerClientSecurity(Control.Authorization, "bearer", Effect.succeed(Redacted.make(endpoint.token)));
	return yield* HttpApiClient.make(Control.Api, { baseUrl: endpoint.url }).pipe(
		Effect.provide(authorization),
	);
}).pipe(
	Effect.provide(Home.layer.pipe(Layer.provide(Home.configLayer), Layer.provide(NodeServices.layer))),
);

const explain = (error: { readonly _tag: string; readonly message: string }): Failed => {
	if (error._tag.startsWith("Control.")) {
		return new Failed({ message: error.message });
	}
	return new Failed({ message: NOT_RUNNING });
};

const unreachable = new Failed({ message: NOT_RUNNING });

const bots = Command.make(
	"bots",
	{ json: Flag.Boolean("json").pipe(Flag.withDefault(false), Flag.withDescription("Imprime JSON em vez de uma tabela")) },
	Effect.fn(function* ({ json }) {
		const api = yield* connect;
		const listed = yield* api.bots.list().pipe(Effect.mapError(() => unreachable));
		if (json) {
			return yield* printJson(listed);
		}
		if (listed.length === 0) {
			return yield* Console.log("Nenhum bot ainda. Crie o primeiro no Mimo.");
		}
		yield* Effect.forEach(listed, (bot) => Console.log(`${bot.name}\t${bot.state}\t${bot.purpose ?? ""}`), { discard: true });
	}),
).pipe(
	Command.withDescription("Lista os bots com o estado de cada um"),
	Command.withExamples([{ command: "mimo bots", description: "Mostra nome, estado e propósito" }]),
);

const ask = Command.make(
	"ask",
	{
		bot: Argument.String("bot").pipe(Argument.withDescription("Nome do bot, como aparece em `mimo bots`")),
		message: Argument.String("mensagem").pipe(Argument.variadic({ min: 1 }), Argument.withDescription("O que você quer dizer ao bot")),
		files: Flag.String("file").pipe(Flag.withAlias("f"), Flag.atLeast(0), Flag.withDescription("Anexa uma imagem, vídeo ou página .html. Pode repetir")),
		from: Flag.String("from").pipe(Flag.withDefault(DEFAULT_AGENT), Flag.withDescription("Quem está falando, para o bot e a pessoa saberem")),
		wait: Flag.Boolean("no-wait").pipe(Flag.withDefault(false), Flag.map((skip) => !skip), Flag.withDescription("Só envia e não espera a resposta")),
		minutes: Flag.Int("timeout").pipe(Flag.withDefault(30), Flag.withDescription("Minutos esperando a resposta")),
		json: Flag.Boolean("json").pipe(Flag.withDefault(false), Flag.withDescription("Imprime a resposta como JSON")),
	},
	Effect.fn(function* ({ bot, message, files, from, wait, minutes, json }) {
		const api = yield* connect;
		const path = yield* Path.Path;
		const random = yield* SecureRandom.SecureRandom;
		const payload: Control.Message = {
			id: yield* random.uuidV4(),
			from,
			text: message.join(" "),
			files: files.map((file) => path.resolve(file)),
		};
		const send = api.bots.send({ params: { name: bot }, payload }).pipe(
			Effect.tapError((error) => error._tag === "Control.Busy" ? Console.error(`${error.message} Esperando.`) : Effect.void),
			Effect.retry({ while: (error) => error._tag === "Control.Busy", schedule: Schedule.spaced(BUSY_WAIT) }),
			Effect.mapError(explain),
		);
		yield* send;
		if (!wait) {
			return yield* Console.log("Enviado.");
		}
		const reply = api.bots.reply({ params: { name: bot, id: payload.id } }).pipe(
			Effect.mapError(explain),
			Effect.repeat({ until: (found) => found.status !== "working" }),
			Effect.timeoutOption(Duration.minutes(minutes)),
		);
		const outcome = yield* reply;
		if (Option.isNone(outcome)) {
			return yield* new Failed({ message: `${bot} não respondeu em ${minutes} minutos. A conversa continua no Mimo.` });
		}
		const found = outcome.value;
		if (found.status === "failed") {
			return yield* new Failed({ message: found.reason });
		}
		if (json) {
			return yield* printJson({ reply: found.text, files: found.files });
		}
		yield* Console.log(found.text);
		if (found.files.length > 0) {
			yield* Console.log(`\nArquivos:\n${found.files.join("\n")}`);
		}
	}),
).pipe(
	Command.withDescription("Manda uma mensagem a um bot e imprime a resposta dele"),
	Command.withExamples([
		{ command: "mimo ask Contas \"quanto gastei com luz em agosto?\"", description: "Pergunta e espera a resposta" },
		{ command: "mimo ask Contas -f fatura.png \"o que é essa cobrança?\"", description: "Anexa uma imagem" },
		{ command: "mimo ask Contas --no-wait \"me avise quando a fatura vencer\"", description: "Envia e não espera" },
	]),
);

const stop = Command.make(
	"stop",
	{ bot: Argument.String("bot").pipe(Argument.withDescription("Nome do bot")) },
	Effect.fn(function* ({ bot }) {
		const api = yield* connect;
		yield* api.bots.stop({ params: { name: bot } }).pipe(Effect.mapError(explain));
		yield* Console.log("Parado.");
	}),
).pipe(Command.withDescription("Para o trabalho em andamento de um bot"));

const mimo = Command.make("mimo").pipe(
	Command.withDescription("Fala com os bots do Mimo, que precisa estar aberto"),
	Command.withSubcommands([bots, ask, stop]),
);

mimo.pipe(
	Command.run({ version: "0.1.0" }),
	Effect.catchTag("Cli.Failed", (error) => Console.error(error.message).pipe(Effect.andThen(Effect.sync(() => {
		process.exitCode = 1;
	})))),
	Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layerSecureRandom, FetchHttpClient.layer)),
	NodeRuntime.runMain,
);
