import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as McpProtocol from "effect/ai/McpProtocol";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import type * as Scope from "effect/Scope";
import { createServer } from "node:http";
import type * as Provider from "./provider.ts";
import * as Toolkit from "./toolkit.ts";

const PATH = "/mcp";

interface Entry {
	readonly turn: Toolkit.Turn["Service"];
	readonly stopped: Deferred.Deferred<void>;
}

class Tokens extends Context.Service<Tokens, Ref.Ref<ReadonlyMap<string, Entry>>>()("Gateway.Tokens") {}

const tokens = Layer.effect(Tokens, Ref.make<ReadonlyMap<string, Entry>>(new Map()));

const bearer = (header: string | undefined) => Option.flatMap(Option.fromNullishOr(header), (value) => {
	const [scheme, token] = value.split(" ");
	if (scheme?.toLowerCase() !== "bearer" || !token) {
		return Option.none();
	}
	return Option.some(token);
});

const Auth = McpServer.middleware<{ provides: Toolkit.Turn }>()(Effect.gen(function* () {
	const registry = yield* Tokens;
	return (effect, { headers }) => Effect.gen(function* () {
		const entries = yield* Ref.get(registry);
		const entry = Option.flatMap(bearer(headers["authorization"]), (token) => Option.fromNullishOr(entries.get(token)));
		if (Option.isNone(entry)) {
			return yield* new McpSchema.InvalidRequest({ message: "Este turno já terminou." });
		}
		return yield* effect.pipe(
			Effect.provideService(Toolkit.Turn, entry.value.turn),
			Effect.raceFirst(Deferred.await(entry.value.stopped).pipe(
				Effect.andThen(Effect.fail(new McpSchema.InternalError({ message: "O turno foi interrompido." }))),
			)),
		);
	});
}));

const server = McpServer.layerHttp({
	name: "mimo",
	version: "1.0.0",
	path: PATH,
	protocols: [McpProtocol.v2025_11_25, McpProtocol.v2025_06_18, McpProtocol.v2025_03_26],
	registrations: McpServer.toolkit(Toolkit.Tools).pipe(Layer.provide(Auth.layer), Layer.provide(Toolkit.handlers)),
});

export interface Interface {
	readonly register: (turn: Toolkit.Turn["Service"], stopped: Deferred.Deferred<void>) => Effect.Effect<Provider.Tools, never, Scope.Scope>;
}

export class Service extends Context.Service<Service, Interface>()("Gateway.Service") {}

const make = Effect.gen(function* () {
	const registry = yield* Tokens;
	const random = yield* SecureRandom.SecureRandom;
	const url = yield* HttpServer.addressFormattedWith((address) => Effect.succeed(`${address}${PATH}`));

	const register = Effect.fn("Gateway.register")(function* (turn: Toolkit.Turn["Service"], stopped: Deferred.Deferred<void>) {
		const token = Hex.encode(yield* random.randomBytes(32));
		yield* Effect.acquireRelease(
			Ref.update(registry, (map) => new Map(map).set(token, { turn, stopped })),
			() => Ref.update(registry, (map) => {
				const next = new Map(map);
				next.delete(token);
				return next;
			}),
		);
		return { url, token };
	});

	return Service.of({ register });
});

export const layer = Layer.effect(Service, make).pipe(
	Layer.provideMerge(HttpRouter.serve(server, { disableLogger: true, disableListenLog: true })),
	Layer.provideMerge(NodeHttpServer.layer(createServer, { port: 0, host: "127.0.0.1" })),
	Layer.provideMerge(tokens),
);
