import type * as Bot from "@mimo/contracts/bot";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Home from "./home.ts";

export interface Interface {
	readonly keep: (botId: Bot.Id, name: string, value: string) => Effect.Effect<string>;
}

export class Service extends Context.Service<Service, Interface>()("Secrets.Service") {}

const make = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem;
	const home = yield* Home.Service;

	const keep = Effect.fn("Secrets.keep")(function* (botId: Bot.Id, name: string, value: string) {
		const path = home.data("bots", botId, "secrets", name);
		yield* fs.makeDirectory(home.data("bots", botId, "secrets"), { recursive: true, mode: 0o700 });
		yield* fs.writeFileString(path, value, { mode: 0o600 });
		return path;
	}, Effect.orDie);

	return Service.of({ keep });
});

export const layer = Layer.effect(Service, make);
