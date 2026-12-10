import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import { App } from "./app.ts";
import * as Client from "./client.ts";
import "./styles.css";

const Main = Layer.suspend(() => BrowserHost.mount(App, {}, document.querySelector("#root") ?? document.body)).pipe(
	Layer.provide(Client.layer),
);

Layer.launch(Main).pipe(Effect.runFork);
