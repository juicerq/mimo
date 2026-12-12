import * as Bot from "@mimo/contracts/bot";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";

const Text = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(800));
export const Name = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(60));
export const Draft = Schema.Struct({
	name: Name, goal: Text, progress: Text, next: Text, at: Schema.optionalKey(Schema.NonEmptyString),
});
type Draft = typeof Draft.Type;

const Row = Schema.Struct({
	botId: Bot.Id, name: Name, goal: Text, progress: Text, next: Text,
	due: Schema.NullOr(Schema.String), revision: Schema.String,
});
export type Row = typeof Row.Type;
const decode = Schema.decodeUnknownEffect(Schema.Array(Row));

export interface Interface {
	readonly save: (botId: Bot.Id, draft: Draft) => Effect.Effect<Row, string>;
	readonly close: (botId: Bot.Id, name: string) => Effect.Effect<boolean>;
	readonly list: (botId: Bot.Id) => Effect.Effect<readonly Row[]>;
	readonly due: Effect.Effect<readonly Row[]>;
	readonly pause: (row: Row) => Effect.Effect<boolean>;
}

export class Service extends Context.Service<Service, Interface>()("Missions.Service") {}

const make = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	const random = yield* SecureRandom.SecureRandom;

	const list = (botId: Bot.Id) => sql`SELECT * FROM missions WHERE botId = ${botId} ORDER BY name`.pipe(Effect.flatMap(decode), Effect.orDie);

	const due = Effect.gen(function* () {
		const now = DateTime.formatIso(yield* DateTime.now);
		return yield* sql`SELECT * FROM missions WHERE due <= ${now} ORDER BY due`.pipe(Effect.flatMap(decode), Effect.orDie);
	});

	const save = Effect.fn("Missions.save")(function* (botId: Bot.Id, draft: Draft) {
		const { at, ...fields } = draft;
		let date = null;
		if (at !== undefined) {
			const parsed = DateTime.make(at);
			const now = yield* DateTime.now;
			if (!/(?:Z|[+-]\d\d:\d\d)$/u.test(at) || Option.isNone(parsed) || DateTime.toEpochMillis(parsed.value) <= DateTime.toEpochMillis(now)) {
				return yield* Effect.fail("Use um instante futuro com fuso em at.");
			}
			date = DateTime.formatIso(parsed.value);
		}
		const row = { botId, ...fields, due: date, revision: yield* random.uuidV4() };
		yield* sql`INSERT INTO missions ${sql.insert(row)}
			ON CONFLICT(botId, name) DO UPDATE SET goal = excluded.goal, progress = excluded.progress,
			next = excluded.next, due = excluded.due, revision = excluded.revision`.pipe(Effect.orDie);
		return row;
	});

	const pause = (row: Row) => sql`UPDATE missions SET due = NULL WHERE revision = ${row.revision} AND due IS NOT NULL RETURNING name`.pipe(
		Effect.map((rows) => rows.length > 0), Effect.orDie,
	);

	const close = (botId: Bot.Id, name: string) => sql`DELETE FROM missions WHERE botId = ${botId} AND name = ${name} RETURNING name`.pipe(
		Effect.map((rows) => rows.length > 0), Effect.orDie,
	);

	return Service.of({ save, close, due, list, pause });
});

export const layer = Layer.effect(Service, make);
