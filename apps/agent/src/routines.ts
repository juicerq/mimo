import type * as Bot from "@mimo/contracts/bot";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";

export const Name = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(40), Schema.isPattern(/^[a-zA-Z0-9_-]+$/u));
export const Prompt = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(8_000));
export const Minutes = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_080 }));

export interface Routine {
	readonly id: string;
	readonly botId: Bot.Id;
	readonly name: string;
	readonly prompt: string;
	readonly everyMinutes: number;
	readonly createdAt: string;
	readonly nextRunAt: string;
	readonly lastRunAt: string | null;
	readonly lastError: string | null;
	readonly enabled: boolean;
}

export interface Draft {
	readonly name: string;
	readonly prompt: string;
	readonly everyMinutes: number;
	readonly startInMinutes: number;
}

export interface Patch {
	readonly name?: string;
	readonly prompt?: string;
	readonly everyMinutes?: number;
	readonly enabled?: boolean;
}

export class Missing extends Schema.TaggedError<Missing>()("Routines.Missing", {
	routine: Schema.String,
}) {
	override get message(): string {
		return `Você não tem uma rotina chamada ${this.routine}. Veja os nomes com list_routines.`;
	}
}

export class Taken extends Schema.TaggedError<Taken>()("Routines.Taken", {
	routine: Schema.String,
}) {
	override get message(): string {
		return `Você já tem uma rotina chamada ${this.routine}. Escolha outro nome ou edite a existente com update_routine.`;
	}
}

export function view(routine: Routine) {
	const { name, prompt, everyMinutes, nextRunAt, lastRunAt, lastError, enabled } = routine;
	return { name, prompt, everyMinutes, nextRunAt, lastRunAt, lastError, enabled };
}

export function later(now: DateTime.Utc, minutes: number): string {
	return DateTime.formatIso(DateTime.add(now, { minutes }));
}

export function isDue(routine: Routine, now: DateTime.Utc): boolean {
	return routine.enabled && DateTime.toEpochMillis(DateTime.makeUnsafe(routine.nextRunAt)) <= DateTime.toEpochMillis(now);
}

interface Row extends Omit<Routine, "enabled"> {
	readonly enabled: number;
}

const routineOf = (row: Row): Routine => ({ ...row, enabled: row.enabled !== 0 });

export interface Interface {
	readonly list: (botId: Bot.Id) => Effect.Effect<readonly Routine[]>;
	readonly create: (botId: Bot.Id, draft: Draft) => Effect.Effect<Routine, Taken>;
	readonly update: (botId: Bot.Id, name: string, patch: Patch) => Effect.Effect<Routine, Missing | Taken>;
	readonly remove: (botId: Bot.Id, name: string) => Effect.Effect<void, Missing>;
	readonly due: Effect.Effect<readonly Routine[]>;
	readonly complete: (id: string) => Effect.Effect<void>;
	readonly fail: (id: string, error: string) => Effect.Effect<void>;
}

export class Service extends Context.Service<Service, Interface>()("Routines.Service") {}

const make = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	const random = yield* SecureRandom.SecureRandom;

	const find = (botId: Bot.Id, name: string) => sql<Row>`SELECT * FROM routines WHERE botId = ${botId} AND name = ${name}`.pipe(
		Effect.map((rows) => Option.map(Option.fromNullishOr(rows[0]), routineOf)),
	);

	const byId = (id: string) => sql<Row>`SELECT * FROM routines WHERE id = ${id}`.pipe(
		Effect.map((rows) => Option.map(Option.fromNullishOr(rows[0]), routineOf)),
	);

	const list = Effect.fn("Routines.list")(function* (botId: Bot.Id) {
		const rows = yield* sql<Row>`SELECT * FROM routines WHERE botId = ${botId} ORDER BY createdAt`;
		return rows.map(routineOf);
	}, Effect.orDie);

	const create = Effect.fn("Routines.create")(function* (botId: Bot.Id, draft: Draft) {
		if (Option.isSome(yield* find(botId, draft.name).pipe(Effect.orDie))) {
			return yield* new Taken({ routine: draft.name });
		}
		const now = yield* DateTime.now;
		const routine: Routine = {
			id: yield* random.uuidV4(),
			botId,
			name: draft.name,
			prompt: draft.prompt,
			everyMinutes: draft.everyMinutes,
			createdAt: DateTime.formatIso(now),
			nextRunAt: later(now, draft.startInMinutes),
			lastRunAt: null,
			lastError: null,
			enabled: true,
		};
		yield* sql`INSERT INTO routines ${sql.insert({ ...routine, enabled: 1 })}`.pipe(Effect.orDie);
		return routine;
	});

	const update = Effect.fn("Routines.update")(function* (botId: Bot.Id, name: string, patch: Patch) {
		const existing = yield* find(botId, name).pipe(Effect.orDie);
		if (Option.isNone(existing)) {
			return yield* new Missing({ routine: name });
		}
		if (patch.name !== undefined && patch.name !== name && Option.isSome(yield* find(botId, patch.name).pipe(Effect.orDie))) {
			return yield* new Taken({ routine: patch.name });
		}
		const now = yield* DateTime.now;
		const routine: Routine = {
			...existing.value,
			...patch.name !== undefined && { name: patch.name },
			...patch.prompt !== undefined && { prompt: patch.prompt },
			...patch.enabled !== undefined && { enabled: patch.enabled },
			...patch.everyMinutes !== undefined && { everyMinutes: patch.everyMinutes, nextRunAt: later(now, patch.everyMinutes) },
		};
		yield* sql`UPDATE routines SET ${sql.update({
			name: routine.name,
			prompt: routine.prompt,
			everyMinutes: routine.everyMinutes,
			nextRunAt: routine.nextRunAt,
			enabled: routine.enabled ? 1 : 0,
		})} WHERE id = ${routine.id}`.pipe(Effect.orDie);
		return routine;
	});

	const remove = Effect.fn("Routines.remove")(function* (botId: Bot.Id, name: string) {
		const removed = yield* sql`DELETE FROM routines WHERE botId = ${botId} AND name = ${name} RETURNING id`.pipe(Effect.orDie);
		if (removed.length === 0) {
			return yield* new Missing({ routine: name });
		}
	});

	const due = Effect.gen(function* () {
		const now = yield* DateTime.now;
		const rows = yield* sql<Row>`SELECT * FROM routines WHERE enabled = 1 ORDER BY nextRunAt`.pipe(Effect.orDie);
		return rows.map(routineOf).filter((routine) => isDue(routine, now));
	}).pipe(Effect.withSpan("Routines.due"));

	const reschedule = (id: string, fields: (routine: Routine, now: DateTime.Utc) => Readonly<Record<string, string | null>>) => Effect.gen(function* () {
		const routine = yield* byId(id);
		if (Option.isNone(routine)) {
			return;
		}
		const now = yield* DateTime.now;
		yield* sql`UPDATE routines SET ${sql.update({ ...fields(routine.value, now), nextRunAt: later(now, routine.value.everyMinutes) })} WHERE id = ${id}`;
	}).pipe(Effect.orDie);

	const complete = Effect.fn("Routines.complete")(function* (id: string) {
		yield* reschedule(id, (_, now) => ({ lastRunAt: DateTime.formatIso(now), lastError: null }));
	});

	const fail = Effect.fn("Routines.fail")(function* (id: string, error: string) {
		yield* reschedule(id, () => ({ lastError: error }));
	});

	return Service.of({ list, create, update, remove, due, complete, fail });
});

export const layer = Layer.effect(Service, make);
