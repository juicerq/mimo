import * as Bot from "@mimo/contracts/bot";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Stream from "effect/Stream";
import * as Notebook from "./notebook.ts";

const decodeEntries = Schema.decodeUnknownEffect(Schema.Array(Bot.Memory));
const decodeState = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ revision: Schema.Int, end: Schema.Int })));
const decodeSkills = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ skill: Bot.SkillName })));
const phrase = (text: string) => text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, " ").trim();
const decodeTitles = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ title: Schema.String })));
const CHANGED = "Essa memória mudou. Confira a versão atual antes de tentar de novo.";

class Refused extends Schema.TaggedError<Refused>()("Memory.Refused", {
	reason: Schema.String,
}) {
	override get message(): string {
		return this.reason;
	}
}

interface Save {
	readonly text: string;
	readonly skill: string | null;
	readonly replace?: number;
}

interface Summary {
	readonly revision: number;
	readonly ranges: readonly Notebook.Range[];
}

export interface Turn {
	readonly revision: number;
	readonly context: string;
	readonly search: (query: string, offset: number) => Effect.Effect<{ items: readonly Bot.Memory[]; next: number | null }>;
	readonly zoom: (range: Notebook.Range) => Effect.Effect<readonly Notebook.Block[] | readonly Bot.Memory[], Refused>;
	readonly save: (input: Save) => Effect.Effect<Bot.Memory & { readonly summarize?: string }, Refused>;
	readonly summarize: (titles: readonly string[]) => Effect.Effect<void, Refused>;
	readonly remove: (index: number) => Effect.Effect<void, Refused>;
}

export interface Interface {
	readonly turn: (botId: Bot.Id, request: string | null) => Effect.Effect<Turn>;
	readonly watch: (botId: Bot.Id, query: string, limit: number) => Stream.Stream<readonly Bot.Memory[]>;
	readonly change: (botId: Bot.Id, change: typeof Bot.MemoryChange.Type) => Effect.Effect<void, Refused>;
}

export class Service extends Context.Service<Service, Interface>()("Memory.Service") {}

const make = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	const reactivity = yield* Reactivity.Reactivity;
	const keys = (botId: Bot.Id) => [`memories:${botId}`];
	const fields = sql`m.position AS "index", m.text, m.skill`;
	const state = Effect.fnUntraced(function* (botId: Bot.Id) {
		const [row] = yield* sql`SELECT memoryRevision AS revision,
			(SELECT coalesce(max(position), -1) + 1 FROM memories WHERE botId = ${botId}) AS end
			FROM bots WHERE id = ${botId}`.pipe(Effect.flatMap(decodeState));
		return row ?? { revision: 0, end: 0 };
	}, Effect.orDie);

	const find = Effect.fnUntraced(function* (botId: Bot.Id, query: string, limit: number, options: { readonly skills: boolean; readonly offset?: number; readonly match?: "all" | "any" }) {
		const terms = query.slice(0, 300).match(/[\p{L}\p{N}]+/gu) ?? [];
		const scope = sql`m.botId = ${botId} ${options.skills ? sql`` : sql`AND m.skill IS NULL`}`;
		const recent = sql`m.changed DESC, m.position DESC LIMIT ${limit} OFFSET ${options.offset ?? 0}`;
		if (!terms.length) {
			return yield* sql`SELECT ${fields} FROM current_memories m WHERE ${scope} ORDER BY ${recent}`.pipe(Effect.flatMap(decodeEntries));
		}
		const match = terms.map((word) => `"${word}"*`).join(options.match === "all" ? " AND " : " OR ");
		return yield* sql`SELECT ${fields} FROM memory_search JOIN current_memories m ON m.rowid = memory_search.rowid
			WHERE ${scope} AND memory_search MATCH ${match} ORDER BY rank, ${recent}`.pipe(Effect.flatMap(decodeEntries));
	}, Effect.orDie);

	const watch = (botId: Bot.Id, query: string, limit: number) => reactivity.stream(keys(botId), find(botId, query, limit, { skills: true, match: "all" }));

	const checkCurrent = Effect.fnUntraced(function* (botId: Bot.Id, previous: Bot.Memory) {
		const found = yield* sql`SELECT 1 FROM current_memories WHERE botId = ${botId} AND position = ${previous.index}
			AND text = ${previous.text} AND skill IS ${previous.skill}`;
		if (!found.length) {
			return yield* new Refused({ reason: CHANGED });
		}
	});

	const save = Effect.fnUntraced(function* (botId: Bot.Id, previous: Bot.Memory | null, value: Pick<Bot.Memory, "text" | "skill"> | null, changed: number) {
		const text = value?.text.trim() ?? "";
		if (!value || !text || text.length > Bot.MEMORY_LIMIT) {
			return yield* new Refused({ reason: `Escreva uma memória de 1 a ${Bot.MEMORY_LIMIT} caracteres.` });
		}
		const skill = value.skill;
		const [duplicate] = yield* sql`SELECT ${fields} FROM current_memories m WHERE m.botId = ${botId}
			AND m.position <> ${previous?.index ?? -1} AND (m.text = ${text} OR m.skill = ${skill})`.pipe(Effect.flatMap(decodeEntries));
		if (duplicate) {
			if (!previous && duplicate.text === text && duplicate.skill === skill) {
				return duplicate;
			}
			return yield* new Refused({ reason: `A memória ${duplicate.index} já usa esse nome ou texto. Confira antes de substituir.` });
		}
		const index = previous?.index ?? (yield* state(botId)).end;
		if (previous) {
			yield* sql`UPDATE memories SET text = ${text}, skill = ${skill}, changed = ${changed} WHERE botId = ${botId} AND position = ${index}`;
		} else {
			yield* sql`INSERT INTO memories ${sql.insert({ botId, position: index, text, skill, changed })}`;
		}
		return { index, text, skill };
	});

	const write = Effect.fnUntraced(function* (botId: Bot.Id, previous: Bot.Memory | null, value: Pick<Bot.Memory, "text" | "skill"> | null) {
		const changed = yield* Clock.currentTimeMillis;
		return yield* reactivity.mutation(keys(botId), sql.withTransaction(Effect.gen(function* () {
			if (previous) {
				yield* checkCurrent(botId, previous);
				if (value?.text === previous.text && value.skill === previous.skill) {
					return previous;
				}
				yield* sql`DELETE FROM memory_summaries WHERE botId = ${botId} AND first <= ${previous.index} AND first + size > ${previous.index}`;
				yield* sql`UPDATE bots SET memoryRevision = memoryRevision + 1 WHERE id = ${botId}`;
				if (!value) {
					yield* sql`DELETE FROM memories WHERE botId = ${botId} AND position = ${previous.index}`;
					return previous;
				}
			}
			return yield* save(botId, previous, value, changed);
		}))).pipe(Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die }));
	});

	const change = Effect.fn("Memory.change")(function* (botId: Bot.Id, input: typeof Bot.MemoryChange.Type) {
		yield* write(botId, input.previous, input.kind === "remove" ? null : { text: input.text, skill: input.previous?.skill ?? null });
	});

	const block = Effect.fnUntraced(function* (botId: Bot.Id, { first, size }: Notebook.Range) {
		const [row] = yield* sql`SELECT title FROM memory_summaries WHERE botId = ${botId} AND first = ${first} AND size = ${size}`.pipe(Effect.flatMap(decodeTitles));
		return { first, size, title: row?.title ?? null };
	}, Effect.orDie);

	const page = (botId: Bot.Id, first: number) => sql`SELECT ${fields} FROM current_memories m WHERE m.botId = ${botId}
		AND m.position >= ${first} AND m.position < ${first + Notebook.PAGE} ORDER BY m.position`.pipe(Effect.flatMap(decodeEntries), Effect.orDie);

	const plan = Effect.fnUntraced(function* (botId: Bot.Id, edited?: number) {
		const { end, revision } = yield* state(botId);
		const roots = yield* Effect.forEach(Notebook.outline(end), (range) => block(botId, range));
		let missing = roots.findLast(({ first, size, title }) => !title && (edited === undefined || (first <= edited && edited < first + size)));
		if (!missing) {
			return;
		}
		const ranges: Notebook.Range[] = [];
		const neighbors: Notebook.Block[] = [];
		while (missing.size > Notebook.PAGE) {
			const [a, b] = Notebook.halves(missing);
			const left = yield* block(botId, a);
			const right = yield* block(botId, b);
			const goRight = edited === undefined ? !right.title : edited >= right.first;
			const sibling = goRight ? left : right;
			if (sibling.title) {
				ranges.unshift(missing);
				neighbors.unshift(sibling);
			} else {
				ranges.length = 0;
				neighbors.length = 0;
			}
			missing = goRight ? right : left;
		}
		const notes = yield* page(botId, missing.first);
		ranges.unshift(missing);
		return { revision, ranges, request: Notebook.request(notes, neighbors, ranges) };
	});

	const named = Effect.fnUntraced(function* (botId: Bot.Id, request: string) {
		const names = yield* sql`SELECT skill FROM current_memories WHERE botId = ${botId} AND skill IS NOT NULL
			ORDER BY length(skill) DESC, changed DESC`.pipe(Effect.flatMap(decodeSkills));
		const text = ` ${phrase(request)} `;
		const match = names.find(({ skill }) => {
			const name = phrase(skill);
			return name.length >= 3 && text.includes(` ${name} `);
		});
		if (!match) {
			return;
		}
		const [item] = yield* sql`SELECT ${fields} FROM current_memories m WHERE m.botId = ${botId} AND m.skill = ${match.skill}`.pipe(Effect.flatMap(decodeEntries));
		return item;
	}, Effect.orDie);

	const turn = Effect.fn("Memory.turn")(function* (botId: Bot.Id, request: string | null) {
		const options = { skills: request !== null };
		const { end, revision } = yield* state(botId);
		const blocks = (ranges: readonly Notebook.Range[]) => Effect.forEach(ranges, (range) => block(botId, range));
		const map = options.skills ? yield* blocks(Notebook.outline(end - Notebook.PAGE)) : [];
		const recent = yield* find(botId, "", Notebook.PAGE * 2 + 1, options);
		const initial = Notebook.context(recent, map);
		const skill = request && initial.more ? yield* named(botId, request) : undefined;
		const context = skill && !initial.notes.some((item) => item.index === skill.index)
			? Notebook.context([skill, ...recent.filter((item) => item.index !== skill.index)], map)
			: initial;
		const seen = yield* Ref.make(new Map(context.notes.map((item) => [item.index, item])));
		const remember = (entries: readonly Bot.Memory[]) => Ref.update(seen, (known) => new Map([...known, ...entries.map((item) => [item.index, item] as const)]));
		const get = Effect.fnUntraced(function* (index: number) {
			const item = (yield* Ref.get(seen)).get(index);
			if (!item) {
				return yield* new Refused({ reason: "Confira o item com search_memory antes de alterá-lo." });
			}
			return item;
		});
		const pending = yield* Ref.make<Summary | null>(null);
		return {
			revision,
			context: context.text,
			search: Effect.fn("Memory.search")(function* (query: string, offset: number) {
				const rows = yield* find(botId, query, Notebook.PAGE + 1, { ...options, offset });
				const items = rows.slice(0, Notebook.PAGE);
				yield* remember(items);
				return { items, next: rows.length > items.length ? offset + items.length : null };
			}),
			zoom: Effect.fn("Memory.zoom")(function* ({ first, size }: Notebook.Range) {
				if (!options.skills || first % size || size < Notebook.PAGE || !Number.isInteger(Math.log2(size)) || first + size > end) {
					return yield* new Refused({ reason: "Use um intervalo do mapa da memória." });
				}
				if (size > Notebook.PAGE) {
					return yield* blocks(Notebook.halves({ first, size }));
				}
				const items = yield* page(botId, first);
				yield* remember(items);
				return items;
			}),
			save: Effect.fn("Memory.save")(function* ({ text, skill, replace }: Save) {
				const previous = replace === undefined ? null : yield* get(replace);
				if (previous?.skill && !skill) {
					return yield* new Refused({ reason: "Para corrigir uma habilidade, use save_skill com replace." });
				}
				const saved = yield* write(botId, previous, { text, skill });
				yield* remember([saved]);
				if (yield* Ref.get(pending)) {
					return saved;
				}
				const task = yield* plan(botId, previous?.index);
				if (!task) {
					return saved;
				}
				yield* Ref.set(pending, task);
				return { ...saved, summarize: task.request };
			}),
			summarize: Effect.fn("Memory.summarize")(function* (titles: readonly string[]) {
				const task = yield* Ref.get(pending);
				if (!task || task.ranges.length !== titles.length || titles.some((title) => !title.trim() || title.length > Notebook.TITLE)) {
					return yield* new Refused({ reason: `Envie um título de até ${Notebook.TITLE} caracteres por intervalo solicitado.` });
				}
				yield* sql.withTransaction(Effect.gen(function* () {
					if ((yield* state(botId)).revision !== task.revision) {
						return yield* new Refused({ reason: CHANGED });
					}
					for (const [index, range] of task.ranges.entries()) {
						yield* sql`INSERT OR IGNORE INTO memory_summaries ${sql.insert({ botId, first: range.first, size: range.size, title: titles[index] })}`;
					}
				})).pipe(Effect.catchTag("SqlError", Effect.die));
				yield* Ref.set(pending, null);
			}),
			remove: Effect.fn("Memory.remove")(function* (index: number) {
				yield* write(botId, yield* get(index), null);
			}),
		} satisfies Turn;
	});

	return Service.of({ turn, watch, change });
});

export const layer = Layer.effect(Service, make);
