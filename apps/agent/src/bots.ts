import * as Bot from "@mimo/contracts/bot";
import * as Model from "@mimo/contracts/model";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as Home from "./home.ts";

const KEYS = ["bots"];

const Row = Schema.Struct({
	id: Bot.Id,
	name: Schema.String,
	createdAt: Schema.String,
	provider: Model.Provider.pipe(Schema.catchDecoding(() => Effect.succeedSome("codex" as const))),
	account: Schema.NullOr(Model.AccountId),
	modelId: Schema.String,
	effort: Model.Effort.pipe(Schema.catchDecoding(() => Effect.succeedSome("medium" as const))),
	purpose: Schema.NullOr(Schema.String),
});
type Row = typeof Row.Type;

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));

function fromRow(row: Row): Bot.Bot {
	return {
		id: row.id,
		name: row.name,
		createdAt: row.createdAt,
		model: { provider: row.provider, account: row.account ?? row.provider, id: row.modelId, effort: row.effort },
		purpose: row.purpose,
	};
}

interface Draft {
	readonly name: string;
	readonly model: Model.Selection;
}

interface Patch {
	readonly model?: Model.Selection;
	readonly purpose?: string | null;
}

export interface Interface {
	readonly list: Effect.Effect<readonly Bot.Bot[]>;
	readonly changes: Stream.Stream<readonly Bot.Bot[]>;
	readonly read: (id: Bot.Id) => Effect.Effect<Option.Option<Bot.Bot>>;
	readonly create: (draft: Draft) => Effect.Effect<Bot.Bot, Bot.Taken>;
	readonly update: (id: Bot.Id, patch: Patch) => Effect.Effect<Bot.Bot, Bot.Missing>;
	readonly remove: (id: Bot.Id) => Effect.Effect<void>;
}

export class Service extends Context.Service<Service, Interface>()("Bots.Service") {}

const make = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	const reactivity = yield* Reactivity.Reactivity;
	const random = yield* SecureRandom.SecureRandom;
	const fs = yield* FileSystem.FileSystem;
	const home = yield* Home.Service;

	const list = sql`SELECT * FROM bots ORDER BY createdAt`.pipe(
		Effect.flatMap(decodeRows),
		Effect.map((rows) => rows.map(fromRow)),
		Effect.orDie,
		Effect.withSpan("Bots.list"),
	);

	const read = Effect.fn("Bots.read")(function* (id: Bot.Id) {
		const rows = yield* sql`SELECT * FROM bots WHERE id = ${id}`.pipe(Effect.flatMap(decodeRows), Effect.orDie);
		return Option.map(Option.fromNullishOr(rows[0]), fromRow);
	});

	const create = Effect.fn("Bots.create")(function* (draft: Draft) {
		const existing = yield* sql`SELECT 1 FROM bots WHERE lower(name) = lower(${draft.name}) LIMIT 1`.pipe(Effect.orDie);
		if (existing.length > 0) {
			return yield* new Bot.Taken({ botName: draft.name });
		}
		const id = Bot.Id.make(yield* random.uuidV4());
		const createdAt = DateTime.formatIso(yield* DateTime.now);
		const bot: Bot.Bot = { id, name: draft.name, createdAt, model: draft.model, purpose: null };
		yield* reactivity.mutation(KEYS, sql`INSERT INTO bots ${sql.insert({
			id,
			name: bot.name,
			createdAt,
			provider: bot.model.provider,
			account: bot.model.account,
			modelId: bot.model.id,
			effort: bot.model.effort,
			purpose: null,
		})}`).pipe(Effect.orDie);
		return bot;
	});

	const update = Effect.fn("Bots.update")(function* (id: Bot.Id, patch: Patch) {
		const current = yield* read(id);
		if (Option.isNone(current)) {
			return yield* new Bot.Missing({ id });
		}
		const bot: Bot.Bot = {
			...current.value,
			...patch.model && { model: patch.model },
			...patch.purpose !== undefined && { purpose: patch.purpose },
		};
		yield* reactivity.mutation(KEYS, sql`UPDATE bots SET ${sql.update({
			provider: bot.model.provider,
			account: bot.model.account,
			modelId: bot.model.id,
			effort: bot.model.effort,
			purpose: bot.purpose,
		})} WHERE id = ${id}`).pipe(Effect.orDie);
		return bot;
	});

	const remove = Effect.fn("Bots.remove")(function* (id: Bot.Id) {
		yield* reactivity.mutation(KEYS, sql`DELETE FROM bots WHERE id = ${id}`);
		yield* fs.remove(home.data("bots", id), { recursive: true, force: true });
	}, Effect.orDie);

	const changes = reactivity.stream(KEYS, list);

	return Service.of({ list, changes, read, create, update, remove });
});

export const layer = Layer.effect(Service, make);
