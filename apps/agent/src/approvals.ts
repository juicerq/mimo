import type * as Conversation from "@mimo/contracts/conversation";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";

export interface Answer {
	readonly approved: boolean;
	readonly answers: Conversation.Answers;
}

const DENIED: Answer = { approved: false, answers: {} };

interface Pending {
	readonly approval: Conversation.Approval;
	readonly answer: Deferred.Deferred<Answer>;
}

export interface Approvals {
	readonly current: Effect.Effect<Option.Option<Conversation.Approval>>;
	readonly ask: (approval: Conversation.Approval) => Effect.Effect<Answer>;
	readonly resolve: (id: string, answer: Answer) => Effect.Effect<boolean>;
	readonly denyAll: Effect.Effect<void>;
}

export const make = Effect.fnUntraced(function* (emit: (event: Conversation.Event) => Effect.Effect<boolean>) {
	const queue = yield* Ref.make<readonly Pending[]>([]);
	const settling = yield* Semaphore.make(1);

	const settle = (entry: Pending, answer: Answer) => settling.withPermits(1)(Effect.gen(function* () {
		const before = yield* Ref.get(queue);
		const index = before.indexOf(entry);
		if (index === -1) {
			return false;
		}
		const recorded = yield* emit({ type: "approval-resolved", id: entry.approval.id, outcome: answer.approved ? "approved" : "denied" });
		if (answer.approved && !recorded) {
			return false;
		}
		const after = (yield* Ref.get(queue)).filter((pending) => pending !== entry);
		yield* Ref.set(queue, after);
		yield* Deferred.succeed(entry.answer, answer);
		const next = after[0];
		if (index === 0 && next) {
			yield* emit({ type: "approval", approval: next.approval });
		}
		return true;
	}));

	const current = Ref.get(queue).pipe(Effect.map((pending) => Option.map(Option.fromNullishOr(pending[0]), (entry) => entry.approval)));

	const ask = Effect.fnUntraced(function* (approval: Conversation.Approval) {
		const entry: Pending = { approval, answer: yield* Deferred.make<Answer>() };
		const before = yield* Ref.getAndUpdate(queue, (pending) => [...pending, entry]);
		if (before.length === 0) {
			yield* emit({ type: "approval", approval });
		}
		return yield* Deferred.await(entry.answer).pipe(Effect.onInterrupt(() => settle(entry, DENIED)));
	});

	const resolve = Effect.fnUntraced(function* (id: string, answer: Answer) {
		const head = (yield* Ref.get(queue))[0];
		if (head?.approval.id !== id) {
			return false;
		}
		return yield* settle(head, answer);
	});

	const denyAll = Ref.get(queue).pipe(Effect.flatMap((pending) => Effect.forEach(pending, (entry) => settle(entry, DENIED), { discard: true })));

	return { current, ask, resolve, denyAll } satisfies Approvals;
});
