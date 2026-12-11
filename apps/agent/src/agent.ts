import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node-shared/NodeCrypto";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Accounts from "./accounts.ts";
import * as Actions from "./actions.ts";
import * as Api from "./api.ts";
import * as Bots from "./bots.ts";
import * as Browser from "./browser.ts";
import * as Claude from "./claude.ts";
import * as Codex from "./codex.ts";
import * as Conversations from "./conversations.ts";
import * as Database from "./database.ts";
import * as Dispatcher from "./dispatcher.ts";
import * as Gateway from "./gateway.ts";
import * as Gmail from "./gmail.ts";
import * as Home from "./home.ts";
import * as Images from "./images.ts";
import * as Logins from "./logins.ts";
import * as Memory from "./memory.ts";
import * as Preferences from "./preferences.ts";
import * as Providers from "./providers.ts";
import * as Records from "./records.ts";
import * as Routines from "./routines.ts";
import * as Rules from "./rules.ts";
import * as Secrets from "./secrets.ts";
import * as Startup from "./startup.ts";

const platform = Layer.mergeAll(
	NodeServices.layer,
	FetchHttpClient.layer,
	NodeCrypto.layerSecureRandom,
	NodeCrypto.layerDigest,
	Home.configLayer.pipe(Layer.provide(NodeServices.layer)),
);

const base = Home.layer.pipe(Layer.provideMerge(Layer.mergeAll(platform, Startup.layer)));

const storage = Database.layer.pipe(Layer.provideMerge(base));

const data = Layer.mergeAll(
	Accounts.layer,
	Bots.layer,
	Records.layer,
	Memory.layer,
	Routines.layer,
	Images.layer,
	Rules.layer,
	Secrets.layer,
	Actions.layer,
	Preferences.layer,
	Gmail.layer,
).pipe(Layer.provideMerge(storage));

const providers = Providers.layer.pipe(
	Layer.provideMerge(Layer.mergeAll(Claude.layer, Codex.layer)),
	Layer.provideMerge(data),
);

const services = Browser.layer.pipe(
	Layer.provideMerge(Logins.layer),
	Layer.provideMerge(providers),
);

const tools = Gateway.layer.pipe(Layer.provideMerge(services));

const core = Conversations.layer.pipe(Layer.provideMerge(tools));

const background = <E, R>(name: string, layer: Layer.Layer<never, E, R>) => Layer.effectDiscard(Effect.gen(function* () {
	const startup = yield* Startup.Service;
	yield* startup.after(Layer.launch(layer), { stagger: "600 millis" }).pipe(
		Effect.tapCause((cause) => Effect.logError(`${name} failed`, cause)),
		Effect.forkScoped,
	);
}));

export const layer = Layer.mergeAll(Api.layer, Dispatcher.layer, background("Control", Layer.unwrap(Effect.promise(() => import("./control.ts")).pipe(Effect.map((control) => control.layer))))).pipe(Layer.provideMerge(core));

