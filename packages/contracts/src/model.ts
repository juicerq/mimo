import * as Schema from "effect/Schema";

export const Provider = Schema.Literals(["claude", "codex"]);
export type Provider = typeof Provider.Type;

export const PROVIDER_NAMES: Record<Provider, string> = { claude: "Claude", codex: "OpenAI" };

export const Effort = Schema.Literals(["none", "minimal", "low", "medium", "high", "xhigh", "max"]);
export type Effort = typeof Effort.Type;

export const Selection = Schema.Struct({
	provider: Provider,
	id: Schema.NonEmptyString,
	effort: Effort,
});
export type Selection = typeof Selection.Type;

export const schema = Schema.Struct({
	...Selection.fields,
	name: Schema.String,
	contextWindow: Schema.Int,
	images: Schema.Boolean,
});
export type Model = typeof schema.Type;

export const Option = Schema.Struct({
	provider: Provider,
	id: Schema.NonEmptyString,
	name: Schema.String,
	contextWindow: Schema.Int,
	images: Schema.Boolean,
	efforts: Schema.Array(Effort),
	defaultEffort: Effort,
});
export type Option = typeof Option.Type;

export const Problem = Schema.Struct({ provider: Provider, message: Schema.String });
export type Problem = typeof Problem.Type;

export const Catalog = Schema.Struct({
	models: Schema.Array(Option),
	problems: Schema.Array(Problem),
});
export type Catalog = typeof Catalog.Type;

export const Account = Schema.Struct({
	provider: Provider,
	status: Schema.Literals(["connected", "disconnected", "missing"]),
	account: Schema.NullOr(Schema.String),
	detail: Schema.NullOr(Schema.String),
});
export type Account = typeof Account.Type;
