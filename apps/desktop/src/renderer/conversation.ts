import * as Bot from "@mimo/contracts/bot";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Composer } from "./composer.ts";
import { Detail } from "./preferences.ts";

export const ConversationEvents = UiSchema.TaggedEnum({ OpenedPeer: { peer: Schema.String } });

export const Conversation = Html.component({
	name: "Conversation",
	props: Schema.Struct({
		botId: Bot.Id,
		askedBy: Schema.NullOr(Bot.Id),
		name: Schema.String,
		level: Detail,
		note: Schema.NullOr(Schema.String),
	}),
	model: Schema.Struct({}),
	message: UiSchema.TaggedEnum({ FailedComposer: { message: Schema.String } }),
	events: ConversationEvents,
}).make({
	init: () => ({}),
	update: { FailedComposer: ($) => $.model },
	view: (h) =>
		h.div.class("flex min-h-0 flex-1 flex-col").children(
			h.props.askedBy === null
				? Composer(h, { props: { botId: h.props.botId, name: h.props.name, working: false } })
				: h.p.class("column pt-2 pb-5 text-center text-xs text-muted-foreground short:pb-2.5").children(h.props.note ?? ""),
		),
});
