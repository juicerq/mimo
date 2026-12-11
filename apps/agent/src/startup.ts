import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";

const FALLBACK = Duration.seconds(5);

interface After {
	readonly stagger?: Duration.Input;
}

export interface Interface {
	readonly settle: Effect.Effect<void>;
	readonly done: Effect.Effect<boolean>;
	readonly after: <A, E, R>(effect: Effect.Effect<A, E, R>, options?: After) => Effect.Effect<A, E, R>;
}

export class Service extends Context.Service<Service, Interface>()("Startup.Service") {}

const make = Effect.gen(function* () {
	const settled = yield* Deferred.make<void>();

	const complete = (by: "renderer" | "fallback") => Deferred.done(settled, Exit.void).pipe(
		Effect.flatMap((first) => first ? Effect.logInfo("startup.settled").pipe(Effect.annotateLogs({ by })) : Effect.void),
	);

	yield* complete("fallback").pipe(Effect.delay(FALLBACK), Effect.forkScoped);

	return Service.of({
		settle: complete("renderer"),
		done: Deferred.isDone(settled),
		after: (effect, options) => Deferred.await(settled).pipe(
			Effect.andThen(options?.stagger === undefined ? effect : effect.pipe(Effect.delay(options.stagger))),
		),
	});
});

export const layer = Layer.effect(Service, make);
