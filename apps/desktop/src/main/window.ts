import { WindowRpcs } from "@mimo/contracts/rpcs";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { BrowserWindow, nativeTheme, shell } from "electron";
import * as Conversation from "@mimo/contracts/conversation";
import { stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

export class Service extends Context.Service<Service, { readonly window: BrowserWindow }>()("Window.Service") {}

const open = () => {
	const window = new BrowserWindow({
		width: 1100,
		height: 720,
		minWidth: 720,
		minHeight: 400,
		frame: false,
		title: "mimo",
		icon: join(import.meta.dirname, "../../resources/icon.png"),
		backgroundColor: nativeTheme.shouldUseDarkColors ? "#0a0a0a" : "#ffffff",
		webPreferences: { preload: join(import.meta.dirname, "../preload/index.cjs") },
	});
	window.webContents.on("will-navigate", (event) => event.preventDefault());
	window.webContents.setWindowOpenHandler(({ url }) => {
		if (/^https?:\/\//u.test(url)) {
			void shell.openExternal(url);
		}
		return { action: "deny" };
	});
	return window;
};

export const show = Effect.gen(function* () {
	const { window } = yield* Service;
	const devServer = yield* Config.option(Config.String("ELECTRON_RENDERER_URL"));
	yield* Effect.sync(() => {
		if (Option.isSome(devServer)) {
			void window.loadURL(devServer.value);
			return;
		}
		void window.loadFile(join(import.meta.dirname, "../renderer/index.html"));
	});
});

export const layer = Layer.effect(Service, Effect.acquireRelease(
	Effect.sync(() => ({ window: open() })),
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
