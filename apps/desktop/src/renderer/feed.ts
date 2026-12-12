import * as Conversation from "@mimo/contracts/conversation";
import * as Schema from "effect/Schema";

export const Result = Schema.Struct({ text: Schema.String, failed: Schema.Boolean });
export type Result = typeof Result.Type;

const Outcome = Schema.Literals(["approved", "denied"]);

export const Row = Schema.Union([
	Schema.Struct({ kind: Schema.Literal("you"), seq: Schema.Number, at: Schema.Number, from: Schema.NullOr(Schema.String), text: Schema.String, images: Schema.Array(Schema.String) }),
	Schema.Struct({
		kind: Schema.Literal("reply"),
		at: Schema.NullOr(Schema.Number),
		seq: Schema.Number,
		text: Schema.String,
		media: Schema.Array(Schema.String),
		files: Schema.Array(Schema.String),
		alert: Schema.NullOr(Conversation.Alert),
		reminderAt: Schema.NullOr(Schema.Number),
	}),
	Schema.Struct({ kind: Schema.Literal("summary"), text: Schema.String }),
	Schema.Struct({ kind: Schema.Literal("routine"), seq: Schema.Number, at: Schema.Number, name: Schema.String, prompt: Schema.String }),
	Schema.Struct({ kind: Schema.Literal("resumed") }),
	Schema.Struct({ kind: Schema.Literal("asked"), peer: Schema.String, prompt: Schema.String }),
	Schema.Struct({ kind: Schema.Literal("answered"), peer: Schema.String, text: Schema.String, failed: Schema.Boolean }),
	Schema.Struct({
		kind: Schema.Literal("tool"),
		seq: Schema.Number,
		id: Schema.String,
		name: Schema.String,
		input: Schema.Unknown,
		result: Schema.NullOr(Result),
		at: Schema.Number,
		settledAt: Schema.NullOr(Schema.Number),
	}),
	Schema.Struct({ kind: Schema.Literal("approval"), seq: Schema.Number, approval: Conversation.Approval, outcome: Schema.NullOr(Outcome) }),
	Schema.Struct({ kind: Schema.Literal("warning"), text: Schema.String }),
	Schema.Struct({ kind: Schema.Literal("error"), text: Schema.String, detail: Schema.optionalKey(Schema.Boolean) }),
	Schema.Struct({ kind: Schema.Literal("stopped") }),
]);
export type Row = typeof Row.Type;

const Turn = Schema.Literals(["idle", "thinking", "working", "waiting"]);
type Turn = typeof Turn.Type;

export const schema = Schema.Struct({
	ready: Schema.Boolean,
	priorAlert: Schema.NullOr(Conversation.PriorAlert),
	cursor: Schema.Number,
	oldest: Schema.Number,
	earlier: Schema.Boolean,
	rows: Schema.Array(Row),
	turn: Turn,
	routine: Schema.Boolean,
	awaiting: Schema.NullOr(Schema.String),
	startedAt: Schema.NullOr(Schema.Number),
});
export type Feed = typeof schema.Type;

export const Earlier = Schema.Struct({
	joinsAt: Schema.Number,
	oldest: Schema.Number,
	earlier: Schema.Boolean,
	rows: Schema.Array(Row),
});
export type Earlier = typeof Earlier.Type;

export const Failure = Schema.Struct({ at: Schema.Int, text: Schema.String });
export type Failure = typeof Failure.Type;

export const empty: Feed = { ready: false, priorAlert: null, cursor: 0, oldest: 0, earlier: false, rows: [], turn: "idle", routine: false, awaiting: null, startedAt: null };

type Type = Conversation.Event["type"];
type Of<T extends Type> = Extract<Conversation.Event, { type: T }>;
interface Stamp {
	readonly routine: boolean;
	readonly seq: number;
	readonly at: number;
}

type Edit<Event> = (rows: Row[], event: Event, stamp: Stamp) => boolean;
type Edits = { readonly [T in Type]: Edit<Of<T>> };

const MCP_PREFIX = /^mcp__.+?__/u;

const bareName = (name: string): string => name.replace(MCP_PREFIX, "");

const adds = <Event>(make: (event: Event, stamp: Stamp) => Row | null): Edit<Event> => (rows, event, stamp) => {
	const row = make(event, stamp);
	if (row === null) {
		return false;
	}
	rows.push(row);
	return true;
};

const unchanged = (): boolean => false;

const settleTool = (rows: Row[], call: Pick<Of<"tool-result">, "id" | "toolName">, result: Result, stamp: Stamp): boolean => {
	const index = rows.findLastIndex((row) => row.kind === "tool" && row.id === call.id);
	const row = rows[index];
	if (row?.kind !== "tool") {
		rows.push({ kind: "tool", seq: stamp.seq, id: call.id, name: bareName(call.toolName), input: undefined, result, at: stamp.at, settledAt: stamp.at });
		return true;
	}
	rows[index] = { ...row, result, settledAt: stamp.at };
	return true;
};

const resolveApproval = (rows: Row[], event: Of<"approval-resolved">): boolean => {
	const at = rows.findLastIndex((row) => row.kind === "approval" && row.approval.id === event.id && row.outcome === null);
	const row = rows[at];
	if (row?.kind !== "approval") {
		return false;
	}
	rows[at] = { ...row, outcome: event.outcome };
	return true;
};

const EDITS: Edits = {
	user: adds((event, { seq, at }) => ({ kind: "you", seq, at, from: null, text: event.text, images: event.images })),
	external: adds((event, { seq, at }) => ({ kind: "you", seq, at, from: event.from, text: event.text, images: event.images })),
	summary: adds((event) => ({ kind: "summary", text: event.text })),
	warning: adds((event) => ({ kind: "warning", text: event.text })),
	routine: adds((event, { seq, at }) => ({ kind: "routine", seq, at, name: event.name, prompt: event.prompt })),
	resumed: adds(() => ({ kind: "resumed" })),
	reply: adds((event, { seq, at }) =>
		event.text || event.media.length > 0 || event.files.length > 0
			? { kind: "reply", seq, at, text: event.text, media: event.media, files: event.files, alert: event.alert ?? null, reminderAt: event.reminderAt ?? null }
			: null),
	tool: adds((event, { seq, at }) => ({ kind: "tool", seq, id: event.id, name: bareName(event.toolName), input: event.input, result: null, at, settledAt: null })),
	asked: adds((event) => ({ kind: "asked", peer: event.peer, prompt: event.prompt })),
	answered: adds((event) => ({ kind: "answered", peer: event.peer, text: event.text, failed: event.failed })),
	"tool-result": (rows, event, stamp) => settleTool(rows, event, { text: event.output, failed: false }, stamp),
	"tool-warned": adds((event) => ({ kind: "warning", text: event.message })),
	"tool-failed": (rows, event, stamp) => settleTool(rows, event, { text: event.message, failed: true }, stamp),
	approval: adds((event, { seq }) => ({ kind: "approval", seq, approval: event.approval, outcome: null })),
	"approval-resolved": resolveApproval,
	usage: unchanged,
	"turn-started": unchanged,
	"turn-finished": unchanged,
	"turn-failed": (rows, event, { routine }) => {
		const legacy = routine && event.message === Conversation.NO_FINAL;
		const calls = legacy ? rows.slice(rows.findLastIndex((row) => row.kind === "routine") + 1).filter((row) => row.kind === "tool") : [];
		rows.push({ kind: "error", text: event.message, detail: calls.length > 0 && calls.every((call) => call.result?.failed === false) });
		return true;
	},
	"turn-cancelled": adds((event) => (event.reason === "user" ? { kind: "stopped" } : null)),
};

const TURN_AFTER: Partial<Record<Type, Turn>> = {
	"turn-started": "thinking",
	approval: "waiting",
	"approval-resolved": "thinking",
	"turn-finished": "idle",
	"turn-failed": "idle",
	"turn-cancelled": "idle",
};

const edit = <T extends Type>(rows: Row[], type: T, event: Of<T>, stamp: Stamp): boolean => {
	const apply: Edit<Of<T>> = EDITS[type];
	return apply(rows, event, stamp);
};

const turnAfter = (turn: Turn, event: Conversation.Event): Turn => {
	if (event.type === "tool" && turn === "thinking") {
		return "working";
	}
	return TURN_AFTER[event.type] ?? turn;
};

const applyEvents = (feed: Feed, events: readonly Conversation.Recorded[]): Feed => {
	const rows = [...feed.rows];
	let changed = false;
	let turn = feed.turn;
	let routine = feed.routine;
	let startedAt = feed.startedAt;
	let awaiting = feed.awaiting;
	for (const { seq, at, event, turnId } of events) {
		if (event.type === "turn-started") {
			awaiting = turnId;
		}
		if (event.type === "reply" && turnId === awaiting) {
			awaiting = null;
		}
		routine = routine || (event.type === "routine" && !event.checked);
		changed = edit(rows, event.type, event, { seq, at, routine }) || changed;
		turn = turnAfter(turn, event);
		if (event.type === "turn-started" || event.type === "approval-resolved") {
			startedAt = at;
		}
		if (turn === "idle") {
			routine = false;
			awaiting = null;
			startedAt = null;
		}
	}
	if (changed) {
		return { ...feed, ready: true, rows, turn, routine, startedAt, awaiting };
	}
	return { ...feed, ready: true, turn, routine, startedAt, awaiting };
};

export const apply = (feed: Feed, batch: Conversation.Batch): Feed => {
	if (!batch.reset && batch.cursor <= feed.cursor) {
		return feed;
	}
	if (batch.reset) {
		return { ...applyEvents(empty, batch.events), priorAlert: batch.priorAlert ?? null, cursor: batch.cursor, oldest: batch.events[0]?.seq ?? 0, earlier: batch.earlier };
	}
	return { ...applyEvents(feed, batch.events), cursor: batch.cursor };
};

const applies = (feed: Feed, older: Earlier | null): older is Earlier => older !== null && older.joinsAt === feed.oldest;

export const joined = (feed: Feed, older: Earlier | null): { readonly feed: Feed; readonly shift: number } => {
	if (!applies(feed, older)) {
		return { feed, shift: 0 };
	}
	return { feed: { ...feed, rows: [...older.rows, ...feed.rows], oldest: older.oldest, earlier: older.earlier }, shift: older.rows.length };
};

export const extend = (feed: Feed, older: Earlier | null, page: Conversation.Page): Earlier => {
	const base = applies(feed, older) ? older : { joinsAt: feed.oldest, oldest: feed.oldest, earlier: feed.earlier, rows: [] };
	return {
		joinsAt: base.joinsAt,
		oldest: page.events[0]?.seq ?? base.oldest,
		earlier: page.earlier,
		rows: [...applyEvents(empty, page.events).rows, ...base.rows],
	};
};

export const warn = (feed: Feed, text: string): Feed => {
	const last = feed.rows.at(-1);
	if (last?.kind === "warning" && last.text === text) {
		return feed;
	}
	return { ...feed, ready: true, rows: [...feed.rows, { kind: "warning", text }] };
};

export const withPreview = (feed: Feed, preparing: Conversation.Preparing): readonly Row[] => {
	if (preparing?.kind !== "answer" || feed.awaiting !== preparing.turnId) {
		return feed.rows;
	}
	return [...feed.rows, { kind: "reply", seq: 0, at: null, text: preparing.text, media: [], files: [], alert: null, reminderAt: null }];
};

export const withFailures = (rows: readonly Row[], failures: readonly Failure[]): readonly Row[] => {
	if (failures.length === 0) {
		return rows;
	}
	const errors = (match: (at: number) => boolean): readonly Row[] =>
		failures.filter((failure) => match(failure.at)).map((failure): Row => ({ kind: "error", text: failure.text }));
	return [
		...rows.flatMap((row, index): readonly Row[] => [...errors((at) => at === index), row]),
		...errors((at) => at >= rows.length),
	];
};

const PAGE_ROWS = 40;
const PAGE_CHARACTERS = 6000;

export const pageStart = (rows: readonly Row[], end: number): number => {
	let start = end;
	let characters = 0;
	while (start > 0 && end - start < PAGE_ROWS && characters < PAGE_CHARACTERS) {
		start -= 1;
		const row = rows[start];
		if (row !== undefined && "text" in row) {
			characters += row.text.length;
		}
	}
	return start;
};
