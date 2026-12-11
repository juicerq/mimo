import type * as Update from "@mimo/contracts/update";
import { Check, RefreshCw, RotateCw, TriangleAlert } from "lucide";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Api from "./api.ts";
import { Button, Icon } from "./ui.ts";

const UpdateMessage = UiSchema.TaggedEnum({ ClickedCheck: {}, ClickedRestart: {} });

const silent = Command.match({ onSuccess: () => Component.noop, onFailure: () => Component.noop });

const changes = (commits: number): string => commits === 1 ? "1 mudança nova" : `${commits} mudanças novas`;

const action = (
	h: Html.H<typeof UpdateMessage.Type>,
	options: { readonly icon: typeof RotateCw; readonly label: string; readonly title: string; readonly busy: boolean; readonly text: string | null; readonly click: typeof UpdateMessage.Type },
) =>
	Button(h, options.text !== null
		? { variant: "ghost", class: "no-drag ml-auto gap-0 rounded-full px-[7px] text-foreground" }
		: { variant: "ghost", size: "icon", class: "no-drag ml-auto rounded-full transition-none text-muted-foreground" })
		.attr("aria-label", options.label)
		.attr("title", options.title)
		.disabled(options.busy)
		.on("click", options.click)
		.children(
			options.busy ? Icon(h, options.icon, "animate-spin") : Icon(h, options.icon),
			options.text !== null
				? h.span
					.class("animate-fold overflow-hidden whitespace-nowrap motion-reduce:max-w-0 motion-reduce:animate-none motion-reduce:opacity-0")
					.attr("aria-hidden", "true")
					.children(h.span.class("block pl-1.5").children(options.text))
				: null,
		);

export const UpdateButton = Html.component({
	name: "UpdateButton",
	model: Schema.Struct({}),
	message: UpdateMessage,
	queries: { update: { query: Api.UpdateState, args: () => ({}) } },
}).make({
	init: () => ({}),
	update: {
		ClickedCheck: ($) => $.run(Api.CheckUpdate.make().pipe(silent)),
		ClickedRestart: ($) => $.run(Api.ApplyUpdate.make().pipe(silent)),
	},
	view: (h) => {
		const update = AsyncResult.getOrElse(h.queries.update, (): Update.Update => ({ kind: "unavailable" }));
		switch (update.kind) {
			case "unavailable":
				return h.span.class("hidden");
			case "current":
				return action(h, { icon: RefreshCw, label: "Procurar atualização", title: "Procurar atualização", busy: false, text: null, click: UpdateMessage.ClickedCheck() });
			case "checking":
				return action(h, { icon: RefreshCw, label: "Procurando atualização", title: "Procurando atualização", busy: true, text: null, click: UpdateMessage.ClickedCheck() });
			case "latest":
				return action(h, { icon: Check, label: "Já está na versão mais recente", title: "Já está na versão mais recente", busy: false, text: "Em dia", click: UpdateMessage.ClickedCheck() });
			case "failed":
				return action(h, { icon: TriangleAlert, label: "Não consegui procurar atualização", title: "Não consegui procurar atualização", busy: false, text: "Falhou", click: UpdateMessage.ClickedCheck() });
			case "ready":
				return action(h, { icon: RotateCw, label: "Reiniciar para atualizar", title: `Reiniciar para atualizar: ${changes(update.commits)}`, busy: false, text: "Reiniciar", click: UpdateMessage.ClickedRestart() });
			case "restarting":
				return action(h, { icon: RotateCw, label: "Reiniciando", title: "Reiniciando", busy: true, text: "Reiniciar", click: UpdateMessage.ClickedRestart() });
		}
	},
});
