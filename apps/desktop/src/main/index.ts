import * as Agent from "@agent/agent.ts";
import * as Api from "@agent/api.ts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { app, dialog } from "electron";
import * as Page from "./page.ts";
import * as Pictures from "./pictures.ts";
import * as Server from "./server.ts";
import * as Window from "./window.ts";

if (!app.requestSingleInstanceLock()) {
	app.quit();
}
app.setDesktopName("mimo.desktop");

if (process.env["XDG_SESSION_TYPE"] === "wayland") {
	app.commandLine.appendSwitch("disable-gpu-compositing");
}

Pictures.claim();

const agent = Agent.layer.pipe(Layer.provide(Page.layer));

const main = Layer.mergeAll(Server.layer, Pictures.layer).pipe(
	Layer.provide(Layer.mergeAll(Window.handlers, Api.layer)),
	Layer.provideMerge(agent),
	Layer.provideMerge(Window.layer),
);

const closed = Effect.callback<void>((resume) => {
	app.once("window-all-closed", () => resume(Effect.void));
});

const program = Effect.promise(() => app.whenReady()).pipe(
	Effect.andThen(Layer.build(main)),
	Effect.flatMap((context) => Window.show.pipe(Effect.provideContext(context))),
	Effect.andThen(closed),
	Effect.scoped,
);

const state = { leaving: false };
const fiber = Effect.runFork(program);

app.on("before-quit", (event) => {
	if (state.leaving) {
		return;
	}
	event.preventDefault();
	state.leaving = true;
	Effect.runFork(Fiber.interrupt(fiber));
});

fiber.addObserver((exit) => {
	state.leaving = true;
	if (Exit.isFailure(exit) && !Exit.hasInterrupts(exit)) {
		const message = String(Exit.findErrorOption(exit).pipe((found) => found._tag === "Some" ? found.value : exit.cause));
		console.error(message);
		dialog.showErrorBox("O Mimo não conseguiu abrir", message);
	}
	app.quit();
});
