import * as Bot from "@mimo/contracts/bot";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";

export const Name = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(40), Schema.isPattern(/^[a-zA-Z0-9_-]+$/u));
export const Prompt = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(8_000));
export const Minutes = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_080 }));

export const Mail = Schema.Struct({
	account: Schema.NonEmptyString,
	threads: Schema.Array(Schema.String.check(Schema.isPattern(/^[a-f0-9]{8,32}$/iu))).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
	notifyOnly: Schema.Boolean,
});
type Mail = typeof Mail.Type;
const Watch = Schema.fromJsonString(Schema.Union([
	Schema.Struct({ ...Mail.fields, seen: Schema.Array(Schema.String) }),
	Schema.Struct({ file: Schema.NonEmptyString, stamp: Schema.NonEmptyString }),
]));
const encodeWatch = Schema.encodeEffect(Watch);
const asMail = Schema.decodeUnknownOption(Mail);

const legacy = (prompt: string) => {
	const first = /^No Gmail (\S+@\S+) confira com read_thread as conversas ([^.]+)\./iu.exec(prompt);
	if (!first?.[2] || !prompt.includes("só se houver resposta nova") || !prompt.includes("Sem novidade fique em silêncio.") || !prompt.includes("Não responda,")) {
		return null;
	}
	const threads = first[2].match(/\b[a-f0-9]{16}\b/giu);
	return Option.getOrNull(asMail({ account: first[1], threads, notifyOnly: true }));
};

const RoutineRow = Schema.Struct({
	id: Schema.String,
	botId: Bot.Id,
	name: Schema.String,
	prompt: Schema.String,
	everyMinutes: Schema.Number,
	createdAt: Schema.String,
	nextRunAt: Schema.String,
	lastRunAt: Schema.NullOr(Schema.String),
	lastError: Schema.NullOr(Schema.String),
	enabled: Schema.BooleanFromBit,
	watch: Schema.NullOr(Watch),
});
export type Routine = typeof RoutineRow.Type;

const decodeRoutines = Schema.decodeUnknownEffect(Schema.Array(RoutineRow));

interface Filter {
	readonly gmail?: Mail;
	readonly file?: string;
}

interface Draft extends Filter {
	readonly name: string;
	readonly prompt: string;
	readonly everyMinutes: number;
	readonly startInMinutes: number;
}

interface Patch extends Filter {
	readonly name?: string;
	readonly prompt?: string;
	readonly everyMinutes?: number;
	readonly enabled?: boolean;
}

class Invalid extends Schema.TaggedError<Invalid>()("Routines.Invalid", {
	reason: Schema.String,
}) {
	override get message(): string {
		return this.reason;
	}
}

class Missing extends Schema.TaggedError<Missing>()("Routines.Missing", {
	routine: Schema.String,
}) {
	override get message(): string {
		return `Você não tem uma rotina chamada ${this.routine}. Veja os nomes com list_routines.`;
	}
}

class Taken extends Schema.TaggedError<Taken>()("Routines.Taken", {
	routine: Schema.String,
}) {
	override get message(): string {
		return `Você já tem uma rotina chamada ${this.routine}. Escolha outro nome ou edite a existente com update_routine.`;
	}
}

export function view(routine: Routine) {
	const { name, prompt, everyMinutes, nextRunAt, lastRunAt, lastError, enabled } = routine;
	const filter = watching(routine);
	const status = { name, prompt, everyMinutes, nextRunAt, lastRunAt, lastError, enabled };
	if (!filter || "file" in filter) {
		return { ...status, file: filter?.file ?? null };
	}
	const { account, threads, notifyOnly } = filter;
	return { ...status, gmail: { account, threads, notifyOnly } };
}

export function watching(routine: Routine) {
	if (routine.watch) {
		return routine.watch;
	}
	const inferred = legacy(routine.prompt);
	if (!inferred) {
		return null;
	}
	return { ...inferred, seen: [] };
}

const stored = (routine: Routine) => {
	if (!routine.watch) {
		return Effect.succeed(null);
	}
	return encodeWatch(routine.watch).pipe(Effect.orDie);
};

function later(now: DateTime.Utc, minutes: number): string {
	return DateTime.formatIso(DateTime.add(now, { minutes }));
}

function isDue(routine: Routine, now: DateTime.Utc): boolean {
	return routine.enabled && DateTime.toEpochMillis(DateTime.makeUnsafe(routine.nextRunAt)) <= DateTime.toEpochMillis(now);
}


export interface Interface {
	readonly snapshot: (file: string) => Effect.Effect<{ readonly file: string; readonly stamp: string }, Invalid>;
	readonly list: (botId: Bot.Id) => Effect.Effect<readonly Routine[]>;
	readonly create: (botId: Bot.Id, draft: Draft) => Effect.Effect<Routine, Taken | Invalid>;
	readonly update: (botId: Bot.Id, name: string, patch: Patch) => Effect.Effect<Routine, Missing | Taken | Invalid>;
	readonly remove: (botId: Bot.Id, name: string) => Effect.Effect<void, Missing>;
	readonly due: Effect.Effect<readonly Routine[]>;
	readonly current: (routine: Routine) => Effect.Effect<boolean>;
	readonly complete: (routine: Routine, checked?: NonNullable<Routine["watch"]>) => Effect.Effect<void>;
	readonly fail: (routine: Routine, error: string) => Effect.Effect<void>;
}

export class Service extends Context.Service<Service, Interface>()("Routines.Service") {}

const make = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	const random = yield* SecureRandom.SecureRandom;

	const fs = yield* FileSystem.FileSystem;
	const path = yield* Path.Path;

	const snapshot = Effect.fn("Routines.snapshot")(function* (file: string) {
		if (!path.isAbsolute(file)) {
			return yield* new Invalid({ reason: "Use o caminho absoluto do arquivo." });
		}
		const info = yield* fs.stat(file).pipe(Effect.mapError(() => new Invalid({ reason: `Não consegui acessar o arquivo ${file}.` })));
		if (info.type !== "File" || Option.isNone(info.mtime)) {
			return yield* new Invalid({ reason: "Escolha um arquivo com data de modificação disponível." });
		}
		return { file, stamp: `${info.mtime.value.getTime()}:${info.size}:${Option.getOrNull(info.ino)}` };
	});

	const filter = Effect.fnUntraced(function* (input: Filter, previous: Routine["watch"]) {
		if (input.file && input.gmail) {
			return yield* new Invalid({ reason: "Acompanhe um arquivo ou o Gmail por rotina, não os dois." });
		}
		if (input.file) {
			if (previous && "file" in previous && previous.file === input.file) {
				return previous;
			}
			return yield* snapshot(input.file);
		}
		if (input.gmail) {
			const seen = previous && "account" in previous && previous.account === input.gmail.account ? previous.seen : [];
			return { ...input.gmail, seen };
		}
		return null;
	});

	const find = (botId: Bot.Id, name: string) => sql`SELECT * FROM routines WHERE botId = ${botId} AND name = ${name}`.pipe(
		Effect.flatMap(decodeRoutines),
		Effect.map((rows) => Option.fromNullishOr(rows[0])),
	);

	const byId = (id: string) => sql`SELECT * FROM routines WHERE id = ${id}`.pipe(
		Effect.flatMap(decodeRoutines),
		Effect.map((rows) => Option.fromNullishOr(rows[0])),
	);

	const list = Effect.fn("Routines.list")(function* (botId: Bot.Id) {
		return yield* sql`SELECT * FROM routines WHERE botId = ${botId} ORDER BY createdAt`.pipe(Effect.flatMap(decodeRoutines));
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
			watch: yield* filter(draft, null),
		};
		yield* sql`INSERT INTO routines ${sql.insert({ ...routine, watch: yield* stored(routine), enabled: 1 })}`.pipe(Effect.orDie);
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
			watch: patch.prompt !== undefined || patch.gmail || patch.file ? yield* filter(patch, existing.value.watch) : existing.value.watch,
			...patch.name !== undefined && { name: patch.name },
			...patch.prompt !== undefined && { prompt: patch.prompt },
			...patch.enabled !== undefined && { enabled: patch.enabled },
			...patch.everyMinutes !== undefined && { everyMinutes: patch.everyMinutes, nextRunAt: later(now, patch.everyMinutes) },
		};
		yield* sql`UPDATE routines SET ${sql.update({
			name: routine.name,
			watch: yield* stored(routine),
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
		const rows = yield* sql`SELECT * FROM routines WHERE enabled = 1 ORDER BY nextRunAt`.pipe(Effect.flatMap(decodeRoutines), Effect.orDie);
		return rows.filter((routine) => isDue(routine, now));
	}).pipe(Effect.withSpan("Routines.due"));

	const current = Effect.fn("Routines.current")(function* (routine: Routine) {
		const row = yield* byId(routine.id);
		if (Option.isNone(row)) {
			return false;
		}
		const other = row.value;
		return other.enabled && other.nextRunAt === routine.nextRunAt && other.prompt === routine.prompt && other.name === routine.name && (yield* stored(other)) === (yield* stored(routine));
	}, Effect.orDie);

	const reschedule = (routine: Routine, error: string | null, checked?: NonNullable<Routine["watch"]>) => Effect.gen(function* () {
		const now = yield* DateTime.now;
		const changes = {
			nextRunAt: later(now, routine.everyMinutes),
			lastError: error,
			...error === null && { lastRunAt: DateTime.formatIso(now), watch: yield* stored({ ...routine, watch: checked ?? routine.watch }) },
		};
		yield* sql`UPDATE routines SET ${sql.update(changes)} WHERE id = ${routine.id} AND nextRunAt = ${routine.nextRunAt}
			AND watch IS ${yield* stored(routine)} AND enabled = 1 AND name = ${routine.name} AND prompt = ${routine.prompt}`;
	}).pipe(Effect.orDie);

	const complete = Effect.fn("Routines.complete")(function* (routine: Routine, checked?: NonNullable<Routine["watch"]>) {
		yield* reschedule(routine, null, checked);
	});

	const fail = Effect.fn("Routines.fail")(function* (routine: Routine, error: string) {
		yield* reschedule(routine, error);
	});

	return Service.of({ snapshot, list, create, update, remove, due, current, complete, fail });
});

export const layer = Layer.effect(Service, make);
