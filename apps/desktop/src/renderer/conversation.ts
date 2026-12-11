import * as Bot from "@mimo/contracts/bot";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Composer } from "./composer.ts";
import * as Feed from "./feed.ts";
import { Detail } from "@mimo/contracts/preferences";
import { Found, Transcript } from "./transcript.ts";
import { Watch } from "./watch.ts";

const ConversationEvents = UiSchema.TaggedEnum({ OpenedPeer: { peer: Schema.String }, Painted: {} });

const ConversationMessage = UiSchema.TaggedEnum({
	FailedComposer: { message: Schema.String },
	OpenedPeer: { peer: Schema.String },
	Painted: {},
});

export const Conversation = Html.component({
	name: "Conversation",
	props: Schema.Struct({
		botId: Bot.Id,
		askedBy: Schema.NullOr(Bot.Id),
		name: Schema.String,
		level: Detail,
		note: Schema.NullOr(Schema.String),
		found: Schema.NullOr(Found),
	}),
	model: Schema.Struct({ failures: Schema.Array(Feed.Failure) }),
	message: ConversationMessage,
	events: ConversationEvents,
	queries: { feed: { query: Watch, args: ({ props }) => ({ botId: props.botId, askedBy: props.askedBy }) } },
}).make({
	init: () => ({ failures: [] }),
	update: {
		FailedComposer: ($, { message }) => {
			const feed = AsyncResult.getOrElse($.queries.feed, () => Feed.empty);
			return $.evolve({ failures: (failures) => [...failures, { at: feed.rows.length, text: message }] });
		},
		OpenedPeer: ($, { peer }) => $.emit(ConversationEvents.OpenedPeer({ peer })),
		Painted: ($) => $.emit(ConversationEvents.Painted()),
	},
	view: (h, model) => {
		const { botId, askedBy, name, level, note, found } = h.props;
		const feed = AsyncResult.getOrElse(h.queries.feed, () => Feed.empty);
		return h.div.class("flex min-h-0 flex-1 flex-col").children(
			Transcript(h, {
				key: `${botId}:${askedBy ?? ""}`,
				props: { botId, askedBy, name, level, failures: model.failures, found },
				slots: {
					dock:
						askedBy === null
							? Composer(h, {
								props: { botId, name, working: feed.turn !== "idle" },
								onEmit: { Failed: ({ message }) => ConversationMessage.FailedComposer({ message }) },
							})
							: h.p.class("column pt-2 pb-5 text-center text-xs text-muted-foreground short:pb-2.5").children(note ?? ""),
				},
				onEmit: { OpenedPeer: ({ peer }) => ConversationMessage.OpenedPeer({ peer }), Painted: () => ConversationMessage.Painted() },
			}),
		);
	},
}).pipe(Component.provide(Watch.layer));
