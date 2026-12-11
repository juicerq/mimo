import * as Bot from "@mimo/contracts/bot";
import * as Browser from "@mimo/contracts/browser";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Api from "./api.ts";
import { Button, FIELD, FocusInput, Icon, cx } from "./ui.ts";

const Fields = Schema.Literals(["username", "password", "key", "confirm", "passphrase"]);
const FormMessage = UiSchema.TaggedEnum({
	Typed: { field: Fields, value: Schema.String },
	Switched: {},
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
const blank = { username: "", password: "", key: "", confirm: "", passphrase: "", archive: null, name: "", error: null };

const labels = { save: "Salvar login", login: "Salvar e entrar", signup: "Salvar e criar conta" };

export const LoginForm = Html.component({
	name: "SiteLogin",
	props: Schema.Struct({ ...SiteProps, saved: Schema.Boolean, entering: Schema.Boolean }),
	model: Schema.Struct({
		automatic: Schema.Boolean, intent: Browser.Intent, proton: Schema.Boolean, username: Schema.String, password: Schema.String, key: Schema.String, confirm: Schema.String,
		passphrase: Schema.String, archive: Schema.NullOr(Schema.Uint8Array), name: Schema.String, error: Schema.NullOr(Schema.String),
	}),
	message: FormMessage,
	events: FormEvents,
}).make({
	init: ({ props }) => ({ ...blank, automatic: true, intent: props.entering ? "login" as const : "save" as const, proton: false }),
	update: {
		Typed: ($, { field, value }) => $.evolve({ [field]: value, error: null }),
		Switched: ($) => $.evolve({ ...blank, proton: !$.model.proton }),
		Toggle: ($) => $.evolve({ automatic: !$.model.automatic, key: "", confirm: "", error: null }),
		Intent: ($, { intent }) => $.evolve({ intent, error: null }),
		Picked: ($, { files }) => {
			const [file] = files;
			if (!file) {
				return $.model;
			}
			if (file.size > 16 * 1024 * 1024) {
				return $.evolve({ error: "O ZIP pode ter até 16 MB.", archive: null, name: "" });
			}
			return $.evolve({ archive: null, name: "", error: null }).run(ReadZip.make({ file }));
		},
		Loaded: ($, { archive, name }) => $.evolve({ archive, name }),
		Submit: ($) => {
			const { key, confirm, proton, password, passphrase, archive, automatic, intent } = $.model;
			const username = $.model.username.trim();
			if (!automatic && (key.trim().length < 12 || key !== confirm)) {
				return $.evolve({ error: "Use uma chave de pelo menos 12 caracteres e repita a mesma chave." });
			}
			if (proton && (!archive || !passphrase) || !proton && (!username || !password)) {
				return $.evolve({ error: "Preencha os dados do login." });
			}
			const credential: Browser.Credential = proton && archive ? { kind: "proton", archive, passphrase, username } : { kind: "manual", username, password };
			const { botId, id, origin } = $.props;
			return $.evolve({ error: null }).run(Api.SaveSite.make({ botId, id, origin, key: automatic ? null : key, credential, intent }).pipe(Command.match({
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
		const submit = h.props.saved ? "Substituir login" : labels[model.intent];
		const input = (field: typeof Fields.Type, label: string) => h.label.class("block space-y-1").children(
			h.span.class("text-xs font-medium").children(label),
			h.input.class(FIELD).attrs({ type: field === "username" ? "text" : "password", "aria-label": label, autocomplete: "off", spellcheck: "false" })
				.value(model[field]).disabled(busy).on("input", ({ value }) => FormMessage.Typed({ field, value })),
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
			Button(h, { size: "xs", variant: "outline" }).disabled(busy).on("click", FormMessage.Switched()).children(model.proton ? "Digitar login" : "Importar do Proton Pass"),
			model.proton && h.div.class("space-y-2").children(
				h.p.class("text-xs leading-relaxed text-muted-foreground").children("Escolha o ZIP criptografado. Só o login deste endereço será salvo."),
				h.label.class("relative flex h-8 items-center justify-center rounded-lg border px-2 text-xs font-medium focus-within:ring-2 hover:bg-muted").children(
					h.span.class("truncate").children(model.name || "Escolher ZIP"),
					h.input.attrs({ type: "file", accept: ".zip", "aria-label": "Escolher ZIP" }).class("absolute inset-0 w-full cursor-pointer opacity-0")
						.disabled(busy).value("").on("change", ({ files }) => FormMessage.Picked({ files })),
				),
				input("passphrase", "Senha da exportação"),
			),
			input("username", model.proton ? "Usuário ou e-mail (opcional)" : "Usuário ou e-mail"),
			!model.proton && input("password", "Senha do site"),
			h.button.attrs({ type: "button", role: "switch", "aria-checked": model.automatic ? "true" : "false" }).disabled(busy)
				.class("flex w-full items-center justify-between gap-3 border-t pt-3 text-left text-sm font-medium")
				.on("click", FormMessage.Toggle()).children(
					"Permitir login automático",
					h.span.class(cx("flex h-5 w-9 shrink-0 rounded-full p-0.5", model.automatic ? "justify-end bg-primary" : "bg-muted-foreground")).children(
						h.span.class("size-4 rounded-full bg-background"),
					),
				),
			h.p.class("text-xs leading-relaxed text-muted-foreground").children(model.automatic
				? "Este bot poderá entrar neste site com este perfil sem pedir sua chave. O cofre do sistema protege a senha."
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
				props: { ...h.props, origin: model.origin, saved: saved(model.origin), entering: false },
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
				h.div.class("flex flex-wrap gap-1").children(
					entry.origin.startsWith("https://") && save(entry.origin),
					Button(h, { size: "xs", variant: "ghost", class: "text-destructive" }).disabled(busy).on("click", Message.Remove({ origin: entry.origin })).children("Remover"),
				),
			)),
		);
	},
});
