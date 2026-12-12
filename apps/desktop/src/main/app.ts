import * as Agent from "@agent/agent.ts";
import * as Claude from "@agent/claude.ts";
import * as Duration from "effect/Duration";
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
import * as WhatsApp from "./whatsapp.ts";
import * as Window from "./window.ts";

const LEAVE_WAIT = Duration.sum(Claude.RELEASE_WAIT, Duration.seconds(1));

const agent = Agent.layer.pipe(Layer.provide(Layer.mergeAll(Page.layer, WhatsApp.layer)));

const main = Layer.mergeAll(Server.layer, Pictures.layer).pipe(
	Layer.provide(Layer.mergeAll(Window.handlers, Updates.handlers, Sites.handlers)),
	Layer.provideMerge(agent),
	Layer.provideMerge(Window.layer),
);

const closed = Effect.callback<void>((resume) => {
	app.once("window-all-closed", () => resume(Effect.void));
});

export const runtime = ManagedRuntime.make(main);
export const lifetime = Window.Service.pipe(Effect.andThen(closed));
const state = { leaving: false };

const leave = () => {
	state.leaving = true;
	const deadline = Promise.withResolvers<void>();
	const timer = setTimeout(deadline.resolve, Duration.toMillis(LEAVE_WAIT));
	void Promise.race([runtime.dispose(), deadline.promise])
		.catch((error: unknown) => console.error(String(error)))
		.finally(() => {
			clearTimeout(timer);
			app.quit();
		});
};

app.on("before-quit", (event) => {
	if (state.leaving) {
		return;
	}
	event.preventDefault();
	leave();
});

export const finish = (exit: Exit.Exit<void, unknown>) => {
	if (Exit.isFailure(exit) && !Exit.hasInterrupts(exit)) {
		const message = String(Exit.findErrorOption(exit).pipe((found) => found._tag === "Some" ? found.value : exit.cause));
		console.error(message);
		dialog.showErrorBox("O Mimo não conseguiu abrir", message);
	}
	if (!state.leaving) {
		leave();
	}
};
