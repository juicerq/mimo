import * as Bot from "@mimo/contracts/bot";
import * as Conversation from "@mimo/contracts/conversation";
import * as Model from "@mimo/contracts/model";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import * as Facts from "./facts.ts";
import type * as Search from "./search.ts";
import * as Transcript from "./transcript.ts";

const FIRST_BYTES = 64_000;
const PAGE_BYTES = 192_000;
const SCAN_RECORDS = 500;

export class Failed extends Schema.TaggedError<Failed>()("Records.Failed", {
	operation: Schema.String,
	cause: Schema.Defect(),
}) {}

class Refused extends Schema.TaggedError<Refused>()("Records.Refused", {
	reason: Schema.String,
}) {}

const Status = Schema.Literals(["running", "stopping", "finished", "failed", "interrupted"]);
type Status = typeof Status.Type;

export const Turn = Schema.Struct({
	seq: Schema.Number,
	id: Schema.String,
	status: Status,
	finalSpeech: Schema.NullOr(Schema.String),
	failure: Schema.NullOr(Schema.String),
	interruptedBy: Schema.NullOr(Conversation.Interruption),
	startedAt: Schema.Number,
});
export type Turn = typeof Turn.Type;

export const Session = Schema.Struct({
	provider: Model.Provider,
	account: Model.AccountId,
	modelId: Schema.String,
	sessionId: Schema.String,
	instructionsHash: Schema.NullOr(Schema.String),
	memoryHash: Schema.NullOr(Schema.String),
	covered: Schema.Number,
});
export type Session = typeof Session.Type;

interface Speech {
	readonly id: string;
	readonly text: string;
	readonly done: boolean;
	readonly media: readonly string[];
	readonly files: readonly string[];
	readonly alert?: Conversation.Alert;
	readonly via?: string;
}

export interface Window {
	readonly summary: Option.Option<string>;
	readonly rows: readonly Transcript.Row[];
}

interface Spend {
	readonly account: Model.AccountId;
	readonly modelId: string;
	readonly input: number;
	readonly output: number;
	readonly cached: number;
}

const Spending = Schema.Struct({
	botId: Bot.Id,
	turns: Schema.Int,
	input: Schema.Number,
	output: Schema.Number,
	cached: Schema.Number,
	last: Schema.Number,
});
type Spending = typeof Spending.Type;

export interface Range {
	readonly before: number;
	readonly until?: number;
}

export interface Cut {
	readonly botId: Bot.Id;
	readonly turnId: string;
	readonly entry: Transcript.Entry;
}

export interface Outcome {
	readonly failure: string | null;
	readonly text: string;
	readonly media: readonly string[];
	readonly files: readonly string[];
}

export function key(chat: Conversation.Chat): string {
	if (chat.askedBy) {
		return `${chat.botId}:${chat.askedBy}`;
	}
	return chat.botId;
}

const Delegation = Schema.Struct({ botId: Bot.Id, peer: Bot.Id, name: Schema.String, id: Schema.String, source: Schema.String });
const decodeDelegations = Schema.decodeUnknownEffect(Schema.Array(Delegation));

export interface Interface {
	readonly delegations: Effect.Effect<readonly (typeof Delegation.Type)[], Failed>;
	readonly open: (chat: Conversation.Chat) => Effect.Effect<void, Failed>;
	readonly active: (key: string) => Effect.Effect<Option.Option<Turn>, Failed>;
	readonly lastTurns: Effect.Effect<ReadonlyMap<Bot.Id, Turn>, Failed>;
	readonly latest: (key: string) => Effect.Effect<Option.Option<Turn>, Failed>;
	readonly window: (key: string) => Effect.Effect<Window, Failed>;
	readonly archive: (key: string) => Effect.Effect<readonly Transcript.Item[], Failed>;
	readonly compact: (key: string, summary: string, keepFrom: number) => Effect.Effect<void, Failed>;
	readonly lastMessage: (key: string) => Effect.Effect<Option.Option<Bot.LastMessage>, Failed>;
	readonly lastMessages: Effect.Effect<ReadonlyMap<string, Bot.LastMessage>, Failed>;
	readonly sources: Effect.Effect<ReadonlySet<Bot.Id>, Failed>;
	readonly spoken: (botId?: Bot.Id) => Effect.Effect<readonly Search.Spoken[], Failed>;
	readonly watch: (key: string) => Stream.Stream<Conversation.Batch, Failed>;
	readonly earlier: (key: string, range: Range) => Effect.Effect<Conversation.Page, Failed>;
	readonly changes: (key: string) => Stream.Stream<void, Failed>;
	readonly emit: (key: string, event: Conversation.Event, turnId?: string) => Effect.Effect<void, Failed>;
	readonly accepted: (key: string, id: string, entry: Transcript.Entry) => Effect.Effect<Option.Option<string>, Failed | Refused>;
	readonly start: (key: string, id: string, entry: Transcript.Entry) => Effect.Effect<string, Failed | Refused>;
	readonly speak: (key: string, turnId: string, speech: Speech) => Effect.Effect<void, Failed | Refused>;
	readonly assistant: (key: string, item: Transcript.Assistant) => Effect.Effect<string, Failed>;
	readonly result: (key: string, id: string, item: Transcript.Result) => Effect.Effect<void, Failed>;
	readonly seal: (key: string) => Effect.Effect<void, Failed>;
	readonly cancel: (key: string, reason: Conversation.Interruption) => Effect.Effect<void, Failed>;
	readonly finish: (key: string, turnId: string, failure: Option.Option<string>) => Effect.Effect<void, Failed>;
	readonly recover: (key: string) => Effect.Effect<void, Failed>;
	readonly unfinished: Effect.Effect<readonly Cut[], Failed>;
	readonly spend: (key: string, turnId: string, spend: Spend) => Effect.Effect<void, Failed>;
	readonly spent: (since: number) => Effect.Effect<readonly Spending[], Failed>;
	readonly answerFor: (chat: Conversation.Chat, id: string) => Effect.Effect<Option.Option<Outcome>, Failed>;
	readonly session: (key: string) => Effect.Effect<Option.Option<Session>, Failed>;
	readonly keepSession: (key: string, session: Omit<Session, "covered">) => Effect.Effect<void, Failed>;
	readonly dropSession: (key: string) => Effect.Effect<void, Failed>;
}

export class Service extends Context.Service<Service, Interface>()("Records.Service") {}

const EventJson = Schema.fromJsonString(Conversation.Event);
const EntryJson = Schema.fromJsonString(Transcript.Entry);
const ItemJson = Schema.fromJsonString(Transcript.schema);
const decodeEvent = Schema.decodeUnknownOption(EventJson);
const decodeItem = Schema.decodeUnknownOption(ItemJson);
const encodeEvent = Schema.encodeEffect(EventJson);
const encodeEntry = Schema.encodeEffect(EntryJson);
const encodeItem = Schema.encodeEffect(ItemJson);
const decodeMainTurns = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ ...Turn.fields, botId: Bot.Id })));
const decodeTurns = Schema.decodeUnknownEffect(Schema.Array(Turn));
const SessionRow = Schema.Struct({ ...Session.fields, account: Schema.NullOr(Model.AccountId) });
const decodeSessions = Schema.decodeUnknownEffect(Schema.Array(SessionRow));
const decodeEntryJson = Schema.decodeUnknownOption(EntryJson);

function failing(operation: string) {
	return <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, Failed, R> =>
		Effect.mapError(effect, (cause) => new Failed({ operation, cause }));
}

function refusing(operation: string) {
	return <A, R>(effect: Effect.Effect<A, SqlError.SqlError | Schema.SchemaError | Refused, R>): Effect.Effect<A, Failed | Refused, R> =>
		Effect.mapError(effect, (error) => error._tag === "Records.Refused" ? error : new Failed({ operation, cause: error }));
}

function interruption(current: Conversation.Interruption | null, reason: Conversation.Interruption): Conversation.Interruption {
	if (current === "user") {
		return "user";
	}
	if (reason === "shutdown" && current !== null) {
		return current;
	}
	return reason;
}

function completion(turn: Turn, failure: Option.Option<string>): { status: "interrupted" | "failed" | "finished"; event: Conversation.Event } {
	if (turn.status === "stopping") {
		return { status: "interrupted", event: { type: "turn-cancelled", reason: turn.interruptedBy ?? "closed" } };
	}
	if (Option.isSome(failure)) {
		return { status: "failed", event: { type: "turn-failed", message: failure.value } };
	}
	return { status: "finished", event: { type: "turn-finished" } };
}

const MessageRow = Schema.Struct({ seq: Schema.Number, id: Schema.String, message: Schema.String });
const RecordRow = Schema.Struct({ turnId: Schema.NullOr(Schema.String), seq: Schema.Number, at: Schema.Number, event: Schema.String });
type RecordRow = typeof RecordRow.Type;
const BoundaryRow = Schema.Struct({ seq: Schema.Number, bytes: Schema.Number });
const LatestRow = Schema.Struct({ seq: Schema.NullOr(Schema.Number) });
const ExistsRow = Schema.Struct({ found: Schema.Number });
const SpokenRow = Schema.Struct({ seq: Schema.Number, at: Schema.Number, conversationId: Bot.Id, event: Schema.String });
const LastRow = Schema.Struct({ event: Schema.String, at: Schema.Number, conversationId: Schema.String });
const CompactionRow = Schema.Struct({ start: Schema.Number, summary: Schema.String });
const DeliveryRow = Schema.Struct({ entry: Schema.String, turnId: Schema.String });
const MediaJson = Schema.fromJsonString(Schema.Array(Schema.String));
const encodeMedia = Schema.encodeEffect(MediaJson);
const AlertJson = Schema.NullOr(Schema.fromJsonString(Conversation.Alert));
const encodeAlert = Schema.encodeEffect(AlertJson);
const SpeechRow = Schema.Struct({ turnId: Schema.String, text: Schema.String, done: Schema.BooleanFromBit, media: MediaJson, files: MediaJson, alert: AlertJson });

const sameSpeech = (found: typeof SpeechRow.Type, turnId: string, speech: Speech): boolean =>
	found.turnId === turnId &&
	found.text === speech.text &&
	found.done === speech.done &&
	sameNames(found.media, speech.media) &&
	sameNames(found.files, speech.files) &&
	sameAlert(found.alert, speech.alert);

const sameAlert = (left: Conversation.Alert | null, right: Conversation.Alert | undefined): boolean => (left?.action ?? null) === (right?.action ?? null) && (left === null) === (right === undefined);

const sameNames = (left: readonly string[], right: readonly string[]): boolean => left.length === right.length && left.every((name, index) => name === right[index]);
const decodeMessages = Schema.decodeUnknownEffect(Schema.Array(MessageRow));
const decodeRecords = Schema.decodeUnknownEffect(Schema.Array(RecordRow));
const decodeSpoken = Schema.decodeUnknownEffect(Schema.Array(SpokenRow));
const decodeLast = Schema.decodeUnknownEffect(Schema.Array(LastRow));
const decodeCompactions = Schema.decodeUnknownEffect(Schema.Array(CompactionRow));
const decodeDeliveries = Schema.decodeUnknownEffect(Schema.Array(DeliveryRow));
const decodeSpeeches = Schema.decodeUnknownEffect(Schema.Array(SpeechRow));
const decodeSpending = Schema.decodeUnknownEffect(Schema.Array(Spending));
const decodeBoundaries = Schema.decodeUnknownEffect(Schema.Array(BoundaryRow));
const decodeLatest = Schema.decodeUnknownEffect(Schema.Array(LatestRow));
const decodeExists = Schema.decodeUnknownEffect(Schema.Array(ExistsRow));
const decodeSeqs = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ seq: Schema.Number })));
const decodeSources = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ botId: Bot.Id })));
const decodeCuts = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ botId: Bot.Id, turnId: Schema.String, entry: EntryJson })));

const recorded = (rows: readonly RecordRow[]) =>
	rows.flatMap(({ event, ...stamp }) => Option.toArray(Option.map(decodeEvent(event), (decoded): Conversation.Recorded => ({ ...stamp, event: decoded }))));

const make = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	const reactivity = yield* Reactivity.Reactivity;
	const random = yield* SecureRandom.SecureRandom;

	const keysOf = (conversationId: string) => [`records:${conversationId}`, "records"];

	const appendRecord = Effect.fnUntraced(function* (record: { conversationId: string; event: Conversation.Event; id?: string; turnId?: string; at?: number }) {
		const id = record.id ?? (yield* random.uuidV4());
		const at = record.at ?? (yield* Clock.currentTimeMillis);
		const event = yield* encodeEvent(record.event);
		yield* sql`INSERT INTO records ${sql.insert({
			conversationId: record.conversationId,
			id,
			turnId: record.turnId ?? null,
			at,
			kind: record.event.type,
			event,
		})} ON CONFLICT DO NOTHING`;
	});

	const appendItem = Effect.fnUntraced(function* (conversationId: string, item: Transcript.Item, id?: string) {
		const identity = id ?? (yield* random.uuidV4());
		const message = yield* encodeItem(item);
		yield* sql`INSERT INTO messages ${sql.insert({ conversationId, id: identity, message })} ON CONFLICT DO NOTHING`;
		return identity;
	});

	const turnWhere = (conversationId: string, active: boolean) => {
		if (active) {
			return sql`SELECT * FROM turns WHERE conversationId = ${conversationId} AND status IN ('running', 'stopping')`;
		}
		return sql`SELECT * FROM turns WHERE conversationId = ${conversationId} ORDER BY seq DESC LIMIT 1`;
	};

	const turnOf = Effect.fnUntraced(function* (conversationId: string, active: boolean) {
		const rows = yield* turnWhere(conversationId, active).pipe(Effect.flatMap(decodeTurns));
		return Option.fromNullishOr(rows[0]);
	});

	const rowsFrom = Effect.fnUntraced(function* (conversationId: string, from: number, to: number) {
		const rows = yield* sql`SELECT seq, id, message FROM messages WHERE conversationId = ${conversationId} AND seq >= ${from} AND seq < ${to} ORDER BY seq`.pipe(Effect.flatMap(decodeMessages));
		return rows.flatMap((row): readonly Transcript.Row[] => Option.match(decodeItem(row.message), {
			onNone: () => [],
			onSome: (item) => [{ seq: row.seq, id: row.id, item }],
		}));
	});

	const lastCut = Effect.fnUntraced(function* (conversationId: string) {
		const rows = yield* sql`SELECT start, summary FROM compactions WHERE conversationId = ${conversationId} ORDER BY seq DESC LIMIT 1`.pipe(Effect.flatMap(decodeCompactions));
		return Option.fromNullishOr(rows[0]);
	});

	const since = Effect.fnUntraced(function* (conversationId: string, cursor: number) {
		const rows = yield* sql`SELECT turnId, seq, at, event FROM records WHERE conversationId = ${conversationId} AND seq > ${cursor} ORDER BY seq`.pipe(Effect.flatMap(decodeRecords));
		return {
			cursor: rows.at(-1)?.seq ?? cursor,
			events: recorded(rows),
		};
	});

	const slice = Effect.fnUntraced(function* (conversationId: string, from: number, before: number) {
		const rows = yield* sql`SELECT turnId, seq, at, event FROM records WHERE conversationId = ${conversationId} AND seq >= ${from} AND seq < ${before} ORDER BY seq`.pipe(Effect.flatMap(decodeRecords));
		const exists = yield* sql`SELECT 1 AS found FROM records WHERE conversationId = ${conversationId} AND seq < ${from} LIMIT 1`.pipe(Effect.flatMap(decodeExists));
		return {
			cursor: rows.at(-1)?.seq ?? 0,
			earlier: exists.length > 0,
			events: recorded(rows),
		};
	});

	const turnAtOrBefore = Effect.fnUntraced(function* (conversationId: string, seq: number) {
		const rows = yield* sql`SELECT max(seq) AS seq FROM records WHERE conversationId = ${conversationId} AND kind = 'turn-started' AND seq <= ${seq}`.pipe(Effect.flatMap(decodeLatest));
		return rows[0]?.seq ?? 0;
	});

	const turnBefore = Effect.fnUntraced(function* (conversationId: string, before: number, budget: number) {
		const boundaries = yield* sql`
			SELECT seq, bytes FROM (
				SELECT seq, kind, sum(size) OVER (ORDER BY seq DESC) AS bytes FROM (
					SELECT seq, kind, length(event) AS size FROM records
					WHERE conversationId = ${conversationId} AND seq < ${before} ORDER BY seq DESC LIMIT ${SCAN_RECORDS}
				)
			) WHERE kind = 'turn-started' ORDER BY seq DESC`.pipe(Effect.flatMap(decodeBoundaries));
		const chosen = boundaries.findLast((row) => row.bytes <= budget) ?? boundaries[0];
		if (chosen !== undefined) {
			return chosen.seq;
		}
		return yield* turnAtOrBefore(conversationId, before - 1);
	});

	const priorAlert = Effect.fnUntraced(function* (conversationId: string, before: number) {
		const rows = yield* sql`
			SELECT turnId, seq, at, event FROM records
			WHERE conversationId = ${conversationId} AND kind = 'reply' AND seq < ${before}
				AND json_valid(event) AND json_type(event, '$.alert') = 'object'
			ORDER BY seq DESC LIMIT 1`.pipe(Effect.flatMap(decodeRecords));
		const row = rows[0];
		if (row === undefined) {
			return Option.none<Conversation.PriorAlert>();
		}
		const decoded = decodeEvent(row.event);
		if (Option.isNone(decoded) || decoded.value.type !== "reply" || !decoded.value.alert) {
			return Option.none<Conversation.PriorAlert>();
		}
		const { text, alert } = decoded.value;
		if (alert.action !== undefined) {
			const answered = yield* sql`
				SELECT 1 AS found FROM records
				WHERE conversationId = ${conversationId} AND kind = 'user' AND seq > ${row.seq} AND seq < ${before}
					AND json_valid(event) AND trim(json_extract(event, '$.text')) = ${alert.action}
				LIMIT 1`.pipe(Effect.flatMap(decodeExists));
			if (answered.length > 0) {
				return Option.none<Conversation.PriorAlert>();
			}
		}
		return Option.some({ seq: row.seq, text, alert });
	});

	const first = Effect.fnUntraced(function* (conversationId: string) {
		return yield* sql.withTransaction(Effect.gen(function* () {
			const start = yield* turnBefore(conversationId, Number.MAX_SAFE_INTEGER, FIRST_BYTES);
			const tail = yield* slice(conversationId, start, Number.MAX_SAFE_INTEGER);
			const needsAlert = tail.earlier && !tail.events.some(({ event }) => event.type === "reply" && event.alert !== undefined);
			const prior = needsAlert ? yield* priorAlert(conversationId, start) : Option.none();
			return { reset: true, ...tail, ...Option.isSome(prior) && { priorAlert: prior.value } } satisfies Conversation.Batch;
		})).pipe(failing("watch"));
	});

	const open = Effect.fn("Records.open")(function* (chat: Conversation.Chat) {
		yield* sql`INSERT INTO conversations ${sql.insert({ id: key(chat), botId: chat.botId, askedBy: chat.askedBy ?? null })} ON CONFLICT DO NOTHING`;
	}, failing("open"));

	const active = Effect.fn("Records.active")(function* (conversationId: string) {
		return yield* turnOf(conversationId, true);
	}, failing("active"));

	const lastTurns = Effect.gen(function* () {
		const rows = yield* sql`
			SELECT c.botId, t.* FROM conversations c
			JOIN turns t ON t.seq = (SELECT max(seq) FROM turns WHERE conversationId = c.id)
			WHERE c.askedBy IS NULL`.pipe(Effect.flatMap(decodeMainTurns));
		return new Map(rows.map((turn) => [turn.botId, turn]));
	}).pipe(failing("lastTurns"), Effect.withSpan("Records.lastTurns"));

	const latest = Effect.fn("Records.latest")(function* (conversationId: string) {
		return yield* turnOf(conversationId, false);
	}, failing("latest"));

	const window = Effect.fn("Records.window")(function* (conversationId: string) {
		const cut = yield* lastCut(conversationId);
		if (Option.isSome(cut)) {
			const rows = yield* rowsFrom(conversationId, cut.value.start, Number.MAX_SAFE_INTEGER);
			return { summary: Option.some(cut.value.summary), rows } satisfies Window;
		}
		const rows = yield* rowsFrom(conversationId, 0, Number.MAX_SAFE_INTEGER);
		const start = Transcript.summaryStart(rows.map((row) => row.item));
		return { summary: Option.none(), rows: rows.slice(start) } satisfies Window;
	}, failing("window"));

	const archive = Effect.fn("Records.archive")(function* (conversationId: string) {
		const cut = yield* lastCut(conversationId);
		if (Option.isSome(cut)) {
			return Transcript.ordered(yield* rowsFrom(conversationId, 0, cut.value.start));
		}
		const rows = yield* rowsFrom(conversationId, 0, Number.MAX_SAFE_INTEGER);
		const items = Transcript.ordered(rows);
		return items.slice(0, Transcript.summaryStart(items));
	}, failing("archive"));

	const compact = Effect.fn("Records.compact")(function* (conversationId: string, summary: string, keepFrom: number) {
		yield* reactivity.mutation(keysOf(conversationId), sql.withTransaction(Effect.gen(function* () {
			yield* sql`INSERT INTO compactions ${sql.insert({ conversationId, start: keepFrom, summary })}`;
			yield* sql`DELETE FROM provider_sessions WHERE conversationId = ${conversationId}`;
			yield* appendRecord({ conversationId, event: { type: "summary", text: summary } });
		})));
	}, failing("compact"));

	const lastOf = (row: { readonly event: string; readonly at: number } | undefined): Option.Option<Bot.LastMessage> => {
		if (!row) {
			return Option.none();
		}
		return Option.flatMap(decodeEvent(row.event), (event) => {
			if (event.type !== "reply" && event.type !== "user") {
				return Option.none();
			}
			return Option.some({ from: event.type === "user" ? "you" as const : "bot" as const, text: event.text.slice(0, 200), at: row.at });
		});
	};

	const lastMessage = Effect.fn("Records.lastMessage")(function* (conversationId: string) {
		const rows = yield* sql`SELECT event, at, conversationId FROM records WHERE conversationId = ${conversationId} AND kind IN ('reply', 'user') ORDER BY seq DESC LIMIT 1`.pipe(Effect.flatMap(decodeLast));
		return lastOf(rows[0]);
	}, failing("lastMessage"));

	const lastMessages = Effect.gen(function* () {
		const rows = yield* sql`
			SELECT r.event, r.at, r.conversationId FROM conversations c
			JOIN records r ON r.seq = (SELECT max(seq) FROM records WHERE conversationId = c.id AND kind IN ('reply', 'user'))
			WHERE c.askedBy IS NULL`.pipe(Effect.flatMap(decodeLast));
		const found = new Map<string, Bot.LastMessage>();
		for (const row of rows) {
			const last = lastOf(row);
			if (Option.isSome(last)) {
				found.set(row.conversationId, last.value);
			}
		}
		return found;
	}).pipe(failing("lastMessages"), Effect.withSpan("Records.lastMessages"));

	const sources = Effect.gen(function* () {
		const rows = yield* sql`
			SELECT c.botId FROM conversations c
			WHERE c.askedBy IS NULL AND EXISTS (
				SELECT 1 FROM records r WHERE r.conversationId = c.id AND r.kind = 'reply' AND r.turnId IS NOT NULL
				AND NOT EXISTS (SELECT 1 FROM records a WHERE a.turnId = r.turnId AND a.kind = 'answered' AND a.seq < r.seq)
			)`.pipe(Effect.flatMap(decodeSources));
		return new Set(rows.map((row) => row.botId));
	}).pipe(failing("sources"), Effect.withSpan("Records.sources"));

	const spoken = Effect.fn("Records.spoken")(function* (botId?: Bot.Id) {
		const scope = botId === undefined ? sql`c.askedBy IS NULL AND r.kind IN ('user', 'reply', 'external')` : sql`c.id = ${botId} AND c.askedBy IS NULL AND r.kind IN ('user', 'reply')`;
		const rows = yield* sql`
			SELECT r.seq, r.at, r.conversationId, r.event FROM records r
			JOIN conversations c ON c.id = r.conversationId
			WHERE ${scope}
			ORDER BY r.seq DESC`.pipe(Effect.flatMap(decodeSpoken));
		return rows.flatMap((row) => Option.toArray(Option.map(decodeEvent(row.event), (event): Search.Spoken => ({ botId: row.conversationId, seq: row.seq, at: row.at, event }))));
	}, failing("spoken"));

	const changes = (conversationId: string) => reactivity.stream([`records:${conversationId}`], Effect.void).pipe(Stream.mapError((cause) => new Failed({ operation: "changes", cause })));

	const earlier = Effect.fn("Records.earlier")(function* (conversationId: string, range: Range) {
		return yield* sql.withTransaction(Effect.gen(function* () {
			const fitted = yield* turnBefore(conversationId, range.before, PAGE_BYTES);
			const start = range.until === undefined ? fitted : Math.min(fitted, yield* turnAtOrBefore(conversationId, range.until));
			const { earlier: more, events } = yield* slice(conversationId, start, range.before);
			return { earlier: more, events } satisfies Conversation.Page;
		}));
	}, failing("earlier"));

	const watch = (conversationId: string): Stream.Stream<Conversation.Batch, Failed> => Stream.unwrap(Effect.gen(function* () {
		const snapshot = yield* first(conversationId);
		const cursor = yield* Ref.make(snapshot.cursor);
		const next = Effect.gen(function* () {
			const from = yield* Ref.get(cursor);
			const batch = yield* since(conversationId, from);
			yield* Ref.set(cursor, batch.cursor);
			return { reset: false, cursor: batch.cursor, earlier: false, events: batch.events } satisfies Conversation.Batch;
		}).pipe(failing("watch"));
		const later = reactivity.stream([`records:${conversationId}`], next).pipe(Stream.filter((batch) => batch.events.length > 0));
		return Stream.concat(Stream.make(snapshot), later);
	}));

	const emit = Effect.fn("Records.emit")(function* (conversationId: string, event: Conversation.Event, turnId?: string) {
		yield* reactivity.mutation(keysOf(conversationId), appendRecord({ conversationId, event, ...turnId !== undefined && { turnId } }));
	}, failing("emit"));

	const accepted = Effect.fn("Records.accepted")(function* (conversationId: string, id: string, entry: Transcript.Entry) {
		const rows = yield* sql`SELECT entry, turnId FROM deliveries WHERE conversationId = ${conversationId} AND id = ${id}`.pipe(Effect.flatMap(decodeDeliveries));
		const existing = rows[0];
		if (!existing) {
			return Option.none<string>();
		}
		const stored = decodeEntryJson(existing.entry);
		const same = Option.exists(stored, (value) => JSON.stringify(value) === JSON.stringify(entry));
		if (!same) {
			return yield* new Refused({ reason: "Esta entrega já existe com outro conteúdo." });
		}
		return Option.some(existing.turnId);
	}, refusing("accepted"));

	const start = Effect.fn("Records.start")(function* (conversationId: string, id: string, entry: Transcript.Entry) {
		const turnId = yield* random.uuidV4();
		const at = yield* Clock.currentTimeMillis;
		const stored = yield* encodeEntry(entry);
		yield* reactivity.mutation(keysOf(conversationId), sql.withTransaction(Effect.gen(function* () {
			const running = yield* turnOf(conversationId, true);
			if (Option.isSome(running)) {
				return yield* new Refused({ reason: "O turno anterior ainda não terminou de parar." });
			}
			yield* sql`INSERT INTO turns ${sql.insert({ id: turnId, conversationId, status: "running", startedAt: at })}`;
			yield* sql`INSERT INTO deliveries ${sql.insert({ conversationId, id, entry: stored, turnId })}`;
			yield* appendRecord({ conversationId, turnId, event: { type: "turn-started" } });
			yield* appendRecord({ conversationId, turnId, id: `entry:${id}`, event: Facts.entryEvent(entry), at });
			yield* appendItem(conversationId, { kind: "entry", text: Transcript.entryText(entry), at }, `entry:${id}`);
		})));
		return turnId;
	}, refusing("start"));

	const speak = Effect.fn("Records.speak")(function* (conversationId: string, turnId: string, speech: Speech) {
		yield* reactivity.mutation(keysOf(conversationId), sql.withTransaction(Effect.gen(function* () {
			const existing = yield* sql`SELECT turnId, text, done, media, files, alert FROM speeches WHERE conversationId = ${conversationId} AND callId = ${speech.id}`.pipe(Effect.flatMap(decodeSpeeches));
			const found = existing[0];
			if (found) {
				if (!sameSpeech(found, turnId, speech)) {
					return yield* new Refused({ reason: "Esta fala já foi enviada com outro conteúdo." });
				}
				return;
			}
			const running = yield* turnOf(conversationId, true);
			if (!Option.exists(running, (turn) => turn.id === turnId && turn.status === "running")) {
				return yield* new Refused({ reason: "Este turno já foi interrompido." });
			}
			if (Option.exists(running, (turn) => turn.finalSpeech !== null)) {
				return yield* new Refused({ reason: "A fala final deste turno já foi enviada." });
			}
			const at = yield* Clock.currentTimeMillis;
			yield* sql`INSERT INTO speeches ${sql.insert({
				conversationId,
				turnId,
				callId: speech.id,
				text: speech.text,
				done: speech.done ? 1 : 0,
				media: yield* encodeMedia(speech.media),
				files: yield* encodeMedia(speech.files),
				alert: yield* encodeAlert(speech.alert ?? null),
			})}`;
			if (speech.via !== undefined) {
				yield* appendRecord({
					conversationId,
					turnId,
					at,
					event: { type: "answered", peer: speech.via, text: speech.text, failed: false },
				});
			}
			const said = `${Facts.SPEECH_PREFIX}${speech.id}`;
			const attachments = [...speech.media, ...speech.files];
			yield* appendItem(conversationId, {
				kind: "assistant",
				text: "",
				calls: [{ id: said, name: Facts.SPEAK, input: { text: speech.text, done: speech.done, ...attachments.length > 0 && { attachments }, ...speech.alert !== undefined && { alert: speech.alert } } }],
				cut: true,
				at,
			}, said);
			yield* appendRecord({
				conversationId,
				turnId,
				id: `speech:${turnId}:${speech.id}`,
				at,
				event: { type: "reply", text: speech.text, media: speech.media, files: speech.files, ...speech.alert !== undefined && { alert: speech.alert } },
			});
			if (speech.done) {
				yield* sql`UPDATE turns SET finalSpeech = ${speech.id} WHERE id = ${turnId}`;
			}
		})));
	}, refusing("speak"));

	const assistant = Effect.fn("Records.assistant")(function* (conversationId: string, item: Transcript.Assistant) {
		return yield* appendItem(conversationId, item);
	}, failing("assistant"));

	const resultIn = Effect.fnUntraced(function* (conversationId: string, id: string, item: Transcript.Result) {
		const running = yield* turnOf(conversationId, true);
		yield* appendItem(conversationId, item, id);
		const call = { id: Transcript.callKeyOf(id), name: item.name };
		const events = Facts.resultEvents(call, item.output, item.failed);
		for (const [index, event] of events.entries()) {
			yield* appendRecord({ conversationId, id: `${id}:${index}`, event, ...Option.isSome(running) && { turnId: running.value.id } });
		}
	});

	const result = Effect.fn("Records.result")(function* (conversationId: string, id: string, item: Transcript.Result) {
		yield* reactivity.mutation(keysOf(conversationId), sql.withTransaction(resultIn(conversationId, id, item)));
	}, failing("result"));

	const seal = Effect.fn("Records.seal")(function* (conversationId: string) {
		const last = yield* sql`SELECT coalesce(max(seq), 0) AS seq FROM messages WHERE conversationId = ${conversationId} AND json_extract(message, '$.kind') = 'entry'`.pipe(Effect.flatMap(decodeSeqs));
		const rows = yield* rowsFrom(conversationId, last[0]?.seq ?? 0, Number.MAX_SAFE_INTEGER);
		const latest = yield* turnOf(conversationId, false);
		const open = Transcript.unanswered(rows, Option.isSome(latest) ? latest.value.interruptedBy : null);
		if (open.length === 0) {
			return;
		}
		yield* reactivity.mutation(keysOf(conversationId), sql.withTransaction(Effect.forEach(open, (entry) => resultIn(conversationId, entry.id, entry.item), { discard: true })));
	}, failing("seal"));

	const cancel = Effect.fn("Records.cancel")(function* (conversationId: string, reason: Conversation.Interruption) {
		yield* sql.withTransaction(Effect.gen(function* () {
			const running = yield* turnOf(conversationId, true);
			if (Option.isNone(running)) {
				return;
			}
			const by = interruption(running.value.interruptedBy, reason);
			yield* sql`UPDATE turns SET status = 'stopping', interruptedBy = ${by} WHERE id = ${running.value.id}`;
		}));
	}, failing("cancel"));

	const finish = Effect.fn("Records.finish")(function* (conversationId: string, turnId: string, failure: Option.Option<string>) {
		yield* reactivity.mutation(keysOf(conversationId), sql.withTransaction(Effect.gen(function* () {
			const running = yield* turnOf(conversationId, true);
			if (Option.isNone(running) || running.value.id !== turnId) {
				return;
			}
			const { status, event } = completion(running.value, failure);
			yield* sql`UPDATE turns SET status = ${status}, failure = ${status === "failed" ? Option.getOrNull(failure) : null} WHERE id = ${turnId}`;
			yield* appendRecord({ conversationId, turnId, event });
		})));
	}, failing("finish"));

	const recover = Effect.fn("Records.recover")(function* (conversationId: string) {
		yield* reactivity.mutation(keysOf(conversationId), sql.withTransaction(Effect.gen(function* () {
			const running = yield* turnOf(conversationId, true);
			const by = Option.map(running, (turn) => ({ id: turn.id, reason: turn.interruptedBy ?? "shutdown" }));
			if (Option.isSome(by)) {
				yield* sql`UPDATE turns SET status = 'interrupted', interruptedBy = ${by.value.reason} WHERE id = ${by.value.id}`;
			}
			const approvals = yield* sql`SELECT turnId, seq, at, event FROM records WHERE conversationId = ${conversationId} AND kind IN ('approval', 'approval-resolved') ORDER BY seq`.pipe(Effect.flatMap(decodeRecords));
			const events = approvals.flatMap((row) => Option.toArray(decodeEvent(row.event)));
			const pending = new Set<string>();
			for (const event of events) {
				if (event.type === "approval") {
					pending.add(event.approval.id);
				}
				if (event.type === "approval-resolved") {
					pending.delete(event.id);
				}
			}
			for (const id of pending) {
				yield* appendRecord({ conversationId, event: { type: "approval-resolved", id, outcome: "denied" } });
			}
			if (Option.isSome(by)) {
				yield* appendRecord({ conversationId, turnId: by.value.id, event: { type: "turn-cancelled", reason: by.value.reason } });
			}
		})));
	}, failing("recover"));

	const delegations = sql`
		SELECT c.askedBy AS botId, c.botId AS peer, b.name, d.id, t.id AS source
		FROM conversations c JOIN bots b ON b.id = c.botId JOIN deliveries d ON d.conversationId = c.id
		JOIN turns t ON t.id = json_extract(d.entry, '$.source') AND t.conversationId = c.askedBy
		WHERE c.askedBy IS NOT NULL AND t.status = 'finished'
			AND NOT EXISTS (SELECT 1 FROM deliveries a WHERE a.conversationId = c.askedBy AND a.id = 'answer:' || d.id)
			AND NOT EXISTS (SELECT 1 FROM turns n JOIN deliveries x ON x.turnId = n.id
				WHERE n.conversationId = c.askedBy AND n.seq > t.seq AND json_extract(x.entry, '$.kind') <> 'answer')
		ORDER BY d.seq`.pipe(Effect.flatMap(decodeDelegations), failing("unfinished"));

	const unfinished = sql`
			SELECT c.botId AS botId, t.id AS turnId, d.entry AS entry FROM conversations c
			JOIN turns t ON t.seq = (SELECT max(seq) FROM turns WHERE conversationId = c.id)
			JOIN deliveries d ON d.turnId = t.id
			WHERE c.askedBy IS NULL
				AND json_extract(d.entry, '$.kind') <> 'routine'
				AND (
					(t.status IN ('running', 'stopping') AND (t.interruptedBy IS NULL OR t.interruptedBy = 'shutdown'))
					OR (t.status = 'interrupted' AND t.interruptedBy = 'shutdown')
				)`.pipe(Effect.flatMap(decodeCuts), failing("unfinished"), Effect.withSpan("Records.unfinished"));

	const answerFor = Effect.fn("Records.answerFor")(function* (chat: Conversation.Chat, id: string) {
		const conversationId = key(chat);
		const turns = yield* sql`SELECT t.* FROM deliveries d JOIN turns t ON t.id = d.turnId WHERE d.conversationId = ${conversationId} AND d.id = ${id}`.pipe(Effect.flatMap(decodeTurns));
		const turn = turns[0];
		const answered = chat.askedBy !== undefined && turn?.finalSpeech != null;
		if (!turn || (turn.status === "running" && !answered) || turn.status === "stopping") {
			return Option.none<Outcome>();
		}
		const replies = yield* sql`SELECT turnId, seq, at, event FROM records WHERE turnId = ${turn.id} AND kind = 'reply' ORDER BY seq DESC LIMIT 1`.pipe(Effect.flatMap(decodeRecords));
		const reply = Option.flatMap(Option.fromNullishOr(replies[0]), (row) => decodeEvent(row.event));
		const text = Option.match(reply, { onNone: () => "", onSome: (event) => event.type === "reply" ? event.text : "" });
		const media = Option.match(reply, { onNone: () => [], onSome: (event): readonly string[] => event.type === "reply" ? event.media : [] });
		const files = Option.match(reply, { onNone: () => [], onSome: (event): readonly string[] => event.type === "reply" ? event.files : [] });
		const failure = turn.failure ?? (turn.status === "interrupted" ? "O trabalho foi parado." : null);
		return Option.some({ failure, text, media, files });
	}, failing("answerFor"));

	const spend = Effect.fn("Records.spend")(function* (conversationId: string, turnId: string, spent: Spend) {
		const at = yield* Clock.currentTimeMillis;
		yield* sql`INSERT INTO spends ${sql.insert({ turnId, conversationId, at, ...spent })} ON CONFLICT (turnId) DO UPDATE SET input = input + excluded.input, output = output + excluded.output, cached = cached + excluded.cached, at = excluded.at`;
	}, failing("spend"));

	const spent = Effect.fn("Records.spent")(function* (since: number) {
		return yield* sql`
			SELECT c.botId AS botId, count(*) AS turns, sum(s.input) AS input, sum(s.output) AS output, sum(s.cached) AS cached, max(s.at) AS last
			FROM spends s JOIN conversations c ON c.id = s.conversationId
			WHERE s.at >= ${since}
			GROUP BY c.botId`.pipe(Effect.flatMap(decodeSpending));
	}, failing("spent"));

	const session = Effect.fn("Records.session")(function* (conversationId: string) {
		const rows = yield* sql`SELECT provider, account, modelId, sessionId, instructionsHash, memoryHash, covered FROM provider_sessions WHERE conversationId = ${conversationId}`.pipe(Effect.flatMap(decodeSessions));
		return Option.map(Option.fromNullishOr(rows[0]), (row): Session => ({ ...row, account: row.account ?? row.provider }));
	}, failing("session"));

	const keepSession = Effect.fn("Records.keepSession")(function* (conversationId: string, kept: Omit<Session, "covered">) {
		yield* sql`
			INSERT INTO provider_sessions (conversationId, provider, account, modelId, sessionId, instructionsHash, memoryHash, covered)
			VALUES (${conversationId}, ${kept.provider}, ${kept.account}, ${kept.modelId}, ${kept.sessionId}, ${kept.instructionsHash}, ${kept.memoryHash},
				(SELECT coalesce(max(seq), 0) FROM messages WHERE conversationId = ${conversationId}))
			ON CONFLICT (conversationId) DO UPDATE SET provider = excluded.provider, account = excluded.account,
				modelId = excluded.modelId, sessionId = excluded.sessionId, instructionsHash = excluded.instructionsHash, memoryHash = excluded.memoryHash, covered = excluded.covered`;
	}, failing("keepSession"));

	const dropSession = Effect.fn("Records.dropSession")(function* (conversationId: string) {
		yield* sql`DELETE FROM provider_sessions WHERE conversationId = ${conversationId}`;
	}, failing("dropSession"));

	return Service.of({
		open, active, latest, lastTurns, window, archive, compact, lastMessage, lastMessages, sources, spoken, watch, earlier, changes, emit, accepted, start,
		speak, assistant, result, seal, cancel, finish, recover, unfinished, delegations, spend, spent, answerFor, session, keepSession, dropSession,
	});
});

export const layer = Layer.effect(Service, make);
