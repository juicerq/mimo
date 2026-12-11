import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as McpProtocol from "effect/ai/McpProtocol";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { createServer } from "node:http";
import { PATH, type Registry, Tokens } from "./gateway.ts";
import * as Toolkit from "./toolkit.ts";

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
		const { active } = yield* Ref.get(registry);
		const entry = Option.flatMap(bearer(headers["authorization"]), (token) => Option.fromNullishOr(active.get(token)));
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

export const serving = HttpRouter.serve(server, { disableLogger: true, disableListenLog: true }).pipe(
	Layer.provideMerge(NodeHttpServer.layer(createServer, { port: 0, host: "127.0.0.1" })),
	Layer.provideMerge(Layer.effect(Tokens, Ref.make<Registry>({ tokens: new Map(), active: new Map() }))),
);

