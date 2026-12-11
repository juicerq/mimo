import * as Bot from "@mimo/contracts/bot";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Api from "./api.ts";
import * as Browsing from "./browsing.ts";

const PreviewMessage = UiSchema.TaggedEnum({ ClickedPhoto: {}, Ignored: {} });

const siteName = (url: string): string => {
	if (!URL.canParse(url)) {
		return url;
	}
	return new URL(url).host.replace(/^www\./u, "");
};

const caption = (page: { readonly url: string; readonly title: string; readonly profile: string | null }): string => {
	const text = page.title === "" ? siteName(page.url) : page.title;
	if (page.profile === null) {
		return text;
	}
	return `${page.profile} · ${text}`;
};

const Photo = <M>(h: Html.H<M>, photo: string | null) => {
	if (photo === null) {
		return h.div.class("flex aspect-16/10 items-center justify-center bg-muted text-xs text-muted-foreground").children("Abrir o navegador");
	}
	return h.img.attr("src", photo).attr("alt", "").class("block w-full");
};

export const Preview = Html.component({
	name: "Preview",
	props: Schema.Struct({ botId: Bot.Id }),
	model: Schema.Struct({}),
	message: PreviewMessage,
	queries: { pages: { query: Browsing.Watch, args: () => ({}) } },
}).make({
	init: () => ({}),
	update: {
		ClickedPhoto: ($) =>
			$.run(
				Api.Present.make({ botId: $.props.botId, open: true }).pipe(
					Command.match({
						onSuccess: () => PreviewMessage.Ignored(),
						onFailure: () => PreviewMessage.Ignored(),
					}),
				),
			),
		Ignored: ($) => $.model,
	},
	view: (h) => {
		const found = Browsing.find(h.queries.pages, h.props.botId);
		if (Option.isNone(found)) {
			return h.div.class("contents");
		}
		const page = found.value;
		return h.figure.attr("aria-label", "O que o bot está vendo").class("mb-5").children(
			h.button
				.attr("type", "button")
				.attr("aria-label", "Abrir o navegador")
				.class("block w-full cursor-pointer overflow-hidden rounded-lg border bg-subtle hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring")
				.on("click", PreviewMessage.ClickedPhoto())
				.children(Photo(h, page.photo)),
			h.figcaption.class("mt-1.5 truncate text-xs text-muted-foreground").children(caption(page)),
		);
	},
}).pipe(Component.provide(Browsing.Watch.layer));
