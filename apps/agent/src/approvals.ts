import type * as Conversation from "@mimo/contracts/conversation";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";

interface Pending {
	readonly approval: Conversation.Approval;
	readonly answer: Deferred.Deferred<boolean>;
}

export interface Approvals {
	readonly current: Effect.Effect<Option.Option<Conversation.Approval>>;
	readonly ask: (approval: Conversation.Approval) => Effect.Effect<boolean>;
	readonly resolve: (id: string, approved: boolean) => Effect.Effect<boolean>;
	readonly denyAll: Effect.Effect<void>;
}

export const make = Effect.fnUntraced(function* (emit: (event: Conversation.Event) => Effect.Effect<boolean>) {
	const queue = yield* Ref.make<readonly Pending[]>([]);
	const settling = yield* Semaphore.make(1);

	const settle = (entry: Pending, approved: boolean) => settling.withPermits(1)(Effect.gen(function* () {
		const before = yield* Ref.get(queue);
		const index = before.indexOf(entry);
		if (index === -1) {
			return false;
		}
		const recorded = yield* emit({ type: "approval-resolved", id: entry.approval.id, outcome: approved ? "approved" : "denied" });
		if (approved && !recorded) {
			return false;
		}
		const after = (yield* Ref.get(queue)).filter((pending) => pending !== entry);
		yield* Ref.set(queue, after);
		yield* Deferred.succeed(entry.answer, approved);
		const next = after[0];
		if (index === 0 && next) {
			yield* emit({ type: "approval", approval: next.approval });
		}
		return true;
	}));

	const current = Ref.get(queue).pipe(Effect.map((pending) => Option.map(Option.fromNullishOr(pending[0]), (entry) => entry.approval)));

	const ask = Effect.fnUntraced(function* (approval: Conversation.Approval) {
		const entry: Pending = { approval, answer: yield* Deferred.make<boolean>() };
		const before = yield* Ref.getAndUpdate(queue, (pending) => [...pending, entry]);
		if (before.length === 0) {
			yield* emit({ type: "approval", approval });
		}
		return yield* Deferred.await(entry.answer).pipe(Effect.onInterrupt(() => settle(entry, false)));
	});

	const resolve = Effect.fnUntraced(function* (id: string, approved: boolean) {
		const head = (yield* Ref.get(queue))[0];
		if (head?.approval.id !== id) {
			return false;
		}
		return yield* settle(head, approved);
	});

	const denyAll = Ref.get(queue).pipe(Effect.flatMap((pending) => Effect.forEach(pending, (entry) => settle(entry, false), { discard: true })));

	return { current, ask, resolve, denyAll } satisfies Approvals;
});
