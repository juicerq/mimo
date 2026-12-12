import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";

interface Pending {
	readonly name: string;
	readonly task: Fiber.Fiber<string, string>;
}

export interface Late {
	readonly name: string;
	readonly output: string;
	readonly failed: boolean;
}

export type Hold = <R>(name: string, effect: Effect.Effect<string, string, R>) => Effect.Effect<string, string, R>;

export const make = Effect.fnUntraced(function* () {
	const scope = yield* Effect.scope;
	const pending = yield* Ref.make<readonly Pending[]>([]);
	const hold: Hold = (name, effect) => Effect.gen(function* () {
		const task = yield* Effect.forkIn(effect, scope);
		const item = { name, task };
		yield* Ref.update(pending, (items) => [...items, item]);
		return yield* Fiber.join(task).pipe(Effect.onExit((exit) => Exit.hasInterrupts(exit) ? Effect.void : Ref.update(pending, (items) => items.filter((other) => other !== item))));
	});

	const finish: Effect.Effect<readonly Late[]> = Effect.gen(function* () {
		const outstanding = yield* Ref.get(pending);
		yield* Ref.set(pending, []);
		return yield* Effect.forEach(outstanding, ({ name, task }) => Fiber.join(task).pipe(
			Effect.match({
				onSuccess: (output) => ({ name, output, failed: false }),
				onFailure: (output) => ({ name, output, failed: true }),
			}),
		));
	});

	return { hold, finish };
});
