import * as Schema from "effect/Schema";

export const schema = Schema.Union([
	Schema.Struct({ kind: Schema.Literal("unavailable") }),
	Schema.Struct({ kind: Schema.Literal("current") }),
	Schema.Struct({ kind: Schema.Literal("checking") }),
	Schema.Struct({ kind: Schema.Literal("latest") }),
	Schema.Struct({ kind: Schema.Literal("failed") }),
	Schema.Struct({ kind: Schema.Literal("ready"), commits: Schema.Int }),
	Schema.Struct({ kind: Schema.Literal("restarting") }),
]);
export type Update = typeof schema.Type;
