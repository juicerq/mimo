import * as Contract from "@mimo/contracts/whatsapp";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Api from "./api.ts";
import { Button, FIELD, Icon } from "./ui.ts";

const Message = UiSchema.TaggedEnum({
	Changed: { change: Contract.Change },
	Search: { text: Schema.String },
	Select: { id: Schema.String },
	Failed: { reason: Schema.String },
	Done: {},
});

export const WhatsApp = Html.component({
	name: "WhatsApp",
	model: Schema.Struct({ search: Schema.String, selected: Schema.String, error: Schema.NullOr(Schema.String) }),
	message: Message,
	queries: {
		device: { query: Api.WhatsAppState, args: () => ({}) },
		bots: { query: Api.Bots, args: () => ({}) },
	},
}).make({
	init: () => ({ search: "", selected: "", error: null }),
	update: {
		Search: ($, { text }) => $.evolve({ search: text, selected: "" }),
		Select: ($, { id }) => $.evolve({ selected: $.model.selected === id ? "" : id }),
		Changed: ($, { change }) => $.evolve({ error: null }).run(Api.WhatsAppChange.make({ change }).pipe(
			Command.match({ onSuccess: () => Message.Done(), onFailure: (error) => Message.Failed({ reason: error.message }) }),
		)),
		Failed: ($, { reason }) => $.evolve({ error: reason }),
		Done: ($) => $.model,
	},
	view: (h, model) => {
		const result = h.queries.device;
		if (!AsyncResult.isSuccess(result)) {
			return h.p.class("mt-4 text-sm").children(AsyncResult.isFailure(result) ? "Não consegui consultar o WhatsApp." : "WhatsApp");
		}
		const { state, detail, chats, qr } = result.value;
		const busy = h.isRunning(Api.WhatsAppChange);
		const bots = AsyncResult.getOrElse(h.queries.bots, () => []);
		const term = model.search.toLowerCase().trim();
		const found = chats.filter((chat) => `${chat.name} ${chat.address}`.toLowerCase().includes(term))
			.toSorted((left, right) => right.bots.length - left.bots.length || left.name.localeCompare(right.name));
		return h.section.attr("aria-label", "WhatsApp").class("mt-5 space-y-3 border-t pt-4 text-sm").children(
			h.div.class("flex items-center justify-between gap-3").children(
				h.div.children(h.strong.class("font-medium").children("WhatsApp"), h.p.class("mt-1 text-xs text-muted-foreground").children(detail)),
				(state === "off" || state === "error") && Button(h, { size: "sm" }).disabled(busy)
					.on("click", Message.Changed({ change: { action: "connect" } })).children("Conectar"),
				state !== "off" && Button(h, { size: "sm", variant: "outline" }).disabled(busy)
					.on("click", Message.Changed({ change: { action: "disconnect" } })).children(state === "connecting" ? "Cancelar" : "Desconectar"),
			),
			state !== "online" && h.p.class("text-xs text-muted-foreground").children("Experimental. O Baileys não é oficial e o WhatsApp pode bloquear o número. A sessão e as mensagens sincronizadas ficam protegidas neste computador."),
			qr !== null && h.img.attr("src", qr).attr("alt", "Código para conectar o WhatsApp").class("mx-auto w-72 max-w-full rounded-xl"),
			model.error !== null && h.p.attr("role", "alert").class("text-xs text-destructive").children(model.error),
			chats.length > 0 && h.div.class("space-y-2").children(
				h.p.class("text-xs text-muted-foreground").children("Escolha uma conversa e os bots que podem lê-la. Cada envio precisa da sua aprovação."),
				h.input.class(FIELD).attr("placeholder", "Buscar contato ou conversa").value(model.search).on("input", ({ value }) => Message.Search({ text: value })),
				h.div.class("max-h-64 divide-y overflow-y-auto rounded-xl border").children(found.slice(0, 50).map((chat) =>
					h.div.key(chat.id).class("px-3 py-2").children(
						h.button.class("flex w-full cursor-pointer items-center gap-2 text-left").on("click", Message.Select({ id: chat.id })).children(
							h.span.class("min-w-0 flex-1 truncate").children(chat.name, h.span.class("block text-xs text-muted-foreground").children(chat.address)),
							chat.bots.length > 0 && Icon(h, "check"), Icon(h, "chevron-right"),
						),
						model.selected === chat.id && h.div.class("mt-2 flex flex-wrap gap-1").children(bots.map((bot) => {
							const allowed = chat.bots.includes(bot.id);
							return Button(h, { size: "sm", variant: allowed ? "default" : "outline" }).key(bot.id)
								.attr("aria-pressed", allowed ? "true" : "false").disabled(busy)
								.on("click", Message.Changed({ change: { action: "access", chat: chat.id, botId: bot.id, allow: !allowed } }))
								.children(bot.name);
						})),
					),
				)),
			),
		);
	},
});
