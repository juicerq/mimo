import * as Bot from "@mimo/contracts/bot";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlSubscription from "effect/ui/html/HtmlSubscription";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Api from "./api.ts";
import { Composer } from "./composer.ts";
import * as Feed from "./feed.ts";
import { Detail } from "@mimo/contracts/preferences";
import { Found, Transcript } from "./transcript.ts";
import { Icon, IconButton } from "./ui.ts";
import { Mode } from "./visual.ts";
import { Watch } from "./watch.ts";

const ConversationEvents = UiSchema.TaggedEnum({
	Painted: {},
	OpenedPeer: { peer: Schema.String },
	OpenedVisual: { name: Schema.String, mode: Mode },
	Followed: { name: Schema.String },
	OpenedAccounts: {},
	Saw: { seq: Schema.Number },
	Dismissed: { seq: Schema.Number },
});

const ConversationMessage = UiSchema.TaggedEnum({
	FailedComposer: { message: Schema.String },
	OpenedPeer: { peer: Schema.String },
	OpenedAccounts: {},
	Painted: {},
	OpenedVisual: { name: Schema.String, mode: Mode },
	Followed: { name: Schema.String },
	ChangedFeed: { focused: Schema.Boolean },
	Focused: {},
	ClickedAction: { seq: Schema.Number, text: Schema.String },
	ClickedDismiss: { seq: Schema.Number },
	CreatedId: { id: Schema.String, text: Schema.String },
	FailedAction: { message: Schema.String },
});

class NewId extends Command.Service<NewId>()("Conversation.NewId", { args: { text: Schema.String }, success: ConversationMessage }) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const random = yield* SecureRandom.SecureRandom;
			return ({ text }) => random.uuidV4().pipe(Effect.map((id) => ConversationMessage.CreatedId({ id, text })));
		}),
	);
}

interface Alerting {
	readonly seq: number;
	readonly text: string;
	readonly action: string | null;
}

const MARKS = /[*_`#>]/gu;
const ALERT_LENGTH = 240;

const clipped = (text: string): string => {
	if (text.length <= ALERT_LENGTH) {
		return text;
	}
	return `${text.slice(0, ALERT_LENGTH).trimEnd()}…`;
};

const alertOf = ({ rows, priorAlert }: Feed.Feed, dismissed: number | null): Alerting | null => {
	const at = rows.findLastIndex((row) => row.kind === "reply" && row.alert !== null);
	const latest = rows[at];
	const row = latest?.kind === "reply" ? latest : priorAlert;
	if (!row?.alert || (dismissed !== null && row.seq <= dismissed)) {
		return null;
	}
	const action = row.alert.action ?? null;
	const asked = rows.slice(at + 1).some((later) => later.kind === "you" && later.from === null && later.text.trim() === action);
	if (asked) {
		return null;
	}
	const text = clipped((row.text.split("\n").find((line) => line.trim() !== "") ?? "").replaceAll(MARKS, "").trim());
	return { seq: row.seq, text, action };
};

const ACTION = "cursor-pointer rounded font-medium underline underline-offset-3 hover:text-foreground focus-visible:outline-2";

const alertView = (h: Html.H<typeof ConversationMessage.Type>, alert: Alerting, sending: boolean) =>
	h.div
		.attr("role", "alert")
		.class("flex shrink-0 items-center gap-2 border-b border-warning/25 bg-warning/10 py-1.5 pr-2 pl-4 text-xs")
		.children(
			Icon(h, "warning", "size-4 shrink-0 text-warning"),
			h.p.class("min-w-0 flex-1 py-0.5 text-pretty").children(
				alert.text,
				alert.action !== null && " ",
				alert.action !== null &&
					h.button.attr("type", "button").class(ACTION).disabled(sending).on("click", ConversationMessage.ClickedAction({ seq: alert.seq, text: alert.action })).children(alert.action),
			),
			IconButton(h, { label: "Dispensar o aviso", class: "size-7" }).on("click", ConversationMessage.ClickedDismiss({ seq: alert.seq })).children(Icon(h, "close", "size-4")),
		);

const feedOf = (result: AsyncResult.AsyncResult<Feed.Feed, unknown>): Feed.Feed => AsyncResult.getOrElse(result, () => Feed.empty);

export const Conversation = Html.component({
	name: "Conversation",
	props: Schema.Struct({
		botId: Bot.Id,
		askedBy: Schema.NullOr(Bot.Id),
		name: Schema.String,
		level: Detail,
		note: Schema.NullOr(Schema.String),
		found: Schema.NullOr(Found),
		seen: Schema.NullOr(Schema.Number),
		dismissed: Schema.NullOr(Schema.Number),
		beside: Schema.NullOr(Schema.String),
	}),
	model: Schema.Struct({ failures: Schema.Array(Feed.Failure), since: Schema.NullOr(Schema.Number), until: Schema.NullOr(Schema.Number), acting: Schema.Boolean }),
	message: ConversationMessage,
	events: ConversationEvents,
	queries: {
		feed: {
			query: Watch,
			args: ({ props }) => ({ botId: props.botId, askedBy: props.askedBy }),
			onChange: () => ConversationMessage.ChangedFeed({ focused: document.hasFocus() }),
		},
	},
}).make({
	init: ($) => ({ failures: [], since: $.props.seen, until: null, acting: false }),
	update: {
		FailedComposer: ($, { message }) => {
			const feed = feedOf($.queries.feed);
			return $.evolve({ failures: (failures) => [...failures, { at: feed.rows.length, text: message }] });
		},
		OpenedPeer: ($, { peer }) => $.emit(ConversationEvents.OpenedPeer({ peer })),
		OpenedAccounts: ($) => $.emit(ConversationEvents.OpenedAccounts()),
		Painted: ($) => $.emit(ConversationEvents.Painted()),
		OpenedVisual: ($, { name, mode }) => $.emit(ConversationEvents.OpenedVisual({ name, mode })),
		Followed: ($, { name }) => $.emit(ConversationEvents.Followed({ name })),
		ChangedFeed: ($, { focused }) => {
			const feed = feedOf($.queries.feed);
			const arrived = $.model.until === null && feed.ready ? $.evolve({ until: feed.cursor }) : $.evolve({});
			if (!focused || !feed.ready || feed.turn !== "idle" || feed.cursor <= ($.props.seen ?? -1)) {
				return arrived;
			}
			return arrived.emit(ConversationEvents.Saw({ seq: feed.cursor }));
		},
		Focused: ($) => {
			const feed = feedOf($.queries.feed);
			const next = $.evolve({ since: $.props.seen, until: feed.ready ? feed.cursor : null });
			if (!feed.ready || feed.cursor <= ($.props.seen ?? -1)) {
				return next;
			}
			return next.emit(ConversationEvents.Saw({ seq: feed.cursor }));
		},
		ClickedAction: ($, { seq, text }) => $.evolve({ acting: true }).run(NewId.make({ text })).emit(ConversationEvents.Dismissed({ seq })),
		ClickedDismiss: ($, { seq }) => $.emit(ConversationEvents.Dismissed({ seq })),
		CreatedId: ($, { id, text }) =>
			$.run(
				Api.Send.make({ botId: $.props.botId, id, text, images: [] }).pipe(
					Command.match({
						onSuccess: () => ConversationMessage.FailedAction({ message: "" }),
						onFailure: (error) => ConversationMessage.FailedAction({ message: error.message }),
					}),
				),
			),
		FailedAction: ($, { message }) => {
			const done = $.evolve({ acting: false });
			if (message === "") {
				return done;
			}
			const feed = feedOf($.queries.feed);
			return done.evolve({ failures: (failures) => [...failures, { at: feed.rows.length, text: message }] });
		},
	},
	subscriptions: () => [HtmlSubscription.onWindow("focus", () => ConversationMessage.Focused())],
	view: (h, model) => {
		const { botId, askedBy, name, level, note, found, dismissed, beside } = h.props;
		const feed = feedOf(h.queries.feed);
		const alert = askedBy === null ? alertOf(feed, dismissed) : null;
		return h.div.class("flex min-h-0 flex-1 flex-col").children(
			alert !== null && alertView(h, alert, model.acting),
			Transcript(h, {
				key: `${botId}:${askedBy ?? ""}`,
				props: { botId, askedBy, name, level, failures: model.failures, found, since: model.since === null || model.until === null ? null : { from: model.since, to: model.until }, beside },
				slots: {
					dock:
						askedBy === null
							? Composer(h, {
								props: { botId, name, working: feed.turn !== "idle" },
								onEmit: { First: () => {}, Failed: ({ message }) => ConversationMessage.FailedComposer({ message }) },
							})
							: h.p.class("column pt-2 pb-5 text-center text-xs text-muted-foreground short:pb-2.5").children(note ?? ""),
				},
				onEmit: {
					Painted: () => ConversationMessage.Painted(),
					OpenedPeer: ({ peer }) => ConversationMessage.OpenedPeer({ peer }),
					OpenedVisual: ({ name: page, mode }) => ConversationMessage.OpenedVisual({ name: page, mode }),
					Followed: ({ name: page }) => ConversationMessage.Followed({ name: page }),
					OpenedAccounts: () => ConversationMessage.OpenedAccounts(),
				},
			}),
		);
	},
}).pipe(Component.provide(Layer.mergeAll(Watch.layer, NewId.layer.pipe(Layer.provide(SecureRandom.layerWebCrypto)))));
