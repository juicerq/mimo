import * as Model from "@mimo/contracts/model";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as Home from "./home.ts";
import type * as Provider from "./provider.ts";

const Row = Schema.Struct({ id: Model.AccountId, provider: Model.Provider });
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));
const NameRow = Schema.Struct({ id: Model.AccountId, name: Schema.String });
const decodeNames = Schema.decodeUnknownEffect(Schema.Array(NameRow));
const isProvider = Schema.is(Model.Provider);

const FOUND_PREFIX = ".claude-";
const CREDENTIALS = ".credentials.json";

interface Entry {
	readonly id: Model.AccountId;
	readonly provider: Model.Provider;
	readonly origin: Model.Origin;
}

export interface Interface {
	readonly list: Effect.Effect<readonly Entry[]>;
	readonly place: (id: Model.AccountId) => Effect.Effect<Option.Option<Provider.Place>>;
	readonly create: (provider: Model.Provider) => Effect.Effect<Provider.Place>;
	readonly remove: (id: Model.AccountId) => Effect.Effect<void>;
	readonly names: Effect.Effect<ReadonlyMap<Model.AccountId, string>>;
	readonly rename: (id: Model.AccountId, name: string) => Effect.Effect<void>;
}

export class Service extends Context.Service<Service, Interface>()("Accounts.Service") {}

const make = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	const fs = yield* FileSystem.FileSystem;
	const home = yield* Home.Service;
	const random = yield* SecureRandom.SecureRandom;

	const dir = (id: Model.AccountId) => home.data("accounts", id);

	const added = sql`SELECT id, provider FROM accounts ORDER BY createdAt`.pipe(
		Effect.flatMap(decodeRows),
		Effect.orDie,
	);

	const found = Effect.gen(function* () {
		const names = yield* fs.readDirectory(home.user());
		const logged = yield* Effect.filter(
			names.filter((name) => name.startsWith(FOUND_PREFIX) && name.length > FOUND_PREFIX.length),
			(name) => fs.exists(home.user(name, CREDENTIALS)),
		);
		return logged.toSorted().map((name): Provider.Place => ({
			id: `claude:${name.slice(FOUND_PREFIX.length)}`,
			provider: "claude",
			origin: "found",
			dir: Option.some(home.user(name)),
		}));
	}).pipe(Effect.orElseSucceed((): readonly Provider.Place[] => []));

	const list = Effect.all([added, found]).pipe(
		Effect.map(([rows, elsewhere]): readonly Entry[] => [
			...Model.Provider.literals.map((provider): Entry => ({ id: provider, provider, origin: "machine" })),
			...elsewhere.map((entry): Entry => ({ id: entry.id, provider: entry.provider, origin: "found" })),
			...rows.map((row): Entry => ({ id: row.id, provider: row.provider, origin: "added" })),
		]),
		Effect.withSpan("Accounts.list"),
	);

	const place = Effect.fn("Accounts.place")(function* (id: Model.AccountId) {
		if (isProvider(id)) {
			return Option.some<Provider.Place>({ id, provider: id, origin: "machine", dir: Option.none() });
		}
		const elsewhere = (yield* found).find((entry) => entry.id === id);
		if (elsewhere) {
			return Option.some(elsewhere);
		}
		const rows = yield* added;
		return Option.map(
			Option.fromNullishOr(rows.find((row) => row.id === id)),
			(row): Provider.Place => ({ id: row.id, provider: row.provider, origin: "added", dir: Option.some(dir(row.id)) }),
		);
	});

	const create = Effect.fn("Accounts.create")(function* (provider: Model.Provider) {
		const id = `${provider}-${(yield* random.uuidV4()).slice(0, 8)}`;
		const createdAt = DateTime.formatIso(yield* DateTime.now);
		yield* fs.makeDirectory(dir(id), { recursive: true, mode: 0o700 });
		yield* sql`INSERT INTO accounts ${sql.insert({ id, provider, createdAt })}`;
		return { id, provider, origin: "added", dir: Option.some(dir(id)) } satisfies Provider.Place;
	}, Effect.orDie);

	const names = sql`SELECT id, name FROM account_names`.pipe(
		Effect.flatMap(decodeNames),
		Effect.map((rows): ReadonlyMap<Model.AccountId, string> => new Map(rows.map((row) => [row.id, row.name]))),
		Effect.orDie,
	);

	const rename = Effect.fn("Accounts.rename")(function* (id: Model.AccountId, name: string) {
		const next = name.trim().slice(0, Model.ACCOUNT_LABEL_LIMIT).trim();
		if (next === "") {
			yield* sql`DELETE FROM account_names WHERE id = ${id}`;
			return;
		}
		yield* sql`INSERT INTO account_names ${sql.insert({ id, name: next })} ON CONFLICT (id) DO UPDATE SET name = excluded.name`;
	}, Effect.orDie);

	const remove = Effect.fn("Accounts.remove")(function* (id: Model.AccountId) {
		yield* sql`DELETE FROM account_names WHERE id = ${id}`;
		yield* sql`DELETE FROM accounts WHERE id = ${id}`;
		yield* fs.remove(dir(id), { recursive: true, force: true });
	}, Effect.orDie);

	return Service.of({ list, place, create, remove, names, rename });
});

export const layer = Layer.effect(Service, make);
