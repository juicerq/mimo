import * as Schema from "effect/Schema";
import * as Bot from "./bot.ts";

export const Chat = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	address: Schema.String,
});
export type Chat = typeof Chat.Type;

export const Status = Schema.Struct({
	state: Schema.Literals(["off", "connecting", "online", "error"]),
	qr: Schema.NullOr(Schema.String),
	detail: Schema.String,
});
export type Status = typeof Status.Type;

export const Settings = Schema.Struct({
	...Status.fields,
	chats: Schema.Array(Schema.Struct({ ...Chat.fields, bots: Schema.Array(Bot.Id) })),
});

export const Change = Schema.Union([
	Schema.Struct({ action: Schema.Literal("connect") }),
	Schema.Struct({ action: Schema.Literal("disconnect") }),
	Schema.Struct({ action: Schema.Literal("access"), botId: Bot.Id, chat: Schema.String, allow: Schema.Boolean }),
]);
export type Change = typeof Change.Type;
