import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Conversations from "./conversations.ts";
import * as Routines from "./routines.ts";

const TICK = Duration.minutes(1);
const DISPATCH_LIMIT = 10;

export const layer = Layer.effectDiscard(Effect.gen(function* () {
	const routines = yield* Routines.Service;
	const conversations = yield* Conversations.Service;
	const scope = yield* Effect.scope;

	const dispatch = Effect.fn("Dispatcher.dispatch")(function* (routine: Routines.Routine) {
		const ran = yield* conversations.routine(routine.botId, { id: `${routine.id}:${routine.nextRunAt}`, name: routine.name, prompt: routine.prompt }).pipe(
			Effect.catch((error) => routines.fail(routine.id, error.message).pipe(Effect.as(false))),
		);
		if (ran) {
			yield* routines.complete(routine.id);
		}
	});

	const tick = Effect.gen(function* () {
		const due = yield* routines.due;
		const idle = yield* Effect.forEach(due, (routine) => conversations.busy(routine.botId).pipe(Effect.map((busy) => busy ? [] : [routine])));
		yield* Effect.forEach(idle.flat().slice(0, DISPATCH_LIMIT), (routine) => dispatch(routine).pipe(Effect.forkIn(scope)), { discard: true });
	}).pipe(
		Effect.catchCause((cause) => Effect.logError("Routine dispatch failed", cause)),
		Effect.withSpan("Dispatcher.tick"),
	);

	yield* tick.pipe(Effect.repeat(Schedule.spaced(TICK)), Effect.forkIn(scope));
}));
