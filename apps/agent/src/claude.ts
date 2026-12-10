import { query, type Options, type Query, type SDKMessage, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type * as Model from "@mimo/contracts/model";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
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

const PROVIDER = "claude" satisfies Model.Provider;
const DEFAULT_CONTEXT = 200_000;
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

function resultEvents(content: unknown, names: Map<string, string>): readonly Provider.Event[] {
	return blocks(content).flatMap((part): readonly Provider.Event[] => {
		if (part.type !== "tool_result") {
			return [];
		}
		return [{ kind: "result", id: part.tool_use_id, name: names.get(part.tool_use_id) ?? "tool", output: resultText(part.content), failed: part.is_error === true }];
	});
}

function events(message: SDKMessage, names: Map<string, string>): readonly Provider.Event[] {
	if (message.type === "system" && message.subtype === "init") {
		return [{ kind: "session", id: message.session_id }];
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

function prompt(input: Pick<Provider.Turn, "text" | "pictures">, pictures: readonly { data: string; mimeType: string }[]): AsyncIterable<SDKUserMessage> {
	const message: SDKUserMessage = {
		type: "user",
		parent_tool_use_id: null,
		message: {
			role: "user",
			content: [
				...pictures.flatMap((picture) => Option.toArray(Option.map(decodeMediaType(picture.mimeType), (mediaType) => ({ type: "image" as const, source: { type: "base64" as const, media_type: mediaType, data: picture.data } })))),
				{ type: "text" as const, text: input.text },
			],
		},
	};
	return {
		async *[Symbol.asyncIterator]() {
			yield message;
		},
	};
}

export interface Interface extends Provider.Interface {}

export class Service extends Context.Service<Service, Interface>()("Claude.Service") {}

const API_KEYS: ReadonlySet<string> = new Set(["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]);

function subscriptionEnv(): Record<string, string | undefined> {
	return Object.fromEntries(Object.entries(process.env).filter(([name]) => !API_KEYS.has(name)));
}

const make = Effect.gen(function* () {
	const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
	const fs = yield* FileSystem.FileSystem;
	const home = yield* Home.Service;

	const baseOptions = (model: Model.Selection, instructions: string): Options => ({
		model: model.id,
		...model.effort !== "none" && model.effort !== "minimal" && { effort: model.effort },
		systemPrompt: instructions,
		settingSources: [],
		permissionMode: "bypassPermissions",
		allowDangerouslySkipPermissions: true,
		cwd: home.user(),
		env: { ...subscriptionEnv(), CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" },
	});

	const opened = (make: (controller: AbortController) => Query) => Effect.acquireRelease(
		Effect.sync(() => {
			const controller = new AbortController();
			return { controller, run: make(controller) };
		}),
		({ controller, run }) => Effect.promise(async () => {
			await run.interrupt().catch(() => {});
			run.close();
			controller.abort();
		}),
	);

	const turn = (input: Provider.Turn): Stream.Stream<Provider.Event, Provider.Failed, Scope.Scope> => Stream.unwrap(Effect.gen(function* () {
		const pictures = yield* Effect.forEach(input.pictures, (picture) => fs.readFile(picture.path).pipe(
			Effect.map((bytes) => ({ data: Buffer.from(bytes).toString("base64"), mimeType: picture.mimeType })),
			Effect.mapError((error) => failed(`a imagem não abriu: ${error.message}`)),
		));
		const { run } = yield* opened((controller) => query({
			prompt: prompt(input, pictures),
			options: {
				...baseOptions(input.model, input.instructions),
				abortController: controller,
				tools: NATIVE_TOOLS,
				allowedTools: [...NATIVE_TOOLS, `mcp__${Provider.MIMO_SERVER}__*`],
				mcpServers: { [Provider.MIMO_SERVER]: { type: "http", url: input.tools.url, headers: { Authorization: `Bearer ${input.tools.token}` } } },
				...Option.isSome(input.session) && { resume: input.session.value },
			},
		}));
		const names = new Map<string, string>();
		return Stream.fromAsyncIterable(run, caught).pipe(
			Stream.takeUntil((message) => message.type === "result"),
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
		const { run } = yield* opened((controller) => query({
			prompt: input.prompt,
			options: { ...baseOptions(input.model, input.instructions), abortController: controller, tools: [], maxTurns: 1 },
		}));
		const answer = yield* Ref.make("");
		yield* Stream.fromAsyncIterable(run, caught).pipe(
			Stream.takeUntil((message) => message.type === "result"),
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

	const models = Effect.scoped(Effect.gen(function* () {
		const { run } = yield* opened((controller) => query({
			prompt: {
				[Symbol.asyncIterator]: () => ({
					next: () => new Promise<IteratorResult<SDKUserMessage>>((resolve) => {
						controller.signal.addEventListener("abort", () => resolve({ done: true, value: undefined }), { once: true });
					}),
				}),
			},
			options: { settingSources: [], abortController: controller },
		}));
		const listed = yield* Effect.tryPromise({ try: () => run.supportedModels(), catch: caught });
		const ids = new Set(listed.map((model) => model.value));
		return listed.filter((model) => model.value !== "default" && !(model.resolvedModel && model.resolvedModel !== model.value && ids.has(model.resolvedModel))).map((model): Model.Option => {
			const efforts: readonly Model.Effort[] = model.supportsEffort ? model.supportedEffortLevels ?? ["low", "medium", "high"] : ["none"];
			return {
				provider: PROVIDER,
				id: model.value,
				name: model.displayName,
				contextWindow: model.value.includes("[1m]") ? 1_000_000 : DEFAULT_CONTEXT,
				images: true,
				efforts,
				defaultEffort: efforts.includes("high") ? "high" : efforts[0] ?? "none",
			};
		});
	})).pipe(Effect.withSpan("Claude.models"));

	const account = spawner.string(ChildProcess.make("claude", ["auth", "status", "--json"], { env: subscriptionEnv() })).pipe(
		Effect.map((output): Model.Account => Option.match(decodeAuthStatus(output), {
			onNone: () => ({ provider: PROVIDER, status: "disconnected", account: null, detail: null }),
			onSome: (status) => status.loggedIn
				? { provider: PROVIDER, status: "connected", account: status.email ?? null, detail: status.subscriptionType ?? null }
				: { provider: PROVIDER, status: "disconnected", account: null, detail: null },
		})),
		Effect.catch((error) => Effect.succeed<Model.Account>({ provider: PROVIDER, status: "missing", account: null, detail: error.message })),
		Effect.withSpan("Claude.account"),
	);

	const login = (interaction: Provider.Interaction) => Effect.scoped(Effect.gen(function* () {
		const handle = yield* spawner.spawn(ChildProcess.make("claude", ["auth", "login", "--claudeai"], { cwd: home.user(), env: subscriptionEnv() }));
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
		yield* interaction.emit({ type: "url", url: url.value, instructions: "Abra o link, entre com a sua conta do Claude e cole aqui o código que aparecer." });
		const code = yield* interaction.ask({ kind: "secret", message: "Código do Claude:", options: [] });
		yield* Stream.make(new TextEncoder().encode(`${code.trim()}\n`)).pipe(Stream.run(handle.stdin));
		const exit = yield* handle.exitCode;
		if (exit !== 0) {
			return yield* failed("o login do Claude não terminou");
		}
		const connected = yield* account;
		return Option.fromNullishOr(connected.account);
	})).pipe(Effect.mapError((error) => error._tag === "Provider.Failed" ? error : failed(error.message)));

	return Service.of({ provider: PROVIDER, models, account, turn, complete, login });
});

export const layer = Layer.effect(Service, make);
