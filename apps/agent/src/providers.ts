import * as Model from "@mimo/contracts/model";
import type * as Usage from "@mimo/contracts/usage";
import * as Array from "effect/Array";
import * as Cache from "effect/Cache";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Accounts from "./accounts.ts";
import * as Claude from "./claude.ts";
import * as Codex from "./codex.ts";
import * as Provider from "./provider.ts";
import * as Startup from "./startup.ts";

const FRESH = Duration.minutes(10);
const STALE = Duration.seconds(30);
const STANDING = Duration.seconds(10);
const LIVE_TIMEOUT = Duration.seconds(30);
const ACCOUNT_TIMEOUT = Duration.seconds(10);
const LIMITS_TIMEOUT = Duration.seconds(20);
const LIMITS_FRESH = Duration.seconds(60);
const PATIENCE = Duration.millis(300);

const Stored = Schema.fromJsonString(Schema.Array(Model.Option));
const decodeCatalogRows = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ entry: Schema.String })));

class Unavailable extends Schema.TaggedError<Unavailable>()("Providers.Unavailable", {
	reason: Schema.String,
}) {
	override get message(): string {
		return this.reason;
	}
}

interface Listing {
	readonly models: readonly Model.Option[];
	readonly problem: Option.Option<string>;
	readonly live: boolean;
}

export interface Interface {
	readonly get: (provider: Model.Provider) => Provider.Interface;
	readonly place: (account: Model.AccountId) => Effect.Effect<Provider.Place, Unavailable>;
	readonly catalog: Effect.Effect<Model.Catalog>;
	readonly refresh: (account: Model.AccountId) => Effect.Effect<void>;
	readonly economical: (selection: Model.Selection) => Effect.Effect<Model.Selection>;
	readonly describe: (selection: Model.Selection) => Effect.Effect<Model.Model, Unavailable>;
	readonly initial: Effect.Effect<Model.Selection, Unavailable>;
	readonly accounts: Effect.Effect<readonly Model.Account[]>;
	readonly limits: Effect.Effect<readonly Usage.Limits[]>;
	readonly add: (provider: Model.Provider, interaction: Provider.Interaction) => Effect.Effect<Option.Option<string>, Provider.Failed>;
	readonly disconnect: (account: Model.AccountId) => Effect.Effect<void, Unavailable | Provider.Failed>;
	readonly rename: (account: Model.AccountId, name: string) => Effect.Effect<void, Unavailable>;
}

export class Service extends Context.Service<Service, Interface>()("Providers.Service") {}

type Standing = Pick<Model.Account, "status" | "email" | "detail">;
type Reading = Pick<Usage.Limits, "windows" | "problem">;

const repeats = (account: Model.Account, earlier: readonly Model.Account[]): boolean =>
	account.status === "connected" && account.email !== null && earlier.some((other) => other.status === "connected" && other.provider === account.provider && other.email === account.email);

const make = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	const claude = yield* Claude.Service;
	const codex = yield* Codex.Service;
	const registry = yield* Accounts.Service;
	const preferred = yield* Config.option(Config.String("MIMO_MODEL"));
	const preferredEffort = yield* Config.option(Config.Literals(Model.Effort.literals, "MIMO_EFFORT"));
	const adapters: Readonly<Record<Model.Provider, Provider.Interface>> = { claude, codex };
	const startup = yield* Startup.Service;

	const get = (provider: Model.Provider) => adapters[provider];

	const place = Effect.fn("Providers.place")(function* (account: Model.AccountId) {
		const found = yield* registry.place(account);
		if (Option.isNone(found)) {
			return yield* new Unavailable({ reason: "Esta conta não está mais conectada. Escolha outro modelo." });
		}
		return found.value;
	});

	const persisted = (account: Model.AccountId) => sql`SELECT entry FROM model_catalogs WHERE account = ${account}`.pipe(
		Effect.flatMap(decodeCatalogRows),
		Effect.flatMap((rows) => Option.match(Option.fromNullishOr(rows[0]), {
			onNone: () => Effect.succeed<readonly Model.Option[]>([]),
			onSome: (row) => Schema.decodeEffect(Stored)(row.entry),
		})),
		Effect.orElseSucceed((): readonly Model.Option[] => []),
	);

	const persist = (account: Model.AccountId, models: readonly Model.Option[]) => Effect.gen(function* () {
		const entry = yield* Schema.encodeEffect(Stored)(models);
		yield* sql`INSERT INTO model_catalogs ${sql.insert({ account, entry })} ON CONFLICT (account) DO UPDATE SET entry = excluded.entry`;
	}).pipe(Effect.ignore);

	const listings = yield* Cache.makeWith((account: Model.AccountId) => Effect.gen(function* () {
		const where = yield* registry.place(account).pipe(Effect.flatMap(Option.match({
			onNone: () => Effect.fail("Esta conta não está mais conectada."),
			onSome: Effect.succeed,
		})));
		return yield* startup.after(adapters[where.provider].models(where)).pipe(
			Effect.timeoutOrElse({
				duration: LIVE_TIMEOUT,
				orElse: () => Effect.fail(`${Model.PROVIDER_NAMES[where.provider]} demorou demais para listar os modelos.`),
			}),
			Effect.mapError((error) => typeof error === "string" ? error : error.reason),
		);
	}).pipe(
		Effect.tap((models) => persist(account, models)),
		Effect.map((models): Listing => ({ models, problem: Option.none(), live: true })),
		Effect.catch((reason) => persisted(account).pipe(Effect.map((models): Listing => ({ models, problem: Option.some(reason), live: false })))),
	), {
		capacity: 64,
		timeToLive: (exit) => Exit.isSuccess(exit) && exit.value.live ? FRESH : STALE,
	});

	const probe = Effect.fnUntraced(function* (id: Model.AccountId) {
		const found = yield* registry.place(id);
		if (Option.isNone(found)) {
			return Option.none<Model.Account>();
		}
		const where = found.value;
		const running = yield* Effect.forkDetach(startup.after(adapters[where.provider].account(where)));
		const standing = yield* Fiber.join(running).pipe(Effect.timeoutOrElse({
			duration: ACCOUNT_TIMEOUT,
			orElse: () => Fiber.interrupt(running).pipe(
				Effect.forkDetach,
				Effect.as<Standing>({ status: "missing", email: null, detail: `${Model.PROVIDER_NAMES[where.provider]} demorou demais para responder.` }),
			),
		}));
		const folder = where.origin === "found" ? Option.getOrNull(Option.map(where.dir, (dir) => dir.split("/").at(-1) ?? dir)) : null;
		return Option.some<Model.Account>({ id: where.id, provider: where.provider, origin: where.origin, folder, label: null, ...standing });
	});

	const standings = yield* Cache.makeWith(probe, { capacity: 64, timeToLive: () => STANDING });

	const roster = registry.list.pipe(
		Effect.flatMap((entries) => Effect.forEach(entries, (entry) => Cache.get(standings, entry.id), { concurrency: "unbounded" })),
		Effect.map((found) => found.flatMap(Option.toArray).filter((account, index, all) => !repeats(account, all.slice(0, index)))),
	);

	const accounts = roster.pipe(
		Effect.zipWith(registry.names, (found, labels) => found.map((account): Model.Account => ({ ...account, label: labels.get(account.id) ?? null }))),
		Effect.withSpan("Providers.accounts"),
	);

	const probeLimits = Effect.fnUntraced(function* (id: Model.AccountId) {
		const standing = yield* Cache.get(standings, id);
		const found = yield* registry.place(id);
		if (Option.isNone(standing) || Option.isNone(found) || standing.value.status !== "connected") {
			return Option.none<Usage.Limits>();
		}
		const where = found.value;
		const read = yield* adapters[where.provider].limits(where).pipe(
			Effect.timeoutOrElse({
				duration: LIMITS_TIMEOUT,
				orElse: () => Effect.fail(`${Model.PROVIDER_NAMES[where.provider]} demorou demais para informar os limites.`),
			}),
			Effect.map((windows): Reading => ({ windows, problem: null })),
			Effect.catch((error) => Effect.succeed<Reading>({ windows: [], problem: typeof error === "string" ? error : error.reason })),
		);
		return Option.some<Usage.Limits>({ account: where.id, provider: where.provider, email: standing.value.email, label: null, plan: standing.value.detail, ...read });
	});

	const limitReads = yield* Cache.makeWith(probeLimits, { capacity: 64, timeToLive: () => LIMITS_FRESH });

	const limits = roster.pipe(
		Effect.flatMap((entries) => Effect.forEach(entries, (entry) => Cache.get(limitReads, entry.id), { concurrency: "unbounded" })),
		Effect.map((found) => found.flatMap(Option.toArray)),
		Effect.zipWith(registry.names, (found, labels) => found.map((entry): Usage.Limits => ({ ...entry, label: labels.get(entry.account) ?? null }))),
		Effect.withSpan("Providers.limits"),
	);

	const ready = Effect.fnUntraced(function* (account: Model.AccountId) {
		const live = yield* Cache.getSuccess(listings, account);
		if (Option.isSome(live)) {
			return live.value;
		}
		const saved = yield* persisted(account);
		if (saved.length === 0) {
			return yield* Cache.get(listings, account);
		}
		yield* Cache.get(listings, account).pipe(Effect.forkDetach);
		return { models: saved, problem: Option.none(), live: false } satisfies Listing;
	});

	const quick = Effect.fnUntraced(function* (account: Model.AccountId) {
		const running = yield* Effect.forkDetach(Cache.get(listings, account));
		const arrived = yield* Fiber.join(running).pipe(Effect.timeoutOption(PATIENCE));
		if (Option.isSome(arrived)) {
			return arrived.value;
		}
		const saved = yield* persisted(account);
		if (saved.length === 0) {
			return yield* Fiber.join(running);
		}
		return { models: saved, problem: Option.none(), live: false } satisfies Listing;
	});

	const listed = Effect.gen(function* () {
		const everyone = yield* accounts;
		const usable = everyone.filter((entry) => entry.status === "connected");
		const results = yield* Effect.forEach(usable, (entry) => quick(entry.id).pipe(
			Effect.map((listing) => ({ entry, listing })),
		), { concurrency: "unbounded" });
		const unreachable = everyone.filter((entry) => entry.status === "missing").map((entry) => ({
			provider: entry.provider,
			account: entry.id,
			message: entry.detail ?? `${Model.PROVIDER_NAMES[entry.provider]} não respondeu.`,
		}));
		return { everyone, results, unreachable };
	});

	const remembered = registry.list.pipe(
		Effect.flatMap((entries) => Effect.forEach(entries, (entry) => persisted(entry.id))),
		Effect.map((found): Model.Catalog => ({ models: found.flat(), problems: [] })),
	);

	const live = listed.pipe(
		Effect.map(({ results, unreachable }): Model.Catalog => ({
			models: results.flatMap((result) => result.listing.models),
			problems: [
				...unreachable,
				...results.flatMap((result) => Option.toArray(Option.map(result.listing.problem, (message) => ({ provider: result.entry.provider, account: result.entry.id, message })))),
			],
		})),
	);

	const catalog = startup.done.pipe(
		Effect.flatMap((done) => done ? live : remembered),
		Effect.withSpan("Providers.catalog"),
	);

	const refresh = Effect.fn("Providers.refresh")(function* (account: Model.AccountId) {
		yield* Cache.invalidate(listings, account);
		yield* Cache.invalidateAll(standings);
	});

	const option = Effect.fn("Providers.option")(function* (selection: Pick<Model.Selection, "provider" | "account" | "id">) {
		const listing = yield* Cache.get(listings, selection.account);
		const found = listing.models.find((model) => model.id === selection.id);
		if (!found) {
			return yield* new Unavailable({ reason: `O modelo ${selection.id} não está disponível em ${Model.PROVIDER_NAMES[selection.provider]}. Escolha outro.` });
		}
		return found;
	});

	const economical = Effect.fn("Providers.economical")(function* (selection: Model.Selection) {
		const listing = yield* Cache.get(listings, selection.account);
		const small = listing.models.find((model) => model.provider === selection.provider && model.account === selection.account &&
			(model.id === "haiku" || /^gpt-[0-9.]+-(luna|mini)$/u.test(model.id)));
		if (!small) {
			return selection;
		}
		const effort = small.efforts.includes("low") ? "low" : small.defaultEffort;
		return { ...selection, id: small.id, effort };
	});

	const describe = Effect.fn("Providers.describe")(function* (selection: Model.Selection) {
		const found = yield* option(selection);
		if (!found.efforts.includes(selection.effort)) {
			return yield* new Unavailable({ reason: `O esforço ${selection.effort} não existe para ${found.name}. Escolha outro.` });
		}
		return { ...selection, name: found.name, contextWindow: found.contextWindow, images: found.images };
	});

	const initial = Effect.gen(function* () {
		if (Option.isSome(preferred)) {
			const spec = preferred.value;
			const slash = spec.indexOf("/");
			const provider = yield* Schema.decodeUnknownEffect(Model.Provider)(spec.slice(0, slash)).pipe(
				Effect.mapError(() => new Unavailable({ reason: `MIMO_MODEL precisa ser provedor/modelo, como codex/gpt-5.5. Recebi ${spec}.` })),
			);
			const found = yield* option({ provider, account: provider, id: spec.slice(slash + 1) });
			const effort = Option.getOrElse(preferredEffort, () => found.defaultEffort);
			yield* describe({ provider, account: provider, id: found.id, effort });
			return { provider, account: provider, id: found.id, effort };
		}
		const earlier: Model.Account[] = [];
		for (const entry of yield* registry.list) {
			const standing = yield* Cache.get(standings, entry.id);
			if (Option.isNone(standing)) {
				continue;
			}
			const duplicate = repeats(standing.value, earlier);
			earlier.push(standing.value);
			if (standing.value.status !== "connected" || duplicate) {
				continue;
			}
			const first = Array.head((yield* ready(entry.id)).models);
			if (Option.isSome(first)) {
				return { provider: first.value.provider, account: first.value.account, id: first.value.id, effort: first.value.defaultEffort };
			}
		}
		return yield* new Unavailable({ reason: "Nenhum provedor conectado. Conecte o Claude ou o OpenAI nas configurações." });
	}).pipe(Effect.withSpan("Providers.initial"));

	const add = Effect.fn("Providers.add")(function* (provider: Model.Provider, interaction: Provider.Interaction) {
		const where = yield* registry.create(provider);
		const outcome = yield* adapters[provider].login(where, interaction).pipe(
			Effect.onError(() => registry.remove(where.id)),
		);
		yield* refresh(where.id);
		return outcome;
	});

	const disconnect = Effect.fn("Providers.disconnect")(function* (account: Model.AccountId) {
		const where = yield* place(account);
		yield* adapters[where.provider].logout(where).pipe(
			Effect.catchTag("Provider.Failed", (error) => where.origin === "added" ? Effect.void : Effect.fail(error)),
		);
		if (where.origin === "added") {
			yield* registry.remove(where.id);
		}
		yield* refresh(where.id);
	});

	const rename = Effect.fn("Providers.rename")(function* (account: Model.AccountId, name: string) {
		yield* place(account);
		yield* registry.rename(account, name);
	});

	yield* startup.after(initial.pipe(Effect.ignore, Effect.andThen(catalog))).pipe(Effect.forkScoped);

	return Service.of({ get, place, catalog, refresh, economical, describe, initial, accounts, limits, add, disconnect, rename });
});

export const layer = Layer.effect(Service, make);
