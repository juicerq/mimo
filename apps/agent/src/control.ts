import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as Control from "@mimo/contracts/control";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { createServer } from "node:http";
import * as Bots from "./bots.ts";
import * as Conversations from "./conversations.ts";
import * as Home from "./home.ts";
import * as Images from "./images.ts";

const LONG_POLL = "25 seconds";

class Credential extends Context.Service<Credential, string>()("Control.Credential") {}

const credential = Layer.effect(Credential, SecureRandom.SecureRandom.pipe(
	Effect.flatMap((random) => random.randomBytes(24)),
	Effect.map(Hex.encode),
));

const authorization = Layer.effect(Control.Authorization, Effect.gen(function* () {
	const expected = yield* Credential;
	return Control.Authorization.of({
		bearer: Effect.fn(function* (httpEffect, { credential: given }) {
			if (Redacted.value(given) !== expected) {
				return yield* new Control.Unauthorized({ message: "Token inválido. Abra o Mimo de novo e tente outra vez." });
			}
			return yield* httpEffect;
		}),
	});
}));

const refused = (error: { readonly message: string }) => new Control.Refused({ reason: error.message });

const handlers = HttpApiBuilder.group(Control.Api, "bots", Effect.fn(function* (group) {
	const bots = yield* Bots.Service;
	const conversations = yield* Conversations.Service;
	const images = yield* Images.Service;

	const find = Effect.fn("Control.find")(function* (name: string) {
		const listed = yield* bots.list.pipe(Effect.orDie);
		const wanted = name.trim().toLowerCase();
		const found = listed.find((bot) => bot.name.toLowerCase() === wanted);
		if (!found) {
			return yield* new Control.Missing({ bot: name, available: listed.map((bot) => bot.name) });
		}
		return found;
	});

	return group.handleAll({
		list: Effect.fn("Control.list")(function* () {
			const listed = yield* bots.list.pipe(Effect.orDie);
			return yield* Effect.forEach(listed, (bot) => conversations.state(bot.id).pipe(
				Effect.map((state): Control.Listed => ({ name: bot.name, purpose: bot.purpose, state: state.kind })),
			));
		}),
		send: Effect.fn("Control.send")(function* ({ params, payload }) {
			const bot = yield* find(params.name);
			const accepted = yield* conversations.external(bot.id, payload).pipe(Effect.mapError(refused));
			if (!accepted) {
				return yield* new Control.Busy({ bot: bot.name });
			}
			return { id: payload.id };
		}),
		reply: Effect.fn("Control.reply")(function* ({ params }) {
			const bot = yield* find(params.name);
			const waited = yield* conversations.reply(bot.id, params.id).pipe(Effect.timeoutOption(LONG_POLL), Effect.orDie);
			const outcome = Option.flatten(waited);
			if (Option.isNone(outcome)) {
				return { status: "working" } satisfies Control.Reply;
			}
			if (outcome.value.failure !== null) {
				return { status: "failed", reason: outcome.value.failure } satisfies Control.Reply;
			}
			return { status: "done", text: outcome.value.text, files: [...images.path(bot.id, outcome.value.media), ...outcome.value.files] } satisfies Control.Reply;
		}),
		stop: Effect.fn("Control.stop")(function* ({ params }) {
			const bot = yield* find(params.name);
			yield* conversations.cancel(bot.id).pipe(Effect.orDie);
		}),
	});
}));

const published = Layer.effectDiscard(Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem;
	const home = yield* Home.Service;
	const token = yield* Credential;
	const url = yield* HttpServer.addressFormattedWith(Effect.succeed);
	const file = home.data(Control.FILE);
	const encode = Schema.encodeEffect(Schema.fromJsonString(Control.Endpoint));
	yield* Effect.acquireRelease(
		encode({ url, token }).pipe(Effect.flatMap((body) => fs.writeFileString(file, body, { mode: 0o600 }))),
		() => fs.remove(file, { force: true }).pipe(Effect.ignore),
	);
}).pipe(Effect.orDie));

const routes = HttpApiBuilder.layer(Control.Api).pipe(
	Layer.provide(handlers),
	Layer.provide(authorization),
);

export const layer = Layer.mergeAll(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }), published).pipe(
	Layer.provide(Layer.mergeAll(credential, NodeHttpServer.layer(createServer, { port: 0, host: "127.0.0.1" }))),
);
