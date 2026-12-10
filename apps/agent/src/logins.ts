import * as Login from "@mimo/contracts/login";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Gmail from "./gmail.ts";
import * as Providers from "./providers.ts";

const CANCELLED = "Login cancelado.";
const DECLINED = "Você não conectou a conta agora.";

export class Refused extends Schema.TaggedError<Refused>()("Logins.Refused", {
	reason: Schema.String,
}) {
	override get message(): string {
		return this.reason;
	}
}

export class Failed extends Schema.TaggedError<Failed>()("Logins.Failed", {
	reason: Schema.String,
}) {
	override get message(): string {
		return this.reason;
	}
}

interface Run {
	readonly run: number;
	readonly target: Login.Target;
	readonly past: readonly Login.Event[];
	readonly started: boolean;
	readonly over: boolean;
	readonly refused: boolean;
	readonly pending: Option.Option<{ readonly prompt: Login.Prompt; readonly answer: Deferred.Deferred<string, Refused> }>;
	readonly finished: Deferred.Deferred<Option.Option<string>, Refused | Failed>;
	readonly fiber: Option.Option<Fiber.Fiber<void>>;
}

export interface Interface {
	readonly request: (target: Login.Target) => Effect.Effect<Option.Option<string>, Refused | Failed>;
	readonly start: (target: Login.Target) => Effect.Effect<void>;
	readonly answer: (target: Login.Target, text: string) => Effect.Effect<void>;
	readonly cancel: (target: Login.Target) => Effect.Effect<void>;
	readonly watch: Stream.Stream<Login.Activity>;
}

export class Service extends Context.Service<Service, Interface>()("Logins.Service") {}

const chosen = (prompt: Login.Prompt, text: string) => {
	if (prompt.kind !== "select") {
		return text;
	}
	return prompt.options[Number(text) - 1]?.id ?? text;
};

const make = Effect.gen(function* () {
	const providers = yield* Providers.Service;
	const gmail = yield* Gmail.Service;
	const scope = yield* Effect.scope;
	const runs = yield* Ref.make(new Map<Login.Target, Run>());
	const counter = yield* Ref.make(0);
	const activity = yield* PubSub.unbounded<Login.Activity>();

	const current = (target: Login.Target) => Ref.get(runs).pipe(Effect.map((map) => Option.fromNullishOr(map.get(target))));

	const change = (target: Login.Target, run: number, update: (current: Run) => Run) => Ref.update(runs, (map) => {
		const found = map.get(target);
		if (found?.run !== run) {
			return map;
		}
		return new Map(map).set(target, update(found));
	});

	const emit = Effect.fn("Logins.emit")(function* (target: Login.Target, run: number, event: Login.Event) {
		yield* change(target, run, (found) => ({ ...found, past: [...found.past, event] }));
		yield* PubSub.publish(activity, { target, run, event });
	});

	const finish = Effect.fn("Logins.finish")(function* (target: Login.Target, run: number, exit: Exit.Exit<Option.Option<string>, Refused | Failed>) {
		const found = yield* current(target);
		if (Option.isNone(found) || found.value.run !== run || found.value.over) {
			return;
		}
		yield* change(target, run, (state) => ({ ...state, over: true, pending: Option.none() }));
		if (Exit.isSuccess(exit)) {
			yield* emit(target, run, { type: "done", account: Option.getOrNull(exit.value) });
		} else {
			const error = Exit.findErrorOption(exit);
			const message = Option.match(error, { onNone: () => CANCELLED, onSome: (failure) => failure.reason });
			yield* emit(target, run, { type: "failed", message, refused: found.value.refused || Option.exists(error, (failure) => failure._tag === "Logins.Refused") });
		}
		yield* Deferred.done(found.value.finished, exit);
	});

	const interaction = (target: Login.Target, run: number) => ({
		emit: (event: Login.Event) => emit(target, run, event),
		ask: (prompt: Login.Prompt) => Effect.gen(function* () {
			const answer = yield* Deferred.make<string, Refused>();
			yield* change(target, run, (state) => ({ ...state, pending: Option.some({ prompt, answer }) }));
			yield* emit(target, run, { type: "prompt", prompt });
			return yield* Deferred.await(answer).pipe(Effect.orDie);
		}),
	});

	const connect = (target: Login.Target, run: number): Effect.Effect<Option.Option<string>, Failed> => {
		const flow = interaction(target, run);
		if (target === "gmail") {
			return gmail.connect(flow).pipe(
				Effect.asSome,
				Effect.mapError((error) => new Failed({ reason: error.reason })),
			);
		}
		return providers.get(target).login(flow).pipe(
			Effect.tap(() => providers.refresh(target)),
			Effect.mapError((error) => new Failed({ reason: error.reason })),
		);
	};

	const opened = Effect.fn("Logins.opened")(function* (target: Login.Target) {
		const found = yield* current(target);
		if (Option.isSome(found) && !found.value.over) {
			return found.value;
		}
		const run = yield* Ref.updateAndGet(counter, (count) => count + 1);
		const created: Run = {
			run,
			target,
			past: [],
			started: false,
			over: false,
			refused: false,
			pending: Option.none(),
			finished: yield* Deferred.make<Option.Option<string>, Refused | Failed>(),
			fiber: Option.none(),
		};
		yield* Ref.update(runs, (map) => new Map(map).set(target, created));
		yield* emit(target, run, { type: "asked" });
		return created;
	});

	const begin = Effect.fn("Logins.begin")(function* (found: Run) {
		if (found.started) {
			return;
		}
		yield* change(found.target, found.run, (state) => ({ ...state, started: true }));
		yield* emit(found.target, found.run, { type: "started" });
		const fiber = yield* connect(found.target, found.run).pipe(
			Effect.onExit((exit) => finish(found.target, found.run, exit)),
			Effect.ignore,
			Effect.forkIn(scope),
		);
		yield* change(found.target, found.run, (state) => ({ ...state, fiber: Option.some(fiber) }));
	});

	const request = Effect.fn("Logins.request")(function* (target: Login.Target) {
		const found = yield* opened(target);
		return yield* Deferred.await(found.finished);
	});

	const start = Effect.fn("Logins.start")(function* (target: Login.Target) {
		yield* begin(yield* opened(target));
	});

	const answer = Effect.fn("Logins.answer")(function* (target: Login.Target, text: string) {
		const found = yield* current(target);
		if (Option.isNone(found) || Option.isNone(found.value.pending)) {
			return;
		}
		const { prompt, answer: waiting } = found.value.pending.value;
		yield* change(target, found.value.run, (state) => ({ ...state, pending: Option.none() }));
		yield* Deferred.succeed(waiting, chosen(prompt, text));
	});

	const cancel = Effect.fn("Logins.cancel")(function* (target: Login.Target) {
		const found = yield* current(target);
		if (Option.isNone(found) || found.value.over) {
			return;
		}
		yield* change(target, found.value.run, (state) => ({ ...state, refused: true }));
		if (!found.value.started) {
			yield* finish(target, found.value.run, Exit.fail(new Refused({ reason: DECLINED })));
			return;
		}
		yield* finish(target, found.value.run, Exit.fail(new Refused({ reason: CANCELLED })));
		yield* Option.match(found.value.fiber, { onNone: () => Effect.void, onSome: Fiber.interrupt });
	});

	const watch = Stream.unwrap(Effect.gen(function* () {
		const live = yield* PubSub.subscribe(activity);
		const map = yield* Ref.get(runs);
		const past = [...map.values()].filter((run) => !run.over).flatMap((run) => run.past.map((event) => ({ target: run.target, run: run.run, event })));
		return Stream.concat(Stream.fromIterable(past), Stream.fromSubscription(live));
	}));

	yield* Scope.addFinalizer(scope, Ref.get(runs).pipe(
		Effect.flatMap((map) => Effect.forEach([...map.keys()], cancel, { discard: true })),
	));

	return Service.of({ request, start, answer, cancel, watch });
});

export const layer = Layer.effect(Service, make);
