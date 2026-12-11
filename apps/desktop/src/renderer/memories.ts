import * as Bot from "@mimo/contracts/bot";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Api from "./api.ts";
import { Button, Icon } from "./ui.ts";

const Focus = Mount.make("Memories.Focus", {}, (node: HTMLTextAreaElement) =>
	Effect.sync(() => node.focus()).pipe(Effect.as(Component.noop)),
);

const Editor = Schema.Union([
	Schema.Struct({ kind: Schema.Literal("closed") }),
	Schema.Struct({ kind: Schema.Literal("edit"), previous: Schema.NullOr(Bot.Memory), text: Schema.String }),
	Schema.Struct({ kind: Schema.Literal("remove"), previous: Bot.Memory }),
]);
type Editor = typeof Editor.Type;

const Model = Schema.Struct({ editor: Editor, saving: Schema.Boolean, error: Schema.NullOr(Schema.String) });
type Model = typeof Model.Type;
const initial = (): Model => ({ editor: { kind: "closed" }, saving: false, error: null });

const Events = UiSchema.TaggedEnum({ Closed: {} });

const Message = UiSchema.TaggedEnum({
	Back: {},
	Edit: { previous: Schema.NullOr(Bot.Memory) },
	Remove: { previous: Bot.Memory },
	Input: { text: Schema.String },
	Cancel: {},
	Submit: {},
	Succeeded: {},
	Failed: { reason: Schema.String },
});
type Tags = Html.H<typeof Message.Type>;

const form = (h: Tags, model: Model, editor: Exclude<Editor, { kind: "closed" }>) =>
	h.form.class("space-y-3").on("submit", Message.Submit()).children(
		editor.kind === "edit"
			? h.textarea.attrs({ "aria-label": "Texto da memória", maxlength: String(Bot.MEMORY_LIMIT), placeholder: "O que vale lembrar?" })
				.class("field-sizing-content max-h-60 min-h-24 w-full resize-none rounded-lg bg-muted px-3 py-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50")
				.value(editor.text)
				.disabled(model.saving)
				.onMount(Focus())
				.on("input", ({ value }) => Message.Input({ text: value }))
				.on("keydown", ({ key, composing }) => key === "Escape" && !composing ? Message.Cancel() : undefined, { preventDefault: true })
			: h.div.class("space-y-2").children(
				h.p.class("text-sm wrap-anywhere").children(editor.previous.text),
				h.p.class("text-xs text-muted-foreground").children("Remover da memória? As mensagens antigas continuam na conversa."),
			),
		model.error !== null && h.p.attr("role", "alert").class("text-xs text-destructive wrap-anywhere").children(model.error),
		h.div.class("flex items-center justify-end gap-1").children(
			Button(h, { variant: "ghost", size: "sm" }).disabled(model.saving).on("click", Message.Cancel()).children("Cancelar"),
			Button(h, { size: "sm", variant: editor.kind === "edit" ? "default" : "destructive" })
				.attr("type", "submit")
				.disabled(model.saving || (editor.kind === "edit" && !editor.text.trim()))
				.children(editor.kind === "edit" ? "Salvar" : "Remover"),
		),
	);

const list = (h: Tags, model: Model, items: readonly Bot.Memory[]) => {
	const editor = model.editor;
	if (editor.kind !== "closed") {
		return form(h, model, editor);
	}
	return h.div.class("space-y-3").children(
		Button(h, { variant: "outline", class: "w-full" }).on("click", Message.Edit({ previous: null })).children(Icon(h, "plus"), "Adicionar memória"),
		items.length === 0 && h.p.class("py-6 text-center text-sm text-muted-foreground").children("Nenhuma memória salva ainda."),
		h.ul.class("divide-y").children(items.map((item) =>
			h.li.key(String(item.index)).class("space-y-2 py-3").children(
				h.p.class("text-sm leading-relaxed wrap-anywhere").children(item.text),
				h.div.class("-ml-2 flex items-center gap-1 text-muted-foreground").children(
					Button(h, { variant: "ghost", size: "xs" }).on("click", Message.Edit({ previous: item })).children("Editar"),
					Button(h, { variant: "ghost", size: "xs" }).on("click", Message.Remove({ previous: item })).children("Remover"),
				),
			),
		)),
	);
};

export const Memories = Html.component({
	name: "Memories",
	props: Schema.Struct({ botId: Bot.Id, name: Schema.String }),
	model: Model,
	message: Message,
	events: Events,
	queries: { memories: { query: Api.Memories, args: ({ props }) => ({ botId: props.botId }) } },
}).make({
	init: initial,
	update: {
		Back: ($) => $.emit(Events.Closed()),
		Edit: ($, { previous }) => $.evolve({ editor: { kind: "edit", previous, text: previous?.text ?? "" } }),
		Remove: ($, { previous }) => $.evolve({ editor: { kind: "remove", previous } }),
		Input: ($, { text }) => $.model.editor.kind === "edit" ? $.evolve({ editor: { ...$.model.editor, text }, error: null }) : $.model,
		Cancel: ($) => $.model.saving ? $.model : initial(),
		Submit: ($) => {
			const editor = $.model.editor;
			if (editor.kind === "closed" || $.model.saving) {
				return $.model;
			}
			const change = editor.kind === "edit" ? { ...editor, kind: "save" as const } : editor;
			return $.evolve({ saving: true, error: null }).run(Api.ChangeMemory.make({ botId: $.props.botId, change }).pipe(
				Command.match({
					onSuccess: () => Message.Succeeded(),
					onFailure: (error) => Message.Failed({ reason: error.message }),
				}),
			));
		},
		Succeeded: initial,
		Failed: ($, { reason }) => $.evolve({ saving: false, error: reason }),
	},
	view: (h, model) => {
		const result = h.queries.memories;
		return h.div.class("flex min-h-0 flex-1 flex-col animate-in fade-in-0 slide-in-from-right-2 duration-200 motion-reduce:animate-none").children(
			h.div.class("flex shrink-0 items-center gap-1.5 border-b bg-sidebar py-2.5 pr-5 pl-3.5").children(
				Button(h, { variant: "ghost", size: "icon-xs", class: "text-muted-foreground" })
					.attr("aria-label", "Voltar para Configurações avançadas")
					.disabled(model.saving)
					.on("click", Message.Back())
					.children(Icon(h, "chevron-left")),
				h.h2.class("min-w-0 truncate text-[0.8125rem] font-medium").children("Memória de ", h.props.name),
			),
			h.div.class("min-h-0 flex-1 space-y-4 overflow-y-auto p-5").children(
				h.p.class("text-xs leading-relaxed text-muted-foreground").children("Este bot usa essas informações nas próximas mensagens. Mudanças aqui preservam a conversa."),
				AsyncResult.isFailure(result) && h.p.attr("role", "alert").class("text-xs text-destructive").children("Não consegui ler as memórias."),
				AsyncResult.isInitial(result) && h.p.attr("role", "status").class("text-sm text-muted-foreground").children("Lendo memórias…"),
				AsyncResult.isSuccess(result) && list(h, model, result.value),
			),
		);
	},
});
