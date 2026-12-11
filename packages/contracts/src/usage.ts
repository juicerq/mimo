import * as Schema from "effect/Schema";
import * as Bot from "./bot.ts";
import * as Model from "./model.ts";

export const DAYS = 7;

export const Window = Schema.Struct({
	label: Schema.String,
	percent: Schema.Number,
	resetsAt: Schema.NullOr(Schema.String),
});
export type Window = typeof Window.Type;

export const Limits = Schema.Struct({
	account: Model.AccountId,
	provider: Model.Provider,
	email: Schema.NullOr(Schema.String),
	label: Schema.NullOr(Schema.String),
	plan: Schema.NullOr(Schema.String),
	windows: Schema.Array(Window),
	problem: Schema.NullOr(Schema.String),
});
export type Limits = typeof Limits.Type;

export const Spent = Schema.Struct({
	botId: Bot.Id,
	name: Schema.String,
	turns: Schema.Int,
	input: Schema.Number,
	output: Schema.Number,
	cached: Schema.Number,
	last: Schema.NullOr(Schema.Number),
});
export type Spent = typeof Spent.Type;
