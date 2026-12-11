import * as Bot from "@mimo/contracts/bot";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Accounts } from "./accounts.ts";
import * as Api from "./api.ts";
import { Avatar } from "./avatar.ts";
import { Attempt, Composer, FocusComposer } from "./composer.ts";
import { Painted } from "./paint.ts";
import { Button } from "./ui.ts";

const DEFAULT_NAME = "Mimo";
const nameOf = (draft: string) => draft.trim() || DEFAULT_NAME;
const validName = Schema.is(Bot.Name);

const Events = UiSchema.TaggedEnum({ Painted: {}, Starting: {}, Opened: { botId: Bot.Id } });
const Message = UiSchema.TaggedEnum({
	Painted: {},
	FocusMessage: {},
	Named: { name: Schema.String },
	First: { attempt: Attempt },
	Created: { botId: Bot.Id, attempt: Attempt },
	Failed: { reason: Schema.String },
	Sent: { botId: Bot.Id },
});

const send = (botId: Bot.Id, attempt: Attempt) => Api.Send.make({ botId, ...attempt }).pipe(
	Command.match({
		onSuccess: () => Message.Sent({ botId }),
		onFailure: (error) => Message.Failed({ reason: error.message }),
	}),
);

const loginView = (h: Html.H<typeof Message.Type>, loading: boolean, failed: boolean) => {
	if (loading && !failed) {
		return h.p.attr("role", "status").class("text-sm text-muted-foreground").children("Procurando suas contas…");
	}
	return h.div.class("w-full max-w-sm space-y-6").children(
		h.div.class("space-y-2").children(
			h.h2.class("text-2xl font-semibold tracking-tight").children("Boas-vindas ao mimo"),
			h.p.class("text-sm text-balance text-muted-foreground").children("Conecte uma conta para conversar com seu primeiro bot. Você pode usar a assinatura que já tem."),
		),
		failed && h.p.attr("role", "alert").class("text-sm text-destructive").children("Não consegui conferir as contas deste computador."),
		Accounts(h, { props: { welcome: true } }),
	);
};

export const Welcome = Html.component({
	name: "Welcome",
	model: Schema.Struct({ name: Schema.String, sending: Schema.Boolean, botId: Schema.NullOr(Bot.Id), error: Schema.NullOr(Schema.String) }),
	message: Message,
	events: Events,
	queries: { accounts: { query: Api.Accounts, args: () => ({}) } },
}).make({
	init: () => ({ name: "", sending: false, botId: null, error: null }),
	update: {
		Painted: ($) => $.emit(Events.Painted()),
		FocusMessage: ($) => $.run(FocusComposer.make({})),
		Named: ($, { name }) => $.evolve({ name, error: null }),
		First: ($, { attempt }) => {
			if ($.model.sending) {
				return $.model;
			}
			const name = nameOf($.model.name);
			if (!validName(name)) {
				return $.evolve({ error: Bot.NAME_RULE });
			}
			const next = $.evolve({ sending: true, error: null });
			if ($.model.botId !== null) {
				return next.run(send($.model.botId, attempt));
			}
			return next.emit(Events.Starting()).run(Api.CreateBot.make({ name }).pipe(
				Command.match({
					onSuccess: (bot) => Message.Created({ botId: bot.id, attempt }),
					onFailure: (error) => Message.Failed({ reason: error.message }),
				}),
			));
		},
		Created: ($, { botId, attempt }) => $.evolve({ botId }).run(send(botId, attempt)),
		Failed: ($, { reason }) => $.evolve({ sending: false, error: reason }),
		Sent: ($, { botId }) => $.emit(Events.Opened({ botId })),
	},
	view: (h, model) => {
		const name = nameOf(model.name);
		const accounts = AsyncResult.value(h.queries.accounts);
		const connected = model.botId !== null || Option.exists(accounts, (all) => all.some((account) => account.status === "connected"));
		return h.div.onMount(Painted().pipe(Mount.map(() => Message.Painted()))).class("flex min-h-0 flex-1 flex-col overflow-y-auto px-6 pb-16 text-center").children(
			h.div.class("mx-auto my-auto flex w-full max-w-2xl flex-col items-center gap-5 py-6").children(
				Avatar(h, { name, state: model.sending ? "working" : "idle", size: 88, look: "pointer" }),
				connected
					? h.div.class("flex w-full flex-col items-center gap-5").children(
						h.h2.class("text-2xl font-semibold tracking-tight text-balance").children("O que você quer resolver?"),
						Composer(h, {
							props: { botId: null, name, working: model.sending },
							onEmit: {
								First: ({ attempt }) => Message.First({ attempt }),
								Failed: ({ message }) => Message.Failed({ reason: message }),
							},
						}),
						h.label.class("flex items-center gap-2 text-sm text-muted-foreground").children(
							"Nome do bot",
							h.input.attrs({ "aria-label": "Nome do novo bot", placeholder: DEFAULT_NAME, maxlength: "80", autocomplete: "off" })
								.class("field-sizing-content min-w-16 max-w-48 rounded-md border border-border px-2 py-1 text-center text-foreground outline-none placeholder:text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring")
								.value(model.name)
								.disabled(model.sending || model.botId !== null)
								.on("input", ({ value }) => Message.Named({ name: value }))
								.on("keydown", ({ key, composing }) => key === "Enter" && !composing ? Message.FocusMessage() : undefined, { preventDefault: true }),
						),
						model.error !== null && h.p.attr("role", "alert").class("text-sm text-destructive wrap-anywhere").children(model.error),
						model.error !== null && model.botId !== null && Button(h, { variant: "link" }).on("click", Message.Sent({ botId: model.botId })).children("Abrir a conversa"),
					)
					: loginView(h, Option.isNone(accounts), AsyncResult.isFailure(h.queries.accounts)),
			),
		);
	},
});
