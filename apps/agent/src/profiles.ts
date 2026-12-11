import * as Bot from "@mimo/contracts/bot";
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
		return `Já existe um perfil com o nome ${this.profile}.`;
	}
}

class Full extends Schema.TaggedError<Full>()("Profiles.Full", {}) {
	override get message(): string {
		return `Um bot tem no máximo ${Browser.MAX_PROFILES} perfis. Remova um acesso para adicionar outro.`;
	}
}

class Missing extends Schema.TaggedError<Missing>()("Profiles.Missing", {
	id: Browser.ProfileId,
}) {
	override get message(): string {
		return "Este perfil não existe mais.";
	}
}

const readLogin = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ sealed: Schema.String })));
const Row = Schema.Struct({ id: Browser.ProfileId, name: Schema.String });

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));

const decodeCatalog = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({
	...Row.fields,
	source: Schema.NullOr(Schema.String),
	bots: Schema.fromJsonString(Schema.Array(Bot.Id)),
	forNewBots: Schema.Number,
})));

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
	readonly allowed: (botId: Bot.Id, id: Browser.ProfileId) => Effect.Effect<boolean>;
	readonly catalog: Effect.Effect<readonly Browser.ManagedProfile[]>;
	readonly lookup: (id: Browser.ProfileId) => Effect.Effect<Browser.ManagedProfile, Missing>;
	readonly access: (botId: Bot.Id, id: Browser.ProfileId, allow: boolean) => Effect.Effect<void, Missing | Full | Taken>;
	readonly setDefault: (id: Browser.ProfileId | null) => Effect.Effect<void, Missing>;
	readonly create: (botId: Bot.Id | null, name: string) => Effect.Effect<Browser.Profile, Taken | Full>;
	readonly rename: (id: Browser.ProfileId, name: string) => Effect.Effect<void, Taken | Missing>;
	readonly remove: (id: Browser.ProfileId) => Effect.Effect<void>;
}

export class Service extends Context.Service<Service, Interface>()("Profiles.Service") {}

const make = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	const random = yield* SecureRandom.SecureRandom;

	const catalog = sql`SELECT p.id, p.name, p.source, d.profileId IS NOT NULL AS forNewBots,
		(SELECT json_group_array(botId) FROM browser_access WHERE profileId = p.id) AS bots
		FROM browser_profiles p LEFT JOIN browser_default d ON d.profileId = p.id
		ORDER BY p.createdAt, p.rowid`.pipe(
		Effect.flatMap(decodeCatalog),
		Effect.map((rows) => rows.map((row) => ({ ...row, forNewBots: row.forNewBots === 1 }))),
		Effect.orDie,
	);

	const lookup = Effect.fn("Profiles.lookup")(function* (id: Browser.ProfileId) {
		const profile = (yield* catalog).find((item) => item.id === id);
		if (!profile) {
			return yield* new Missing({ id });
		}
		return profile;
	});

	const stored = (botId: Bot.Id) =>
		sql`SELECT p.id, p.name FROM browser_profiles p JOIN browser_access a ON a.profileId = p.id
			WHERE a.botId = ${botId} ORDER BY p.createdAt, p.rowid`.pipe(Effect.flatMap(decodeRows), Effect.orDie);

	const insert = Effect.fnUntraced(function* (botId: Bot.Id | null, name: string) {
		const id = Browser.ProfileId.make(yield* random.uuidV4());
		const createdAt = DateTime.formatIso(yield* DateTime.now);
		yield* sql`INSERT INTO browser_profiles (id, name, createdAt, source)
			VALUES (${id}, ${name}, ${createdAt}, (SELECT name FROM bots WHERE id = ${botId}))`;
		if (botId !== null) {
			yield* sql`INSERT INTO browser_access VALUES (${botId}, ${id})`;
		}
		return { id, name };
	});

	const list = Effect.fn("Profiles.list")(function* (botId: Bot.Id) {
		const current = yield* stored(botId);
		if (current.length > 0) {
			return current;
		}
		return [yield* insert(botId, FIRST)];
	}, sql.withTransaction, Effect.orDie);

	const create = Effect.fn("Profiles.create")(function* (botId: Bot.Id | null, name: string) {
		const current = botId === null ? yield* catalog : yield* list(botId);
		if (botId !== null && current.length >= Browser.MAX_PROFILES) {
			return yield* new Full();
		}
		if (Option.isSome(find(current, name))) {
			return yield* new Taken({ profile: name });
		}
		return yield* insert(botId, name);
	}, sql.withTransaction, Effect.catchTag("SqlError", Effect.die));

	const access = Effect.fn("Profiles.access")(function* (botId: Bot.Id, id: Browser.ProfileId, allow: boolean) {
		const profile = yield* lookup(id);
		if (profile.bots.includes(botId) === allow) {
			return;
		}
		if (!allow) {
			yield* sql`DELETE FROM browser_access WHERE botId = ${botId} AND profileId = ${id}`;
			return;
		}
		const current = yield* stored(botId);
		const other = find(current, profile.name);
		if (Option.isSome(other)) {
			if (profile.name !== FIRST || other.value.name !== FIRST) {
				return yield* new Taken({ profile: profile.name });
			}
			yield* sql`DELETE FROM browser_access WHERE botId = ${botId} AND profileId = ${other.value.id}`;
		} else if (current.length >= Browser.MAX_PROFILES) {
			return yield* new Full();
		}
		yield* sql`INSERT INTO browser_access VALUES (${botId}, ${id})`;
	}, sql.withTransaction, Effect.catchTag("SqlError", Effect.die));

	const setDefault = Effect.fn("Profiles.setDefault")(function* (id: Browser.ProfileId | null) {
		if (id === null) {
			yield* sql`DELETE FROM browser_default`;
			return;
		}
		yield* lookup(id);
		yield* sql`INSERT OR REPLACE INTO browser_default VALUES (1, ${id})`;
	}, sql.withTransaction, Effect.catchTag("SqlError", Effect.die));

	const rename = Effect.fn("Profiles.rename")(function* (id: Browser.ProfileId, name: string) {
		const profile = yield* lookup(id);
		if (profile.name === name) {
			return;
		}
		if (Option.isSome(find((yield* catalog).filter((other) => other.id !== id), name))) {
			return yield* new Taken({ profile: name });
		}
		yield* sql`UPDATE browser_profiles SET name = ${name} WHERE id = ${id}`;
	}, sql.withTransaction, Effect.catchTag("SqlError", Effect.die));

	const remove = (id: Browser.ProfileId) => sql`DELETE FROM browser_profiles WHERE id = ${id}`.pipe(Effect.asVoid, Effect.orDie);

	const login = (id: Browser.ProfileId, origin: string) =>
		sql`SELECT sealed FROM browser_sites WHERE profileId = ${id} AND origin = ${origin} AND sealed IS NOT NULL`.pipe(
			Effect.flatMap(readLogin),
			Effect.map(([row]) => Option.fromNullishOr(row?.sealed)),
			Effect.orDie,
		);

	const remember = (id: Browser.ProfileId, origin: string) =>
		sql`INSERT OR IGNORE INTO browser_sites (profileId, origin) SELECT id, ${origin} FROM browser_profiles WHERE id = ${id}`.pipe(Effect.asVoid, Effect.orDie);

	const clear = (id: Browser.ProfileId) => sql`DELETE FROM browser_sites WHERE profileId = ${id}`.pipe(Effect.asVoid, Effect.orDie);

	const allowed = (botId: Bot.Id, id: Browser.ProfileId) => stored(botId).pipe(Effect.map((rows) => rows.some((profile) => profile.id === id)));

	return Service.of({ allowed, catalog, lookup, access, setDefault, list, create, rename, remove, login, remember, clear });
});

export const layer = Layer.effect(Service, make);
