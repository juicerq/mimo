import { WindowRpcs } from "@mimo/contracts/rpcs";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { BrowserWindow } from "electron";
import * as Early from "./early.ts";

export class Service extends Context.Service<Service, { readonly window: BrowserWindow }>()("Window.Service") {}

export const layer = Layer.effect(Service, Effect.acquireRelease(
	Effect.sync(() => ({ window: Early.window() })),
	({ window }) => Effect.sync(() => {
		if (!window.isDestroyed()) {
			window.destroy();
		}
	}),
));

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
