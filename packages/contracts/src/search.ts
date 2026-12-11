import * as Schema from "effect/Schema";
import * as Bot from "./bot.ts";

export const MAX_QUERY = 200;

export const Part = Schema.Struct({
	text: Schema.String,
	hit: Schema.Boolean,
});
export type Part = typeof Part.Type;

export const BotHit = Schema.Struct({
	botId: Bot.Id,
	name: Schema.Array(Part),
	purpose: Schema.NullOr(Schema.Array(Part)),
});
export type BotHit = typeof BotHit.Type;

export const Speaker = Schema.Literals(["you", "bot", "other"]);
export type Speaker = typeof Speaker.Type;

export const MessageHit = Schema.Struct({
	botId: Bot.Id,
	name: Schema.String,
	seq: Schema.Number,
	at: Schema.Number,
	speaker: Speaker,
	count: Schema.Number,
	parts: Schema.Array(Part),
});
export type MessageHit = typeof MessageHit.Type;

export const schema = Schema.Struct({
	bots: Schema.Array(BotHit),
	messages: Schema.Array(MessageHit),
	total: Schema.Number,
});
export type Found = typeof schema.Type;
