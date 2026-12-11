import * as Preferences from "@mimo/contracts/preferences";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decode = Schema.decodeUnknownEffect(Preferences.schema);
const encode = Schema.encodeEffect(Preferences.schema);

export interface Interface {
	readonly read: Effect.Effect<Preferences.Preferences>;
	readonly save: (changes: Preferences.Preferences) => Effect.Effect<void>;
}

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ key: Schema.String, value: Schema.String })));

export class Service extends Context.Service<Service, Interface>()("Preferences.Service") {}

const make = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;

	const read = Effect.gen(function* () {
		const rows = yield* sql`SELECT key, value FROM preferences`.pipe(Effect.flatMap(decodeRows));
		const known = new Set(Object.keys(Preferences.schema.fields));
		return yield* decode(Object.fromEntries(rows.filter((row) => known.has(row.key)).map((row) => [row.key, row.value])));
	}).pipe(Effect.orDie, Effect.withSpan("Preferences.read"));

	const save = Effect.fn("Preferences.save")(function* (changes: Preferences.Preferences) {
		const encoded = yield* encode(changes);
		yield* sql.withTransaction(Effect.forEach(Object.entries(encoded), ([key, value]) => {
			if (value === undefined) {
				return Effect.void;
			}
			return sql`INSERT INTO preferences ${sql.insert({ key, value })} ON CONFLICT (key) DO UPDATE SET value = excluded.value`.pipe(Effect.asVoid);
		}, { discard: true }));
	}, Effect.orDie);

	return Service.of({ read, save });
});

export const layer = Layer.effect(Service, make);
