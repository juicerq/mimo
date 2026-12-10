import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Api from "./api.ts";

const AppMessage = UiSchema.TaggedEnum({ Noop: {} });

export const App = Html.component({
	name: "App",
	model: Schema.Struct({}),
	message: AppMessage,
	queries: { bots: { query: Api.Bots, args: () => ({}) } },
}).make({
	init: () => ({}),
	update: { Noop: ($) => $ },
	view: (h) =>
		h.div.class("flex h-screen").children(
			AsyncResult.match(h.queries.bots, {
				onInitial: () => h.p("Carregando…"),
				onFailure: () => h.p.attr("role", "alert").children("Falhou"),
				onSuccess: ({ value }) => h.ul.attr("aria-label", "Bots").children(value.map((bot) => h.li.key(bot.id).children(bot.name))),
			}),
		),
}).pipe(Component.provide(Api.layer));
