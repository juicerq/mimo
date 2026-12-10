import * as Model from "@mimo/contracts/model";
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
import * as Claude from "./claude.ts";
import * as Codex from "./codex.ts";
import type * as Provider from "./provider.ts";

const PROVIDERS: readonly Model.Provider[] = ["codex", "claude"];
const FRESH = Duration.minutes(10);
const STALE = Duration.seconds(30);
const LIVE_TIMEOUT = Duration.seconds(30);
const ACCOUNT_TIMEOUT = Duration.seconds(10);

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
	readonly catalog: Effect.Effect<Model.Catalog>;
	readonly refresh: (provider: Model.Provider) => Effect.Effect<void>;
	readonly describe: (selection: Model.Selection) => Effect.Effect<Model.Model, Unavailable>;
	readonly initial: Effect.Effect<Model.Selection, Unavailable>;
	readonly accounts: Effect.Effect<readonly Model.Account[]>;
}

export class Service extends Context.Service<Service, Interface>()("Providers.Service") {}

const make = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	const claude = yield* Claude.Service;
	const codex = yield* Codex.Service;
	const preferred = yield* Config.option(Config.String("MIMO_MODEL"));
	const preferredEffort = yield* Config.option(Config.Literals(Model.Effort.literals, "MIMO_EFFORT"));
	const adapters: Readonly<Record<Model.Provider, Provider.Interface>> = { claude, codex };

	const get = (provider: Model.Provider) => adapters[provider];

	const persisted = (provider: Model.Provider) => sql`SELECT entry FROM model_catalogs WHERE provider = ${provider}`.pipe(
		Effect.flatMap(decodeCatalogRows),
		Effect.flatMap((rows) => Option.match(Option.fromNullishOr(rows[0]), {
			onNone: () => Effect.succeed<readonly Model.Option[]>([]),
			onSome: (row) => Schema.decodeEffect(Stored)(row.entry),
		})),
		Effect.orElseSucceed((): readonly Model.Option[] => []),
	);

	const persist = (provider: Model.Provider, models: readonly Model.Option[]) => Effect.gen(function* () {
		const entry = yield* Schema.encodeEffect(Stored)(models);
		yield* sql`INSERT INTO model_catalogs ${sql.insert({ provider, entry })} ON CONFLICT (provider) DO UPDATE SET entry = excluded.entry`;
	}).pipe(Effect.ignore);

	const listings = yield* Cache.makeWith((provider: Model.Provider) => adapters[provider].models.pipe(
		Effect.timeoutOrElse({
			duration: LIVE_TIMEOUT,
			orElse: () => Effect.fail(`${Model.PROVIDER_NAMES[provider]} demorou demais para listar os modelos.`),
		}),
		Effect.mapError((error) => typeof error === "string" ? error : error.reason),
		Effect.tap((models) => persist(provider, models)),
		Effect.map((models): Listing => ({ models, problem: Option.none(), live: true })),
		Effect.catch((reason) => persisted(provider).pipe(Effect.map((models): Listing => ({ models, problem: Option.some(reason), live: false })))),
	), {
		capacity: PROVIDERS.length,
		timeToLive: (exit) => Exit.isSuccess(exit) && exit.value.live ? FRESH : STALE,
	});

	const catalog = Effect.forEach(PROVIDERS, (provider) => Cache.get(listings, provider).pipe(
		Effect.map((listing) => ({ provider, listing })),
	), { concurrency: "unbounded" }).pipe(
		Effect.map((results): Model.Catalog => ({
			models: results.flatMap((result) => result.listing.models),
			problems: results.flatMap((result) => Option.toArray(Option.map(result.listing.problem, (message) => ({ provider: result.provider, message })))),
		})),
		Effect.withSpan("Providers.catalog"),
	);

	const refresh = Effect.fn("Providers.refresh")(function* (provider: Model.Provider) {
		yield* Cache.invalidate(listings, provider);
	});

	const option = Effect.fn("Providers.option")(function* (selection: Pick<Model.Selection, "provider" | "id">) {
		const listing = yield* Cache.get(listings, selection.provider);
		const found = listing.models.find((model) => model.id === selection.id);
		if (!found) {
			return yield* new Unavailable({ reason: `O modelo ${selection.id} não está disponível em ${Model.PROVIDER_NAMES[selection.provider]}. Escolha outro.` });
		}
		return found;
	});

	const describe = Effect.fn("Providers.describe")(function* (selection: Model.Selection) {
		const found = yield* option(selection);
		if (!found.efforts.includes(selection.effort)) {
			return yield* new Unavailable({ reason: `O esforço ${selection.effort} não existe para ${found.name}. Escolha outro.` });
		}
		return { ...selection, name: found.name, contextWindow: found.contextWindow, images: found.images };
	});

	const account = Effect.fnUntraced(function* (provider: Model.Provider) {
		const probe = yield* Effect.forkDetach(adapters[provider].account);
		return yield* Fiber.join(probe).pipe(Effect.timeoutOrElse({
			duration: ACCOUNT_TIMEOUT,
			orElse: () => Fiber.interrupt(probe).pipe(
				Effect.forkDetach,
				Effect.as<Model.Account>({ provider, status: "missing", account: null, detail: `${Model.PROVIDER_NAMES[provider]} demorou demais para responder.` }),
			),
		}));
	});

	const accounts = Effect.forEach(PROVIDERS, account, { concurrency: "unbounded" }).pipe(
		Effect.withSpan("Providers.accounts"),
	);

	const initial = Effect.gen(function* () {
		if (Option.isSome(preferred)) {
			const spec = preferred.value;
			const slash = spec.indexOf("/");
			const provider = yield* Schema.decodeUnknownEffect(Model.Provider)(spec.slice(0, slash)).pipe(
				Effect.mapError(() => new Unavailable({ reason: `MIMO_MODEL precisa ser provedor/modelo, como codex/gpt-5.5. Recebi ${spec}.` })),
			);
			const found = yield* option({ provider, id: spec.slice(slash + 1) });
			const effort = Option.getOrElse(preferredEffort, () => found.defaultEffort);
			yield* describe({ provider, id: found.id, effort });
			return { provider, id: found.id, effort };
		}
		const [{ models }, connected] = yield* Effect.all([catalog, accounts], { concurrency: "unbounded" });
		const usable = new Set(connected.filter((account) => account.status === "connected").map((account) => account.provider));
		const first = Array.findFirst(models, (model) => usable.has(model.provider));
		if (Option.isNone(first)) {
			return yield* new Unavailable({ reason: "Nenhum provedor conectado. Conecte o Claude ou o OpenAI nas configurações." });
		}
		return { provider: first.value.provider, id: first.value.id, effort: first.value.defaultEffort };
	}).pipe(Effect.withSpan("Providers.initial"));

	return Service.of({ get, catalog, refresh, describe, initial, accounts });
});

export const layer = Layer.effect(Service, make);
