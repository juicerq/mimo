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
		const restarting = update.kind === "restarting";
		return h.div.class(update.kind === "current" ? "hidden" : "shrink-0 px-3 pt-2").children(
			update.kind !== "current" && Button(h, { variant: "secondary", size: "sm", class: "w-full" })
				.attr("title", update.kind === "ready" ? changes(update.commits) : "")
				.disabled(restarting)
				.on("click", UpdateMessage.ClickedRestart())
				.children(Icon(h, RotateCw), restarting ? "Reiniciando..." : "Reiniciar para atualizar"),
		);
	},
});
