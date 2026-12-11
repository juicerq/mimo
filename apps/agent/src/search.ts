import type * as Bot from "@mimo/contracts/bot";
import type * as Conversation from "@mimo/contracts/conversation";
import * as Search from "@mimo/contracts/search";

const BOTS = 6;
const MESSAGES = 40;
const LEAD = 60;
const SNIPPET = 180;
const PURPOSE = 110;
const ELLIPSIS = "…";

export interface Candidate {
	readonly id: Bot.Id;
	readonly name: string;
	readonly purpose: string | null;
}

export interface Spoken {
	readonly botId: Bot.Id;
	readonly seq: number;
	readonly at: number;
	readonly event: Conversation.Event;
}

interface Query {
	readonly terms: readonly string[];
	readonly bot: string | null;
}

type Range = readonly [number, number];

interface Folded {
	readonly text: string;
	readonly starts: readonly number[];
	readonly ends: readonly number[];
}

const fold = (text: string): Folded => {
	const starts: number[] = [];
	const ends: number[] = [];
	let folded = "";
	let index = 0;
	for (const char of text) {
		const plain = char.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();
		for (let unit = 0; unit < plain.length; unit += 1) {
			starts.push(index);
			ends.push(index + char.length);
		}
		folded += plain;
		index += char.length;
	}
	return { text: folded, starts, ends };
};

const plain = (text: string): string =>
	text
		.replaceAll(/^\s*(?:#{1,6}|>|[-*+]|\d+\.)\s+/gmu, "")
		.replaceAll(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
		.replaceAll(/\*\*|__|~~|`/gu, "")
		.replaceAll(/\s+/gu, " ")
		.trim();

const parse = (input: string): Query => {
	const words = fold(input.trim()).text.split(/\s+/u).filter((word) => word !== "");
	const scope = words.find((word) => word.startsWith("@") && word.length > 1);
	return {
		terms: words.filter((word) => word !== scope),
		bot: scope === undefined ? null : scope.slice(1),
	};
};

const covers = (folded: Folded, terms: readonly string[]): boolean => terms.every((term) => folded.text.includes(term));

const merged = (ranges: readonly Range[]): readonly Range[] =>
	ranges.toSorted((left, right) => left[0] - right[0]).reduce<Range[]>((all, range) => {
		const last = all.at(-1);
		if (last !== undefined && range[0] <= last[1]) {
			all[all.length - 1] = [last[0], Math.max(last[1], range[1])];
			return all;
		}
		all.push(range);
		return all;
	}, []);

const ranges = (folded: Folded, terms: readonly string[]): readonly Range[] => {
	const found: Range[] = [];
	for (const term of terms) {
		let at = folded.text.indexOf(term);
		while (at !== -1) {
			const start = folded.starts[at];
			const end = folded.ends[at + term.length - 1];
			if (start !== undefined && end !== undefined) {
				found.push([start, end]);
			}
			at = folded.text.indexOf(term, at + term.length);
		}
	}
	return merged(found);
};

const parts = (text: string, found: readonly Range[], from: number, to: number): readonly Search.Part[] => {
	const out: Search.Part[] = [];
	let cursor = from;
	for (const [start, end] of found) {
		if (end <= from || start >= to) {
			continue;
		}
		const lower = Math.max(start, from);
		const upper = Math.min(end, to);
		if (lower > cursor) {
			out.push({ text: text.slice(cursor, lower), hit: false });
		}
		out.push({ text: text.slice(lower, upper), hit: true });
		cursor = upper;
	}
	if (cursor < to) {
		out.push({ text: text.slice(cursor, to), hit: false });
	}
	return out;
};

const around = (text: string, found: readonly Range[], length: number): readonly Search.Part[] => {
	const first = found[0]?.[0] ?? 0;
	const rough = Math.max(0, first - LEAD);
	const space = rough > 0 ? text.indexOf(" ", rough) : -1;
	const from = space !== -1 && space < first ? space + 1 : rough;
	const to = Math.min(text.length, from + length);
	return [
		...(from > 0 ? [{ text: ELLIPSIS, hit: false }] : []),
		...parts(text, found, from, to),
		...(to < text.length ? [{ text: ELLIPSIS, hit: false }] : []),
	];
};

const SPEAKERS: Readonly<Record<Conversation.Event["type"], Search.Speaker | null>> = {
	user: "you",
	external: "other",
	reply: "bot",
	summary: null,
	warning: null,
	routine: null,
	resumed: null,
	tool: null,
	asked: null,
	answered: null,
	"tool-result": null,
	"tool-warned": null,
	"tool-failed": null,
	approval: null,
	"approval-resolved": null,
	usage: null,
	"turn-started": null,
	"turn-finished": null,
	"turn-failed": null,
	"turn-cancelled": null,
};

const spoken = (event: Conversation.Event): { readonly speaker: Search.Speaker; readonly text: string } | null => {
	const speaker = SPEAKERS[event.type];
	if (speaker === null || !("text" in event)) {
		return null;
	}
	return { speaker, text: event.text };
};

const allowed = (bots: readonly Candidate[], query: Query): ReadonlySet<Bot.Id> => {
	if (query.bot === null) {
		return new Set(bots.map((bot) => bot.id));
	}
	const scope = query.bot;
	return new Set(bots.filter((bot) => fold(bot.name).text.includes(scope)).map((bot) => bot.id));
};

const botHits = (bots: readonly Candidate[], query: Query, scope: ReadonlySet<Bot.Id>): readonly Search.BotHit[] => {
	if (query.terms.length === 0 && query.bot === null) {
		return [];
	}
	return bots
		.filter((bot) => scope.has(bot.id))
		.flatMap((bot): readonly { readonly rank: number; readonly hit: Search.BotHit }[] => {
			const name = fold(bot.name);
			const purpose = bot.purpose === null ? null : fold(bot.purpose);
			const text = fold(`${name.text} ${purpose?.text ?? ""}`);
			if (!covers(text, query.terms)) {
				return [];
			}
			const named = ranges(name, query.terms);
			const described = purpose === null || bot.purpose === null ? null : ranges(purpose, query.terms);
			return [{
				rank: query.terms.length > 0 && name.text.startsWith(query.terms[0] ?? "") ? 0 : 1,
				hit: {
					botId: bot.id,
					name: parts(bot.name, named, 0, bot.name.length),
					purpose: bot.purpose === null || described === null ? null : around(bot.purpose, described, PURPOSE),
				},
			}];
		})
		.toSorted((left, right) => left.rank - right.rank)
		.slice(0, BOTS)
		.map(({ hit }) => hit);
};

const newer = (left: Search.MessageHit, right: Search.MessageHit): boolean => left.at > right.at || (left.at === right.at && left.seq > right.seq);

const repeated = (kept: Search.MessageHit, other: Search.MessageHit): Search.MessageHit => {
	const latest = newer(other, kept) ? other : kept;
	return { ...latest, count: kept.count + other.count };
};

const messageHits = (bots: readonly Candidate[], rows: readonly Spoken[], query: Query, scope: ReadonlySet<Bot.Id>) => {
	if (query.terms.length === 0) {
		return { hits: [], total: 0 };
	}
	const names = new Map(bots.map((bot) => [bot.id, bot.name]));
	const found = new Map<string, Search.MessageHit>();
	for (const row of rows) {
		const name = names.get(row.botId);
		const said = spoken(row.event);
		if (name === undefined || said === null || !scope.has(row.botId)) {
			continue;
		}
		const text = plain(said.text);
		const folded = fold(text);
		if (!covers(folded, query.terms)) {
			continue;
		}
		const hit: Search.MessageHit = { botId: row.botId, name, seq: row.seq, at: row.at, speaker: said.speaker, count: 1, parts: around(text, ranges(folded, query.terms), SNIPPET) };
		const key = JSON.stringify([row.botId, said.speaker, said.text]);
		const kept = found.get(key);
		found.set(key, kept === undefined ? hit : repeated(kept, hit));
	}
	const ordered = [...found.values()].toSorted((left, right) => right.at - left.at || right.seq - left.seq);
	return { hits: ordered.slice(0, MESSAGES), total: ordered.length };
};

export const run = (input: { readonly bots: readonly Candidate[]; readonly rows: readonly Spoken[]; readonly query: string }): Search.Found => {
	const query = parse(input.query);
	const scope = allowed(input.bots, query);
	const messages = messageHits(input.bots, input.rows, query, scope);
	return { bots: botHits(input.bots, query, scope), messages: messages.hits, total: messages.total };
};
