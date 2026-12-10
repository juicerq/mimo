import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import { App, surroundings, unavailable } from "./app.ts";
import * as Client from "./client.ts";
import "./styles.css";

const root = document.querySelector("#root") ?? document.body;

const show = (message: string) =>
	Effect.sync(() => {
		root.textContent = unavailable(message);
	});

const Main = Layer.suspend(() =>
	BrowserHost.mount(App, surroundings(), root, {
		fallback: (failure, h) => h.p(unavailable(Cause.pretty(failure.cause))),
	}),
).pipe(Layer.provide(Client.layer));

Layer.launch(Main).pipe(
	Effect.tapCause((cause) => show(Cause.pretty(cause))),
	Effect.runFork,
);
