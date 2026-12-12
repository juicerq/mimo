import * as BrowserContract from "@mimo/contracts/browser";
import type * as Bot from "@mimo/contracts/bot";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Profiles from "./profiles.ts";

const KEYS = ["Enter", "Tab", "Escape", "Backspace", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"] as const;
export const Key = Schema.Literals(KEYS);
export type Key = typeof Key.Type;

export const Direction = Schema.Literals(["up", "down"]);
export type Direction = typeof Direction.Type;

const SAME_PAGE = "A página continua igual ao último look.";
const NO_PAGE = "Nenhuma página aberta. Use open com uma url antes.";

interface Page {
	readonly url: string;
	readonly title: string;
	readonly snapshot: string;
	readonly profile?: string;
}

export class Failed extends Schema.TaggedError<Failed>()("Browser.Failed", {
	reason: Schema.String,
	unsent: Schema.optionalKey(Schema.Boolean),
}) {
	override get message(): string {
		return this.reason;
	}
}

export interface View {
	readonly locations: Stream.Stream<string>;
	readonly login: (origin: string, sealed: string) => Effect.Effect<void, Failed>;
	readonly loginReady: (origin: string) => Effect.Effect<boolean>;
	readonly registration: Effect.Effect<BrowserContract.Registration | null>;
	readonly enter: (origin: string, login: { readonly username: string; readonly password: string }, intent: "fill" | "login" | "signup", details?: BrowserContract.SignupData) => Effect.Effect<void, Failed>;
	readonly open: (url: string) => Effect.Effect<void, Failed>;
	readonly click: (ref: string) => Effect.Effect<void, Failed>;
	readonly fill: (ref: string, text: string) => Effect.Effect<void, Failed>;
	readonly press: (key: Key) => Effect.Effect<void, Failed>;
	readonly scroll: (direction: Direction) => Effect.Effect<void, Failed>;
	readonly read: Effect.Effect<{ readonly page: Page; readonly photo: string | null }, Failed>;
	readonly present: (open: boolean, asking: boolean, editing: boolean) => Effect.Effect<void>;
}

export class Views extends Context.Service<Views, {
	readonly inspect: (profile: BrowserContract.ProfileId) => Effect.Effect<Profiles.SessionHints>;
	readonly make: (profile: BrowserContract.ProfileId) => Effect.Effect<View, Failed, Scope.Scope>;
	readonly erase: (profile: BrowserContract.ProfileId, origin?: string) => Effect.Effect<void, Failed>;
}>()("Browser.Views") {}

export type Action =
	| { readonly action: "list_profiles" }
	| { readonly action: "create_profile"; readonly profile: string }
	| { readonly action: "open"; readonly url: string; readonly profile?: string; readonly account?: string }
	| { readonly action: "identify"; readonly account: string }
	| { readonly action: "look" }
	| { readonly action: "login"; readonly reason: string }
	| { readonly action: "signup"; readonly reason: string }
	| { readonly action: "click"; readonly ref: string }
	| { readonly action: "fill"; readonly ref: string; readonly text: string }
	| { readonly action: "press"; readonly key: Key }
	| { readonly action: "scroll"; readonly direction: Direction }
	| { readonly action: "handoff"; readonly reason: string }
	| { readonly action: "close" };

type Result = Page | { readonly profiles: readonly string[] } | { readonly created: string } | { readonly helped: false } | ({ readonly helped: true } & Page) | { readonly closed: true };

interface Session {
	readonly profile: BrowserContract.Profile;
	readonly view: View;
	readonly scope: Scope.Closeable;
	readonly last: string;
	readonly shown: boolean;
	readonly personal: boolean;
	readonly waiting: Option.Option<{ readonly answer: Deferred.Deferred<boolean>; readonly editing: boolean; readonly login: BrowserContract.LoginRequest | null }>;
	readonly past: readonly BrowserContract.Event[];
}

export interface Interface {
	readonly browse: (botId: Bot.Id, action: Action) => Effect.Effect<Result, Failed>;
	readonly present: (botId: Bot.Id, open: boolean, editing?: boolean) => Effect.Effect<void>;
	readonly waiting: (botId: Bot.Id) => Effect.Effect<boolean>;
	readonly answer: (botId: Bot.Id, helped: boolean) => Effect.Effect<void>;
	readonly close: (botId: Bot.Id) => Effect.Effect<void>;
	readonly visit: (botId: Bot.Id, profile: BrowserContract.Profile, origin: string) => Effect.Effect<void, Failed>;
	readonly requested: (botId: Bot.Id, id: BrowserContract.ProfileId, origin: string, request: string) => Effect.Effect<{ view: View; finish: Effect.Effect<boolean> }, Failed>;
	readonly visible: (botId: Bot.Id, profileId: BrowserContract.ProfileId) => Effect.Effect<View, Failed>;
	readonly erase: (profileId: BrowserContract.ProfileId, origin?: string) => Effect.Effect<void, Failed>;
	readonly checkAccess: (botId: Bot.Id) => Effect.Effect<void>;
	readonly watch: Stream.Stream<BrowserContract.Activity>;
}

export class Service extends Context.Service<Service, Interface>()("Browser.Service") {}

const remembered = (past: readonly BrowserContract.Event[], event: BrowserContract.Event) => [...past.filter((entry) => entry.type !== event.type), event];

const make = Effect.gen(function* () {
	const views = yield* Views;
	const random = yield* SecureRandom.SecureRandom;
	const reactivity = yield* Reactivity.Reactivity;
	const profiles = yield* Profiles.Service;
	yield* profiles.initialize(views.inspect);
	const scope = yield* Effect.scope;
	const sessions = yield* Ref.make(new Map<Bot.Id, Session>());
	const busy = yield* Ref.make<readonly Bot.Id[]>([]);
	const activity = yield* PubSub.unbounded<BrowserContract.Activity>();

	const session = (botId: Bot.Id) => Ref.get(sessions).pipe(Effect.map((map) => Option.fromNullishOr(map.get(botId))));

	const change = (botId: Bot.Id, update: (current: Session) => Session) => Ref.update(sessions, (map) => {
		const current = map.get(botId);
		if (!current) {
			return map;
		}
		return new Map(map).set(botId, update(current));
	});

	const emit = Effect.fn("Browser.emit")(function* (botId: Bot.Id, event: BrowserContract.Event) {
		yield* change(botId, (current) => ({ ...current, past: remembered(current.past, event) }));
		yield* PubSub.publish(activity, { botId, event });
	});

	const started = Effect.fn("Browser.started")(function* (botId: Bot.Id) {
		const current = yield* session(botId);
		if (Option.isNone(current)) {
			return yield* new Failed({ reason: NO_PAGE });
		}
		return current.value;
	});

	const choose = Effect.fn("Browser.choose")(function* (botId: Bot.Id, action: Extract<Action, { action: "open" }>) {
		const { profile: name, account } = action;
		const all = yield* profiles.list(botId);
		const names = all.map((profile) => profile.name).join(", ");
		if (name !== undefined) {
			const found = Profiles.find(all, name);
			if (Option.isNone(found)) {
				return yield* new Failed({ reason: `Este bot não tem um perfil chamado ${name}. Perfis: ${names}.` });
			}
			return found.value;
		}
		const origin = BrowserContract.originOf(action.url);
		const sites = origin ? yield* profiles.sites(botId, origin) : [];
		if (account) {
			const known = sites.filter((site) => site.account?.toLowerCase() === account.toLowerCase());
			if (known.length === 1 && known[0]) {
				return known[0];
			}
			const named = Profiles.find(all, account);
			if (!known.length && Option.isSome(named)) {
				return named.value;
			}
			return yield* new Failed({ reason: `Conta sem perfil único. Confira a conta antes de agir. Perfis: ${names}.` });
		}
		if (sites.length === 1 && sites[0]) {
			return sites[0];
		}
		const main = Profiles.find(all, "Principal");
		if (!sites.length && Option.isSome(main)) {
			return main.value;
		}
		const [only, ...others] = all;
		if (only === undefined || others.length > 0) {
			return yield* new Failed({ reason: `Este bot tem mais de um perfil: ${names}. Diga qual usar em profile.` });
		}
		return only;
	});

	const label = Effect.fn("Browser.label")(function* (botId: Bot.Id, current: Session) {
		const all = yield* profiles.list(botId);
		if (all.length < 2) {
			return null;
		}
		return current.profile.name;
	});

	const opened = Effect.fn("Browser.opened")(function* (botId: Bot.Id, profile: BrowserContract.Profile, personal: boolean) {
		const current = yield* session(botId);
		if (Option.isSome(current)) {
			if (current.value.profile.id === profile.id && current.value.personal === personal) {
				return current.value;
			}
			yield* close(botId);
		}
		const owned = yield* Scope.fork(scope);
		const view = yield* views.make(profile.id).pipe(
			Scope.provide(owned),
			Effect.onError(() => Scope.close(owned, Exit.void)),
		);
		const created: Session = { profile, personal, view, scope: owned, last: "", shown: false, waiting: Option.none(), past: [] };
		yield* Ref.update(sessions, (map) => new Map(map).set(botId, created));
		if (!(yield* profiles.allowed(botId, profile.id))) {
			yield* close(botId);
			return yield* new Failed({ reason: "Este bot não tem mais acesso ao perfil." });
		}
		yield* view.locations.pipe(
			Stream.runForEach((origin) => emit(botId, { type: "location", id: profile.id, origin, personal })),
			Effect.forkIn(owned),
		);
		return created;
	});

	const look = Effect.fn("Browser.look")(function* (botId: Bot.Id) {
		const current = yield* started(botId);
		const { page, photo } = yield* current.view.read;
		const profile = yield* label(botId, current);
		yield* emit(botId, { type: "page", url: page.url, title: page.title, photo, profile });
		const named = profile === null ? page : { ...page, profile };
		if (page.snapshot === current.last) {
			return { ...named, snapshot: SAME_PAGE };
		}
		yield* change(botId, (state) => ({ ...state, last: page.snapshot }));
		return named;
	});

	const present = Effect.fn("Browser.present")(function* (botId: Bot.Id, open: boolean, editing = false) {
		const current = yield* Ref.modify(sessions, (map) => {
			const page = map.get(botId);
			if (!page || (open && [...map.values()].some((other) => other !== page && other.shown))) {
				return [Option.none<Session>(), map];
			}
			return [Option.some(page), new Map(map).set(botId, { ...page, shown: open })];
		});
		if (Option.isNone(current)) {
			return;
		}
		if (!open && current.value.personal) {
			return yield* close(botId);
		}
		const asking = Option.isSome(current.value.waiting);
		const signup = !current.value.shown && Option.exists(current.value.waiting, (request) => request.editing);
		const form = open && (editing || signup) && (current.value.personal || asking);
		const registration = form ? yield* current.value.view.registration : null;
		yield* current.value.view.present(open, asking, form);
		yield* emit(botId, { type: "showing", open, editing: form, registration });
	});

	const waiting = (botId: Bot.Id) => session(botId).pipe(Effect.map((current) => Option.exists(current, (page) => Option.isSome(page.waiting))));

	const answer = Effect.fn("Browser.answer")(function* (botId: Bot.Id, helped: boolean) {
		const current = yield* session(botId);
		if (Option.isNone(current) || Option.isNone(current.value.waiting)) {
			return;
		}
		const page = current.value.past.find((event) => event.type === "page");
		const origin = page && BrowserContract.originOf(page.url);
		if (helped && origin) {
			yield* profiles.remember(current.value.profile.id, origin);
		}
		yield* Deferred.succeed(current.value.waiting.value.answer, helped);
	});

	const handoff = Effect.fn("Browser.handoff")(function* (botId: Bot.Id, reason: string, editing = false, login: BrowserContract.LoginRequest | null = null) {
		const waiting = { answer: yield* Deferred.make<boolean>(), editing, login };
		const helped = yield* Effect.acquireUseRelease(
			change(botId, (state) => ({ ...state, waiting: Option.some(waiting), last: "" })),
			() => Effect.gen(function* () {
				const current = yield* started(botId);
				yield* reactivity.invalidate(["bots"]);
				yield* emit(botId, { type: "asking", reason, login });
				if (current.shown) {
					yield* present(botId, true, editing);
				}
				return yield* Deferred.await(waiting.answer);
			}),
			() => Effect.gen(function* () {
				const current = yield* session(botId);
				if (Option.isNone(current) || !Option.contains(current.value.waiting, waiting)) {
					return;
				}
				yield* present(botId, false);
				yield* change(botId, (state) => ({ ...state, waiting: Option.none() }));
				yield* emit(botId, { type: "asking", reason: null, login: null });
				yield* reactivity.invalidate(["bots"]);
			}),
		);
		if (!helped) {
			return { helped: false } as const;
		}
		return { helped: true as const, ...yield* look(botId) };
	});

	const close = Effect.fn("Browser.close")(function* (botId: Bot.Id) {
		const current = yield* Ref.modify(sessions, (map) => {
			const next = new Map(map);
			next.delete(botId);
			return [Option.fromNullishOr(map.get(botId)), next];
		});
		if (Option.isNone(current)) {
			return;
		}
		if (Option.isSome(current.value.waiting)) {
			yield* Deferred.succeed(current.value.waiting.value.answer, false);
			yield* reactivity.invalidate(["bots"]);
		}
		yield* Scope.close(current.value.scope, Exit.void);
		yield* PubSub.publish(activity, { botId, event: { type: "closed" } });
	});

	const erase = Effect.fn("Browser.erase")(function* (profileId: BrowserContract.ProfileId, origin?: string) {
		for (const [id, page] of yield* Ref.get(sessions)) {
			if (page.profile.id === profileId) {
				yield* close(id);
			}
		}
		yield* views.erase(profileId, origin);
	});

	const checkAccess = Effect.fn("Browser.checkAccess")(function* (botId: Bot.Id) {
		const current = yield* session(botId);
		if (Option.isSome(current) && !(yield* profiles.allowed(botId, current.value.profile.id))) {
			yield* close(botId);
		}
	});

	const login = Effect.fn("Browser.login")(function* (botId: Bot.Id, reason: string) {
		const current = yield* started(botId);
		const page = current.past.find((event) => event.type === "page");
		const origin = page && BrowserContract.originOf(page.url);
		if (!origin?.startsWith("https://")) {
			return yield* handoff(botId, `Confira o endereço antes de entrar. ${reason}`);
		}
		if (!(yield* current.view.loginReady(origin))) {
			return yield* handoff(botId, reason);
		}
		const saved = yield* profiles.login(current.profile.id, origin);
		if (Option.isNone(saved)) {
			return yield* handoff(botId, reason, false, {
				request: yield* random.uuidV4(), origin, id: current.profile.id, profile: current.profile.name,
			});
		}
		const sent = yield* current.view.login(origin, saved.value).pipe(Effect.isSuccess);
		if (!sent) {
			return yield* handoff(botId, reason);
		}
		yield* change(botId, (state) => ({ ...state, last: "" }));
		return { helped: true as const, ...yield* look(botId) };
	});

	const identify = Effect.fnUntraced(function* (botId: Bot.Id, action: Extract<Action, { action: "identify" }>) {
		const current = yield* started(botId);
		const { page } = yield* current.view.read;
		const origin = BrowserContract.originOf(page.url);
		if (!origin?.startsWith("https://")) {
			return yield* new Failed({ reason: "Confira a conta em uma página HTTPS." });
		}
		yield* profiles.identify(current.profile.id, origin, action.account);
		return page;
	});

	const signup = Effect.fnUntraced(function* (botId: Bot.Id, action: Extract<Action, { action: "signup" }>) {
		const current = yield* started(botId);
		const registration = yield* current.view.registration;
		if (!registration) {
			return yield* handoff(botId, action.reason);
		}
		if (Option.isSome(yield* profiles.login(current.profile.id, registration.origin))) {
			return yield* new Failed({ reason: "Já existe um login neste perfil. Use outro perfil para uma nova conta." });
		}
		return yield* handoff(botId, action.reason, true);
	});

	const act = Effect.fnUntraced(function* (botId: Bot.Id, action: Action) {
		switch (action.action) {
			case "list_profiles":
				return { profiles: (yield* profiles.list(botId)).map((profile) => profile.name) };
			case "create_profile": {
				const created = yield* profiles.create(botId, action.profile).pipe(Effect.mapError((error) => new Failed({ reason: error.message })));
				return { created: created.name };
			}
			case "identify":
				return yield* identify(botId, action);
			case "open": {
				const current = yield* opened(botId, yield* choose(botId, action), false);
				yield* current.view.open(action.url);
				return yield* look(botId);
			}
			case "click": {
				yield* (yield* started(botId)).view.click(action.ref);
				return yield* look(botId);
			}
			case "fill": {
				yield* (yield* started(botId)).view.fill(action.ref, action.text);
				return yield* look(botId);
			}
			case "press": {
				yield* (yield* started(botId)).view.press(action.key);
				return yield* look(botId);
			}
			case "scroll": {
				yield* (yield* started(botId)).view.scroll(action.direction);
				return yield* look(botId);
			}
			case "login":
				return yield* login(botId, action.reason);
			case "signup":
				return yield* signup(botId, action);
			case "handoff":
				return yield* handoff(botId, action.reason);
			case "close": {
				yield* close(botId);
				return { closed: true } as const;
			}
			case "look":
				return yield* look(botId);
		}
	});

	const exclusive = <A>(botId: Bot.Id, use: Effect.Effect<A, Failed>) => Effect.acquireUseRelease(
		Ref.modify(busy, (ids) => ids.includes(botId) ? [false, ids] : [true, [...ids, botId]]),
		(acquired) => acquired ? use : Effect.fail(new Failed({ reason: "O navegador está ocupado. Espere a ação atual terminar." })),
		(acquired) => acquired ? Ref.update(busy, (ids) => ids.filter((id) => id !== botId)) : Effect.void,
	);

	const browse = Effect.fn("Browser.browse")(function* (botId: Bot.Id, action: Action) {
		if (Option.exists(yield* session(botId), (current) => current.personal)) {
			return yield* new Failed({ reason: "A pessoa está usando o navegador deste bot. Espere ela fechar a página." });
		}
		return yield* act(botId, action);
	}, (effect, botId) => exclusive(botId, effect));

	const requested = Effect.fn("Browser.requested")(function* (botId: Bot.Id, id: BrowserContract.ProfileId, origin: string, request: string) {
		const current = yield* started(botId);
		const pending = Option.getOrNull(current.waiting);
		if (!pending?.login || pending.login.request !== request || pending.login.id !== id || pending.login.origin !== origin || current.shown || (yield* Deferred.isDone(pending.answer))) {
			return yield* new Failed({ reason: "O pedido de login mudou. Confira a conversa." });
		}
		return { view: current.view, finish: Deferred.succeed(pending.answer, true) };
	});

	const visible = Effect.fn("Browser.visible")(function* (botId: Bot.Id, profileId: BrowserContract.ProfileId) {
		const current = yield* started(botId);
		if (current.profile.id !== profileId || !current.shown || (!current.personal && Option.isNone(current.waiting))) {
			return yield* new Failed({ reason: "Abra o site no perfil certo para preencher o login." });
		}
		return current.view;
	});

	const visit = Effect.fn("Browser.visit")(function* (botId: Bot.Id, profile: BrowserContract.Profile, origin: string) {
		const pages = yield* Ref.get(sessions);
		if ([...pages.values()].some((page) => page.shown)) {
			return yield* new Failed({ reason: "Feche a página atual antes de abrir outro site." });
		}
		const current = yield* opened(botId, profile, true);
		yield* Effect.gen(function* () {
			yield* current.view.open(origin);
			yield* emit(botId, { type: "page", url: origin, title: "", photo: null, profile: profile.name });
			yield* present(botId, true);
			yield* visible(botId, profile.id);
		}).pipe(Effect.onError(() => close(botId)));
	}, (effect, botId) => exclusive(botId, effect));

	const watch = Stream.unwrap(Effect.gen(function* () {
		const live = yield* PubSub.subscribe(activity);
		const map = yield* Ref.get(sessions);
		const past = [...map].flatMap(([botId, current]) => current.past.map((event) => ({ botId, event })));
		return Stream.concat(Stream.fromIterable(past), Stream.fromSubscription(live));
	}));

	yield* Effect.addFinalizer(() => Ref.get(sessions).pipe(
		Effect.flatMap((map) => Effect.forEach([...map.keys()], close, { discard: true })),
	));

	return Service.of({ browse, visit, requested, visible, present, waiting, answer, close, erase, checkAccess, watch });
});

export const layer = Layer.effect(Service, make);
