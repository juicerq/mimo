import * as Schema from "effect/Schema";
import * as Bot from "./bot.ts";

export const Event = Schema.Union([
	Schema.Struct({ type: Schema.Literal("page"), url: Schema.String, title: Schema.String, photo: Schema.NullOr(Schema.String) }),
	Schema.Struct({ type: Schema.Literal("showing"), open: Schema.Boolean }),
	Schema.Struct({ type: Schema.Literal("asking"), reason: Schema.NullOr(Schema.String) }),
	Schema.Struct({ type: Schema.Literal("closed") }),
]);
export type Event = typeof Event.Type;

export const Activity = Schema.Struct({
	botId: Bot.Id,
	event: Event,
});
export type Activity = typeof Activity.Type;
