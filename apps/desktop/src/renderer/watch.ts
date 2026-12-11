import * as Bot from "@mimo/contracts/bot";
import * as Conversation from "@mimo/contracts/conversation";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import * as UiRpc from "effect/ui/UiRpc";
import { Client } from "./client.ts";
import * as Feed from "./feed.ts";

type Step = { readonly kind: "batch"; readonly batch: Conversation.Batch } | { readonly kind: "problem"; readonly text: string };

const problem = (text: string): Step => ({ kind: "problem", text });

const fold = (feed: Feed.Feed, step: Step): Feed.Feed => {
	if (step.kind === "batch") {
		return Feed.apply(feed, step.batch);
	}
	return Feed.warn(feed, step.text);
};

export const chatOf = ({ botId, askedBy }: { readonly botId: Bot.Id; readonly askedBy: Bot.Id | null }): Conversation.Chat => {
	if (askedBy === null) {
		return { botId };
	}
	return { botId, askedBy };
};

export class Watch extends Query.StreamService<Watch>()("mimo/Watch", {
	args: { botId: Bot.Id, askedBy: Schema.NullOr(Bot.Id) },
	success: Feed.schema,
}) {
	static readonly layer = this.toLayer(Effect.gen(function* () {
		const client = yield* Client;
		return (args) =>
			UiRpc.wrapStream(client["Conversation.watch"](chatOf(args))).pipe(
				Stream.map((batch): Step => ({ kind: "batch", batch })),
				Stream.catch((error) => Stream.concat(Stream.make(problem(error.message)), Stream.fail(error))),
				Stream.tapError(() => Query.reconnecting),
				Stream.retry(Schedule.spaced("1 second")),
				Stream.orDie,
				Stream.mapAccum(
					() => Feed.empty,
					(feed, step) => {
						const next = fold(feed, step);
						return [next, [next]] as const;
					},
				),
			);
	}));
}

export class Preparing extends Query.StreamService<Preparing>()("mimo/Preparing", {
	args: { botId: Bot.Id, askedBy: Schema.NullOr(Bot.Id) },
	success: Conversation.Preparing,
}) {
	static readonly layer = this.toLayer(Effect.gen(function* () {
		const client = yield* Client;
		return (args) =>
			UiRpc.wrapStream(client["Conversation.preparing"](chatOf(args))).pipe(
				Stream.retry(Schedule.spaced("1 second")),
				Stream.orDie,
			);
	}));
}
