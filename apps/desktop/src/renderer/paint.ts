import * as Effect from "effect/Effect";
import * as Mount from "effect/ui/Mount";

export const afterPaint = Effect.callback<void>((resume) => {
	requestAnimationFrame(() => setTimeout(() => resume(Effect.void), 0));
});

export const Painted = Mount.make("Painted", {}, () => afterPaint);
