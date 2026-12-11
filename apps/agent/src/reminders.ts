import * as Bot from "@mimo/contracts/bot";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import * as Records from "./records.ts";

const MAX_SLEEP = 30_000;
const Row = Schema.Struct({ id: Schema.String, botId: Bot.Id, text: Schema.String, due: Schema.Int });
type Row = typeof Row.Type;
const decode = Schema.decodeUnknownEffect(Schema.Array(Row));

interface Draft {
	readonly text: string;
	readonly seconds?: number;
	readonly at?: string;
}

const view = (row: Row) => ({ id: row.id, text: row.text, at: DateTime.formatIso(DateTime.makeUnsafe(row.due)) });

function deadline(input: Draft, startedAt: number): Option.Option<number> {
	if (input.seconds !== undefined && input.at === undefined) {
		return Option.some(startedAt + input.seconds * 1000);
	}
	if (input.at === undefined || input.seconds !== undefined || !/(?:Z|[+-]\d\d:\d\d)$/u.test(input.at)) {
		return Option.none();
	}
	return Option.map(DateTime.make(input.at), DateTime.toEpochMillis);
}

export interface Interface {
	readonly schedule: (botId: Bot.Id, startedAt: number, draft: Draft) => Effect.Effect<ReturnType<typeof view>, string>;
	readonly list: (botId: Bot.Id) => Effect.Effect<readonly ReturnType<typeof view>[], string>;
	readonly cancel: (botId: Bot.Id, id: string) => Effect.Effect<boolean, string>;
}

export class Service extends Context.Service<Service, Interface>()("Reminders.Service") {}

const make = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	const records = yield* Records.Service;
	const reactivity = yield* Reactivity.Reactivity;
	const random = yield* SecureRandom.SecureRandom;
	const changed = yield* Queue.sliding<"changed">(1);

	const schedule = Effect.fn("Reminders.schedule")(function* (botId: Bot.Id, startedAt: number, draft: Draft) {
		const due = deadline(draft, startedAt);
		if (Option.isNone(due)) {
			return yield* Effect.fail("Informe só seconds ou uma data ISO com fuso em at.");
		}
		if (due.value <= (yield* Clock.currentTimeMillis)) {
			return yield* Effect.fail("O horário já passou. Avise a pessoa agora.");
		}
		const row = { id: yield* random.uuidV4(), botId, text: draft.text, due: due.value };
		yield* sql`INSERT INTO reminders ${sql.insert(row)}`.pipe(Effect.mapError(() => "Não foi possível salvar o lembrete."));
		yield* Queue.offer(changed, "changed");
		return view(row);
	});

	const list = Effect.fn("Reminders.list")(function* (botId: Bot.Id) {
		const rows = yield* sql`SELECT * FROM reminders WHERE botId = ${botId} ORDER BY due`.pipe(
			Effect.flatMap(decode),
			Effect.mapError(() => "Não foi possível ler os lembretes."),
		);
		return rows.map(view);
	});

	const cancel = Effect.fn("Reminders.cancel")(function* (botId: Bot.Id, id: string) {
		const deleted = yield* sql`DELETE FROM reminders WHERE botId = ${botId} AND id = ${id} RETURNING id`.pipe(
			Effect.mapError(() => "Não foi possível cancelar o lembrete."),
		);
		yield* Queue.offer(changed, "changed");
		return deleted.length > 0;
	});

	const tick = Effect.gen(function* () {
		const [next] = yield* sql`SELECT * FROM reminders ORDER BY due LIMIT 1`.pipe(Effect.flatMap(decode));
		if (next === undefined) {
			yield* Queue.take(changed);
			return;
		}
		const left = next.due - (yield* Clock.currentTimeMillis);
		if (left > 0) {
			yield* Queue.take(changed).pipe(Effect.timeoutOption(Math.min(left, MAX_SLEEP)));
			return;
		}
		yield* reactivity.withBatch(sql.withTransaction(Effect.gen(function* () {
			const removed = yield* sql`DELETE FROM reminders WHERE id = ${next.id} RETURNING id`;
			if (removed.length > 0) {
				yield* records.emit(next.botId, { type: "reply", text: next.text, media: [], files: [], reminderAt: next.due });
			}
		})));
	});

	yield* tick.pipe(
		Effect.catch((error) => Effect.logError("reminder.delivery_failed", error).pipe(Effect.andThen(Effect.sleep("5 seconds")))),
		Effect.forever,
		Effect.forkScoped,
	);
	return Service.of({ schedule, list, cancel });
});

export const layer = Layer.effect(Service, make);
