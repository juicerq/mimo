import * as Agent from "@agent/agent.ts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { app, dialog } from "electron";
import * as Page from "./page.ts";
import * as Pictures from "./pictures.ts";
import * as Server from "./server.ts";
import * as Sites from "./sites.ts";
import * as Updates from "./updates.ts";
import * as Window from "./window.ts";

if (!app.requestSingleInstanceLock()) {
	app.quit();
}
app.setDesktopName("mimo.desktop");

if (process.env["MIMO_SOFTWARE_RENDERING"] === "1") {
	app.commandLine.appendSwitch("disable-gpu-compositing");
}

Pictures.claim();

const agent = Agent.layer.pipe(Layer.provide(Page.layer));

const main = Layer.mergeAll(Server.layer, Pictures.layer).pipe(
	Layer.provide(Layer.mergeAll(Window.handlers, Updates.handlers, Sites.handlers)),
	Layer.provideMerge(agent),
	Layer.provideMerge(Window.layer),
);

const closed = Effect.callback<void>((resume) => {
	app.once("window-all-closed", () => resume(Effect.void));
});

const runtime = ManagedRuntime.make(main);
const state = { leaving: false };

const leave = () => {
	state.leaving = true;
	void runtime.dispose().finally(() => app.quit());
};

app.on("before-quit", (event) => {
	if (state.leaving) {
		return;
	}
	event.preventDefault();
	leave();
});

const report = (exit: Exit.Exit<void, unknown>) => {
	if (Exit.isFailure(exit) && !Exit.hasInterrupts(exit)) {
		const message = String(Exit.findErrorOption(exit).pipe((found) => found._tag === "Some" ? found.value : exit.cause));
		console.error(message);
		dialog.showErrorBox("O Mimo não conseguiu abrir", message);
	}
};

void app.whenReady()
	.then(() => runtime.runPromiseExit(Window.show.pipe(Effect.andThen(closed))))
	.then((exit) => {
		report(exit);
		if (!state.leaving) {
			leave();
		}
	});
