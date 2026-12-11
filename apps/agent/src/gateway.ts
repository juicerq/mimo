import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import type * as Scope from "effect/Scope";
import type * as Mcp from "./mcp.ts";
import type * as Provider from "./provider.ts";
import * as Startup from "./startup.ts";
import type * as Toolkit from "./toolkit.ts";

export const PATH = "/mcp";

interface Entry {
	readonly turn: Toolkit.Turn["Service"];
	readonly stopped: Deferred.Deferred<void>;
}

export interface Registry {
	readonly tokens: ReadonlyMap<string, string>;
	readonly active: ReadonlyMap<string, Entry>;
}

export class Tokens extends Context.Service<Tokens, Ref.Ref<Registry>>()("Gateway.Tokens") {}

export interface Interface {
	readonly register: (chat: string, turn: Toolkit.Turn["Service"], stopped: Deferred.Deferred<void>) => Effect.Effect<Provider.Tools, never, Scope.Scope>;
}

export class Service extends Context.Service<Service, Interface>()("Gateway.Service") {}

const make = Effect.gen(function* () {
	const random = yield* SecureRandom.SecureRandom;
	const scope = yield* Effect.scope;
	const needs = yield* Effect.context<Layer.Services<typeof Mcp.serving>>();
	const started = yield* Effect.cached(Effect.promise(() => import("./mcp.ts")).pipe(
		Effect.flatMap(({ serving }) => Layer.buildWithScope(serving, scope)),
		Effect.provideContext(needs),
		Effect.orDie,
	));
	const startup = yield* Startup.Service;
	yield* startup.after(started, { stagger: "400 millis" }).pipe(Effect.forkScoped);

	const register = Effect.fn("Gateway.register")(function* (chat: string, turn: Toolkit.Turn["Service"], stopped: Deferred.Deferred<void>) {
		const running = yield* started;
		const registry = Context.get(running, Tokens);
		const url = yield* HttpServer.addressFormattedWith((address) => Effect.succeed(`${address}${PATH}`)).pipe(Effect.provideContext(running));
		const fresh = Hex.encode(yield* random.randomBytes(32));
		const token = yield* Effect.acquireRelease(
			Ref.modify(registry, (current) => {
				const token = current.tokens.get(chat) ?? fresh;
				return [token, { tokens: new Map(current.tokens).set(chat, token), active: new Map(current.active).set(token, { turn, stopped }) }];
			}),
			(token) => Ref.update(registry, (current) => {
				const active = new Map(current.active);
				active.delete(token);
				return { ...current, active };
			}),
		);
		return { url, token };
	});

	return Service.of({ register });
});

export const layer = Layer.effect(Service, make);
