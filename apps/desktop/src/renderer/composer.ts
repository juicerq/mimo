import * as Bot from "@mimo/contracts/bot";
import * as Conversation from "@mimo/contracts/conversation";
import { ArrowUp, Square, X } from "lucide";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import * as HtmlFiles from "effect/ui/html/HtmlFiles";
import * as Api from "./api.ts";
import { Icon } from "./ui.ts";

const FORM = "column pt-2 pb-5 short:pb-2.5";
const PICTURES = "mb-2 flex flex-wrap gap-2";
const PICTURE = "size-16 rounded-xl border border-border object-cover";
const REMOVE = "-right-1.5 -top-1.5 absolute grid size-5 place-items-center rounded-full bg-secondary text-secondary-foreground shadow-sm hover:bg-secondary/80";
const GROUP = "group/input-group relative flex h-8 w-full min-w-0 border border-input transition-colors outline-none in-data-[slot=combobox-content]:focus-within:border-inherit in-data-[slot=combobox-content]:focus-within:ring-0 has-disabled:bg-input/50 has-disabled:opacity-50 has-[[data-slot=input-group-control]:focus-visible]:border-ring has-[[data-slot=input-group-control]:focus-visible]:ring-ring/50 has-[[data-slot][aria-invalid=true]]:border-destructive has-[[data-slot][aria-invalid=true]]:ring-3 has-[[data-slot][aria-invalid=true]]:ring-destructive/20 has-[>[data-align=block-end]]:h-auto has-[>[data-align=block-end]]:flex-col has-[>[data-align=block-start]]:h-auto has-[>[data-align=block-start]]:flex-col has-[>textarea]:h-auto dark:has-disabled:bg-input/80 dark:has-[[data-slot][aria-invalid=true]]:ring-destructive/40 has-[>[data-align=block-end]]:[&>input]:pt-3 has-[>[data-align=block-start]]:[&>input]:pb-3 has-[>[data-align=inline-end]]:[&>input]:pr-1.5 has-[>[data-align=inline-start]]:[&>input]:pl-1.5 items-end rounded-3xl bg-card shadow-md has-[[data-slot=input-group-control]:focus-visible]:ring-0 dark:bg-card";
const TEXTAREA = "flex field-sizing-content w-full border-input px-2.5 transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 md:text-sm dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 flex-1 resize-none rounded-none border-0 bg-transparent shadow-none ring-0 focus-visible:ring-0 disabled:bg-transparent aria-invalid:ring-0 dark:bg-transparent dark:disabled:bg-transparent max-h-44 min-h-0 py-3 pl-4 text-sm";
const ADDON = "flex h-auto cursor-text items-center justify-center gap-2 py-1.5 text-sm font-medium text-muted-foreground select-none group-data-[disabled=true]/input-group:opacity-50 [&>kbd]:rounded-[calc(var(--radius)-5px)] [&>svg:not([class*='size-'])]:size-4 order-last has-[>kbd]:mr-[-0.15rem] pr-1.5 has-[>button]:mr-0";
const ACTION = "group/button shrink-0 justify-center border border-transparent bg-clip-padding font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 bg-primary text-primary-foreground hover:bg-primary/80 in-data-[slot=button-group]:rounded-lg flex items-center gap-2 text-sm shadow-none size-8 p-0 has-[>svg]:p-0 rounded-full";
const SEND = `${ACTION} aria-disabled:pointer-events-none aria-disabled:opacity-50`;

const Picture = Schema.Struct({ id: Schema.String, ...Conversation.Pasted.fields });
type Picture = typeof Picture.Type;

const Submission = Schema.Struct({ text: Schema.String, images: Schema.Array(Conversation.Pasted) });
type Submission = typeof Submission.Type;

const Attempt = Schema.Struct({ id: Schema.String, ...Submission.fields });
type Attempt = typeof Attempt.Type;

const Saved = Schema.Struct({
	draft: Schema.String,
	pictures: Schema.Array(Picture),
	attempt: Schema.NullOr(Attempt),
});
type Saved = typeof Saved.Type;

const Change = Schema.Union([
	Schema.Struct({ kind: Schema.Literal("draft"), draft: Schema.String }),
	Schema.Struct({ kind: Schema.Literal("pictures"), pictures: Schema.Array(Picture) }),
	Schema.Struct({ kind: Schema.Literal("attempt"), attempt: Schema.NullOr(Attempt) }),
]);
type Change = typeof Change.Type;

const Files = Schema.Array(Schema.instanceOf(File));

const BLANK: Saved = { draft: "", pictures: [], attempt: null };

class Unreadable extends Schema.TaggedError<Unreadable>()("Composer.Unreadable", {
	source: Schema.String,
}) {
	override get message(): string {
		return `Não deu para ler ${this.source || "a imagem"}.`;
	}
}

const ComposerEvents = UiSchema.TaggedEnum({ Failed: { message: Schema.String } });

const ComposerMessage = UiSchema.TaggedEnum({
	CompletedRestore: { saved: Saved },
	UpdatedDraft: { text: Schema.String },
	RequestedSend: {},
	CompletedNewId: { id: Schema.String },
	SucceededSend: { id: Schema.String },
	FailedSend: { message: Schema.String },
	PastedImages: { files: Files },
	DroppedImages: { files: Files },
	SucceededReadPictures: { pictures: Schema.Array(Picture) },
	FailedReadPictures: { message: Schema.String },
	ClickedRemovePicture: { id: Schema.String },
	ClickedStop: {},
	SucceededCancel: {},
	FailedCancel: { message: Schema.String },
});

const Memory = Context.Reference<Ref.Ref<HashMap.HashMap<string, Saved>>>("Composer.Memory", {
	defaultValue: () => Ref.makeUnsafe(HashMap.empty<string, Saved>()),
});

const merge = (saved: Saved, change: Change): Saved => {
	switch (change.kind) {
		case "draft":
			return { ...saved, draft: change.draft };
		case "pictures":
			return { ...saved, pictures: change.pictures };
		case "attempt":
			return { ...saved, attempt: change.attempt };
	}
};

const Restore = Command.make("Composer.Restore", { args: { botId: Bot.Id } }, ({ botId }) =>
	Effect.gen(function* () {
		const all = yield* Ref.get(yield* Memory);
		return ComposerMessage.CompletedRestore({ saved: Option.getOrElse(HashMap.get(all, botId), () => BLANK) });
	}),
);

const Remember = Command.make("Composer.Remember", { args: { botId: Bot.Id, change: Change } }, ({ botId, change }) =>
	Effect.gen(function* () {
		const memory = yield* Memory;
		yield* Ref.update(memory, (all) => HashMap.set(all, botId, merge(Option.getOrElse(HashMap.get(all, botId), () => BLANK), change)));
		return Component.noop;
	}),
);

class NewId extends Command.Service<NewId>()("Composer.NewId", { args: {}, success: ComposerMessage }) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const random = yield* SecureRandom.SecureRandom;
			return () => random.uuidV4().pipe(Effect.map((id) => ComposerMessage.CompletedNewId({ id })));
		}),
	);
}

class ReadPictures extends Command.Service<ReadPictures>()("Composer.ReadPictures", { args: { files: Files }, success: ComposerMessage }) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const random = yield* SecureRandom.SecureRandom;
			const read = Effect.fnUntraced(
				function* (file: File) {
					const url = yield* HtmlFiles.readAsDataUrl(file);
					const pasted = yield* Schema.decodeEffect(Conversation.Pasted)({
						mimeType: file.type,
						data: url.slice(url.indexOf(",") + 1),
					});
					return { id: yield* random.uuidV4(), ...pasted };
				},
				(self, file) => Effect.mapError(self, () => new Unreadable({ source: file.name })),
			);
			return ({ files }) =>
				Effect.forEach(files, read, { concurrency: "unbounded" }).pipe(
					Effect.match({
						onSuccess: (pictures) => ComposerMessage.SucceededReadPictures({ pictures }),
						onFailure: (error) => ComposerMessage.FailedReadPictures({ message: error.message }),
					}),
				);
		}),
	);
}

const Input = Html.ref("Input", "textarea");

const imagesOf = (files: readonly File[]): readonly File[] => files.filter((file) => file.type.startsWith("image/"));

const sameImages = (left: readonly Conversation.Pasted[], right: readonly Conversation.Pasted[]): boolean =>
	left.length === right.length && left.every((image, index) => image.mimeType === right[index]?.mimeType && image.data === right[index]?.data);

const attemptFor = (previous: Attempt | null, submission: Submission, id: string): Attempt => {
	if (previous !== null && previous.text === submission.text && sameImages(previous.images, submission.images)) {
		return previous;
	}
	return { id, ...submission };
};

const pressedKey = ({ key, shift, composing }: Html.KeyPayload) => {
	if (key !== "Enter" || shift || composing) {
		return;
	}
	return ComposerMessage.RequestedSend();
};

const pasted = ({ files }: Html.PastePayload) => {
	const images = imagesOf(files);
	if (images.length === 0) {
		return;
	}
	return ComposerMessage.PastedImages({ files: images });
};

const dropped = ({ files }: Html.DropPayload) => {
	const images = imagesOf(files);
	if (images.length === 0) {
		return;
	}
	return ComposerMessage.DroppedImages({ files: images });
};

const remember = (botId: Bot.Id, change: Change) => Remember.make({ botId, change });

const refocus = HtmlCommand.focus(Input, () => Component.noop);

export const Composer = Html.component({
	name: "Composer",
	props: Schema.Struct({ botId: Bot.Id, name: Schema.String, working: Schema.Boolean }),
	model: Schema.Struct({
		draft: Schema.String,
		pictures: Schema.Array(Picture),
		attempt: Schema.NullOr(Attempt),
		sending: Schema.NullOr(Submission),
	}),
	message: ComposerMessage,
	events: ComposerEvents,
}).make({
	init: ($) => $.set({ ...BLANK, sending: null }).run(Restore.make({ botId: $.props.botId })),
	update: {
		CompletedRestore: ($, { saved }) => {
			const draft = $.model.draft === "" ? saved.draft : $.model.draft;
			return $.set({
				draft,
				pictures: $.model.pictures.length === 0 ? saved.pictures : $.model.pictures,
				attempt: $.model.attempt ?? saved.attempt,
				sending: $.model.sending,
			}).run(refocus, HtmlCommand.select(Input, () => Component.noop, { start: draft.length }));
		},
		UpdatedDraft: ($, { text }) =>
			$.evolve({ draft: text }).run(remember($.props.botId, { kind: "draft", draft: text })),
		RequestedSend: ($) => {
			const text = $.model.draft.trim();
			if ($.model.sending !== null || (text === "" && $.model.pictures.length === 0)) {
				return $.model;
			}
			const images = $.model.pictures.map(({ mimeType, data }) => ({ mimeType, data }));
			return $.evolve({ draft: "", pictures: [], sending: { text, images } }).run(
				NewId.make(),
				remember($.props.botId, { kind: "draft", draft: "" }),
				remember($.props.botId, { kind: "pictures", pictures: [] }),
				refocus,
			);
		},
		CompletedNewId: ($, { id }) => {
			if ($.model.sending === null) {
				return $.model;
			}
			const attempt = attemptFor($.model.attempt, $.model.sending, id);
			return $.evolve({ attempt }).run(
				remember($.props.botId, { kind: "attempt", attempt }),
				Api.Send.make({ botId: $.props.botId, id: attempt.id, text: attempt.text, images: attempt.images }).pipe(
					Command.match({
						onSuccess: () => ComposerMessage.SucceededSend({ id: attempt.id }),
						onFailure: (error) => ComposerMessage.FailedSend({ message: error.message }),
					}),
				),
			);
		},
		SucceededSend: ($, { id }) => {
			if ($.model.attempt?.id !== id) {
				return $.evolve({ sending: null });
			}
			return $.evolve({ attempt: null, sending: null }).run(remember($.props.botId, { kind: "attempt", attempt: null }));
		},
		FailedSend: ($, { message }) => {
			const submission = $.model.sending;
			if (submission === null) {
				return $.emit(ComposerEvents.Failed({ message }));
			}
			const draft = $.model.draft === "" ? submission.text : $.model.draft;
			const pictures = $.model.pictures.length > 0 ? $.model.pictures : submission.images.map((image, index) => ({ id: `retry-${index}`, ...image }));
			return $.set({ ...$.model, draft, pictures, sending: null })
				.run(remember($.props.botId, { kind: "draft", draft }), remember($.props.botId, { kind: "pictures", pictures }))
				.emit(ComposerEvents.Failed({ message }));
		},
		PastedImages: ($, { files }) => $.run(ReadPictures.make({ files })),
		DroppedImages: ($, { files }) => $.run(ReadPictures.make({ files })),
		SucceededReadPictures: ($, { pictures }) => {
			const all = [...$.model.pictures, ...pictures];
			return $.evolve({ pictures: all }).run(remember($.props.botId, { kind: "pictures", pictures: all }));
		},
		FailedReadPictures: ($, { message }) => $.emit(ComposerEvents.Failed({ message })),
		ClickedRemovePicture: ($, { id }) => {
			const kept = $.model.pictures.filter((picture) => picture.id !== id);
			return $.evolve({ pictures: kept }).run(remember($.props.botId, { kind: "pictures", pictures: kept }));
		},
		ClickedStop: ($) =>
			$.run(
				Api.Cancel.make({ botId: $.props.botId }).pipe(
					Command.match({
						onSuccess: () => ComposerMessage.SucceededCancel(),
						onFailure: (error) => ComposerMessage.FailedCancel({ message: error.message }),
					}),
				),
			),
		SucceededCancel: ($) => $.model,
		FailedCancel: ($, { message }) => $.emit(ComposerEvents.Failed({ message })),
	},
	view: (h, model) => {
		const empty = model.draft.trim() === "" && model.pictures.length === 0;
		const stopping = h.props.working && empty;
		return h.form
			.class(FORM)
			.on("submit", ComposerMessage.RequestedSend())
			.dropTarget({ accepts: ["Files"], dropEffect: "copy" })
			.on("drop", dropped)
			.children(
				model.pictures.length > 0 &&
					h.ul.class(PICTURES).children(
						model.pictures.map((picture) =>
							h.li.key(picture.id).class("relative").children(
								h.img.attrs({ src: `data:${picture.mimeType};base64,${picture.data}`, alt: "Imagem colada" }).class(PICTURE),
								h.button
									.attrs({ type: "button", "aria-label": "Tirar a imagem" })
									.class(REMOVE)
									.on("click", ComposerMessage.ClickedRemovePicture({ id: picture.id }))
									.children(Icon(h, X, "size-3")),
							),
						),
					),
				h.div.attrs({ role: "group", "data-slot": "input-group" }).class(GROUP).children(
					h.textarea
						.ref(Input)
						.attrs({
							rows: "1",
							"aria-label": "Mensagem",
							placeholder: `Mensagem para ${h.props.name}`,
							"data-slot": "input-group-control",
						})
						.class(TEXTAREA)
						.value(model.draft)
						.on("input", ({ value }) => ComposerMessage.UpdatedDraft({ text: value }))
						.on("keydown", pressedKey, { preventDefault: true })
						.on("paste", pasted, { preventDefault: true }),
					h.div.attrs({ role: "group", "data-slot": "input-group-addon", "data-align": "inline-end" }).class(ADDON).children(
						stopping
							? h.button
									.attrs({ type: "button", "aria-label": "Parar", "data-slot": "button", "data-size": "icon-sm" })
									.class(ACTION)
									.on("click", ComposerMessage.ClickedStop())
									.children(Icon(h, Square, "size-3 fill-current"))
							: h.button
									.attrs({
										type: "submit",
										"aria-label": "Enviar",
										"aria-disabled": `${empty || model.sending !== null}`,
										"data-slot": "button",
										"data-size": "icon-sm",
									})
									.class(SEND)
									.children(Icon(h, ArrowUp)),
					),
				),
			);
	},
}).pipe(Component.provide(Layer.mergeAll(NewId.layer, ReadPictures.layer).pipe(Layer.provide(SecureRandom.layerWebCrypto))));
