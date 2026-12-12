import type { Options, Query, SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type * as Model from "@mimo/contracts/model";
import type * as Usage from "@mimo/contracts/usage";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Home from "./home.ts";
import * as Provider from "./provider.ts";
import * as Startup from "./startup.ts";

const PROVIDER = "claude" satisfies Model.Provider;
const DEFAULT_CONTEXT = 200_000;
const INTERRUPT_WAIT = Duration.seconds(1);
const RETURN_WAIT = Duration.seconds(3);
export const RELEASE_WAIT = Duration.sum(INTERRUPT_WAIT, RETURN_WAIT);
const NATIVE_TOOLS = ["Bash", "Read", "Write", "Edit", "Glob", "Grep", "WebSearch", "WebFetch"];
const SIGN_IN = /https:\/\/\S*(?:claude\.ai|claude\.com|anthropic\.com)\S*/u;

const AuthStatus = Schema.fromJsonString(Schema.Struct({
	loggedIn: Schema.Boolean,
	email: Schema.optionalKey(Schema.NullOr(Schema.String)),
	subscriptionType: Schema.optionalKey(Schema.NullOr(Schema.String)),
}));
const decodeAuthStatus = Schema.decodeUnknownOption(AuthStatus);

function failed(reason: string): Provider.Failed {
	return new Provider.Failed({ provider: PROVIDER, reason });
}

function caught(cause: unknown): Provider.Failed {
	return failed(cause instanceof Error ? cause.message : String(cause));
}

const Block = Schema.Union([
	Schema.Struct({ type: Schema.Literal("text"), text: Schema.String }),
	Schema.Struct({ type: Schema.Literal("tool_use"), id: Schema.String, name: Schema.String, input: Schema.Unknown }),
	Schema.Struct({ type: Schema.Literal("tool_result"), tool_use_id: Schema.String, content: Schema.optionalKey(Schema.Unknown), is_error: Schema.optionalKey(Schema.Boolean) }),
]);
type Block = typeof Block.Type;
const decodeParts = Schema.decodeUnknownOption(Schema.Array(Schema.Unknown));
const decodeBlock = Schema.decodeUnknownOption(Block);
const BlockStart = Schema.Struct({
	type: Schema.Literal("content_block_start"),
	content_block: Schema.Struct({ type: Schema.Literal("tool_use"), id: Schema.String, name: Schema.String }),
});
const decodeBlockStart = Schema.decodeUnknownOption(BlockStart);

function blocks(content: unknown): readonly Block[] {
	return Option.match(decodeParts(content), {
		onNone: () => [],
		onSome: (parts) => parts.flatMap((part) => Option.toArray(decodeBlock(part))),
	});
}

function texts(parts: readonly Block[]): readonly string[] {
	return parts.flatMap((part) => part.type === "text" ? [part.text] : []);
}

function resultText(content: unknown): string {
	if (typeof content === "string") {
		return content;
	}
	return texts(blocks(content)).join("\n");
}

function assistantEvents(message: Extract<SDKMessage, { type: "assistant" }>, names: Map<string, string>): readonly Provider.Event[] {
	const found: Provider.Event[] = [];
	const parts = blocks(message.message.content);
	const text = texts(parts).join("");
	if (text.trim()) {
		found.push({ kind: "draft", text });
	}
	for (const part of parts) {
		if (part.type === "tool_use") {
			const name = Provider.toolName(part.name);
			names.set(part.id, name);
			found.push({ kind: "call", id: part.id, name, input: part.input });
		}
	}
	const usage = message.message.usage;
	const contextTokens = usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + usage.output_tokens;
	if (contextTokens > 0) {
		found.push({ kind: "usage", contextTokens });
	}
	return found;
}

function preparingEvents(message: Extract<SDKMessage, { type: "stream_event" }>): readonly Provider.Event[] {
	if (message.parent_tool_use_id !== null || message.event.type !== "content_block_start") {
		return [];
	}
	return Option.toArray(Option.map(decodeBlockStart(message.event), ({ content_block }): Provider.Event => ({
		kind: "preparing",
		id: content_block.id,
		name: Provider.toolName(content_block.name),
	})));
}

function resultEvents(content: unknown, names: Map<string, string>): readonly Provider.Event[] {
	return blocks(content).flatMap((part): readonly Provider.Event[] => {
		if (part.type !== "tool_result") {
			return [];
		}
		return [{ kind: "result", id: part.tool_use_id, name: names.get(part.tool_use_id) ?? "tool", output: resultText(part.content), failed: part.is_error === true }];
	});
}

function spendEvents(message: Extract<SDKMessage, { type: "result" }>): readonly Provider.Event[] {
	const { usage } = message;
	return [{
		kind: "spend",
		input: usage.input_tokens + usage.cache_creation_input_tokens,
		output: usage.output_tokens,
		cached: usage.cache_read_input_tokens,
	}];
}

type Meter = { readonly utilization: number | null; readonly utilization_precise?: number | null; readonly resets_at: string | null } | null | undefined;

function window(label: string, meter: Meter): readonly Usage.Window[] {
	if (!meter) {
		return [];
	}
	const percent = meter.utilization_precise ?? meter.utilization;
	if (percent === null || percent === undefined) {
		return [];
	}
	return [{ label, percent, resetsAt: meter.resets_at }];
}

function events(message: SDKMessage, names: Map<string, string>): readonly Provider.Event[] {
	if (message.type === "result") {
		return spendEvents(message);
	}
	if (message.type === "system" && message.subtype === "init") {
		return [{ kind: "session", id: message.session_id }];
	}
	if (message.type === "stream_event") {
		return preparingEvents(message);
	}
	if (message.type === "assistant" && message.parent_tool_use_id === null) {
		return assistantEvents(message, names);
	}
	if (message.type === "user" && message.parent_tool_use_id === null && typeof message.message.content !== "string") {
		return resultEvents(message.message.content, names);
	}
	return [];
}

const decodeMediaType = Schema.decodeUnknownOption(Schema.Literals(["image/png", "image/jpeg", "image/gif", "image/webp"]));

function userMessage(text: string, pictures: readonly { data: string; mimeType: string }[]): SDKUserMessage {
	return {
		type: "user",
		parent_tool_use_id: null,
		message: {
			role: "user",
			content: [
				...pictures.flatMap((picture) => Option.toArray(Option.map(decodeMediaType(picture.mimeType), (mediaType) => ({ type: "image" as const, source: { type: "base64" as const, media_type: mediaType, data: picture.data } })))),
				{ type: "text" as const, text },
			],
		},
	};
}

const holdOpen = Effect.fnUntraced(function* (message?: SDKUserMessage) {
	const ended = yield* Effect.acquireRelease(
		Effect.sync(() => Promise.withResolvers<void>()),
		(ended) => Effect.sync(ended.resolve),
	);
	return {
		async *[Symbol.asyncIterator]() {
			if (message) {
				yield message;
			}
			await ended.promise;
		},
	} satisfies AsyncIterable<SDKUserMessage>;
});

function messages(run: Query) {
	const readOnly: AsyncIterable<SDKMessage> = { [Symbol.asyncIterator]: () => ({ next: () => run.next() }) };
	return Stream.fromAsyncIterable(readOnly, caught).pipe(Stream.takeUntil((message) => message.type === "result"));
}

function releaseStep(name: "interrupt" | "return", wait: Duration.Duration, work: () => Promise<unknown>) {
	return Effect.tryPromise({ try: work, catch: caught }).pipe(
		Effect.timeoutOrElse({
			duration: wait,
			orElse: () => Effect.logWarning("claude.release_timeout").pipe(Effect.annotateLogs({ step: name, waitMs: Duration.toMillis(wait) })),
		}),
		Effect.catchTag("Provider.Failed", (error) => Effect.logDebug("claude.release_rejected").pipe(Effect.annotateLogs({ step: name, reason: error.reason }))),
		Effect.asVoid,
	);
}

function close(run: Query) {
	return Effect.sync(() => run.close());
}

const releaseTurn = Effect.fnUntraced(function* (run: Query, exit: Exit.Exit<unknown, unknown>) {
	if (Exit.isFailure(exit)) {
		yield* releaseStep("interrupt", INTERRUPT_WAIT, () => run.interrupt());
	}
	yield* releaseStep("return", RETURN_WAIT, () => run.return());
});

export interface Interface extends Provider.Interface {}

export class Service extends Context.Service<Service, Interface>()("Claude.Service") {}

const API_KEYS: ReadonlySet<string> = new Set(["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]);

function subscriptionEnv(place: Provider.Place): Record<string, string | undefined> {
	const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !API_KEYS.has(name)));
	return Option.match(place.dir, {
		onNone: () => inherited,
		onSome: (dir) => ({ ...inherited, CLAUDE_CONFIG_DIR: dir }),
	});
}

const make = Effect.gen(function* () {
	const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
	const fs = yield* FileSystem.FileSystem;
	const home = yield* Home.Service;
	const sdk = yield* Effect.cached(Effect.promise(() => import("@anthropic-ai/claude-agent-sdk")));
	const startup = yield* Startup.Service;
	yield* startup.after(sdk, { stagger: "200 millis" }).pipe(Effect.forkScoped);

	const baseOptions = (place: Provider.Place, model: Model.Selection, instructions: string): Options => ({
		model: model.id,
		...model.effort !== "none" && model.effort !== "minimal" && { effort: model.effort },
		systemPrompt: instructions,
		settingSources: [],
		permissionMode: "bypassPermissions",
		allowDangerouslySkipPermissions: true,
		cwd: home.user(),
		env: { ...subscriptionEnv(place), CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" },
	});

	const opened = Effect.fnUntraced(function* (options: Options, prompt: string | AsyncIterable<SDKUserMessage>, release: typeof releaseTurn = close) {
		const { query } = yield* sdk;
		return yield* Effect.acquireRelease(Effect.sync(() => query({ prompt, options })), release);
	});

	const turn = (input: Provider.Turn): Stream.Stream<Provider.Event, Provider.Failed, Scope.Scope> => Stream.unwrap(Effect.gen(function* () {
		const pictures = yield* Effect.forEach(input.pictures, (picture) => fs.readFile(picture.path).pipe(
			Effect.map((bytes) => ({ data: Buffer.from(bytes).toString("base64"), mimeType: picture.mimeType })),
			Effect.mapError((error) => failed(`a imagem não abriu: ${error.message}`)),
		));
		const prompt = yield* holdOpen(userMessage(input.text, pictures));
		const run = yield* opened({
			...baseOptions(input.place, input.model, input.instructions),
			tools: NATIVE_TOOLS,
			includePartialMessages: true,
			allowedTools: [...NATIVE_TOOLS, `mcp__${Provider.MIMO_SERVER}__*`],
			mcpServers: { [Provider.MIMO_SERVER]: { type: "http", url: input.tools.url, headers: { Authorization: `Bearer ${input.tools.token}` }, timeout: Provider.TOOL_WAIT_SECONDS * 1000 } },
			...Option.isSome(input.session) && { resume: input.session.value },
		}, prompt, releaseTurn);
		const names = new Map<string, string>();
		return messages(run).pipe(
			Stream.mapEffect((message): Effect.Effect<readonly Provider.Event[], Provider.Failed> => {
				if (message.type === "result" && message.subtype !== "success") {
					return Effect.fail(failed(message.errors.join("; ") || message.subtype));
				}
				if (message.type === "result" && message.is_error) {
					return Effect.fail(failed(message.result || "o turno falhou"));
				}
				return Effect.succeed(events(message, names));
			}),
			Stream.flatMap((batch) => Stream.fromIterable(batch)),
		);
	}));

	const complete = (input: Provider.Completion) => Effect.scoped(Effect.gen(function* () {
		const run = yield* opened({ ...baseOptions(input.place, input.model, input.instructions), tools: [], maxTurns: 1 }, input.prompt);
		const answer = yield* Ref.make("");
		yield* messages(run).pipe(
			Stream.runForEach((message) => {
				if (message.type === "result" && message.subtype === "success") {
					return Ref.set(answer, message.result);
				}
				if (message.type === "result") {
					return Effect.fail(failed(message.errors.join("; ") || message.subtype));
				}
				return Effect.void;
			}),
		);
		return (yield* Ref.get(answer)).trim();
	})).pipe(Effect.withSpan("Claude.complete"));

	const probe = Effect.fnUntraced(function* (place: Provider.Place) {
		return yield* opened({ settingSources: [], env: subscriptionEnv(place) }, yield* holdOpen());
	});

	const limits = (place: Provider.Place) => Effect.scoped(Effect.gen(function* () {
		const run = yield* probe(place);
		const usage = yield* Effect.tryPromise({ try: () => run.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }), catch: caught });
		const meters = usage.rate_limits;
		if (!usage.rate_limits_available || !meters) {
			return yield* failed("esta conta não tem limites de plano para mostrar");
		}
		return [
			...window("Sessão de 5 horas", meters.five_hour),
			...window("Semana", meters.seven_day),
			...window("Semana no Opus", meters.seven_day_opus),
			...window("Semana no Sonnet", meters.seven_day_sonnet),
			...(meters.model_scoped ?? []).flatMap((scoped) => window(`Semana no ${scoped.display_name}`, scoped)),
		];
	})).pipe(Effect.withSpan("Claude.limits"));

	const models = (place: Provider.Place) => Effect.scoped(Effect.gen(function* () {
		const run = yield* probe(place);
		const listed = yield* Effect.tryPromise({ try: () => run.supportedModels(), catch: caught });
		const ids = new Set(listed.map((model) => model.value));
		return listed.filter((model) => model.value !== "default" && !(model.resolvedModel && model.resolvedModel !== model.value && ids.has(model.resolvedModel))).map((model): Model.Option => {
			const efforts: readonly Model.Effort[] = model.supportsEffort ? model.supportedEffortLevels ?? ["low", "medium", "high"] : ["none"];
			return {
				provider: PROVIDER,
				account: place.id,
				id: model.value,
				name: model.displayName,
				contextWindow: model.value.includes("[1m]") ? 1_000_000 : DEFAULT_CONTEXT,
				images: true,
				efforts,
				defaultEffort: efforts.includes("high") ? "high" : efforts[0] ?? "none",
			};
		});
	})).pipe(Effect.withSpan("Claude.models"));

	const account = (place: Provider.Place) => spawner.string(ChildProcess.make("claude", ["auth", "status", "--json"], { env: subscriptionEnv(place) })).pipe(
		Effect.map((output): Pick<Model.Account, "status" | "email" | "detail"> => Option.match(decodeAuthStatus(output), {
			onNone: () => ({ status: "disconnected", email: null, detail: null }),
			onSome: (status) => status.loggedIn
				? { status: "connected", email: status.email ?? null, detail: status.subscriptionType ?? null }
				: { status: "disconnected", email: null, detail: null },
		})),
		Effect.catch((error) => Effect.succeed<Pick<Model.Account, "status" | "email" | "detail">>({ status: "missing", email: null, detail: error.message })),
		Effect.withSpan("Claude.account"),
	);

	const logout = (place: Provider.Place) => spawner.string(ChildProcess.make("claude", ["auth", "logout"], { env: subscriptionEnv(place) })).pipe(
		Effect.asVoid,
		Effect.mapError((error) => failed(error.message)),
		Effect.withSpan("Claude.logout"),
	);

	const login = (place: Provider.Place, interaction: Provider.Interaction) => Effect.scoped(Effect.gen(function* () {
		const handle = yield* spawner.spawn(ChildProcess.make("claude", ["auth", "login", "--claudeai"], { cwd: home.user(), env: subscriptionEnv(place) }));
		const url = yield* handle.all.pipe(
			Stream.decodeText(),
			Stream.splitLines,
			Stream.map((line) => SIGN_IN.exec(line)?.[0] ?? ""),
			Stream.filter((link) => link.length > 0),
			Stream.runHead,
		);
		if (Option.isNone(url)) {
			return yield* failed("o claude não mostrou o link de login");
		}
		yield* interaction.emit({ type: "url", url: url.value, instructions: "Abra o link e entre com a sua conta do Claude. Ao terminar no navegador o login conclui sozinho; só cole o código aqui se ele aparecer e o login não concluir." });
		const pasted = interaction.ask({ kind: "secret", message: "Código do Claude (só se o navegador não concluir sozinho):", options: [] }).pipe(
			Effect.flatMap((code) => Stream.make(new TextEncoder().encode(`${code.trim()}\n`)).pipe(Stream.run(handle.stdin), Effect.ignore)),
			Effect.andThen(handle.exitCode),
		);
		const exit = yield* Effect.race(handle.exitCode, pasted);
		if (exit !== 0) {
			return yield* failed("o login do Claude não terminou");
		}
		const connected = yield* account(place);
		if (connected.status !== "connected") {
			return yield* failed("o login do Claude não terminou");
		}
		return Option.fromNullishOr(connected.email);
	})).pipe(Effect.mapError((error) => error._tag === "Provider.Failed" ? error : failed(error.message)));

	const reconnect = () => Effect.void;

	return Service.of({ provider: PROVIDER, models, account, limits, turn, complete, login, logout, reconnect });
});

export const layer = Layer.effect(Service, make);
