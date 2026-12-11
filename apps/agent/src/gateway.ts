import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import type * as Scope from "effect/Scope";
import type * as Provider from "./provider.ts";
import * as Startup from "./startup.ts";
import type * as Toolkit from "./toolkit.ts";

export interface Interface {
	readonly register: (chat: string, turn: Toolkit.Turn["Service"], stopped: Deferred.Deferred<void>) => Effect.Effect<Provider.Tools, never, Scope.Scope>;
}

export class Service extends Context.Service<Service, Interface>()("Gateway.Service") {}

const make = Effect.gen(function* () {
	const random = yield* SecureRandom.SecureRandom;
	const scope = yield* Effect.scope;
	const start = Effect.promise(() => import("./mcp.ts")).pipe(Effect.flatMap((mcp) => mcp.start(scope)));
	const needs = yield* Effect.context<Effect.Services<typeof start>>();
	const started = yield* Effect.cached(start.pipe(Effect.provideContext(needs), Effect.orDie));
	const startup = yield* Startup.Service;
	yield* startup.after(started, { stagger: "400 millis" }).pipe(Effect.forkScoped);

	const register = Effect.fn("Gateway.register")(function* (chat: string, turn: Toolkit.Turn["Service"], stopped: Deferred.Deferred<void>) {
		const { registry, url } = yield* started;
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
