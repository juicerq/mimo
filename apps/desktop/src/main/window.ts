import { WindowRpcs } from "@mimo/contracts/rpcs";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { type BrowserWindow, shell } from "electron";
import * as Early from "./early.ts";
import * as Conversation from "@mimo/contracts/conversation";
import { stat } from "node:fs/promises";
import { isAbsolute } from "node:path";

export class Service extends Context.Service<Service, { readonly window: BrowserWindow }>()("Window.Service") {}

export const layer = Layer.effect(Service, Effect.acquireRelease(
	Effect.sync(() => ({ window: Early.window() })),
	({ window }) => Effect.sync(() => {
		if (!window.isDestroyed()) {
			window.destroy();
		}
	}),
));

const existing = (path: string) => Effect.tryPromise({
	try: () => stat(path),
	catch: () => new Conversation.Refused({ reason: "Esse arquivo não está mais lá." }),
}).pipe(Effect.filterOrFail(
	(info) => isAbsolute(path) && info.isFile(),
	() => new Conversation.Refused({ reason: "Esse arquivo não está mais lá." }),
));

const openFile = Effect.fnUntraced(function* (path: string) {
	yield* existing(path);
	const failure = yield* Effect.promise(() => shell.openPath(path));
	if (failure !== "") {
		return yield* new Conversation.Refused({ reason: `Não consegui abrir: ${failure}` });
	}
});

export const handlers = WindowRpcs.toLayer(Effect.gen(function* () {
	const { window } = yield* Service;
	return WindowRpcs.of({
		"Window.minimize": () => Effect.sync(() => window.minimize()),
		"Window.toggleMaximized": () => Effect.sync(() => {
			if (window.isMaximized()) {
				window.unmaximize();
				return;
			}
			window.maximize();
		}),
		"Window.close": () => Effect.sync(() => window.close()),
		"Window.openFile": ({ path }) => openFile(path),
		"Window.revealFile": ({ path }) => existing(path).pipe(Effect.andThen(Effect.sync(() => shell.showItemInFolder(path)))),
		"Window.maximized": () => Stream.callback<boolean>(Effect.fnUntraced(function* (queue) {
			const onMaximize = () => Queue.offerUnsafe(queue, true);
			const onUnmaximize = () => Queue.offerUnsafe(queue, false);
			yield* Effect.acquireRelease(
				Effect.sync(() => {
					Queue.offerUnsafe(queue, window.isMaximized());
					window.on("maximize", onMaximize);
					window.on("unmaximize", onUnmaximize);
				}),
				() => Effect.sync(() => {
					window.off("maximize", onMaximize);
					window.off("unmaximize", onUnmaximize);
				}),
			);
		})),
	});
}));
