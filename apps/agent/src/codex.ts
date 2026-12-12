import type * as CodexClient from "@mimo/codex-app-server/client";
import * as CodexErrors from "@mimo/codex-app-server/errors";
import type * as CodexRpc from "@mimo/codex-app-server/rpc";
import type * as Model from "@mimo/contracts/model";
import type * as Usage from "@mimo/contracts/usage";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as RcMap from "effect/RcMap";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Home from "./home.ts";
import * as Provider from "./provider.ts";

const PROVIDER = "codex" satisfies Model.Provider;
const DEFAULT_CONTEXT = 272_000;
const PREVIEW_INTERVAL_MS = 65;
const IDLE = "10 minutes";
const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const satisfies readonly Model.Effort[];

type Notice =
	| { readonly method: "item/agentMessage/delta"; readonly params: CodexRpc.ServerNotificationParamsByMethod["item/agentMessage/delta"] }
	| { readonly method: "item/started"; readonly params: CodexRpc.ServerNotificationParamsByMethod["item/started"] }
	| { readonly method: "item/completed"; readonly params: CodexRpc.ServerNotificationParamsByMethod["item/completed"] }
	| { readonly method: "turn/completed"; readonly params: CodexRpc.ServerNotificationParamsByMethod["turn/completed"] }
	| { readonly method: "thread/tokenUsage/updated"; readonly params: CodexRpc.ServerNotificationParamsByMethod["thread/tokenUsage/updated"] }
	| { readonly method: "error"; readonly params: CodexRpc.ServerNotificationParamsByMethod["error"] };

interface Server {
	readonly client: CodexClient.CodexAppServerClient["Service"];
	readonly notices: PubSub.PubSub<Notice>;
}

type Run = Omit<Provider.Turn, "tools"> & { readonly tools: Option.Option<Provider.Tools> };

type Item = CodexRpc.ServerNotificationParamsByMethod["item/completed"]["item"];

const NO_PARAMS: undefined = undefined;

const CONFIG = [
	"[features]",
	"apps = false",
	"browser_use = false",
	"computer_use = false",
	"in_app_browser = false",
	"memories = false",
	"plugins = false",
	"goals = false",
	"hooks = false",
	"multi_agent = false",
	"multi_agent_v2 = false",
	"image_generation = false",
	"",
].join("\n");

const UserAuth = Schema.fromJsonString(Schema.Struct({
	tokens: Schema.Struct({ access_token: Schema.NonEmptyString, account_id: Schema.NonEmptyString }),
}));
const decodeUserAuth = Schema.decodeUnknownOption(UserAuth);

const CachedModels = Schema.fromJsonString(Schema.Struct({
	models: Schema.Array(Schema.Struct({ slug: Schema.String, context_window: Schema.optionalKey(Schema.Number) })),
}));
const decodeCache = Schema.decodeUnknownOption(CachedModels);

function failed(reason: string): Provider.Failed {
	return new Provider.Failed({ provider: PROVIDER, reason });
}

function described(error: CodexErrors.CodexAppServerError): Provider.Failed {
	return failed(error.message);
}

function effortOf(value: string): Option.Option<Model.Effort> {
	return Option.fromNullishOr(EFFORTS.find((effort) => effort === value));
}

function text(content: readonly unknown[]): string {
	return content.flatMap((part) => {
		if (typeof part === "object" && part !== null && "text" in part && typeof part.text === "string") {
			return [part.text];
		}
		return [];
	}).join("\n");
}

function call(item: Item): Option.Option<Provider.Event> {
	switch (item.type) {
		case "mcpToolCall":
			return Option.some({ kind: "call", id: item.id, name: item.tool, input: item.arguments });
		case "commandExecution":
			return Option.some({ kind: "call", id: item.id, name: "bash", input: { command: item.command } });
		case "fileChange":
			return Option.some({ kind: "call", id: item.id, name: "edit", input: { files: item.changes.map((change) => change.path) } });
		case "webSearch":
			return Option.some({ kind: "call", id: item.id, name: "web_search", input: { query: item.query } });
		default:
			return Option.none();
	}
}

function message(item: Extract<Item, { type: "agentMessage" }>): readonly Provider.Event[] {
	if (item.phase === "commentary" || item.phase === "partial_answer" || !item.text.trim()) {
		return [];
	}
	return [{ kind: "draft", text: item.text }];
}

function completed(item: Item): readonly Provider.Event[] {
	switch (item.type) {
		case "agentMessage":
			return message(item);
		case "mcpToolCall": {
			const failure = item.error ? item.error.message : null;
			const output = failure ?? text(item.result?.content ?? []);
			return [{ kind: "result", id: item.id, name: item.tool, output, failed: failure !== null || item.status === "failed" }];
		}
		case "commandExecution":
			return [{ kind: "result", id: item.id, name: "bash", output: item.aggregatedOutput ?? "", failed: (item.exitCode ?? 0) !== 0 }];
		case "fileChange":
			return [{ kind: "result", id: item.id, name: "edit", output: item.status, failed: item.status !== "completed" }];
		case "webSearch":
			return [{ kind: "result", id: item.id, name: "web_search", output: JSON.stringify(item.results ?? []), failed: false }];
		default:
			return [];
	}
}

function belongsTo(notice: Notice, threadId: string, turnId: string): boolean {
	if (notice.params.threadId !== threadId) {
		return false;
	}
	if (notice.method === "turn/completed") {
		return notice.params.turn.id === turnId;
	}
	return !("turnId" in notice.params) || !notice.params.turnId || notice.params.turnId === turnId;
}

export interface Interface extends Provider.Interface {}

export class Service extends Context.Service<Service, Interface>()("Codex.Service") {}

const make = Effect.gen(function* () {
	const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
	const fs = yield* FileSystem.FileSystem;
	const home = yield* Home.Service;
	const path = yield* Path.Path;

	const ownHome = (place: Pick<Provider.Place, "dir">) => Option.getOrElse(place.dir, () => home.data("codex"));


	const open = Effect.fnUntraced(function* (codexHome: Option.Option<string>) {
		const env = Option.match(codexHome, { onNone: () => ({}), onSome: (dir) => ({ CODEX_HOME: dir }) });
		const handle = yield* spawner.spawn(ChildProcess.make("codex", ["app-server"], { cwd: home.data(), env, extendEnv: true, forceKillAfter: "3 seconds" }));
		const { layerChildProcess, CodexAppServerClient } = yield* Effect.promise(() => import("@mimo/codex-app-server/client"));
		const context = yield* Layer.build(layerChildProcess(handle));
		return Context.get(context, CodexAppServerClient);
	});

	const initialize = (client: CodexClient.CodexAppServerClient["Service"]) =>
		client.request("initialize", { clientInfo: { name: "mimo", title: "mimo", version: "0.1.0" }, capabilities: { experimentalApi: true } });

	const userTokens = Effect.gen(function* () {
		const raw = yield* fs.readFileString(home.user(".codex", "auth.json")).pipe(Effect.option);
		return Option.map(Option.flatMap(raw, decodeUserAuth), (auth) => ({ accessToken: auth.tokens.access_token, chatgptAccountId: auth.tokens.account_id }));
	});

	const refreshed = Effect.scoped(Effect.gen(function* () {
		const client = yield* open(Option.none());
		yield* initialize(client);
		yield* client.request("account/read", { refreshToken: true });
		const tokens = yield* userTokens;
		if (Option.isNone(tokens)) {
			return yield* failed("o Codex não está conectado. Entre em Configurações, Contas.");
		}
		return tokens.value;
	})).pipe(Effect.mapError((error) => error._tag === "Provider.Failed" ? error : failed(error.message)));

	const invalidate = yield* Ref.make<(key: string) => Effect.Effect<void>>(() => Effect.void);
	const counter = yield* Ref.make(0);
	const generations = yield* Ref.make(new Map<string, number>());

	const start = (codexHome: string) => Effect.gen(function* () {
		const injected = codexHome === home.data("codex");
		yield* fs.makeDirectory(codexHome, { recursive: true });
		yield* fs.writeFileString(path.join(codexHome, "config.toml"), CONFIG);
		const client = yield* open(Option.some(codexHome));
		const started = yield* Ref.updateAndGet(counter, (current) => current + 1);
		yield* Ref.update(generations, (map) => new Map(map).set(codexHome, started));
		const notices = yield* PubSub.unbounded<Notice>();
		const publish = (notice: Notice) => PubSub.publish(notices, notice).pipe(Effect.asVoid);
		yield* client.handleServerNotification("item/agentMessage/delta", (params) => publish({ method: "item/agentMessage/delta", params }));
		yield* client.handleServerNotification("item/started", (params) => publish({ method: "item/started", params }));
		yield* client.handleServerNotification("item/completed", (params) => publish({ method: "item/completed", params }));
		yield* client.handleServerNotification("turn/completed", (params) => publish({ method: "turn/completed", params }));
		yield* client.handleServerNotification("thread/tokenUsage/updated", (params) => publish({ method: "thread/tokenUsage/updated", params }));
		yield* client.handleServerNotification("error", (params) => publish({ method: "error", params }));
		if (injected) {
			yield* client.handleServerRequest("account/chatgptAuthTokens/refresh", () => refreshed.pipe(
				Effect.mapError((error) => CodexErrors.CodexAppServerRequestError.internalError(error.reason)),
			));
		}
		yield* initialize(client);
		if (injected) {
			const tokens = yield* userTokens;
			if (Option.isSome(tokens)) {
				yield* client.request("account/login/start", { type: "chatgptAuthTokens", ...tokens.value });
			}
		}
		yield* client.awaitTermination.pipe(
			Effect.ignore,
			Effect.andThen(Effect.gen(function* () {
				if ((yield* Ref.get(generations)).get(codexHome) === started) {
					yield* Ref.get(invalidate).pipe(Effect.flatMap((run) => run(codexHome)), Effect.forkDetach);
				}
			})),
			Effect.forkScoped,
		);
		return { client, notices } satisfies Server;
	}).pipe(Effect.mapError((error) => failed(`o codex app-server não abriu: ${error.message}`)));

	const servers = yield* RcMap.make({ lookup: start, idleTimeToLive: IDLE });
	yield* Ref.set(invalidate, (key) => RcMap.invalidate(servers, key));

	const server = (place: Provider.Place) => RcMap.get(servers, ownHome(place));

	const contextWindows = (place: Provider.Place) => Effect.gen(function* () {
		const raw = yield* fs.readFileString(path.join(ownHome(place), "models_cache.json")).pipe(Effect.option);
		const windows = new Map<string, number>();
		Option.map(Option.flatMap(raw, decodeCache), (cache) => {
			for (const model of cache.models) {
				if (model.context_window) {
					windows.set(model.slug, model.context_window);
				}
			}
		});
		return windows;
	});

	const models = (place: Provider.Place) => Effect.scoped(Effect.gen(function* () {
		const { client } = yield* server(place);
		const listed = yield* client.request("model/list", {}).pipe(Effect.mapError(described));
		const windows = yield* contextWindows(place);
		return listed.data.filter((model) => !model.hidden).map((model): Model.Option => {
			const efforts = [...new Set(model.supportedReasoningEfforts.flatMap((option) => Option.toArray(effortOf(option.reasoningEffort))))];
			const fallback = efforts[0] ?? "medium";
			return {
				provider: PROVIDER,
				account: place.id,
				id: model.model,
				name: model.displayName,
				contextWindow: windows.get(model.model) ?? DEFAULT_CONTEXT,
				images: (model.inputModalities ?? ["text", "image"]).includes("image"),
				efforts: efforts.length > 0 ? efforts : [fallback],
				defaultEffort: Option.getOrElse(effortOf(model.defaultReasoningEffort), () => fallback),
			};
		});
	})).pipe(Effect.withSpan("Codex.models"));

	type Standing = Pick<Model.Account, "status" | "email" | "detail">;

	const windowLabel = (minutes: number | null | undefined, fallback: string): string => {
		if (minutes === 300) {
			return "Sessão de 5 horas";
		}
		if (minutes === 10_080) {
			return "Semana";
		}
		return fallback;
	};

	const limits = (place: Provider.Place) => Effect.scoped(Effect.gen(function* () {
		const { client } = yield* server(place);
		const response = yield* client.request("account/rateLimits/read", null).pipe(Effect.mapError(described));
		const snapshot = response.rateLimitsByLimitId?.["codex"] ?? response.rateLimits;
		const windows: readonly Usage.Window[] = [
			...Option.toArray(Option.fromNullishOr(snapshot.primary)).map((found): Usage.Window => ({
				label: windowLabel(found.windowDurationMins, "Janela principal"),
				percent: found.usedPercent,
				resetsAt: found.resetsAt ? new Date(found.resetsAt * 1000).toISOString() : null,
			})),
			...Option.toArray(Option.fromNullishOr(snapshot.secondary)).map((found): Usage.Window => ({
				label: windowLabel(found.windowDurationMins, "Janela longa"),
				percent: found.usedPercent,
				resetsAt: found.resetsAt ? new Date(found.resetsAt * 1000).toISOString() : null,
			})),
		];
		return windows;
	})).pipe(Effect.withSpan("Codex.limits"));

	const account = (place: Provider.Place) => Effect.scoped(Effect.gen(function* () {
		const { client } = yield* server(place);
		const response = yield* client.request("account/read", {}).pipe(Effect.mapError(described));
		const found = response.account;
		if (!found) {
			return { status: "disconnected", email: null, detail: null } satisfies Standing;
		}
		const email = found.type === "chatgpt" ? found.email : null;
		return { status: "connected", email, detail: found.type === "chatgpt" ? found.planType : found.type } satisfies Standing;
	})).pipe(
		Effect.catchTag("Provider.Failed", (error) => Effect.succeed({ status: "missing", email: null, detail: error.reason } satisfies Standing)),
		Effect.withSpan("Codex.account"),
	);

	const threadConfig = (input: Run) => Option.match(input.tools, {
		onSome: (tools) => ({
			model: input.model.id,
			cwd: input.cwd,
			approvalPolicy: "never" as const,
			sandbox: "danger-full-access" as const,
			baseInstructions: input.instructions,
			config: {
				project_doc_max_bytes: 0,
				mcp_servers: {
					[Provider.MIMO_SERVER]: { url: tools.url, http_headers: { Authorization: `Bearer ${tools.token}` }, tool_timeout_sec: Provider.TOOL_WAIT_SECONDS },
				},
			},
		}),
		onNone: () => ({
			model: input.model.id,
			cwd: input.cwd,
			approvalPolicy: "never" as const,
			sandbox: "read-only" as const,
			baseInstructions: input.instructions,
			config: { project_doc_max_bytes: 0, web_search: "disabled", features: { shell_tool: false, view_image: false } },
		}),
	});

	const execute = (input: Run): Stream.Stream<Provider.Event, Provider.Failed, Scope.Scope> => Stream.unwrap(Effect.gen(function* () {
		const { client, notices } = yield* server(input.place);
		const subscription = yield* PubSub.subscribe(notices);
		const config = threadConfig(input);
		const threadId = yield* Option.match(input.session, {
			onSome: (session) => client.request("thread/resume", { threadId: session, excludeTurns: true, ...config }),
			onNone: () => client.request("thread/start", config),
		}).pipe(Effect.map((response) => response.thread.id), Effect.mapError(described));
		const started = yield* client.request("turn/start", {
			threadId,
			model: input.model.id,
			effort: input.model.effort,
			input: [
				{ type: "text", text: input.text },
				...input.pictures.map((picture) => ({ type: "localImage" as const, path: picture.path })),
			],
		}).pipe(Effect.mapError(described));
		const turnId = started.turn.id;
		const finished = yield* Deferred.make<void>();
		yield* Effect.addFinalizer(() => Deferred.isDone(finished).pipe(
			Effect.flatMap((done) => done ? Effect.void : client.request("turn/interrupt", { threadId, turnId }).pipe(Effect.ignore)),
		));
		let answer: { id: string; text: string; shownAt: number } | undefined;
		const preview = Effect.fnUntraced(function* (delta: CodexRpc.ServerNotificationParamsByMethod["item/agentMessage/delta"]): Effect.fn.Return<readonly Provider.Event[]> {
			if (Option.isNone(input.tools) || !answer || delta.itemId !== answer.id) {
				return [];
			}
			answer.text += delta.delta;
			const now = yield* Clock.currentTimeMillis;
			if (now - answer.shownAt < PREVIEW_INTERVAL_MS || !/[^*#`_\s]/u.test(answer.text)) {
				return [];
			}
			answer.shownAt = now;
			return [{ kind: "preview", text: answer.text }];
		});
		const events = Stream.fromSubscription(subscription).pipe(
			Stream.filter((notice) => belongsTo(notice, threadId, turnId)),
			Stream.takeUntil((notice) => notice.method === "turn/completed"),
			Stream.mapEffect((notice): Effect.Effect<readonly Provider.Event[], Provider.Failed> => Effect.gen(function* () {
				switch (notice.method) {
					case "item/started": {
						const item = notice.params.item;
						if (item.type === "agentMessage" && item.phase === "final_answer") {
							answer = { id: item.id, text: item.text, shownAt: 0 };
						}
						return Option.toArray(call(item));
					}
					case "item/agentMessage/delta":
						return yield* preview(notice.params);
					case "item/completed":
						if (notice.params.item.id === answer?.id) {
							answer = undefined;
						}
						return completed(notice.params.item);
					case "thread/tokenUsage/updated": {
						const usage = notice.params.tokenUsage;
						return [
							{ kind: "usage", contextTokens: usage.last.inputTokens + usage.last.outputTokens },
							{ kind: "spend", input: Math.max(0, usage.last.inputTokens - usage.last.cachedInputTokens), output: usage.last.outputTokens, cached: usage.last.cachedInputTokens },
						] satisfies readonly Provider.Event[];
					}
					case "error":
						if (notice.params.willRetry) {
							return [];
						}
						return yield* failed(notice.params.error.message);
					case "turn/completed":
						yield* Deferred.done(finished, Exit.void);
						if (notice.params.turn.status === "failed") {
							return yield* failed(notice.params.turn.error?.message ?? "o turno falhou");
						}
						return [];
				}
			})),
			Stream.flatMap((batch) => Stream.fromIterable(batch)),
			Stream.interruptWhen(client.awaitTermination.pipe(
				Effect.mapError(described),
			)),
		);
		const session: Provider.Event = { kind: "session", id: threadId };
		return Stream.concat(Stream.succeed(session), events);
	}));

	const turn = (input: Provider.Turn) => execute({ ...input, tools: Option.some(input.tools) });

	const complete = (input: Provider.Completion) => Effect.scoped(Effect.gen(function* () {
		const drafts = yield* execute({
			place: input.place,
			model: input.model,
			instructions: input.instructions,
			session: Option.none(),
			text: input.prompt,
			pictures: [],
			tools: Option.none(),
			cwd: home.data(),
		}).pipe(
			Stream.filter((event) => event.kind === "draft"),
			Stream.map((event) => event.kind === "draft" ? event.text : ""),
			Stream.runCollect,
		);
		return drafts.join("\n").trim();
	})).pipe(Effect.withSpan("Codex.complete"));

	const login = (place: Provider.Place, interaction: Provider.Interaction) => Effect.scoped(Effect.gen(function* () {
		const client = yield* open(place.dir).pipe(Effect.mapError((error) => failed(error.message)));
		const notices = yield* PubSub.unbounded<CodexRpc.ServerNotificationParamsByMethod["account/login/completed"]>();
		yield* client.handleServerNotification("account/login/completed", (params) => PubSub.publish(notices, params).pipe(Effect.asVoid));
		const subscription = yield* PubSub.subscribe(notices);
		yield* initialize(client).pipe(Effect.mapError(described));
		const response = yield* client.request("account/login/start", { type: "chatgpt" }).pipe(Effect.mapError(described));
		if (response.type !== "chatgpt") {
			return Option.none<string>();
		}
		yield* interaction.emit({ type: "url", url: response.authUrl, instructions: "Abra o link e entre com a sua conta do ChatGPT. O login volta sozinho para o mimo." });
		const done = yield* Stream.fromSubscription(subscription).pipe(Stream.runHead);
		if (Option.isNone(done) || !done.value.success) {
			return yield* failed(Option.match(done, { onNone: () => "o login não terminou", onSome: (value) => value.error ?? "o login não terminou" }));
		}
		yield* RcMap.invalidate(servers, ownHome(place));
		const connected = yield* account(place);
		return Option.fromNullishOr(connected.email);
	}));

	const logout = (place: Provider.Place) => Effect.scoped(Effect.gen(function* () {
		const client = yield* open(place.dir).pipe(Effect.mapError((error) => failed(error.message)));
		yield* initialize(client).pipe(Effect.mapError(described));
		yield* client.request("account/logout", NO_PARAMS).pipe(Effect.mapError(described));
		yield* RcMap.invalidate(servers, ownHome(place));
	})).pipe(Effect.withSpan("Codex.logout"));

	const reconnect = Effect.fn("Codex.reconnect")(function* (place: Provider.Place) {
		if (ownHome(place) === home.data("codex")) {
			yield* refreshed;
		}
		yield* RcMap.invalidate(servers, ownHome(place));
	});

	return Service.of({ provider: PROVIDER, models, account, limits, turn, complete, login, logout, reconnect });
});

export const layer = Layer.effect(Service, make);
