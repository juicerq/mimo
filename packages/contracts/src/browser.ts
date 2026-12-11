import * as Schema from "effect/Schema";
import * as Bot from "./bot.ts";

const NAME_RULE = "Use um nome de 1 a 40 caracteres visíveis.";

export const MAX_PROFILES = 12;

export const ProfileId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("Browser.ProfileId"));
export type ProfileId = typeof ProfileId.Type;

export const ProfileName = Schema.Trim.check(
	Schema.isMinLength(1, { message: NAME_RULE }),
	Schema.isMaxLength(40, { message: NAME_RULE }),
	Schema.isPattern(/^[^\p{Cc}\p{Cf}]+$/u, { message: NAME_RULE }),
);

export const Profile = Schema.Struct({
	id: ProfileId,
	name: Schema.String,
});
export type Profile = typeof Profile.Type;

export const Event = Schema.Union([
	Schema.Struct({ type: Schema.Literal("page"), url: Schema.String, title: Schema.String, photo: Schema.NullOr(Schema.String), profile: Schema.NullOr(Schema.String) }),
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
