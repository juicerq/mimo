import * as Bot from "@mimo/contracts/bot";
import * as Browser from "@mimo/contracts/browser";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Query from "effect/ui/Query";
import * as UiRpc from "effect/ui/UiRpc";
import { Client } from "./client.ts";

const schema = Schema.Struct({
	origin: Schema.String,
	id: Schema.NullOr(Browser.ProfileId),
	personal: Schema.Boolean,
	url: Schema.String,
	title: Schema.String,
	photo: Schema.NullOr(Schema.String),
	profile: Schema.NullOr(Schema.String),
	showing: Schema.Boolean,
	editing: Schema.Boolean,
	registration: Schema.NullOr(Browser.Registration),
	login: Schema.NullOr(Browser.LoginRequest),
	asking: Schema.NullOr(Schema.String),
});
type Browsing = typeof schema.Type;

const Pages = Schema.ReadonlyMap(Bot.Id, schema);
type Pages = typeof Pages.Type;

export interface Showing {
	readonly botId: Bot.Id;
	readonly browsing: Browsing;
}

const START: Browsing = { origin: "", id: null, personal: false, url: "", title: "", photo: null, profile: null, showing: false, editing: false, registration: null, asking: null, login: null };

const step = (browsing: Browsing, event: Browser.Event): Browsing => {
	switch (event.type) {
		case "location":
			return { ...browsing, origin: event.origin, id: event.id, personal: event.personal };
		case "page":
			return { ...browsing, url: event.url, title: event.title, photo: event.photo, profile: event.profile };
		case "showing":
			return { ...browsing, showing: event.open, editing: event.editing, registration: event.registration };
		case "asking":
			return { ...browsing, asking: event.reason, login: event.login };
		case "closed":
			return START;
	}
};

const apply = (pages: Pages, activity: Browser.Activity): Pages => {
	const next = new Map(pages);
	if (activity.event.type === "closed") {
		next.delete(activity.botId);
		return next;
	}
	next.set(activity.botId, step(pages.get(activity.botId) ?? START, activity.event));
	return next;
};

export class Watch extends Query.StreamService<Watch>()("mimo/BrowsingWatch", {
	success: Pages,
	error: UiRpc.UiRpcError,
}) {
	static readonly layer = this.toLayer(Effect.gen(function* () {
		const client = yield* Client;
		return () =>
			UiRpc.wrapStream(client["Browser.watch"]()).pipe(
				Stream.scan((): Pages => new Map(), apply),
			);
	}));
}

type Result = AsyncResult.AsyncResult<Pages, UiRpc.UiRpcError>;

const pagesOf = (result: Result): Pages => Option.getOrElse(AsyncResult.value(result), (): Pages => new Map());

export const find = (result: Result, botId: Bot.Id): Option.Option<Browsing> => Option.fromNullishOr(pagesOf(result).get(botId));

export const showing = (result: Result): Option.Option<Showing> => {
	for (const [botId, browsing] of pagesOf(result)) {
		if (browsing.showing) {
			return Option.some({ botId, browsing });
		}
	}
	return Option.none();
};
