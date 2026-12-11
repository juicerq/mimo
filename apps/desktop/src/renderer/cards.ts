import * as Bot from "@mimo/contracts/bot";
import * as Conversation from "@mimo/contracts/conversation";
import * as ToolResults from "@mimo/contracts/tools";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Api from "./api.ts";
import * as Browsing from "./browsing.ts";
import * as Feed from "./feed.ts";
import { Logins, type Runs } from "./logins.ts";
import * as Tools from "./tools.ts";
import { buttonClass, cx, Icon } from "./ui.ts";

const BUBBLES = {
	you: "ml-auto rounded-br-sm bg-foreground/11 whitespace-pre-wrap dark:bg-foreground/20",
	bot: "rounded-bl-sm bg-muted",
};
const QUOTE = "mt-3 rounded-xl bg-background/60 p-3";
const CHIP = "h-8 rounded-lg px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50";
const LINK = "h-auto! p-0! text-xs!";
const GMAIL_SCOPE = "ler, rascunhar e enviar e-mail em seu nome";
const INPUT =
	"h-8 w-full min-w-0 rounded-lg bg-background px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50";
const EMAIL_LABELS = new Map([
	["account", "De"],
	["to", "Para"],
	["cc", "Cópia"],
	["subject", "Assunto"],
	["threadId", "Thread"],
]);

export const Bubble = <M>(h: Html.H<M>, from: keyof typeof BUBBLES, options: { readonly flush?: boolean; readonly joined?: boolean; readonly wide?: boolean } = {}) =>
	h.div.class(
		"w-fit rounded-2xl px-4 py-2.5 wrap-anywhere",
		options.wide === true ? "max-w-full" : "max-w-[min(85%,65ch)]",
		options.flush !== true && (options.joined === true ? "mt-1.5" : "mt-5"),
		BUBBLES[from],
	);

const KEYS = "grid-cols-[max-content_minmax(0,1fr)]";

export const Fields = <M>(h: Html.H<M>, rows: readonly (readonly [string, string])[], options: { readonly labels?: ReadonlyMap<string, string>; readonly class?: string; readonly keys?: string } = {}) => {
	if (rows.length === 0) {
		return null;
	}
	return h.dl
		.class("grid gap-x-3 gap-y-0.5 font-mono text-xs leading-relaxed", options.keys ?? KEYS, options.class)
		.children(
			rows.flatMap(([key, value]) => [
				h.dt.key(`${key}:key`).class("text-muted-foreground").children(options.labels?.get(key) ?? key),
				h.dd.key(`${key}:value`).class("whitespace-pre-wrap text-foreground").children(value),
			]),
		);
};

const Actions = <M>(h: Html.H<M>) => h.div.class("mt-3 flex items-center justify-end gap-2 pl-3");

const Outcome = <M>(h: Html.H<M>, ok: boolean, yes: string, no: string) =>
	h.span.class("flex items-center gap-1.5 text-xs text-muted-foreground").children(
		Icon(h, ok ? "check" : "close", cx("size-4", ok ? "text-success" : "text-destructive")),
		ok ? yes : no,
	);

const ApprovalMessage = UiSchema.TaggedEnum({
	ClickedWhole: {},
	ClickedAnswer: { approved: Schema.Boolean },
	FailedAnswer: { message: Schema.String },
});

export const Approval = Html.component({
	name: "Approval",
	props: Schema.Struct({
		botId: Bot.Id,
		name: Schema.String,
		approval: Conversation.Approval,
		outcome: Schema.NullOr(Schema.Literals(["approved", "denied"])),
	}),
	model: Schema.Struct({ whole: Schema.Boolean, failed: Schema.NullOr(Schema.String) }),
	message: ApprovalMessage,
}).make({
	init: () => ({ whole: false, failed: null }),
	update: {
		ClickedWhole: ($) => $.evolve({ whole: true }),
		ClickedAnswer: ($, { approved }) =>
			$.evolve({ failed: null }).run(
				Api.Answer.make({ botId: $.props.botId, id: $.props.approval.id, approved }).pipe(
					Command.match({ onSuccess: () => Component.noop, onFailure: (error) => ApprovalMessage.FailedAnswer({ message: error.message }) }),
				),
			),
		FailedAnswer: ($, { message }) => $.evolve({ failed: message }),
	},
	view: (h, model) => {
		const { approval, outcome } = h.props;
		const rows = Tools.fields(approval.input, model.whole);
		const head = rows.filter(([key]) => EMAIL_LABELS.has(key));
		const body = rows.filter(([key]) => !EMAIL_LABELS.has(key));
		const pending = h.isRunning(Api.Answer);
		return Bubble(h, "bot").attrs({ role: "group", "aria-label": "Confirmar envio" }).children(
			h.p.children(
				approval.bot === h.props.name
					? "Posso enviar este e-mail?"
					: [h.strong.children(approval.bot), " quer enviar este e-mail. Posso?"],
			),
			h.div.class(QUOTE).children(
				Fields(h, head, { labels: EMAIL_LABELS, class: "font-sans" }),
				body.map(([key, value]) => h.p.key(key).class("mt-2 whitespace-pre-wrap first:mt-0").children(value)),
				!model.whole && Tools.long(approval.input) &&
					h.button.attr("type", "button").class(buttonClass("link", "sm", LINK)).on("click", ApprovalMessage.ClickedWhole()).children("ver tudo"),
			),
			h.div.class("mt-3 flex justify-end pl-3").children(
				outcome === null
					? h.div.class("flex gap-2").children(
						h.button.attr("type", "button").class(buttonClass("ghost", "sm")).disabled(pending).on("click", ApprovalMessage.ClickedAnswer({ approved: false })).children("Não"),
						h.button.attr("type", "button").class(buttonClass("default", "sm")).disabled(pending).on("click", ApprovalMessage.ClickedAnswer({ approved: true })).children("Enviar"),
					)
					: Outcome(h, outcome === "approved", "Você aprovou", "Você recusou"),
			),
			model.failed !== null && h.p.attr("role", "alert").class("mt-2 text-xs text-destructive").children(model.failed),
		);
	},
});

const InquiryMessage = UiSchema.TaggedEnum({
	ChangedField: { name: Schema.String, value: Schema.String },
	ClickedSubmit: {},
	ClickedDecline: {},
	Sent: {},
	FailedAnswer: { message: Schema.String },
});

const CONFIRM = [{ value: "yes", label: "Sim" }, { value: "no", label: "Não" }] as const;
const RADIO = "flex w-full cursor-pointer items-center gap-2.5 rounded-lg py-1 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50";
const DOT = "grid size-4 shrink-0 place-items-center rounded-full border border-border-strong";

const picked = (form: Conversation.Form): Conversation.Answers =>
	Object.fromEntries(form.fields.flatMap((field) => (field.kind === "choice" && field.recommended !== undefined ? [[field.name, field.recommended]] : [])));

type InquiryHtml = Html.H<typeof InquiryMessage.Type>;

const fieldControl = (h: InquiryHtml, field: Conversation.Field, value: string) => {
	const input = (type: string) =>
		h.input
			.attrs({ type, "aria-label": field.label, autocomplete: "off", spellcheck: "false" })
			.class(INPUT)
			.value(value)
			.on("input", ({ value: typed }) => InquiryMessage.ChangedField({ name: field.name, value: typed }));
	switch (field.kind) {
		case "text":
			return input("text");
		case "secret":
			return h.div.class("flex flex-col gap-1").children(
				input("password"),
				h.span.class("flex items-center gap-1 text-xs text-muted-foreground").children(Icon(h, "lock-closed", "size-4"), "Fica só neste computador. O bot lê de um arquivo e não vê o valor."),
			);
		case "choice": {
			const options = field.options ?? [];
			const other = options.includes(value) ? "" : value;
			return h.div.attrs({ role: "radiogroup", "aria-label": field.label }).class("flex flex-col").children(
				options.map((option) => choiceRow(h, field.name, option, { label: option, selected: value === option, recommended: field.recommended === option })),
				h.input
					.attrs({ type: "text", "aria-label": "Outra resposta", placeholder: "Outra resposta", autocomplete: "off" })
					.class(cx(INPUT, "mt-1.5"))
					.value(other)
					.on("input", ({ value: typed }) => InquiryMessage.ChangedField({ name: field.name, value: typed })),
			);
		}
		case "confirm":
			return h.div.attrs({ role: "radiogroup", "aria-label": field.label }).class("flex gap-1.5").children(
				CONFIRM.map((option) => choiceButton(h, field.name, option.value, option.label, value === option.value)),
			);
	}
};

const choiceRow = (h: InquiryHtml, name: string, value: string, options: { readonly label: string; readonly selected: boolean; readonly recommended: boolean }) =>
	h.button
		.key(`${name}:${value}`)
		.attrs({ type: "button", role: "radio", "aria-checked": options.selected ? "true" : "false" })
		.class(RADIO)
		.on("click", InquiryMessage.ChangedField({ name, value }))
		.children(
			h.span.class(cx(DOT, options.selected && "border-foreground")).children(options.selected && h.span.class("size-2 rounded-full bg-foreground")),
			h.span.class("min-w-0").children(options.label),
			options.recommended && h.span.class("shrink-0 text-xs text-muted-foreground").children("recomendo"),
		);

const choiceButton = (h: InquiryHtml, name: string, value: string, label: string, selected: boolean) =>
	h.button
		.key(`${name}:${value}`)
		.attrs({ type: "button", role: "radio", "aria-checked": selected ? "true" : "false" })
		.class(cx(CHIP, selected ? "bg-primary text-primary-foreground" : "bg-background text-foreground hover:bg-background/60"))
		.on("click", InquiryMessage.ChangedField({ name, value }))
		.children(label);

export const Inquiry = Html.component({
	name: "Inquiry",
	props: Schema.Struct({
		botId: Bot.Id,
		name: Schema.String,
		approval: Conversation.Approval,
		form: Conversation.Form,
		outcome: Schema.NullOr(Schema.Literals(["approved", "denied"])),
	}),
	model: Schema.Struct({ values: Conversation.Answers, failed: Schema.NullOr(Schema.String) }),
	message: InquiryMessage,
}).make({
	init: ($) => ({ values: picked($.props.form), failed: null }),
	update: {
		ChangedField: ($, { name, value }) => $.evolve({ values: (values) => ({ ...values, [name]: value }) }),
		ClickedSubmit: ($) =>
			$.evolve({ failed: null }).run(
				Api.Answer.make({ botId: $.props.botId, id: $.props.approval.id, approved: true, answers: $.model.values }).pipe(
					Command.match({ onSuccess: () => InquiryMessage.Sent(), onFailure: (error) => InquiryMessage.FailedAnswer({ message: error.message }) }),
				),
			),
		ClickedDecline: ($) =>
			$.evolve({ failed: null }).run(
				Api.Answer.make({ botId: $.props.botId, id: $.props.approval.id, approved: false }).pipe(
					Command.match({ onSuccess: () => InquiryMessage.Sent(), onFailure: (error) => InquiryMessage.FailedAnswer({ message: error.message }) }),
				),
			),
		Sent: ($) => $.evolve({ values: {} }),
		FailedAnswer: ($, { message }) => $.evolve({ failed: message }),
	},
	view: (h, model) => {
		const { form, outcome, approval, name } = h.props;
		const pending = h.isRunning(Api.Answer);
		const chosen = form.fields.some((field) => field.kind === "choice");
		const complete = form.fields.every((field) => (chosen && field.kind === "text") || (model.values[field.name] ?? "").trim() !== "");
		const single = form.fields.length === 1;
		return Bubble(h, "bot").class("min-w-72").attrs({ role: "group", "aria-label": "Pergunta do bot" }).children(
			h.p.class("font-medium").children(approval.bot === name ? form.title : [h.strong.children(approval.bot), ": ", form.title]),
			outcome === null &&
				h.div.class("mt-2.5 flex flex-col gap-3").children(
					form.fields.map((field) =>
						h.div.key(field.name).class("flex flex-col gap-1.5").children(
							!(single && field.kind === "choice") && h.span.class("text-xs text-muted-foreground").children(field.label),
							fieldControl(h, field, model.values[field.name] ?? ""),
						),
					),
				),
			h.div.class("mt-3 flex justify-end pl-3").children(
				outcome === null
					? h.div.class("flex gap-2").children(
						h.button.attr("type", "button").class(buttonClass("ghost", "sm")).disabled(pending).on("click", InquiryMessage.ClickedDecline()).children("Agora não"),
						h.button.attr("type", "button").class(buttonClass("default", "sm")).disabled(pending || !complete).on("click", InquiryMessage.ClickedSubmit()).children("Responder"),
					)
					: Outcome(h, outcome === "approved", "Você respondeu", "Você recusou"),
			),
			model.failed !== null && h.p.attr("role", "alert").class("mt-2 text-xs text-destructive").children(model.failed),
		);
	},
});

const decodeAccount = Schema.decodeUnknownOption(Schema.fromJsonString(ToolResults.Connected));
const decodeHelped = Schema.decodeUnknownOption(Schema.fromJsonString(ToolResults.Handoff));

const connectVerdict = (result: Feed.Result): { readonly account: string | null } | null => {
	if (result.failed) {
		return { account: null };
	}
	return Option.match(decodeAccount(result.text), {
		onNone: () => null,
		onSome: ({ account }) => ({ account }),
	});
};

const handoffVerdict = (result: Feed.Result): boolean | null => {
	if (result.failed) {
		return false;
	}
	return Option.match(decodeHelped(result.text), { onNone: () => null, onSome: ({ helped }) => helped });
};

const OpenLink = Command.make("OpenLink", { args: { url: Schema.String, once: Schema.NullOr(Schema.String) } }, ({ url, once }) =>
	Effect.sync(() => {
		if (once !== null) {
			if (sessionStorage.getItem(once) !== null) {
				return;
			}
			sessionStorage.setItem(once, "1");
		}
		window.open(url);
	}),
);

const FocusInput = Mount.make("FocusInput", {}, (node: HTMLInputElement) => Effect.sync(() => node.focus()).pipe(Effect.as(Component.noop)));

const ConnectCard = <M>(h: Html.H<M>, account: string | null) =>
	Bubble(h, "bot").attrs({ role: "group", "aria-label": "Conectar o Gmail" }).children(
		h.p.children("Preciso da sua conta do Google para isso."),
		h.div.class(cx(QUOTE, "flex items-center gap-2.5")).children(
			Icon(h, "mail", "size-5 shrink-0 text-muted-foreground"),
			h.span.class("min-w-0").children(
				h.span.class("block truncate text-sm").children(account ?? "Gmail"),
				h.span.class("block truncate text-xs text-muted-foreground").children(GMAIL_SCOPE),
			),
		),
	);

const ConnectMessage = UiSchema.TaggedEnum({
	ClickedConnect: {},
	FailedConnect: {},
	ClickedCancel: {},
	ClickedPaste: {},
	UpdatedCode: { code: Schema.String },
	SubmittedCode: {},
	ClickedLink: { link: Schema.String },
	SawLink: { run: Schema.Int, link: Schema.String },
});

const NO_RUNS: Runs = {};

const linkOf = (runs: Runs): { readonly run: number; readonly link: string } | null => {
	const login = runs.gmail;
	if (login?.url === undefined || login.url === null) {
		return null;
	}
	return { run: login.run, link: login.url.link };
};

const ConnectModel = Schema.Struct({ started: Schema.Boolean, pasting: Schema.Boolean, code: Schema.String, opened: Schema.NullOr(Schema.Int) });

type ConnectHtml = Html.H<typeof ConnectMessage.Type>;

const connectFinished = (h: ConnectHtml, result: Feed.Result) => {
	const verdict = connectVerdict(result);
	return ConnectCard(h, verdict?.account ?? null).children(
		result.failed && h.p.class("mt-2 text-xs text-destructive").children(Tools.truncate(result.text)),
		verdict !== null && Actions(h).children(Outcome(h, verdict.account !== null, "Conectado", "Não conectou")),
	);
};

const connectAsking = (h: ConnectHtml, cancelling: boolean) =>
	ConnectCard(h, null).children(
		Actions(h).children(
			h.button.attr("type", "button").class(buttonClass("ghost", "sm")).disabled(cancelling).on("click", ConnectMessage.ClickedCancel()).children("Agora não"),
			h.button.attr("type", "button").class(buttonClass("default", "sm")).on("click", ConnectMessage.ClickedConnect()).children("Conectar"),
		),
	);

const connectHint = (h: ConnectHtml, link: string | null) => {
	if (link === null) {
		return h.span.children("Autorize na janela do navegador");
	}
	return h.span.children(
		h.button
			.attr("type", "button")
			.class("cursor-pointer rounded underline-offset-2 hover:underline focus-visible:outline-2")
			.on("click", ConnectMessage.ClickedLink({ link }))
			.children("Autorize"),
		" na janela do navegador",
	);
};

const connectWaiting = (h: ConnectHtml, model: typeof ConnectModel.Type, link: string | null, busy: { readonly answering: boolean; readonly cancelling: boolean }) =>
	ConnectCard(h, null).children(
		model.pasting &&
			h.form.class("mt-3 flex gap-1.5").on("submit", ConnectMessage.SubmittedCode()).children(
				h.input
					.attrs({ type: "text", "aria-label": "Código de autorização", spellcheck: "false", placeholder: "Cole o código ou a URL" })
					.class(INPUT)
					.value(model.code)
					.on("input", ({ value }) => ConnectMessage.UpdatedCode({ code: value }))
					.onMount(FocusInput()),
				h.button.attr("type", "submit").class(buttonClass("default", "sm")).disabled(model.code.trim() === "" || busy.answering).children("Enviar"),
			),
		Actions(h).children(
			h.span.class("mr-auto flex items-center gap-1.5 text-xs text-muted-foreground").children(
				h.span.attrs({ role: "status", "aria-label": "Loading" }).children(Icon(h, "loader", "size-4 animate-spin")),
				connectHint(h, link),
			),
			link !== null &&
				!model.pasting &&
				h.button.attr("type", "button").class(buttonClass("link", "sm", LINK)).on("click", ConnectMessage.ClickedPaste()).children("colar o código na mão"),
			h.button.attr("type", "button").class(buttonClass("ghost", "sm")).disabled(busy.cancelling).on("click", ConnectMessage.ClickedCancel()).children("Cancelar"),
		),
	);

export const Connect = Html.component({
	name: "Connect",
	props: Schema.Struct({ result: Schema.NullOr(Feed.Result) }),
	model: ConnectModel,
	message: ConnectMessage,
	queries: {
		logins: {
			query: Logins,
			args: () => ({}),
			onChange: (result) => {
				const seen = linkOf(AsyncResult.getOrElse(result, () => NO_RUNS));
				if (seen === null) {
					return;
				}
				return ConnectMessage.SawLink(seen);
			},
		},
	},
}).make({
	init: () => ({ started: false, pasting: false, code: "", opened: null }),
	update: {
		ClickedConnect: ($) =>
			$.evolve({ started: true }).run(
				Api.StartLogin.make({ target: "gmail" }).pipe(
					Command.match({ onSuccess: () => Component.noop, onFailure: () => ConnectMessage.FailedConnect() }),
				),
			),
		FailedConnect: ($) => $.evolve({ started: false }),
		ClickedCancel: ($) =>
			$.run(Api.CancelLogin.make({ target: "gmail" }).pipe(Command.match({ onSuccess: () => Component.noop, onFailure: () => Component.noop }))),
		ClickedPaste: ($) => $.evolve({ pasting: true }),
		UpdatedCode: ($, { code }) => $.evolve({ code }),
		SubmittedCode: ($) => {
			if ($.model.code.trim() === "") {
				return $.model;
			}
			return $.run(
				Api.AnswerLogin.make({ target: "gmail", text: $.model.code }).pipe(Command.match({ onSuccess: () => Component.noop, onFailure: () => Component.noop })),
			);
		},
		ClickedLink: ($, { link }) => $.run(OpenLink.make({ url: link, once: null }).pipe(Command.asNoop)),
		SawLink: ($, { run, link }) => {
			if ($.model.opened === run) {
				return $.model;
			}
			return $.evolve({ opened: run }).run(OpenLink.make({ url: link, once: `login-aberto:gmail:${run}` }).pipe(Command.asNoop));
		},
	},
	view: (h, model) => {
		const { result } = h.props;
		if (result !== null) {
			return connectFinished(h, result);
		}
		const login = AsyncResult.getOrElse(h.queries.logins, () => NO_RUNS).gmail;
		const cancelling = h.isRunning(Api.CancelLogin);
		if ((login === undefined || login.state === "asked") && !model.started) {
			return connectAsking(h, cancelling);
		}
		if (login?.state === "done" || login?.state === "failed") {
			return ConnectCard(h, login.account).children(Actions(h).children(Outcome(h, login.account !== null, "Conectado", "Não conectou")));
		}
		return connectWaiting(h, model, login?.url?.link ?? null, { answering: h.isRunning(Api.AnswerLogin), cancelling });
	},
}).pipe(Component.provide(Logins.layer));

const HandoffMessage = UiSchema.TaggedEnum({ ClickedOpen: {}, ClickedCancel: {} });

export const Handoff = Html.component({
	name: "Handoff",
	props: Schema.Struct({ botId: Bot.Id, reason: Schema.String, result: Schema.NullOr(Feed.Result) }),
	model: Schema.Struct({}),
	message: HandoffMessage,
	queries: { browsing: { query: Browsing.Watch, args: () => ({}) } },
}).make({
	init: () => ({}),
	update: {
		ClickedOpen: ($) =>
			$.run(Api.Present.make({ botId: $.props.botId, open: true }).pipe(Command.match({ onSuccess: () => Component.noop, onFailure: () => Component.noop }))),
		ClickedCancel: ($) =>
			$.run(Api.AnswerBrowser.make({ botId: $.props.botId, helped: false }).pipe(Command.match({ onSuccess: () => Component.noop, onFailure: () => Component.noop }))),
	},
	view: (h) => {
		const { result, reason, botId } = h.props;
		const active = result === null ? Option.getOrNull(Browsing.find(h.queries.browsing, botId)) : null;
		if (result === null && !active?.asking) {
			return h.div.class("contents");
		}
		const profile = active?.profile ?? null;
		const card = Bubble(h, "bot").attrs({ role: "group", "aria-label": "Abrir o navegador" }).children(
			h.p.children("Preciso que você faça uma coisa no navegador."),
			h.div.class(cx(QUOTE, "flex items-start gap-2.5")).children(
				Icon(h, "globe", "mt-0.5 size-5 shrink-0 text-muted-foreground"),
				h.span.class("min-w-0 text-sm").children(active?.asking ?? reason),
			),
			profile !== null && h.p.class("mt-1.5 text-xs text-muted-foreground").children(`Perfil: ${profile}`),
		);
		if (result !== null) {
			const helped = handoffVerdict(result);
			return card.children(
				result.failed && h.p.class("mt-2 text-xs text-destructive").children(Tools.truncate(result.text)),
				helped !== null && Actions(h).children(Outcome(h, helped, "Você fez", "Você cancelou")),
			);
		}
		const showing = active?.showing === true;
		return card.children(
			Actions(h).children(
				h.button.attr("type", "button").class(buttonClass("ghost", "sm")).disabled(h.isRunning(Api.AnswerBrowser)).on("click", HandoffMessage.ClickedCancel()).children("Cancelar"),
				h.button.attr("type", "button").class(buttonClass("default", "sm")).disabled(h.isRunning(Api.Present) || showing).on("click", HandoffMessage.ClickedOpen()).children("Abrir o navegador"),
			),
		);
	},
}).pipe(Component.provide(Browsing.Watch.layer));
