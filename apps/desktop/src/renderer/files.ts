import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Api from "./api.ts";
import { Icon } from "./ui.ts";

const ACTION = "cursor-pointer rounded hover:text-foreground focus-visible:outline-2";

const nameOf = (path: string): string => path.split(/[\\/]/u).at(-1) ?? path;

const FileMessage = UiSchema.TaggedEnum({
	ClickedOpen: {},
	ClickedReveal: {},
	Failed: { message: Schema.String },
});

const failed = Command.match({ onSuccess: () => Component.noop, onFailure: (error: { readonly message: string }) => FileMessage.Failed({ message: error.message }) });

export const File = Html.component({
	name: "File",
	props: Schema.Struct({ path: Schema.String }),
	model: Schema.Struct({ failed: Schema.NullOr(Schema.String) }),
	message: FileMessage,
}).make({
	init: () => ({ failed: null }),
	update: {
		ClickedOpen: ($) => $.evolve({ failed: null }).run(Api.OpenFile.make({ path: $.props.path }).pipe(failed)),
		ClickedReveal: ($) => $.evolve({ failed: null }).run(Api.RevealFile.make({ path: $.props.path }).pipe(failed)),
		Failed: ($, { message }) => $.evolve({ failed: message }),
	},
	view: (h, model) =>
		h.div.class("group/file flex min-w-0 items-center gap-3 py-0.5").children(
			h.button
				.attrs({ type: "button", title: h.props.path })
				.class("group/name flex min-w-0 cursor-pointer items-center gap-1.5 rounded text-left focus-visible:outline-2")
				.on("click", FileMessage.ClickedOpen())
				.children(
					Icon(h, "file", "size-4 shrink-0 text-muted-foreground"),
					h.span.class("min-w-0 truncate underline-offset-3 group-hover/name:underline").children(nameOf(h.props.path)),
				),
			model.failed === null
				? h.span.class("flex shrink-0 gap-1.5 text-xs text-muted-foreground opacity-0 transition-opacity group-hover/file:opacity-100 focus-within:opacity-100").children(
					h.button.attr("type", "button").class(ACTION).on("click", FileMessage.ClickedOpen()).children("Abrir"),
					h.span.attr("aria-hidden", "true").children("·"),
					h.button.attr("type", "button").class(ACTION).on("click", FileMessage.ClickedReveal()).children("Mostrar na pasta"),
				)
				: h.span.attr("role", "alert").class("shrink-0 text-xs text-destructive").children(model.failed),
		),
});
