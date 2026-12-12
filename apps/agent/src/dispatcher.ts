import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Conversations from "./conversations.ts";
import * as Gmail from "./gmail.ts";
import * as Records from "./records.ts";
import * as Routines from "./routines.ts";

const TICK = Duration.minutes(1);
const DISPATCH_LIMIT = 10;

export const layer = Layer.effectDiscard(Effect.gen(function* () {
	const routines = yield* Routines.Service;
	const conversations = yield* Conversations.Service;
	const scope = yield* Effect.scope;
	const gmail = yield* Gmail.Service;
	const records = yield* Records.Service;
	const running = new Set<string>();

	const check = Effect.fn("Dispatcher.check")(function* (routine: Routines.Routine) {
		const watch = Routines.watching(routine);
		if (!watch) {
			return { prompt: routine.prompt, simple: false };
		}
		const since = Date.parse(routine.createdAt);
		const ids = yield* Effect.forEach(watch.threads, (thread) => gmail.incoming(watch.account, thread, since), { concurrency: 3 });
		const seen = new Set(watch.seen);
		const fresh = ids.flat().filter((id) => !seen.has(id));
		const checked = { ...watch, seen: [...new Set([...seen, ...fresh])] };
		if (!fresh.length) {
			yield* records.emit(routine.botId, { type: "routine", name: routine.name, checked: true, prompt: "Gmail conferido sem IA. Nenhuma resposta nova." });
			yield* routines.complete(routine, checked);
			return null;
		}
		return { checked, simple: watch.notifyOnly, prompt: `${routine.prompt}\nIDs recebidos ainda não processados: ${fresh.join(", ")}. Confira com read_thread. Não repita avisos anteriores.` };
	});

	const dispatch = Effect.fn("Dispatcher.dispatch")(function* (routine: Routines.Routine) {
		const work = yield* check(routine).pipe(Effect.catch((error) => Effect.gen(function* () {
			if (!routine.lastError) {
				yield* records.emit(routine.botId, { type: "warning", text: `Não consegui conferir o Gmail na rotina “${routine.name}”: ${error.message}` });
			}
			yield* routines.fail(routine, error.message);
			return null;
		})));
		if (!work || !(yield* routines.current(routine))) {
			return;
		}
		const ran = yield* conversations.routine(routine.botId, { id: `${routine.id}:${routine.nextRunAt}`, name: routine.name, prompt: work.prompt, simple: work.simple }).pipe(
			Effect.catch((error) => routines.fail(routine, error.message).pipe(Effect.as(false))),
		);
		if (ran) {
			yield* routines.complete(routine, work.checked);
		}
	});

	const tick = Effect.gen(function* () {
		const due = yield* routines.due;
		const idle = yield* Effect.forEach(due, (routine) => conversations.busy(routine.botId).pipe(Effect.map((busy) => busy ? [] : [routine])));
		for (const routine of idle.flat().slice(0, DISPATCH_LIMIT)) {
			if (!running.has(routine.botId)) {
				running.add(routine.botId);
				yield* dispatch(routine).pipe(
					Effect.ensuring(Effect.sync(() => running.delete(routine.botId))),
					Effect.catchCause((cause) => Effect.logError("routine.dispatch_failed", cause)),
					Effect.forkIn(scope),
				);
			}
		}
	}).pipe(
		Effect.catchCause((cause) => Effect.logError("routine.dispatch_failed", cause)),
		Effect.withSpan("Dispatcher.tick"),
	);

	yield* tick.pipe(Effect.repeat(Schedule.spaced(TICK)), Effect.forkIn(scope));
}));
