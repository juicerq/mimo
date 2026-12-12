import * as Bot from "@mimo/contracts/bot";
import * as Browser from "@mimo/contracts/browser";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Api from "./api.ts";
import { Button, FIELD, FocusInput, Icon, cx } from "./ui.ts";

const Fields = Schema.Union([Browser.SignupField, Schema.Literals(["username", "password", "key", "confirm", "passphrase"])]);
const extraLabels = { name: "Nome completo", first: "Nome", last: "Sobrenome", handle: "Nome de usuário" };
const FormMessage = UiSchema.TaggedEnum({
	Typed: { field: Fields, value: Schema.String },
	Switched: {},
	Generate: {},
	Toggle: {},
	Intent: { intent: Browser.Intent },
	Picked: { files: Schema.Array(Schema.instanceOf(File)) },
	Loaded: { archive: Schema.Uint8Array, name: Schema.String },
	Submit: {},
	Cancel: {},
	Saved: {},
	Failed: { reason: Schema.String },
});
const FormEvents = UiSchema.TaggedEnum({ Closed: {} });

class ReadZip extends Command.Service<ReadZip>()("Sites.ReadZip", { args: { file: Schema.instanceOf(File) }, success: FormMessage }) {
	static readonly layer = this.toLayer(Effect.succeed(({ file }) =>
		Effect.tryPromise({ try: () => file.arrayBuffer(), catch: () => "Não consegui ler o arquivo." }).pipe(Effect.match({
			onSuccess: (bytes) => FormMessage.Loaded({ archive: new Uint8Array(bytes), name: file.name }),
			onFailure: (reason) => FormMessage.Failed({ reason }),
		}))));
}

const SiteProps = { botId: Bot.Id, id: Browser.ProfileId, origin: Schema.String };
const blank = { name: "", first: "", last: "", handle: "", generate: true, username: "", password: "", key: "", confirm: "", passphrase: "", archive: null, fileName: "", error: null };

const labels = { save: "Salvar login", login: "Salvar e entrar", signup: "Salvar e criar conta" };

const LoginModel = Schema.Struct({
	automatic: Schema.Boolean, intent: Browser.Intent, proton: Schema.Boolean, username: Schema.String, password: Schema.String, key: Schema.String, confirm: Schema.String,
	passphrase: Schema.String, archive: Schema.NullOr(Schema.Uint8Array), fileName: Schema.String, error: Schema.NullOr(Schema.String),
	generate: Schema.Boolean, ...Browser.SignupData.fields,
});
type LoginModel = typeof LoginModel.Type;

const credentialOf = (model: LoginModel): Browser.Credential | null => {
	const username = model.username.trim();
	if (model.proton && model.archive && model.passphrase) {
		return { kind: "proton", archive: model.archive, passphrase: model.passphrase, username };
	}
	if (!username || model.proton) {
		return null;
	}
	if (model.intent === "signup" && model.generate) {
		return { kind: "generated", username };
	}
	if (!model.password) {
		return null;
	}
	return { kind: "manual", username, password: model.password };
};

const initial = (props: { readonly registration: Browser.Registration | null; readonly entering: boolean }): Browser.Intent => {
	if (props.registration) {
		return "signup";
	}
	if (props.entering) {
		return "login";
	}
	return "save";
};

export const LoginForm = Html.component({
	name: "SiteLogin",
	props: Schema.Struct({ ...SiteProps, saved: Schema.Boolean, entering: Schema.Boolean, registration: Schema.NullOr(Browser.Registration) }),
	model: LoginModel,
	queries: { mailboxes: { query: Api.Mailboxes, args: () => ({}) } },
	message: FormMessage,
	events: FormEvents,
}).make({
	init: ({ props }) => ({ ...blank, automatic: true, intent: initial(props), proton: false }),
	update: {
		Typed: ($, { field, value }) => $.evolve({ [field]: value, error: null }),
		Switched: ($) => $.evolve({ ...blank, proton: !$.model.proton }),
		Toggle: ($) => $.evolve({ automatic: !$.model.automatic, key: "", confirm: "", error: null }),
		Intent: ($, { intent }) => $.evolve({ ...blank, intent, proton: false }),
		Generate: ($) => $.evolve({ generate: !$.model.generate, password: "", error: null }),
		Picked: ($, { files }) => {
			const [file] = files;
			if (!file) {
				return $.model;
			}
			if (file.size > 16 * 1024 * 1024) {
				return $.evolve({ error: "O ZIP pode ter até 16 MB.", archive: null, fileName: "" });
			}
			return $.evolve({ archive: null, fileName: "", error: null }).run(ReadZip.make({ file }));
		},
		Loaded: ($, { archive, name }) => $.evolve({ archive, fileName: name }),
		Submit: ($) => {
			const { key, confirm, automatic, intent, name, first, last, handle } = $.model;
			const credential = credentialOf($.model);
			if (!automatic && (key.trim().length < 12 || key !== confirm)) {
				return $.evolve({ error: "Use uma chave de pelo menos 12 caracteres e repita a mesma chave." });
			}
			if (!credential) {
				return $.evolve({ error: "Preencha os dados do login." });
			}
			const details = intent === "signup" ? { details: { name, first, last, handle } } : {};
			const { botId, id, origin } = $.props;
			return $.evolve({ error: null }).run(Api.SaveSite.make({ botId, id, origin, key: automatic ? null : key, credential, intent, ...details }).pipe(Command.match({
				onSuccess: () => FormMessage.Saved(),
				onFailure: (error) => FormMessage.Failed({ reason: error.message }),
			})));
		},
		Saved: ($) => $.model.intent === "save" ? $.emit(FormEvents.Closed()) : $.evolve(blank),
		Cancel: ($) => $.emit(FormEvents.Closed()),
		Failed: ($, { reason }) => $.evolve({ error: reason }),
	},
	view: (h, model) => {
		const busy = h.isRunning(Api.SaveSite) || h.isRunning(ReadZip);
		const signup = model.intent === "signup";
		const submit = h.props.saved ? "Substituir login" : labels[model.intent];
		const input = (field: typeof Fields.Type, label: string) => h.label.class("block space-y-1").children(
			h.span.class("text-xs font-medium").children(label),
			h.input.class(FIELD).attrs({ type: ["password", "passphrase", "key", "confirm"].includes(field) ? "password" : "text", "aria-label": label, autocomplete: "off", spellcheck: "false" })
				.value(model[field]).disabled(busy).on("input", ({ value }) => FormMessage.Typed({ field, value })),
		);
		const registration = () => {
			const emails = AsyncResult.getOrElse(h.queries.mailboxes, () => []);
			return h.div.class("space-y-3 py-1").children(
				emails.length > 0 && h.div.class("flex flex-wrap gap-1.5").children(
					emails.map((email) => Button(h, { size: "xs", variant: email === model.username ? "default" : "outline", class: "max-w-full" })
						.disabled(busy).on("click", FormMessage.Typed({ field: "username", value: email })).children(h.span.class("truncate").children(email))),
				),
				input("username", "E-mail ou usuário"),
				h.props.registration?.fields.map((field) => input(field, extraLabels[field])) ?? [],
				h.div.class("space-y-1.5 rounded-lg bg-muted/60 p-3").children(
					h.div.class("flex items-center justify-between gap-2").children(
						h.span.class("flex items-center gap-1.5 text-sm font-medium").children(Icon(h, "lock-closed"), model.generate ? "Senha forte" : "Sua senha"),
						Button(h, { size: "xs", variant: "outline" }).disabled(busy).on("click", FormMessage.Generate()).children(model.generate ? "Usar minha senha" : "Gerar senha"),
					),
					model.generate
						? h.p.class("text-xs leading-relaxed text-muted-foreground").children("O mimo gera 24 caracteres e guarda a senha em Sites deste perfil.")
						: input("password", "Senha do site"),
				),
			);
		};
		const existing = () => h.div.class("space-y-2").children(
			Button(h, { size: "xs", variant: "outline" }).disabled(busy).on("click", FormMessage.Switched()).children(model.proton ? "Digitar login" : "Importar do Proton Pass"),
			model.proton && h.div.class("space-y-2").children(
				h.p.class("text-xs leading-relaxed text-muted-foreground").children("Escolha o ZIP criptografado. Só o login deste endereço será salvo."),
				h.label.class("relative flex h-8 items-center justify-center rounded-lg border px-2 text-xs font-medium focus-within:ring-2 hover:bg-muted").children(
					h.span.class("truncate").children(model.fileName || "Escolher ZIP"),
					h.input.attrs({ type: "file", accept: ".zip", "aria-label": "Escolher ZIP" }).class("absolute inset-0 w-full cursor-pointer opacity-0")
						.disabled(busy).value("").on("change", ({ files }) => FormMessage.Picked({ files })),
				),
				input("passphrase", "Senha da exportação"),
			),
			input("username", model.proton ? "Usuário ou e-mail (opcional)" : "Usuário ou e-mail"),
			!model.proton && input("password", "Senha do site"),
		);
		return h.form.class("space-y-2").on("submit", FormMessage.Submit()).children(
			h.p.class("text-sm font-medium wrap-anywhere").children(h.props.origin),
			h.props.entering && h.div.class("flex gap-1 rounded-lg bg-muted p-1").children(
				(["login", "signup", "save"] as const).map((intent) =>
					Button(h, { variant: model.intent === intent ? "default" : "ghost", size: "sm", class: "flex-1" })
						.attr("aria-pressed", model.intent === intent ? "true" : "false").disabled(busy).on("click", FormMessage.Intent({ intent }))
						.children(({ login: "Entrar", signup: "Criar conta", save: "Só salvar" })[intent])
				),
			),
			signup ? registration() : existing(),
			h.button.attrs({ type: "button", role: "switch", "aria-checked": model.automatic ? "true" : "false" }).disabled(busy)
				.class("flex w-full items-center justify-between gap-3 border-t pt-3 text-left text-sm font-medium")
				.on("click", FormMessage.Toggle()).children(
					"Permitir login automático",
					h.span.class(cx("flex h-5 w-9 shrink-0 rounded-full p-0.5", model.automatic ? "justify-end bg-primary" : "bg-muted-foreground")).children(
						h.span.class("size-4 rounded-full bg-background"),
					),
				),
			h.p.class("text-xs leading-relaxed text-muted-foreground").children(model.automatic
				? "Os bots com acesso ao perfil poderão entrar neste site sem pedir sua chave. O cofre do sistema protege a senha."
				: "Escolha uma chave de pelo menos 12 caracteres. Você precisará dela a cada preenchimento."),
			!model.automatic && h.div.class("space-y-2").children(
				input("key", "Chave pessoal"),
				input("confirm", "Repita a chave"),
			),
			model.error && h.p.attr("role", "alert").class("text-xs text-destructive").children(model.error),
			h.div.class("flex justify-end gap-1").children(
				Button(h, { size: "sm", variant: "ghost" }).disabled(busy).on("click", FormMessage.Cancel()).children("Cancelar"),
				Button(h, { size: "sm" }).attr("type", "submit").disabled(busy).children(busy ? "Aguarde…" : submit),
			),
		);
	},
}).pipe(Component.provide(ReadZip.layer));

const RevealMessage = UiSchema.TaggedEnum({
	Open: {},
	Typed: { value: Schema.String },
	Show: {},
	Revealed: { value: Schema.String },
	Failed: { reason: Schema.String },
	Hide: {},
});

const Conceal = Mount.make("Sites.Conceal", {}, (_element: HTMLElement) =>
	Effect.race(Effect.sleep("20 seconds"), Stream.runHead(Stream.fromEventListener(window, "blur"))).pipe(Effect.as(RevealMessage.Hide())));

const hidden = { open: false, key: "", value: "", error: "" };

const Password = Html.component({
	name: "SavedPassword",
	props: Schema.Struct({ ...SiteProps, automatic: Schema.Boolean }),
	model: Schema.Struct({ open: Schema.Boolean, key: Schema.String, value: Schema.String, error: Schema.String }),
	message: RevealMessage,
}).make({
	init: () => hidden,
	update: {
		Open: ($) => $.evolve({ open: true }),
		Typed: ($, { value }) => $.evolve({ key: value, error: "" }),
		Show: ($) => {
			const { botId, id, origin, automatic } = $.props;
			const key = automatic ? null : $.model.key;
			return $.evolve({ key: "", error: "" }).run(Api.RevealSite.make({ botId, id, origin, key }).pipe(Command.match({
				onSuccess: (value) => RevealMessage.Revealed({ value }),
				onFailure: (error) => RevealMessage.Failed({ reason: error.message }),
			})));
		},
		Revealed: ($, { value }) => $.evolve({ value }),
		Failed: ($, { reason }) => $.evolve({ error: reason }),
		Hide: ($) => $.set(hidden),
	},
	view: (h, model) => {
		const busy = h.isRunning(Api.RevealSite);
		if (model.value) {
			return h.div.class("space-y-1 rounded-lg bg-muted p-2").onMount(Conceal()).children(
				h.code.class("block font-mono text-sm wrap-anywhere select-all").children(model.value),
				h.div.class("flex items-center justify-between gap-1").children(
					h.span.class("text-xs text-muted-foreground").children("Visível por 20 segundos"),
					Button(h, { size: "xs", variant: "outline" }).on("click", RevealMessage.Hide()).children("Ocultar"),
				),
			);
		}
		const error = model.error && h.p.attr("role", "alert").class("text-xs text-destructive").children(model.error);
		if (!model.open) {
			return h.div.class("space-y-1").children(
				Button(h, { variant: "outline", size: "xs" }).disabled(busy)
					.on("click", h.props.automatic ? RevealMessage.Show() : RevealMessage.Open()).children("Ver senha"),
				error,
			);
		}
		return h.form.class("space-y-2").on("submit", RevealMessage.Show()).children(
			h.input.class(FIELD).attrs({ type: "password", "aria-label": "Chave pessoal", placeholder: "Chave pessoal", autocomplete: "off" })
				.onMount(FocusInput()).value(model.key).disabled(busy).on("input", ({ value }) => RevealMessage.Typed({ value })),
			error,
			h.div.class("flex justify-end gap-1").children(
				Button(h, { variant: "ghost", size: "xs" }).disabled(busy).on("click", RevealMessage.Hide()).children("Cancelar"),
				Button(h, { size: "xs" }).attr("type", "submit").disabled(busy || !model.key).children("Ver senha"),
			),
		);
	},
});

const Message = UiSchema.TaggedEnum({
	Typed: { value: Schema.String },
	Visit: { origin: Schema.String },
	Save: { origin: Schema.String },
	Remove: { origin: Schema.String },
	Confirm: {},
	Reset: {},
	Failed: { reason: Schema.String },
});
const finished = Command.match({
	onSuccess: () => Message.Reset(),
	onFailure: (error: { readonly message: string }) => Message.Failed({ reason: error.message }),
});

export const Sites = Html.component({
	name: "Sites",
	props: Schema.Struct({ botId: Bot.Id, id: Browser.ProfileId }),
	model: Schema.Struct({ draft: Schema.String, mode: Schema.Literals(["list", "save", "remove"]), origin: Schema.String, error: Schema.NullOr(Schema.String) }),
	message: Message,
	queries: { sites: { query: Api.ListSites, args: ({ props }) => props } },
}).make({
	init: () => ({ mode: "list", draft: "", origin: "", error: null }),
	update: {
		Typed: ($, { value }) => $.evolve({ draft: value, error: null }),
		Visit: ($, { origin }) => {
			if (!origin) {
				return $.evolve({ error: "Informe um endereço HTTPS, como exemplo.com." });
			}
			return $.evolve({ error: null }).run(Api.VisitSite.make({ ...$.props, origin }).pipe(finished));
		},
		Save: ($, { origin }) => $.evolve({ mode: "save", origin, error: null }),
		Remove: ($, { origin }) => $.evolve({ mode: "remove", origin, error: null }),
		Confirm: ($) => $.run(Api.RemoveSite.make({ ...$.props, origin: $.model.origin }).pipe(finished)),
		Reset: ($) => $.evolve({ mode: "list", draft: "", error: null, origin: "" }),
		Failed: ($, { reason }) => $.evolve({ error: reason }),
	},
	view: (h, model) => {
		const sites = AsyncResult.getOrElse(h.queries.sites, () => []);
		const busy = h.isRunning(Api.VisitSite) || h.isRunning(Api.RemoveSite);
		const saved = (origin: string) => sites.some((site) => site.origin === origin && site.saved);
		const origin = Browser.originOf(model.draft);
		const save = (address: string) => Button(h, { size: "xs", variant: "ghost" }).disabled(busy).on("click", Message.Save({ origin: address })).children(
			Icon(h, "lock-closed"), saved(address) ? "Atualizar" : "Salvar login",
		);
		const error = model.error && h.p.attr("role", "alert").class("text-xs text-destructive wrap-anywhere").children(model.error);
		if (model.mode === "save") {
			return h.div.class("px-3 pb-3").children(LoginForm(h, {
				props: { ...h.props, origin: model.origin, saved: saved(model.origin), entering: false, registration: null },
				onEmit: { Closed: () => Message.Reset() },
			}));
		}
		if (model.mode === "remove") {
			return h.div.class("space-y-2 px-3 pb-3").children(
				h.p.class("text-xs leading-relaxed wrap-anywhere").children(`Remover ${model.origin} deste perfil? Isso apaga o login salvo e os dados locais do site. Subdomínios podem compartilhar cookies.`),
				error,
				h.div.class("flex justify-end gap-1").children(
					Button(h, { size: "sm", variant: "ghost" }).disabled(busy).on("click", Message.Reset()).children("Manter"),
					Button(h, { size: "sm", variant: "destructive" }).disabled(busy).on("click", Message.Confirm()).children("Remover"),
				),
			);
		}
		return h.div.class("space-y-2 px-3 pb-3").children(
			h.form.class("space-y-1.5").on("submit", Message.Visit({ origin: origin ?? "" })).children(
				h.input.class(cx(FIELD, "h-8")).attrs({ type: "text", "aria-label": "Endereço do site", placeholder: "exemplo.com", spellcheck: "false" })
					.onMount(FocusInput()).value(model.draft).on("input", ({ value }) => Message.Typed({ value })),
				h.div.class("flex flex-wrap items-center gap-1").children(
					Button(h, { size: "sm" }).attr("type", "submit").disabled(busy || !model.draft.trim()).children(busy ? "Abrindo…" : "Abrir site"),
					origin?.startsWith("https://") && save(origin),
				),
				origin && h.p.class("text-xs text-muted-foreground wrap-anywhere").children(origin),
			),
			error,
			AsyncResult.isFailure(h.queries.sites) && h.p.class("text-xs text-destructive").children("Não consegui carregar os sites."),
			sites.length === 0 && h.p.class("text-xs leading-relaxed text-muted-foreground").children("Entre no site para usar a sessão neste perfil. A validade depende do site."),
			sites.map((entry) => h.div.key(entry.origin).class("space-y-1 border-t pt-2").children(
				h.button.attr("type", "button").class("flex w-full items-center gap-1.5 rounded text-left text-sm font-medium hover:underline focus-visible:ring-2")
					.disabled(busy).on("click", Message.Visit({ origin: entry.origin })).children(Icon(h, "globe", "size-4 shrink-0"), h.span.class("min-w-0 wrap-anywhere").children(entry.origin)),
				entry.saved && h.p.class("text-xs text-muted-foreground").children(entry.automatic ? "Login automático" : "Login com chave pessoal"),
				entry.saved && Password(h, { key: entry.origin, props: { ...h.props, origin: entry.origin, automatic: entry.automatic } }),
				h.div.class("flex flex-wrap gap-1").children(
					entry.origin.startsWith("https://") && save(entry.origin),
					Button(h, { size: "xs", variant: "ghost", class: "text-destructive" }).disabled(busy).on("click", Message.Remove({ origin: entry.origin })).children("Remover"),
				),
			)),
		);
	},
});
