import * as Schema from "effect/Schema";

export const Provider = Schema.Literals(["claude", "codex"]);
export type Provider = typeof Provider.Type;

export const PROVIDER_NAMES: Record<Provider, string> = { claude: "Claude", codex: "OpenAI" };

export const Effort = Schema.Literals(["none", "minimal", "low", "medium", "high", "xhigh", "max"]);
export type Effort = typeof Effort.Type;

export const AccountId = Schema.NonEmptyString;
export type AccountId = typeof AccountId.Type;

export const Selection = Schema.Struct({
	provider: Provider,
	account: AccountId,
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
	account: AccountId,
	id: Schema.NonEmptyString,
	name: Schema.String,
	contextWindow: Schema.Int,
	images: Schema.Boolean,
	efforts: Schema.Array(Effort),
	defaultEffort: Effort,
});
export type Option = typeof Option.Type;

export const Problem = Schema.Struct({ provider: Provider, account: AccountId, message: Schema.String });
export type Problem = typeof Problem.Type;

export const Catalog = Schema.Struct({
	models: Schema.Array(Option),
	problems: Schema.Array(Problem),
});
export type Catalog = typeof Catalog.Type;

export const Origin = Schema.Literals(["machine", "found", "added"]);
export type Origin = typeof Origin.Type;

export const Account = Schema.Struct({
	id: AccountId,
	provider: Provider,
	origin: Origin,
	folder: Schema.NullOr(Schema.String),
	label: Schema.NullOr(Schema.String),
	status: Schema.Literals(["connected", "disconnected", "missing"]),
	email: Schema.NullOr(Schema.String),
	detail: Schema.NullOr(Schema.String),
});
export type Account = typeof Account.Type;

export const ACCOUNT_LABEL_LIMIT = 40;

export const nameOf = (account: Pick<Account, "label" | "email">): string | null => account.label ?? account.email;

export const badgeOf = (account: Pick<Account, "provider" | "label" | "email">): string =>
	(nameOf(account) ?? PROVIDER_NAMES[account.provider]).trim().slice(0, 2).toUpperCase();
