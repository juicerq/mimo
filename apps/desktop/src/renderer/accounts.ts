import * as Login from "@mimo/contracts/login";
import * as Model from "@mimo/contracts/model";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Input } from "effect/ui/kit/Input";
import * as Api from "./api.ts";
import { Logins, Run, type Runs } from "./logins.ts";
import { Pencil, Plus } from "lucide";
import { Button, buttonClass, Field, Icon } from "./ui.ts";

class RefreshAccounts extends Command.Service<RefreshAccounts>()("mimo/RefreshAccounts", {
	invalidates: () => [Api.Accounts, Api.Mailboxes, Api.Models],
}) {
	static readonly layer = this.toLayer(() => Effect.void);
}

const FIELD = "h-7 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40";

const FocusInput = Mount.make("FocusInput", {}, (node: HTMLInputElement) =>
	Effect.sync(() => {
		node.focus();
		return Component.noop;
	}));

const AnswerText = Schema.Redacted(Schema.String);

const AskMessage = UiSchema.TaggedEnum({
	UpdatedAnswerInput: { text: AnswerText },
	SubmittedAnswerForm: {},
	ClickedOptionButton: { index: Schema.Int },
	SucceededAnswerLogin: {},
	FailedAnswerLogin: {},
});
type AskMessage = typeof AskMessage.Type;

const answer = (target: Login.Target, text: string) =>
	Api.AnswerLogin.make({ target, text }).pipe(
		Command.match({
			onSuccess: () => AskMessage.SucceededAnswerLogin(),
			onFailure: () => AskMessage.FailedAnswerLogin(),
		}),
	);

const Ask = Html.component({
	name: "AccountAsk",
	props: Schema.Struct({ target: Login.Target, prompt: Login.Prompt }),
	model: Schema.Struct({ text: AnswerText, answered: Schema.Boolean }),
	message: AskMessage,
}).make({
	init: () => ({ text: Redacted.make(""), answered: false }),
	update: {
		UpdatedAnswerInput: ($, { text }) => $.evolve({ text }),
		SubmittedAnswerForm: ($) => {
			const text = Redacted.value($.model.text);
			if (text.trim() === "") {
				return $.model;
			}
			return $.run(answer($.props.target, text));
		},
		ClickedOptionButton: ($, { index }) => $.run(answer($.props.target, String(index + 1))),
		SucceededAnswerLogin: ($) => $.evolve({ answered: true }),
		FailedAnswerLogin: ($) => $.model,
	},
	view: (h, model) => {
		const prompt = h.props.prompt;
		if (model.answered) {
			return h.p.class("text-xs text-muted-foreground").children("Esperando…");
		}
		if (prompt.kind === "select") {
			return h.div.class("space-y-1.5").children(
				h.p.class("text-xs").children(prompt.message),
				h.div.class("flex flex-wrap gap-1.5").children(
					prompt.options.map((option, index) =>
						Button(h, { size: "sm", variant: "outline" })
							.key(option.id)
							.on("click", AskMessage.ClickedOptionButton({ index }))
							.children(option.label),
					),
				),
			);
		}
		const text = Redacted.value(model.text);
		return h.form.class("space-y-1.5").on("submit", AskMessage.SubmittedAnswerForm()).children(
			h.p.class("text-xs").children(prompt.message),
			h.div.class("flex gap-1.5").children(
				Input(h, {
					props: { value: text },
					onUpdate: ({ value }) => AskMessage.UpdatedAnswerInput({ text: Redacted.make(value) }),
				})
					.class(FIELD)
					.attrs({
						type: prompt.kind === "secret" ? "password" : "text",
						"aria-label": prompt.message,
						spellcheck: "false",
					})
					.onMount(FocusInput()),
				Button(h, { size: "sm" }).attr("type", "submit").disabled(text.trim() === "").children("Enviar"),
			),
		);
	},
});

const MailboxesMessage = UiSchema.TaggedEnum({
	ClickedDisconnectButton: { email: Schema.String },
	SucceededDisconnect: {},
	FailedDisconnect: { reason: Schema.String },
});

const MailboxList = Html.component({
	name: "AccountMailboxes",
	props: Schema.Struct({ emails: Schema.Array(Schema.String) }),
	model: Schema.Struct({ error: Schema.NullOr(Schema.String) }),
	message: MailboxesMessage,
}).make({
	init: () => ({ error: null }),
	update: {
		ClickedDisconnectButton: ($, { email }) =>
			$.run(
				Api.Disconnect.make({ email }).pipe(
					Command.match({
						onSuccess: () => MailboxesMessage.SucceededDisconnect(),
						onFailure: (error) => MailboxesMessage.FailedDisconnect({ reason: error.message }),
					}),
				),
			),
		SucceededDisconnect: ($) => $.evolve({ error: null }),
		FailedDisconnect: ($, { reason }) => $.evolve({ error: reason }),
	},
	view: (h, model) =>
		h.div.class("mt-2 space-y-1").children(
			h.props.emails.map((email) =>
				h.div.key(email).class("flex items-center gap-2 rounded-lg bg-muted/50 py-1 pr-1 pl-2.5").children(
					h.span.class("min-w-0 flex-1 truncate text-xs").children(email),
					Button(h, { size: "xs", variant: "ghost" })
						.disabled(h.isRunning(Api.Disconnect))
						.on("click", MailboxesMessage.ClickedDisconnectButton({ email }))
						.children("Desconectar"),
				),
			),
			model.error !== null && h.p.class("text-xs text-destructive wrap-anywhere").children(model.error),
		),
});

const RowMessage = UiSchema.TaggedEnum({
	ClickedStartButton: {},
	ClickedCancelButton: {},
	SucceededStartLogin: {},
	FailedStartLogin: { reason: Schema.String },
	SucceededCancelLogin: {},
	FailedCancelLogin: {},
});
type RowMessage = typeof RowMessage.Type;

const Flow = <M>(h: Html.H<M>, target: Login.Target, login: Run, onCancel: M) => {
	const note = login.notes.at(-1);
	return h.div.class("mt-2 space-y-2 rounded-lg border p-3").children(
		note !== undefined && h.p.class("text-xs text-muted-foreground").children(note),
		login.url !== null && login.failed === null && h.div.class("space-y-1.5").children(
			h.a.attrs({ href: login.url.link, target: "_blank", rel: "noreferrer" })
				.class(buttonClass("outline", "sm"))
				.children("Abrir no navegador"),
			login.url.instructions !== null && h.p.class("text-xs text-muted-foreground").children(login.url.instructions),
		),
		login.prompt !== null && Ask(h, { key: login.prompt.message, props: { target, prompt: login.prompt } }),
		login.failed !== null && h.p.class("text-xs text-destructive wrap-anywhere").children(login.failed),
		login.state === "running" && Button(h, { size: "sm", variant: "ghost" })
			.on("click", onCancel)
			.children("Cancelar"),
	);
};

const Row = Html.component({
	name: "AccountRow",
	props: Schema.Struct({
		target: Login.Target,
		name: Schema.String,
		status: Schema.String,
		detail: Schema.NullOr(Schema.String),
		login: Schema.NullOr(Run),
		emails: Schema.Array(Schema.String),
	}),
	model: Schema.Struct({ error: Schema.NullOr(Schema.String) }),
	message: RowMessage,
}).make({
	init: () => ({ error: null }),
	update: {
		ClickedStartButton: ($) =>
			$.run(
				Api.StartLogin.make({ target: $.props.target }).pipe(
					Command.match({
						onSuccess: () => RowMessage.SucceededStartLogin(),
						onFailure: (error) => RowMessage.FailedStartLogin({ reason: error.message }),
					}),
				),
			),
		ClickedCancelButton: ($) =>
			$.run(
				Api.CancelLogin.make({ target: $.props.target }).pipe(
					Command.match({
						onSuccess: () => RowMessage.SucceededCancelLogin(),
						onFailure: () => RowMessage.FailedCancelLogin(),
					}),
				),
			),
		SucceededStartLogin: ($) => $.evolve({ error: null }),
		FailedStartLogin: ($, { reason }) => $.evolve({ error: reason }),
		SucceededCancelLogin: ($) => $.model,
		FailedCancelLogin: ($) => $.model,
	},
	view: (h, model) => {
		const { target, name, status, detail, login, emails } = h.props;
		const flowing = login !== null && (login.state === "running" || login.failed !== null);
		return h.div.class("border-b py-3 last:border-b-0").children(
			h.div.class("flex items-center gap-3").children(
				h.div.class("min-w-0 flex-1").children(
					h.p.class("truncate text-sm").children(name),
					h.p.class("truncate text-xs text-muted-foreground").children(status),
					detail !== null && h.p.class("truncate text-xs text-muted-foreground").children(detail),
				),
				Button(h, { size: "sm", variant: "outline" })
					.disabled(login?.state === "running")
					.on("click", RowMessage.ClickedStartButton())
					.children(login !== null && login.failed !== null ? "Tentar de novo" : "Entrar"),
			),
			emails.length > 0 && MailboxList(h, { props: { emails } }),
			login !== null && flowing && Flow(h, target, login, RowMessage.ClickedCancelButton()),
			model.error !== null && h.p.class("mt-2 text-xs text-destructive wrap-anywhere").children(model.error),
		);
	},
});

const AccountsMessage = UiSchema.TaggedEnum({ SettledLogins: { key: Schema.String } });

const settledKey = (runs: Runs): string =>
	Object.values(runs)
		.filter((run) => run.state === "done")
		.map((run) => String(run.run))
		.join(",");

const ProviderMessage = UiSchema.TaggedEnum({
	ClickedAddButton: {},
	ClickedCancelButton: {},
	SucceededStartLogin: {},
	FailedStartLogin: { reason: Schema.String },
	SucceededCancelLogin: {},
	FailedCancelLogin: {},
	ClickedDisconnectButton: { account: Schema.String },
	ClickedKeepButton: {},
	ClickedConfirmDisconnectButton: { account: Schema.String },
	SucceededDisconnect: {},
	FailedDisconnect: { reason: Schema.String },
	ClickedRenameButton: { account: Schema.String, name: Schema.String },
	UpdatedRenameInput: { text: Schema.String },
	SubmittedRenameForm: {},
	PressedEscapeInRename: {},
	SucceededRename: {},
	FailedRename: { reason: Schema.String },
});

const accountLine = (account: Model.Account): string => {
	if (account.status === "missing") {
		return account.detail ?? "Não respondeu.";
	}
	return [Model.nameOf(account) ?? "Conta conectada", account.detail].filter((part) => part !== null).join(" · ");
};

const ignore = (): undefined => {};

const disconnectNote = (account: Model.Account, provider: string): string => {
	if (account.origin === "added") {
		return "O mimo deixa de usar esta conta e apaga o login dela.";
	}
	if (account.origin === "found") {
		return `Isto também sai do ${provider} na pasta ${account.folder ?? ""}, que outros apps podem estar usando.`;
	}
	return `Isto também sai do ${provider} no terminal desta máquina.`;
};

const originLine = (account: Model.Account): string => {
	if (account.origin === "added") {
		return "Adicionada no mimo";
	}
	if (account.origin === "found") {
		return `Pasta ${account.folder ?? ""}`.trim();
	}
	return "Login da máquina";
};

const ProviderRow = Html.component({
	name: "AccountProvider",
	props: Schema.Struct({
		target: Model.Provider,
		accounts: Schema.Array(Model.Account),
		login: Schema.NullOr(Run),
	}),
	model: Schema.Struct({
		confirming: Schema.NullOr(Schema.String),
		error: Schema.NullOr(Schema.String),
		renaming: Schema.NullOr(Schema.String),
		draft: Schema.String,
	}),
	message: ProviderMessage,
}).make({
	init: () => ({ confirming: null, error: null, renaming: null, draft: "" }),
	update: {
		ClickedAddButton: ($) =>
			$.evolve({ error: null }).run(
				Api.StartLogin.make({ target: $.props.target }).pipe(
					Command.match({
						onSuccess: () => ProviderMessage.SucceededStartLogin(),
						onFailure: (error) => ProviderMessage.FailedStartLogin({ reason: error.message }),
					}),
				),
			),
		ClickedCancelButton: ($) =>
			$.run(
				Api.CancelLogin.make({ target: $.props.target }).pipe(
					Command.match({
						onSuccess: () => ProviderMessage.SucceededCancelLogin(),
						onFailure: () => ProviderMessage.FailedCancelLogin(),
					}),
				),
			),
		SucceededStartLogin: ($) => $.model,
		FailedStartLogin: ($, { reason }) => $.evolve({ error: reason }),
		SucceededCancelLogin: ($) => $.model,
		FailedCancelLogin: ($) => $.model,
		ClickedDisconnectButton: ($, { account }) => $.evolve({ confirming: account, error: null }),
		ClickedKeepButton: ($) => $.evolve({ confirming: null }),
		ClickedConfirmDisconnectButton: ($, { account }) =>
			$.evolve({ confirming: null, error: null }).run(
				Api.DisconnectAccount.make({ account }).pipe(
					Command.match({
						onSuccess: () => ProviderMessage.SucceededDisconnect(),
						onFailure: (error) => ProviderMessage.FailedDisconnect({ reason: error.message }),
					}),
				),
			),
		SucceededDisconnect: ($) => $.model,
		FailedDisconnect: ($, { reason }) => $.evolve({ error: reason }),
		ClickedRenameButton: ($, { account, name }) => $.evolve({ renaming: account, draft: name, confirming: null, error: null }),
		UpdatedRenameInput: ($, { text }) => $.evolve({ draft: text }),
		SubmittedRenameForm: ($) => {
			const account = $.model.renaming;
			if (account === null) {
				return $.model;
			}
			return $.run(
				Api.RenameAccount.make({ account, name: $.model.draft }).pipe(
					Command.match({
						onSuccess: () => ProviderMessage.SucceededRename(),
						onFailure: (error) => ProviderMessage.FailedRename({ reason: error.message }),
					}),
				),
			);
		},
		PressedEscapeInRename: ($) => $.evolve({ renaming: null, error: null }),
		SucceededRename: ($) => $.evolve({ renaming: null, draft: "", error: null }),
		FailedRename: ($, { reason }) => $.evolve({ error: reason }),
	},
	view: (h, model) => {
		const { target, accounts, login } = h.props;
		const flowing = login !== null && (login.state === "running" || login.failed !== null);
		const name = Model.PROVIDER_NAMES[target];
		return h.div.class("rounded-xl border").children(
			h.div.class("flex items-center gap-3 px-3 py-2.5").children(
				h.p.class("min-w-0 flex-1 truncate text-sm font-medium").children(name),
				Button(h, { size: "sm", variant: "outline" })
					.attr("aria-label", `Adicionar conta ${name}`)
					.disabled(login?.state === "running")
					.on("click", ProviderMessage.ClickedAddButton())
					.children(Icon(h, Plus), login !== null && login.failed !== null ? "Tentar de novo" : "Adicionar conta"),
			),
			accounts.length === 0 && h.p.class("border-t px-3 py-2.5 text-xs text-muted-foreground").children("Nenhuma conta conectada."),
			accounts.map((account) =>
				h.div.key(account.id).class("border-t px-3 py-2.5").children(
					model.renaming === account.id
						? h.form.class("flex items-center gap-1.5").on("submit", ProviderMessage.SubmittedRenameForm()).children(
							Input(h, {
								props: { value: model.draft },
								onUpdate: ({ value }) => ProviderMessage.UpdatedRenameInput({ text: value }),
							})
								.class(FIELD)
								.attrs({
									type: "text",
									"aria-label": `Nome de ${accountLine(account)}`,
									placeholder: account.email ?? "Nome da conta",
									maxlength: String(Model.ACCOUNT_LABEL_LIMIT),
									spellcheck: "false",
								})
								.onMount(FocusInput())
								.on("keydown", ({ key }) => key === "Escape" ? ProviderMessage.PressedEscapeInRename() : ignore()),
							Button(h, { size: "xs" }).attr("type", "submit").children("Salvar"),
							Button(h, { size: "xs", variant: "ghost" }).attr("type", "button").on("click", ProviderMessage.PressedEscapeInRename()).children("Cancelar"),
						)
						: h.div.class("flex items-center gap-3").children(
							h.div.class("min-w-0 flex-1").children(
								h.p.class("truncate text-sm").children(accountLine(account)),
								h.p.class("truncate text-xs text-muted-foreground").children(
									account.label !== null && account.email !== null ? `${account.email} · ${originLine(account)}` : originLine(account),
								),
							),
							Button(h, { size: "icon-xs", variant: "ghost" })
								.attr("aria-label", `Renomear ${accountLine(account)}`)
								.on("click", ProviderMessage.ClickedRenameButton({ account: account.id, name: account.label ?? "" }))
								.children(Icon(h, Pencil)),
							model.confirming === account.id
								? h.div.class("flex items-center gap-1").children(
									Button(h, { size: "xs", variant: "ghost" }).on("click", ProviderMessage.ClickedKeepButton()).children("Manter"),
									Button(h, { size: "xs", variant: "destructive" })
										.on("click", ProviderMessage.ClickedConfirmDisconnectButton({ account: account.id }))
										.children("Desconectar"),
								)
								: Button(h, { size: "xs", variant: "ghost" })
									.attr("aria-label", `Desconectar ${accountLine(account)}`)
									.disabled(h.isRunning(Api.DisconnectAccount))
									.on("click", ProviderMessage.ClickedDisconnectButton({ account: account.id }))
									.children("Desconectar"),
						),
					model.confirming === account.id && h.p.class("mt-1.5 text-xs text-muted-foreground").children(
						disconnectNote(account, name),
					),
				),
			),
			login !== null && flowing && h.div.class("border-t p-3").children(Flow(h, target, login, ProviderMessage.ClickedCancelButton())),
			model.error !== null && h.p.class("border-t px-3 py-2.5 text-xs text-destructive wrap-anywhere").children(model.error),
		);
	},
});

export const Accounts = Html.component({
	name: "Accounts",
	model: Schema.Struct({ settled: Schema.String }),
	message: AccountsMessage,
	queries: {
		logins: {
			query: Logins,
			args: () => ({}),
			onChange: (result) => AccountsMessage.SettledLogins({ key: settledKey(AsyncResult.getOrElse(result, (): Runs => ({}))) }),
		},
		accounts: { query: Api.Accounts, args: () => ({}) },
		mailboxes: { query: Api.Mailboxes, args: () => ({}) },
	},
}).make({
	init: () => ({ settled: "" }),
	update: {
		SettledLogins: ($, { key }) => {
			if (key === "" || key === $.model.settled) {
				return $.model;
			}
			return $.evolve({ settled: key }).run(RefreshAccounts.make());
		},
	},
	view: (h) => {
		const runs = AsyncResult.getOrElse(h.queries.logins, (): Runs => ({}));
		const accounts = AsyncResult.getOrElse(h.queries.accounts, () => []);
		const emails = AsyncResult.getOrElse(h.queries.mailboxes, () => []);
		const gmail = Login.TARGETS.find((target) => target.id === "gmail");
		return h.div.children(
			Field(h, "Modelos").children(
				h.div.class("space-y-3").children(
					Model.Provider.literals.map((provider) =>
						ProviderRow(h, {
							key: provider,
							props: {
								target: provider,
								accounts: accounts.filter((account) => account.provider === provider && (account.origin === "added" || account.status !== "disconnected")),
								login: runs[provider] ?? null,
							},
						}),
					),
				),
			),
			gmail !== undefined && Field(h, "Apps").children(
				Row(h, {
					key: gmail.id,
					props: {
						target: gmail.id,
						name: gmail.name,
						status: `${emails.length} conta(s) · ${gmail.how}`,
						detail: null,
						login: runs[gmail.id] ?? null,
						emails,
					},
				}),
			),
		);
	},
}).pipe(Component.provide(Layer.mergeAll(Logins.layer, RefreshAccounts.layer)));
