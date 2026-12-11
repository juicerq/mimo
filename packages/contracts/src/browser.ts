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

export const ManagedProfile = Schema.Struct({
	...Profile.fields,
	source: Schema.NullOr(Schema.String),
	bots: Schema.Array(Bot.Id),
	forNewBots: Schema.Boolean,
});
export type ManagedProfile = typeof ManagedProfile.Type;

export const SignupField = Schema.Literals(["name", "first", "last", "handle"]);
export type SignupField = typeof SignupField.Type;
export const SignupData = Schema.Struct({ name: Schema.String, first: Schema.String, last: Schema.String, handle: Schema.String });
export type SignupData = typeof SignupData.Type;
export const Registration = Schema.Struct({ origin: Schema.String, fields: Schema.Array(SignupField) });
export type Registration = typeof Registration.Type;

export const LoginRequest = Schema.Struct({ request: Schema.String, id: ProfileId, origin: Schema.String, profile: Schema.String });
export type LoginRequest = typeof LoginRequest.Type;

export const Event = Schema.Union([
	Schema.Struct({ type: Schema.Literal("location"), origin: Schema.String, id: ProfileId, personal: Schema.Boolean }),
	Schema.Struct({ type: Schema.Literal("page"), url: Schema.String, title: Schema.String, photo: Schema.NullOr(Schema.String), profile: Schema.NullOr(Schema.String) }),
	Schema.Struct({ type: Schema.Literal("showing"), open: Schema.Boolean, editing: Schema.Boolean, registration: Schema.NullOr(Registration) }),
	Schema.Struct({ type: Schema.Literal("asking"), login: Schema.NullOr(LoginRequest), reason: Schema.NullOr(Schema.String) }),
	Schema.Struct({ type: Schema.Literal("closed") }),
]);
export type Event = typeof Event.Type;

export const Activity = Schema.Struct({
	botId: Bot.Id,
	event: Event,
});
export type Activity = typeof Activity.Type;

export const originOf = (input: string): string | null => {
	const text = input.trim();
	if (!text || /[\\\s@]/u.test(text)) {
		return null;
	}
	const address = text.includes("://") ? text : `https://${text}`;
	if (!URL.canParse(address)) {
		return null;
	}
	const url = new URL(address);
	const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
	if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
		return null;
	}
	return url.origin;
};

export const Site = Schema.Struct({ origin: Schema.String, saved: Schema.Boolean, automatic: Schema.Boolean });
export const Intent = Schema.Literals(["save", "login", "signup"]);
export type Intent = typeof Intent.Type;
export type Site = typeof Site.Type;

export const Credential = Schema.Union([
	Schema.Struct({ kind: Schema.Literal("generated"), username: Schema.NonEmptyString }),
	Schema.Struct({ kind: Schema.Literal("manual"), username: Schema.NonEmptyString, password: Schema.NonEmptyString }),
	Schema.Struct({ kind: Schema.Literal("proton"), archive: Schema.Uint8ArrayFromBase64, passphrase: Schema.NonEmptyString, username: Schema.String }),
]);
export type Credential = typeof Credential.Type;
