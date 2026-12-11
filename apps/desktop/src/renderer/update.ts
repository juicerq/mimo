import { RotateCw } from "lucide";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Api from "./api.ts";
import { buttonClass, Icon } from "./ui.ts";

const UpdateMessage = UiSchema.TaggedEnum({ ClickedRestart: {} });

const silent = Command.match({ onSuccess: () => Component.noop, onFailure: () => Component.noop });

const changes = (commits: number): string => commits === 1 ? "1 mudança nova" : `${commits} mudanças novas`;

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
		const update = AsyncResult.getOrElse(h.queries.update, () => ({ kind: "current" as const }));
		if (update.kind === "current") {
			return h.span.class("hidden");
		}
		const restarting = update.kind === "restarting";
		const label = restarting ? "Reiniciando" : "Reiniciar para atualizar";
		return h.button
			.attr("type", "button")
			.attr("aria-label", label)
			.attr("title", update.kind === "ready" ? `Reiniciar para atualizar: ${changes(update.commits)}` : label)
			.class(buttonClass("ghost", "default", "no-drag ml-auto gap-0 rounded-full px-2 text-foreground"))
			.disabled(restarting)
			.on("click", UpdateMessage.ClickedRestart())
			.children(
				restarting ? Icon(h, RotateCw, "animate-spin") : Icon(h, RotateCw),
				h.span
					.class("animate-fold overflow-hidden pl-1.5 whitespace-nowrap motion-reduce:max-w-0 motion-reduce:animate-none motion-reduce:opacity-0")
					.attr("aria-hidden", "true")
					.children("Reiniciar"),
			);
	},
});
