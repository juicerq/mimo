import * as Browser from "@mimo/contracts/browser";
import type * as Bot from "@mimo/contracts/bot";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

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
}

interface Shot {
	readonly url: string;
	readonly title: string;
	readonly photo: string | null;
}

export class Failed extends Schema.TaggedError<Failed>()("Browser.Failed", {
	reason: Schema.String,
}) {
	override get message(): string {
		return this.reason;
	}
}

export interface View {
	readonly open: (url: string) => Effect.Effect<void, Failed>;
	readonly click: (ref: string) => Effect.Effect<void, Failed>;
	readonly fill: (ref: string, text: string) => Effect.Effect<void, Failed>;
	readonly press: (key: Key) => Effect.Effect<void, Failed>;
	readonly scroll: (direction: Direction) => Effect.Effect<void, Failed>;
	readonly read: Effect.Effect<Page, Failed>;
	readonly shot: Effect.Effect<Shot>;
	readonly present: (open: boolean, asking: boolean) => Effect.Effect<void>;
}

export class Views extends Context.Service<Views, {
	readonly make: Effect.Effect<View, Failed, Scope.Scope>;
}>()("Browser.Views") {}

export type Action =
	| { readonly action: "open"; readonly url: string }
	| { readonly action: "look" }
	| { readonly action: "click"; readonly ref: string }
	| { readonly action: "fill"; readonly ref: string; readonly text: string }
	| { readonly action: "press"; readonly key: Key }
	| { readonly action: "scroll"; readonly direction: Direction }
	| { readonly action: "handoff"; readonly reason: string }
	| { readonly action: "close" };

type Result = Page | { readonly helped: false } | ({ readonly helped: true } & Page) | { readonly closed: true };

interface Session {
	readonly view: View;
	readonly scope: Scope.Closeable;
	readonly last: string;
	readonly shown: boolean;
	readonly asking: string | null;
	readonly waiting: Option.Option<Deferred.Deferred<boolean>>;
	readonly past: readonly Browser.Event[];
}

export interface Interface {
	readonly browse: (botId: Bot.Id, action: Action) => Effect.Effect<Result, Failed>;
	readonly present: (botId: Bot.Id, open: boolean) => Effect.Effect<void>;
	readonly answer: (botId: Bot.Id, helped: boolean) => Effect.Effect<void>;
	readonly close: (botId: Bot.Id) => Effect.Effect<void>;
	readonly watch: Stream.Stream<Browser.Activity>;
}

export class Service extends Context.Service<Service, Interface>()("Browser.Service") {}

const remembered = (past: readonly Browser.Event[], event: Browser.Event) => [...past.filter((entry) => entry.type !== event.type), event];

const make = Effect.gen(function* () {
	const views = yield* Views;
	const scope = yield* Effect.scope;
	const sessions = yield* Ref.make(new Map<Bot.Id, Session>());
	const activity = yield* PubSub.unbounded<Browser.Activity>();

	const session = (botId: Bot.Id) => Ref.get(sessions).pipe(Effect.map((map) => Option.fromNullishOr(map.get(botId))));

	const change = (botId: Bot.Id, update: (current: Session) => Session) => Ref.update(sessions, (map) => {
		const current = map.get(botId);
		if (!current) {
			return map;
		}
		return new Map(map).set(botId, update(current));
	});

	const emit = Effect.fn("Browser.emit")(function* (botId: Bot.Id, event: Browser.Event) {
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

	const opened = Effect.fn("Browser.opened")(function* (botId: Bot.Id) {
		const current = yield* session(botId);
		if (Option.isSome(current)) {
			return current.value;
		}
		const owned = yield* Scope.fork(scope);
		const view = yield* views.make.pipe(
			Scope.provide(owned),
			Effect.onError(() => Scope.close(owned, Exit.void)),
		);
		const created: Session = { view, scope: owned, last: "", shown: false, asking: null, waiting: Option.none(), past: [] };
		yield* Ref.update(sessions, (map) => new Map(map).set(botId, created));
		return created;
	});

	const look = Effect.fn("Browser.look")(function* (botId: Bot.Id) {
		const current = yield* started(botId);
		const page = yield* current.view.read;
		const shot = yield* current.view.shot;
		yield* emit(botId, { type: "page", ...shot });
		if (page.snapshot === current.last) {
			return { ...page, snapshot: SAME_PAGE };
		}
		yield* change(botId, (state) => ({ ...state, last: page.snapshot }));
		return page;
	});

	const present = Effect.fn("Browser.present")(function* (botId: Bot.Id, open: boolean) {
		const current = yield* session(botId);
		if (Option.isNone(current) || current.value.shown === open) {
			return;
		}
		yield* change(botId, (state) => ({ ...state, shown: open }));
		yield* current.value.view.present(open, current.value.asking !== null);
		yield* emit(botId, { type: "showing", open });
	});

	const ask = Effect.fn("Browser.ask")(function* (botId: Bot.Id, reason: string | null) {
		yield* change(botId, (state) => ({ ...state, asking: reason }));
		const current = yield* session(botId);
		if (Option.isSome(current) && current.value.shown) {
			yield* current.value.view.present(true, reason !== null);
		}
		yield* emit(botId, { type: "asking", reason });
	});

	const answer = Effect.fn("Browser.answer")(function* (botId: Bot.Id, helped: boolean) {
		const current = yield* session(botId);
		if (Option.isNone(current) || Option.isNone(current.value.waiting)) {
			return;
		}
		yield* change(botId, (state) => ({ ...state, waiting: Option.none() }));
		yield* Deferred.succeed(current.value.waiting.value, helped);
	});

	const handoff = Effect.fn("Browser.handoff")(function* (botId: Bot.Id, reason: string) {
		yield* started(botId);
		const waiting = yield* Deferred.make<boolean>();
		yield* change(botId, (state) => ({ ...state, waiting: Option.some(waiting) }));
		yield* ask(botId, reason);
		yield* present(botId, true);
		const helped = yield* Deferred.await(waiting).pipe(
			Effect.ensuring(Effect.andThen(present(botId, false), ask(botId, null))),
			Effect.onInterrupt(() => answer(botId, false)),
		);
		if (!helped) {
			return { helped: false } as const;
		}
		return { helped: true as const, ...yield* look(botId) };
	});

	const close = Effect.fn("Browser.close")(function* (botId: Bot.Id) {
		const current = yield* session(botId);
		if (Option.isNone(current)) {
			return;
		}
		yield* answer(botId, false);
		yield* Ref.update(sessions, (map) => {
			const next = new Map(map);
			next.delete(botId);
			return next;
		});
		yield* Scope.close(current.value.scope, Exit.void);
		yield* PubSub.publish(activity, { botId, event: { type: "closed" } });
	});

	const browse = Effect.fn("Browser.browse")(function* (botId: Bot.Id, action: Action) {
		switch (action.action) {
			case "open": {
				const current = yield* opened(botId);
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

	const watch = Stream.unwrap(Effect.gen(function* () {
		const live = yield* PubSub.subscribe(activity);
		const map = yield* Ref.get(sessions);
		const past = [...map].flatMap(([botId, current]) => current.past.map((event) => ({ botId, event })));
		return Stream.concat(Stream.fromIterable(past), Stream.fromSubscription(live));
	}));

	yield* Effect.addFinalizer(() => Ref.get(sessions).pipe(
		Effect.flatMap((map) => Effect.forEach([...map.keys()], close, { discard: true })),
	));

	return Service.of({ browse, present, answer, close, watch });
});

export const layer = Layer.effect(Service, make);
