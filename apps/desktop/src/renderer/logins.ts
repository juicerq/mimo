import * as Login from "@mimo/contracts/login";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import * as UiRpc from "effect/ui/UiRpc";
import { Client } from "./client.ts";

export const Run = Schema.Struct({
	run: Schema.Int,
	state: Schema.Literals(["asked", "running", "done", "failed"]),
	notes: Schema.Array(Schema.String),
	url: Schema.NullOr(Schema.Struct({ link: Schema.String, instructions: Schema.NullOr(Schema.String) })),
	prompt: Schema.NullOr(Login.Prompt),
	failed: Schema.NullOr(Schema.String),
	account: Schema.NullOr(Schema.String),
});
export type Run = typeof Run.Type;

export const Runs = Schema.Record(Login.Target, Schema.optionalKey(Run));
export type Runs = typeof Runs.Type;

const fresh = (run: number): Run => ({ run, state: "asked", notes: [], url: null, prompt: null, failed: null, account: null });

const step = (login: Run, event: Login.Event): Run => {
	switch (event.type) {
		case "asked":
			return login;
		case "started":
			return { ...login, state: "running" };
		case "info":
			return { ...login, prompt: null, notes: [...login.notes, event.text] };
		case "url":
			return { ...login, url: { link: event.url, instructions: event.instructions } };
		case "prompt":
			return { ...login, prompt: event.prompt };
		case "failed":
			return { ...login, state: "failed", prompt: null, failed: event.refused ? null : event.message };
		case "done":
			return { ...login, state: "done", prompt: null, account: event.account };
	}
};

export const apply = (runs: Runs, activity: Login.Activity): Runs => {
	const previous = runs[activity.target];
	const login = previous?.run === activity.run ? previous : fresh(activity.run);
	return { ...runs, [activity.target]: step(login, activity.event) };
};

export class Logins extends Query.StreamService<Logins>()("mimo/LoginRuns", {
	success: Runs,
	error: UiRpc.UiRpcError,
}) {
	static readonly layer = this.toLayer(Effect.gen(function* () {
		const client = yield* Client;
		return () =>
			UiRpc.wrapStream(client["Login.watch"]()).pipe(
				Stream.scan((): Runs => ({}), apply),
			);
	}));
}
