import type * as Bot from "@mimo/contracts/bot";
import * as Browser from "@mimo/contracts/browser";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";

const FIRST = "Principal";

class Taken extends Schema.TaggedError<Taken>()("Profiles.Taken", {
	profile: Schema.String,
}) {
	override get message(): string {
		return `Este bot já tem um perfil chamado ${this.profile}.`;
	}
}

class Full extends Schema.TaggedError<Full>()("Profiles.Full", {}) {
	override get message(): string {
		return `Um bot tem no máximo ${Browser.MAX_PROFILES} perfis. Apague um para criar outro.`;
	}
}

export class Missing extends Schema.TaggedError<Missing>()("Profiles.Missing", {
	id: Browser.ProfileId,
}) {
	override get message(): string {
		return "Este perfil não existe mais.";
	}
}

export class Last extends Schema.TaggedError<Last>()("Profiles.Last", {}) {
	override get message(): string {
		return "Um bot precisa de pelo menos um perfil. Crie outro antes de apagar este, ou limpe os dados dele.";
	}
}

const readLogin = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ sealed: Schema.String })));
const Row = Schema.Struct({ id: Browser.ProfileId, name: Schema.String });

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));

const plain = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();

export function find(profiles: readonly Browser.Profile[], name: string): Option.Option<Browser.Profile> {
	const wanted = plain(name);
	return Option.fromNullishOr(profiles.find((profile) => plain(profile.name) === wanted));
}

export interface Interface {
	readonly list: (botId: Bot.Id) => Effect.Effect<readonly Browser.Profile[]>;
	readonly login: (id: Browser.ProfileId, origin: string) => Effect.Effect<Option.Option<string>>;
	readonly remember: (id: Browser.ProfileId, origin: string) => Effect.Effect<void>;
	readonly clear: (id: Browser.ProfileId) => Effect.Effect<void>;
	readonly create: (botId: Bot.Id, name: string) => Effect.Effect<Browser.Profile, Taken | Full>;
	readonly rename: (botId: Bot.Id, id: Browser.ProfileId, name: string) => Effect.Effect<void, Taken | Missing>;
	readonly remove: (botId: Bot.Id, id: Browser.ProfileId) => Effect.Effect<void, Missing | Last>;
}

export class Service extends Context.Service<Service, Interface>()("Profiles.Service") {}

const make = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	const random = yield* SecureRandom.SecureRandom;

	const stored = (botId: Bot.Id) =>
		sql`SELECT id, name FROM browser_profiles WHERE botId = ${botId} ORDER BY createdAt, rowid`.pipe(Effect.flatMap(decodeRows));

	const list = Effect.fn("Profiles.list")(function* (botId: Bot.Id) {
		const id = Browser.ProfileId.make(yield* random.uuidV4());
		const createdAt = DateTime.formatIso(yield* DateTime.now);
		yield* sql`INSERT INTO browser_profiles (id, botId, name, createdAt)
			SELECT ${id}, ${botId}, ${FIRST}, ${createdAt}
			WHERE NOT EXISTS (SELECT 1 FROM browser_profiles WHERE botId = ${botId})`;
		return yield* stored(botId);
	}, Effect.orDie);

	const create = Effect.fn("Profiles.create")(function* (botId: Bot.Id, name: string) {
		const current = yield* list(botId);
		if (current.length >= Browser.MAX_PROFILES) {
			return yield* new Full();
		}
		if (Option.isSome(find(current, name))) {
			return yield* new Taken({ profile: name });
		}
		const id = Browser.ProfileId.make(yield* random.uuidV4());
		const createdAt = DateTime.formatIso(yield* DateTime.now);
		yield* sql`INSERT INTO browser_profiles ${sql.insert({ id, botId, name, createdAt })}`.pipe(Effect.orDie);
		return { id, name };
	});

	const rename = Effect.fn("Profiles.rename")(function* (botId: Bot.Id, id: Browser.ProfileId, name: string) {
		const current = yield* list(botId);
		if (!current.some((profile) => profile.id === id)) {
			return yield* new Missing({ id });
		}
		const other = find(current.filter((profile) => profile.id !== id), name);
		if (Option.isSome(other)) {
			return yield* new Taken({ profile: name });
		}
		yield* sql`UPDATE browser_profiles SET name = ${name} WHERE id = ${id} AND botId = ${botId}`.pipe(Effect.orDie);
	});

	const remove = Effect.fn("Profiles.remove")(function* (botId: Bot.Id, id: Browser.ProfileId) {
		const current = yield* list(botId);
		if (!current.some((profile) => profile.id === id)) {
			return yield* new Missing({ id });
		}
		if (current.length === 1) {
			return yield* new Last();
		}
		yield* sql`DELETE FROM browser_profiles WHERE id = ${id} AND botId = ${botId}`.pipe(Effect.orDie);
	});

	const login = (id: Browser.ProfileId, origin: string) =>
		sql`SELECT sealed FROM browser_sites WHERE profileId = ${id} AND origin = ${origin} AND sealed IS NOT NULL`.pipe(
			Effect.flatMap(readLogin),
			Effect.map(([row]) => Option.fromNullishOr(row?.sealed)),
			Effect.orDie,
		);

	const remember = (id: Browser.ProfileId, origin: string) =>
		sql`INSERT OR IGNORE INTO browser_sites (profileId, origin) SELECT id, ${origin} FROM browser_profiles WHERE id = ${id}`.pipe(Effect.asVoid, Effect.orDie);

	const clear = (id: Browser.ProfileId) => sql`DELETE FROM browser_sites WHERE profileId = ${id}`.pipe(Effect.asVoid, Effect.orDie);

	return Service.of({ list, create, rename, remove, login, remember, clear });
});

export const layer = Layer.effect(Service, make);
