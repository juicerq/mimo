import type * as Update from "@mimo/contracts/update";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Api from "./api.ts";
import { Button, cx, Icon } from "./ui.ts";
import type { IconName } from "@wonder-design/icons";

const UpdateMessage = UiSchema.TaggedEnum({ ClickedCheck: {}, ClickedRestart: {} });

const silent = Command.match({ onSuccess: () => Component.noop, onFailure: () => Component.noop });

const changes = (commits: number): string => commits === 1 ? "1 mudança nova" : `${commits} mudanças novas`;

const action = (
	h: Html.H<typeof UpdateMessage.Type>,
	options: { readonly icon: IconName; readonly label: string; readonly title: string; readonly busy: boolean; readonly text: string | null; readonly compact: boolean; readonly click: typeof UpdateMessage.Type },
) => {
	const text = options.compact ? null : options.text;
	return Button(h, text !== null
		? { variant: "ghost", class: "no-drag ml-auto gap-0 rounded-full px-[7px] text-foreground" }
		: { variant: "ghost", size: "icon", class: cx("no-drag rounded-full transition-none text-muted-foreground", !options.compact && "ml-auto") })
		.attr("aria-label", options.label)
		.attr("title", options.title)
		.disabled(options.busy)
		.on("click", options.click)
		.children(
			options.busy ? Icon(h, options.icon, "animate-spin") : Icon(h, options.icon),
			text !== null
				? h.span
					.class("animate-fold overflow-hidden whitespace-nowrap motion-reduce:max-w-0 motion-reduce:animate-none motion-reduce:opacity-0")
					.attr("aria-hidden", "true")
					.children(h.span.class("block pl-1.5").children(text))
				: null,
		);
};

export const UpdateButton = Html.component({
	name: "UpdateButton",
	props: Schema.Struct({ compact: Schema.Boolean }),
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
		const { compact } = h.props;
		const update = AsyncResult.getOrElse(h.queries.update, (): Update.Update => ({ kind: "unavailable" }));
		switch (update.kind) {
			case "unavailable":
				return h.span.class("hidden");
			case "current":
				return action(h, { icon: "retry", label: "Procurar atualização", title: "Procurar atualização", busy: false, text: null, compact, click: UpdateMessage.ClickedCheck() });
			case "checking":
				return action(h, { icon: "retry", label: "Procurando atualização", title: "Procurando atualização", busy: true, text: null, compact, click: UpdateMessage.ClickedCheck() });
			case "latest":
				return action(h, { icon: "check", label: "Já está na versão mais recente", title: "Já está na versão mais recente", busy: false, text: "Em dia", compact, click: UpdateMessage.ClickedCheck() });
			case "failed":
				return action(h, { icon: "warning", label: "Não consegui procurar atualização", title: "Não consegui procurar atualização", busy: false, text: "Falhou", compact, click: UpdateMessage.ClickedCheck() });
			case "ready":
				return action(h, { icon: "refresh", label: "Reiniciar para atualizar", title: `Reiniciar para atualizar: ${changes(update.commits)}`, busy: false, text: "Reiniciar", compact, click: UpdateMessage.ClickedRestart() });
			case "restarting":
				return action(h, { icon: "refresh", label: "Reiniciando", title: "Reiniciando", busy: true, text: "Reiniciar", compact, click: UpdateMessage.ClickedRestart() });
		}
	},
});
