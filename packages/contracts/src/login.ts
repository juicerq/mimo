import * as Schema from "effect/Schema";

export const Target = Schema.Literals(["claude", "codex", "gmail"]);
export type Target = typeof Target.Type;

export const TARGETS: ReadonlyArray<{ id: Target; name: string; how: string; group: "provider" | "plugin" }> = [
	{ id: "claude", name: "Claude", how: "assinatura", group: "provider" },
	{ id: "codex", name: "OpenAI", how: "assinatura do ChatGPT", group: "provider" },
	{ id: "gmail", name: "Gmail", how: "OAuth", group: "plugin" },
];

export const Choice = Schema.Struct({ id: Schema.String, label: Schema.String });
export type Choice = typeof Choice.Type;

export const Prompt = Schema.Struct({
	kind: Schema.Literals(["text", "secret", "select"]),
	message: Schema.String,
	options: Schema.Array(Choice),
});
export type Prompt = typeof Prompt.Type;

export const Event = Schema.Union([
	Schema.Struct({ type: Schema.Literal("asked") }),
	Schema.Struct({ type: Schema.Literal("started") }),
	Schema.Struct({ type: Schema.Literal("info"), text: Schema.String }),
	Schema.Struct({ type: Schema.Literal("url"), url: Schema.String, instructions: Schema.NullOr(Schema.String) }),
	Schema.Struct({ type: Schema.Literal("prompt"), prompt: Prompt }),
	Schema.Struct({ type: Schema.Literal("done"), account: Schema.NullOr(Schema.String) }),
	Schema.Struct({ type: Schema.Literal("failed"), message: Schema.String, refused: Schema.Boolean }),
]);
export type Event = typeof Event.Type;

export const Activity = Schema.Struct({
	target: Target,
	run: Schema.Int,
	event: Event,
});
export type Activity = typeof Activity.Type;
