import type * as Update from "@mimo/contracts/update";
import { RotateCw } from "lucide";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Api from "./api.ts";
import { Button, Icon } from "./ui.ts";

const UpdateMessage = UiSchema.TaggedEnum({ ClickedRestart: {} });

const silent = Command.match({ onSuccess: () => Component.noop, onFailure: () => Component.noop });

const changes = (commits: number): string => commits === 1 ? "1 mudança nova" : `${commits} mudanças novas`;

const restart = (h: Html.H<typeof UpdateMessage.Type>, options: { readonly label: string; readonly title: string; readonly restarting: boolean }) =>
	Button(h, { variant: "ghost", class: "no-drag ml-auto gap-0 rounded-full px-2 text-foreground" })
		.attr("aria-label", options.label)
		.attr("title", options.title)
		.disabled(options.restarting)
		.on("click", UpdateMessage.ClickedRestart())
		.children(
			options.restarting ? Icon(h, RotateCw, "animate-spin") : Icon(h, RotateCw),
			h.span
				.class("animate-fold overflow-hidden pl-1.5 whitespace-nowrap motion-reduce:max-w-0 motion-reduce:animate-none motion-reduce:opacity-0")
				.attr("aria-hidden", "true")
				.children("Reiniciar"),
		);

export const UpdateButton = Html.component({
	name: "UpdateButton",
	model: Schema.Struct({}),
	message: UpdateMessage,
	queries: { update: { query: Api.UpdateState, args: () => ({}) } },
}).make({
	init: () => ({}),
	update: {
		ClickedRestart: ($) => $.run(Api.ApplyUpdate.make().pipe(silent)),
	},
	view: (h) => {
		const update = AsyncResult.getOrElse(h.queries.update, (): Update.Update => ({ kind: "current" }));
		switch (update.kind) {
			case "current":
				return h.span.class("hidden");
			case "ready":
				return restart(h, { label: "Reiniciar para atualizar", title: `Reiniciar para atualizar: ${changes(update.commits)}`, restarting: false });
			case "restarting":
				return restart(h, { label: "Reiniciando", title: "Reiniciando", restarting: true });
		}
	},
});
