import * as Login from "@mimo/contracts/login";
import * as Model from "@mimo/contracts/model";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Input } from "effect/ui/kit/Input";
import { Menu } from "effect/ui/kit/Menu";
import * as Api from "./api.ts";
import { Logins, Run, type Runs } from "./logins.ts";
import { Mark } from "./marks.ts";
import { Button, buttonClass, cx, FIELD, FocusInput, Icon, MENU_ITEM, MENU_POPUP, MENU_POSITIONER } from "./ui.ts";

class RefreshAccounts extends Command.Service<RefreshAccounts>()("mimo/RefreshAccounts", {
	invalidates: () => [Api.Accounts, Api.Models],
}) {
	static readonly layer = this.toLayer(() => Effect.void);
}

class RefreshMailboxes extends Command.Service<RefreshMailboxes>()("mimo/RefreshMailboxes", {
	invalidates: () => [Api.Mailboxes],
}) {
	static readonly layer = this.toLayer(() => Effect.void);
}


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

const SecretMessage = UiSchema.TaggedEnum({ ClickedSecret: {} });

const Secret = Html.component({
	name: "AccountSecret",
	props: Schema.Struct({ text: Schema.String }),
	model: Schema.Struct({ shown: Schema.Boolean }),
	message: SecretMessage,
}).make({
	init: () => ({ shown: false }),
	update: {
		ClickedSecret: ($) => $.evolve({ shown: !$.model.shown }),
	},
	view: (h, model) =>
		h.button
			.attr("type", "button")
			.attr("aria-pressed", model.shown ? "true" : "false")
			.attr("title", model.shown ? "Esconder o e-mail" : "Mostrar o e-mail")
			.attr("aria-label", model.shown ? h.props.text : "E-mail escondido. Clique para mostrar")
			.class(cx("cursor-pointer rounded-sm text-left outline-none transition-[filter] duration-150 focus-visible:ring-2 focus-visible:ring-ring/50", !model.shown && "blur-[5px] select-none"))
			.on("click", SecretMessage.ClickedSecret())
			.children(h.props.text),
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
		h.div.class("mt-1 space-y-0.5 pl-11").children(
			h.props.emails.map((email) =>
				h.div.key(email).class("flex items-center gap-2 py-0.5").children(
					h.span.class("min-w-0 flex-1 truncate text-sm").children(Secret(h, { key: email, props: { text: email } })),
					Button(h, { size: "xs", variant: "ghost" })
						.disabled(h.isRunning(Api.Disconnect))
						.on("click", MailboxesMessage.ClickedDisconnectButton({ email }))
						.children("Desconectar"),
				),
			),
			model.error !== null && h.p.class("text-xs text-destructive wrap-anywhere").children(model.error),
		),
});

const mailboxCount = (count: number): string => {
	if (count === 0) {
		return "Nenhuma caixa conectada";
	}
	if (count === 1) {
		return "1 caixa conectada";
	}
	return `${count} caixas conectadas`;
};

const rowAction = (login: Run | null, connected: number): string => {
	if (login !== null && login.failed !== null) {
		return "Tentar de novo";
	}
	if (connected > 0) {
		return "Adicionar conta";
	}
	return "Entrar";
};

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
	return h.div.class("mt-3 space-y-2").children(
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
		return h.div.class("py-2").children(
			h.div.class("flex items-center gap-3").children(
				h.div.class(AVATAR).children(Icon(h, "mail", "size-5")),
				h.div.class("min-w-0 flex-1").children(
					h.p.class("truncate text-sm").children(name),
					h.p.class("truncate text-xs text-muted-foreground").children(status),
					detail !== null && h.p.class("truncate text-xs text-muted-foreground").children(detail),
				),
				Button(h, emails.length === 0 ? { size: "sm", variant: "secondary" } : { size: "sm", variant: "ghost", class: "text-muted-foreground" })
					.disabled(login?.state === "running")
					.on("click", RowMessage.ClickedStartButton())
					.children(rowAction(login, emails.length)),
			),
			emails.length > 0 && MailboxList(h, { props: { emails } }),
			login !== null && flowing && h.div.class("ml-11").children(Flow(h, target, login, RowMessage.ClickedCancelButton())),
			model.error !== null && h.p.class("mt-2 pl-11 text-xs text-destructive wrap-anywhere").children(model.error),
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
	RequestedOpenMenu: { account: Schema.String },
	RequestedCloseMenu: {},
	PickedMenuItem: { account: Schema.String, value: Schema.String },
	ClickedKeepButton: {},
	ClickedConfirmDisconnectButton: { account: Schema.String },
	SucceededDisconnect: {},
	FailedDisconnect: { reason: Schema.String },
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

const nameParts = <M>(h: Html.H<M>, account: Model.Account) => {
	if (account.status === "missing") {
		return [account.detail ?? "Não respondeu."];
	}
	const name = account.label ?? (account.email === null ? "Conta conectada" : Secret(h, { key: `${account.id}:name`, props: { text: account.email } }));
	return [name, account.detail === null ? null : ` · ${account.detail}`];
};

const ignore = (): undefined => {};

const AVATAR = "grid size-8 shrink-0 place-items-center rounded-full bg-foreground/7 text-[0.8rem] font-medium";

const ACCOUNT_MENU = [
	{ value: "rename", label: "Renomear" },
	{ value: "disconnect", label: "Desconectar" },
];

const initialOf = (account: Model.Account): string => (Model.nameOf(account) ?? "?").slice(0, 1).toUpperCase();

const disconnectNote = (account: Model.Account, provider: string): string => {
	if (account.origin === "added") {
		return "O mimo deixa de usar esta conta e apaga o login dela.";
	}
	if (account.origin === "found") {
		return `Isto também sai do ${provider} nesta máquina, e outros apps que usam esse login podem perder o acesso.`;
	}
	return `Isto também sai do ${provider} no terminal desta máquina.`;
};

const originLine = (account: Model.Account): string | null => {
	if (account.origin === "added") {
		return "Adicionada no mimo";
	}
	if (account.origin === "found") {
		return null;
	}
	return "Login da máquina";
};

const subLine = <M>(h: Html.H<M>, account: Model.Account) => {
	const email = account.label !== null && account.email !== null ? Secret(h, { key: `${account.id}:email`, props: { text: account.email } }) : null;
	const origin = originLine(account);
	if (email === null && origin === null) {
		return null;
	}
	return h.p.class("truncate text-xs text-muted-foreground").children(email, email !== null && origin !== null && " · ", origin);
};

const welcomeLogin = (h: Html.H<typeof ProviderMessage.Type>, target: Model.Provider, login: Run | null, error: string | null) => {
	const title = target === "codex" ? "ChatGPT" : Model.PROVIDER_NAMES[target];
	return h.div.class("space-y-2").children(
		Button(h, { variant: "outline", class: "h-12 w-full gap-3 rounded-xl" })
			.disabled(login?.state === "running" || login?.state === "asked")
			.on("click", ProviderMessage.ClickedAddButton())
			.children(Mark(h, target, "size-5"), `Entrar com ${title}`),
		login !== null && (login.state === "running" || login.failed !== null) && Flow(h, target, login, ProviderMessage.ClickedCancelButton()),
		error !== null && h.p.attr("role", "alert").class("text-sm text-destructive").children(error),
	);
};

const ProviderRow = Html.component({
	name: "AccountProvider",
	props: Schema.Struct({
		target: Model.Provider,
		welcome: Schema.Boolean,
		accounts: Schema.Array(Model.Account),
		login: Schema.NullOr(Run),
	}),
	model: Schema.Struct({
		confirming: Schema.NullOr(Schema.String),
		error: Schema.NullOr(Schema.String),
		renaming: Schema.NullOr(Schema.String),
		draft: Schema.String,
		menu: Schema.NullOr(Schema.String),
	}),
	message: ProviderMessage,
}).make({
	init: () => ({ confirming: null, error: null, renaming: null, draft: "", menu: null }),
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
		RequestedOpenMenu: ($, { account }) => $.evolve({ menu: account }),
		RequestedCloseMenu: ($) => $.evolve({ menu: null }),
		PickedMenuItem: ($, { account, value }) => {
			if (value === "disconnect") {
				return $.evolve({ menu: null, confirming: account, error: null });
			}
			const name = $.props.accounts.find((candidate) => candidate.id === account)?.label ?? "";
			return $.evolve({ menu: null, renaming: account, draft: name, confirming: null, error: null });
		},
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
		if (h.props.welcome) {
			return welcomeLogin(h, target, login, model.error);
		}
		return h.div.class("space-y-1").children(
			h.div.class("flex items-center gap-3").children(
				h.div.class("flex min-w-0 flex-1 items-center gap-3").children(
					h.div.class("grid size-8 shrink-0 place-items-center").children(Mark(h, target, "size-5")),
					h.p.class("min-w-0 truncate text-sm font-medium").children(name),
				),
				Button(h, accounts.length === 0 ? { size: "sm", variant: "secondary" } : { size: "sm", variant: "ghost", class: "text-muted-foreground" })
					.attr("aria-label", `Adicionar conta ${name}`)
					.disabled(login?.state === "running")
					.on("click", ProviderMessage.ClickedAddButton())
					.children(Icon(h, "plus"), login !== null && login.failed !== null ? "Tentar de novo" : "Adicionar conta"),
			),
			accounts.length === 0 && h.p.class("py-2 pl-11 text-xs text-muted-foreground").children("Nenhuma conta conectada."),
			accounts.map((account) =>
				h.div.key(account.id).class("py-2").children(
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
								.on("keydown", ({ key }) => key === "Escape" ? ProviderMessage.PressedEscapeInRename() : ignore(), { preventDefault: true }),
							Button(h, { size: "xs" }).attr("type", "submit").children("Salvar"),
							Button(h, { size: "xs", variant: "ghost" }).attr("type", "button").on("click", ProviderMessage.PressedEscapeInRename()).children("Cancelar"),
						)
						: h.div.class("flex items-center gap-3").children(
							h.div.class(AVATAR).children(initialOf(account)),
							h.div.class("min-w-0 flex-1").children(
								h.p.class("truncate text-sm").children(nameParts(h, account)),
								subLine(h, account),
							),
							model.confirming === account.id
								? h.div.class("flex items-center gap-1").children(
									Button(h, { size: "xs", variant: "ghost" }).on("click", ProviderMessage.ClickedKeepButton()).children("Manter"),
									Button(h, { size: "xs", variant: "destructive" })
										.disabled(h.isRunning(Api.DisconnectAccount))
										.on("click", ProviderMessage.ClickedConfirmDisconnectButton({ account: account.id }))
										.children("Desconectar"),
								)
								: Menu(h, {
									props: { open: model.menu === account.id, items: ACCOUNT_MENU, modal: false, side: "bottom", align: "end", sideOffset: 4 },
									onEmit: {
										RequestedOpen: () => ProviderMessage.RequestedOpenMenu({ account: account.id }),
										RequestedClose: () => ProviderMessage.RequestedCloseMenu(),
										Picked: ({ value }) => ProviderMessage.PickedMenuItem({ account: account.id, value }),
										Highlighted: ignore,
										RequestedQuery: ignore,
										Settled: ignore,
									},
									view: (menu) =>
										h.div.class("contents").children(
											menu.trigger({ element: Button(h, { size: "icon-xs", variant: "ghost" }).attr("aria-label", `Opções de ${accountLine(account)}`) })
												.children(Icon(h, "more")),
											menu.positioner(h.div.class(MENU_POSITIONER)).children(
												menu.popup(h.div.class(MENU_POPUP)).children(
													ACCOUNT_MENU.map((entry) =>
														menu.item({ element: h.div.class(entry.value === "disconnect" ? `${MENU_ITEM} text-destructive` : MENU_ITEM), value: entry.value }).children(entry.label),
													),
												),
											),
										),
								}),
						),
					model.confirming === account.id && h.p.class("mt-1.5 pl-11 text-xs text-muted-foreground").children(
						disconnectNote(account, name),
					),
				),
			),
			login !== null && flowing && h.div.class("ml-11 rounded-lg bg-muted/40 px-3 pb-3").children(Flow(h, target, login, ProviderMessage.ClickedCancelButton())),
			model.error !== null && h.p.class("py-2 pl-11 text-xs text-destructive wrap-anywhere").children(model.error),
		);
	},
});

export const Accounts = Html.component({
	name: "Accounts",
	props: Schema.Struct({ welcome: Schema.Boolean }),
	model: Schema.Struct({ settled: Schema.String }),
	message: AccountsMessage,
	queries: {
		logins: {
			query: Logins,
			args: () => ({}),
			onChange: (result) => AccountsMessage.SettledLogins({ key: settledKey(AsyncResult.getOrElse(result, (): Runs => ({}))) }),
		},
		accounts: { query: Api.Accounts, args: () => ({}) },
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
		return h.div.class(h.props.welcome ? "space-y-3" : "space-y-6").children(
			Model.Provider.literals.map((provider) =>
				ProviderRow(h, {
					key: provider,
					props: {
						target: provider,
						welcome: h.props.welcome,
						accounts: accounts.filter((account) => account.provider === provider && (account.origin === "added" || account.status !== "disconnected")),
						login: runs[provider] ?? null,
					},
				}),
			),
		);
	},
}).pipe(Component.provide(Layer.mergeAll(Logins.layer, RefreshAccounts.layer)));

export const Apps = Html.component({
	name: "Apps",
	model: Schema.Struct({ settled: Schema.String }),
	message: AccountsMessage,
	queries: {
		logins: {
			query: Logins,
			args: () => ({}),
			onChange: (result) => AccountsMessage.SettledLogins({ key: settledKey(AsyncResult.getOrElse(result, (): Runs => ({}))) }),
		},
		mailboxes: { query: Api.Mailboxes, args: () => ({}) },
	},
}).make({
	init: () => ({ settled: "" }),
	update: {
		SettledLogins: ($, { key }) => {
			if (key === "" || key === $.model.settled) {
				return $.model;
			}
			return $.evolve({ settled: key }).run(RefreshMailboxes.make());
		},
	},
	view: (h) => {
		const runs = AsyncResult.getOrElse(h.queries.logins, (): Runs => ({}));
		const emails = AsyncResult.getOrElse(h.queries.mailboxes, () => []);
		const gmail = Login.TARGETS.find((target) => target.id === "gmail");
		if (gmail === undefined) {
			return h.div;
		}
		return h.div.children(
			Row(h, {
				key: gmail.id,
				props: {
					target: gmail.id,
					name: gmail.name,
					status: mailboxCount(emails.length),
					detail: null,
					login: runs[gmail.id] ?? null,
					emails,
				},
			}),
		);
	},
}).pipe(Component.provide(Layer.mergeAll(Logins.layer, RefreshMailboxes.layer)));
