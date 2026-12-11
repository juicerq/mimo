import * as Bot from "@mimo/contracts/bot";
import * as Conversation from "@mimo/contracts/conversation";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import * as HtmlFiles from "effect/ui/html/HtmlFiles";
import * as Api from "./api.ts";
import { Avatar } from "./avatar.ts";
import { afterPaint } from "./paint.ts";
import { Button, Icon } from "./ui.ts";

export const FocusComposer = Command.make("FocusComposer", {}, () =>
	Effect.sync(() => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Mensagem"]')?.focus()).pipe(
		Effect.as(Component.noop),
	),
);

const FORM = "column pt-2 pb-5 short:pb-2.5";
const TILES = "flex flex-wrap gap-2 px-3 pt-3";
const TILE = "cursor-zoom-in relative grid size-16 place-items-center overflow-hidden rounded-xl border border-border bg-muted text-muted-foreground";
const REMOVE = "-right-1.5 -top-1.5 absolute z-10 grid size-5 place-items-center rounded-full bg-secondary text-secondary-foreground shadow-sm hover:bg-secondary/80";
const GROUP = "group/input-group relative flex w-full min-w-0 flex-col rounded-3xl bg-muted transition-shadow outline-none has-[[data-slot=input-group-control]:focus-visible]:ring-2 has-[[data-slot=input-group-control]:focus-visible]:ring-ring/40";
const ROW = "flex w-full items-end";
const TEXTAREA = "flex field-sizing-content w-full flex-1 resize-none rounded-none border-0 bg-transparent px-2.5 py-3 text-sm shadow-none ring-0 transition-colors outline-none placeholder:text-muted-foreground focus-visible:ring-0 disabled:cursor-not-allowed disabled:opacity-50 max-h-44 min-h-0";
const ADDON = "flex h-auto cursor-text items-center justify-center gap-2 py-1.5 text-sm font-medium text-muted-foreground select-none [&>svg:not([class*='size-'])]:size-4";
const ACTION = "group/button shrink-0 justify-center border border-transparent bg-clip-padding font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-5 bg-primary text-primary-foreground hover:bg-primary/80 flex items-center gap-2 text-sm shadow-none size-8 p-0 rounded-full";
const ATTACH = "grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg:not([class*='size-'])]:size-5";
const SEND = `${ACTION} aria-disabled:pointer-events-none aria-disabled:opacity-50`;

const Picture = Schema.Struct({ id: Schema.String, ...Conversation.Pasted.fields, poster: Schema.NullOr(Schema.String) });
type Picture = typeof Picture.Type;

const Submission = Schema.Struct({ text: Schema.String, images: Schema.Array(Conversation.Pasted) });
type Submission = typeof Submission.Type;

export const Attempt = Schema.Struct({ id: Schema.String, ...Submission.fields });
export type Attempt = typeof Attempt.Type;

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

const MAX_BYTES = 64 * 1024 * 1024;
const POSTER_EDGE = 128;
const POSTER_TIMEOUT = Duration.seconds(4);
const ATTACHABLE = ["image/*", "video/mp4", "video/webm", "video/quicktime"];
const VIDEOS: ReadonlySet<string> = new Set(["video/mp4", "video/webm", "video/quicktime"]);

class TooBig extends Schema.TaggedError<TooBig>()("Composer.TooBig", {
	source: Schema.String,
}) {
	override get message(): string {
		return `${this.source || "O arquivo"} passa de 64 MB.`;
	}
}

class Unreadable extends Schema.TaggedError<Unreadable>()("Composer.Unreadable", {
	source: Schema.String,
}) {
	override get message(): string {
		return `Não deu para ler ${this.source || "a imagem"}.`;
	}
}

const ComposerEvents = UiSchema.TaggedEnum({ Failed: { message: Schema.String }, First: { attempt: Attempt } });

const ComposerMessage = UiSchema.TaggedEnum({
	CompletedRestore: { saved: Saved },
	Highlighted: { index: Schema.NullOr(Schema.Int) },
	Mentioned: { name: Schema.String },
	UpdatedDraft: { text: Schema.String },
	RequestedSend: {},
	CompletedNewId: { id: Schema.String },
	SucceededSend: { id: Schema.String },
	FailedSend: { message: Schema.String },
	PastedMedia: { files: Files },
	DroppedMedia: { files: Files },
	ClickedAttach: {},
	PickedMedia: { files: Files },
	SucceededReadPictures: { pictures: Schema.Array(Picture) },
	FailedReadPictures: { message: Schema.String },
	OpenedPreview: { id: Schema.String },
	ClosedPreview: {},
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

const Remember = Command.make("Composer.Remember", { args: { botId: Schema.NullOr(Bot.Id), change: Change } }, ({ botId, change }) =>
	Effect.gen(function* () {
		if (botId === null) {
			return Component.noop;
		}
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

const posterOf = (file: File) =>
	Effect.callback<string | null>((resume) => {
		const url = URL.createObjectURL(file);
		const video = document.createElement("video");
		const finish = (poster: string | null) => {
			URL.revokeObjectURL(url);
			resume(Effect.succeed(poster));
		};
		video.muted = true;
		video.preload = "auto";
		video.onerror = () => finish(null);
		video.onloadeddata = () => {
			video.currentTime = Number.isFinite(video.duration) ? Math.min(0.1, video.duration / 2) : 0;
		};
		video.onseeked = () => {
			const edge = Math.max(video.videoWidth, video.videoHeight);
			if (edge === 0) {
				finish(null);
				return;
			}
			const scale = Math.min(1, POSTER_EDGE / edge);
			const canvas = document.createElement("canvas");
			canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
			canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
			canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
			finish(canvas.toDataURL("image/jpeg", 0.7));
		};
		video.src = url;
		return Effect.sync(() => {
			video.removeAttribute("src");
			video.load();
			URL.revokeObjectURL(url);
		});
	}).pipe(
		Effect.timeoutOrElse({ duration: POSTER_TIMEOUT, orElse: () => Effect.succeed(null) }),
	);

class ReadPictures extends Command.Service<ReadPictures>()("Composer.ReadPictures", { args: { files: Files }, success: ComposerMessage }) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const random = yield* SecureRandom.SecureRandom;
			const read = Effect.fnUntraced(
				function* (file: File) {
					if (file.size > MAX_BYTES) {
						return yield* new TooBig({ source: file.name });
					}
					const url = yield* HtmlFiles.readAsDataUrl(file);
					const pasted = yield* Schema.decodeEffect(Conversation.Pasted)({
						mimeType: file.type,
						data: url.slice(url.indexOf(",") + 1),
					});
					const poster = VIDEOS.has(file.type) ? yield* posterOf(file) : null;
					return { id: yield* random.uuidV4(), ...pasted, poster };
				},
				(self, file) => Effect.mapError(self, (error) => error._tag === "Composer.TooBig" ? error : new Unreadable({ source: file.name })),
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

const mediaOf = (files: readonly File[]): readonly File[] => files.filter((file) => file.type.startsWith("image/") || VIDEOS.has(file.type));

const sameImages = (left: readonly Conversation.Pasted[], right: readonly Conversation.Pasted[]): boolean =>
	left.length === right.length && left.every((image, index) => image.mimeType === right[index]?.mimeType && image.data === right[index]?.data);

const attemptFor = (previous: Attempt | null, submission: Submission, id: string): Attempt => {
	if (previous !== null && previous.text === submission.text && sameImages(previous.images, submission.images)) {
		return previous;
	}
	return { id, ...submission };
};

function matches(bots: readonly Bot.Listed[], botId: Bot.Id | null, draft: string, attached: boolean) {
	if (botId === null || attached || !draft.startsWith("@")) {
		return [];
	}
	const query = draft.slice(1).toLowerCase();
	return bots.filter((bot) => bot.id !== botId && bot.name.toLowerCase().startsWith(query)).slice(0, 5);
}

const pressedKey = (suggestions: readonly Bot.Listed[], index: number) => ({ key, shift, composing }: Html.KeyPayload) => {
	if (shift || composing) {
		return;
	}
	const active = suggestions[index];
	if (active) {
		if (key === "Escape") {
			return ComposerMessage.Highlighted({ index: null });
		}
		if (key === "ArrowDown" || key === "ArrowUp") {
			const step = key === "ArrowDown" ? 1 : -1;
			return ComposerMessage.Highlighted({ index: (index + step + suggestions.length) % suggestions.length });
		}
		if (key === "Tab" || key === "Enter") {
			return ComposerMessage.Mentioned({ name: active.name });
		}
	}
	if (key === "Enter") {
		return ComposerMessage.RequestedSend();
	}
};

const pasted = ({ files }: Html.PastePayload) => {
	const media = mediaOf(files);
	if (media.length === 0) {
		return;
	}
	return ComposerMessage.PastedMedia({ files: media });
};

const dropped = ({ files }: Html.DropPayload) => {
	const media = mediaOf(files);
	if (media.length === 0) {
		return;
	}
	return ComposerMessage.DroppedMedia({ files: media });
};

const pick = HtmlFiles.pick(({ files }) => ComposerMessage.PickedMedia({ files: mediaOf(files) }), { accept: ATTACHABLE, multiple: true });

const tileOf = <M>(h: Html.H<M>, picture: Picture) => {
	if (!VIDEOS.has(picture.mimeType)) {
		return h.img.attrs({ src: `data:${picture.mimeType};base64,${picture.data}`, alt: "Imagem colada" }).class("size-full object-cover");
	}
	return h.div.class("relative grid size-full place-items-center bg-black text-white").attr("aria-label", "Vídeo anexado").children(
		picture.poster === null
			? Icon(h, "play", "size-6")
			: h.img.attrs({ src: picture.poster, alt: "" }).class("absolute inset-0 size-full object-cover"),
		picture.poster !== null && Icon(h, "play", "relative size-5 drop-shadow-md"),
	);
};

const PreviewVideo = Mount.make("PreviewVideo", { args: { data: Schema.String, mimeType: Schema.String } }, (video: HTMLVideoElement, { data, mimeType }) =>
	Effect.gen(function* () {
		const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
		const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
		yield* Effect.addFinalizer(() => Effect.sync(() => URL.revokeObjectURL(url)));
		video.src = url;
		return yield* Effect.never;
	}),
);

const previewOf = (h: Html.H<typeof ComposerMessage.Type>, picture: Picture | undefined) => {
	if (!picture) {
		return null;
	}
	const close = ComposerMessage.ClosedPreview();
	const frame = "max-h-[85vh] max-w-[92vw] rounded-xl object-contain";
	const { data, mimeType } = picture;
	return h.dialog.key(picture.id).modal(true).attr("aria-label", "Prévia do anexo").class("m-auto overflow-visible bg-transparent backdrop:bg-black/75")
		.on("cancel", close)
		.children(
			h.button.attrs({ type: "button", "aria-label": "Fechar prévia" }).class("fixed inset-0 flex cursor-zoom-out justify-end p-5 text-white").on("click", close).children(Icon(h, "close", "size-6")),
			VIDEOS.has(mimeType)
				? h.video.attrs({ controls: "", "aria-label": "Vídeo anexado" }).class(frame, "relative bg-black").onMount(PreviewVideo({ data, mimeType }))
				: h.img.attrs({ src: `data:${mimeType};base64,${data}`, alt: "Imagem anexada" }).class(frame, "pointer-events-none relative"),
		);
};

const remember = (botId: Bot.Id | null, change: Change) => Remember.make({ botId, change });

const FocusPadding = Mount.make("FocusPadding", {}, (input: HTMLTextAreaElement) =>
	Effect.gen(function* () {
		const signal = yield* Effect.abortSignal;
		input.addEventListener("mousedown", (event) => {
			if (event.button !== 0 || event.shiftKey || input.scrollHeight > input.clientHeight) {
				return;
			}
			const style = getComputedStyle(input);
			const top = Number.parseFloat(style.paddingTop);
			const bottom = input.clientHeight - Number.parseFloat(style.paddingBottom);
			if (event.offsetY >= top && event.offsetY < bottom) {
				return;
			}
			event.preventDefault();
			input.focus();
			input.setSelectionRange(input.value.length, input.value.length);
		}, { signal });
		return yield* Effect.never;
	}),
);

const refocus = HtmlCommand.focus(Input, () => Component.noop);

const FocusAfterPaint = Command.make("Composer.FocusAfterPaint", { args: { start: Schema.Number } }, ({ start }) =>
	afterPaint.pipe(
		Effect.andThen(Effect.sync(() => {
			const input = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Mensagem"]');
			input?.focus({ preventScroll: true });
			input?.setSelectionRange(start, start);
		})),
		Effect.as(Component.noop),
	),
);

export const Composer = Html.component({
	name: "Composer",
	props: Schema.Struct({ botId: Schema.NullOr(Bot.Id), name: Schema.String, working: Schema.Boolean }),
	model: Schema.Struct({
		preview: Schema.NullOr(Schema.String),
		highlight: Schema.NullOr(Schema.Int),
		draft: Schema.String,
		pictures: Schema.Array(Picture),
		attempt: Schema.NullOr(Attempt),
		sending: Schema.NullOr(Submission),
	}),
	message: ComposerMessage,
	events: ComposerEvents,
	queries: { bots: { query: Api.Bots, args: () => ({}) } },
}).make({
	init: ($) => {
		const initial = $.set({ ...BLANK, preview: null, sending: null, highlight: 0 });
		if ($.props.botId === null) {
			return initial.run(refocus);
		}
		return initial.run(Restore.make({ botId: $.props.botId }));
	},
	update: {
		CompletedRestore: ($, { saved }) => {
			const draft = $.model.draft === "" ? saved.draft : $.model.draft;
			return $.set({
				highlight: 0,
				preview: $.model.preview,
				draft,
				pictures: $.model.pictures.length === 0 ? saved.pictures : $.model.pictures,
				attempt: $.model.attempt ?? saved.attempt,
				sending: $.model.sending,
			}).run(FocusAfterPaint.make({ start: draft.length }));
		},
		Highlighted: ($, { index }) => $.evolve({ highlight: index }),
		Mentioned: ($, { name }) => {
			const draft = Bot.mention(name);
			return $.evolve({ draft, highlight: null }).run(remember($.props.botId, { kind: "draft", draft }), refocus, HtmlCommand.select(Input, () => Component.noop, { start: draft.length }));
		},
		UpdatedDraft: ($, { text }) =>
			$.evolve({ draft: text, highlight: 0 }).run(remember($.props.botId, { kind: "draft", draft: text })),
		RequestedSend: ($) => {
			const text = $.model.draft.trim();
			if ($.model.sending !== null || ($.props.botId === null && $.props.working) || (text === "" && $.model.pictures.length === 0)) {
				return $.model;
			}
			const images = $.model.pictures.map(({ mimeType, data }) => ({ mimeType, data }));
			if ($.props.botId === null) {
				return $.evolve({ sending: { text, images } }).run(NewId.make());
			}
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
			if ($.props.botId === null) {
				return $.evolve({ attempt, sending: null }).emit(ComposerEvents.First({ attempt }));
			}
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
			const pictures = $.model.pictures.length > 0 ? $.model.pictures : submission.images.map((image, index) => ({ id: `retry-${index}`, ...image, poster: null }));
			return $.set({ ...$.model, draft, pictures, sending: null })
				.run(remember($.props.botId, { kind: "draft", draft }), remember($.props.botId, { kind: "pictures", pictures }))
				.emit(ComposerEvents.Failed({ message }));
		},
		PastedMedia: ($, { files }) => $.run(ReadPictures.make({ files })),
		DroppedMedia: ($, { files }) => $.run(ReadPictures.make({ files })),
		ClickedAttach: ($) => $.run(pick),
		PickedMedia: ($, { files }) => {
			if (files.length === 0) {
				return $.model;
			}
			return $.run(ReadPictures.make({ files }));
		},
		SucceededReadPictures: ($, { pictures }) => {
			const all = [...$.model.pictures, ...pictures];
			return $.evolve({ pictures: all }).run(remember($.props.botId, { kind: "pictures", pictures: all }));
		},
		FailedReadPictures: ($, { message }) => $.emit(ComposerEvents.Failed({ message })),
		OpenedPreview: ($, { id }) => $.evolve({ preview: id }),
		ClosedPreview: ($) => $.evolve({ preview: null }),
		ClickedRemovePicture: ($, { id }) => {
			const kept = $.model.pictures.filter((picture) => picture.id !== id);
			return $.evolve({ pictures: kept }).run(remember($.props.botId, { kind: "pictures", pictures: kept }));
		},
		ClickedStop: ($) => {
			if ($.props.botId === null) {
				return $.model;
			}
			return $.run(
				Api.Cancel.make({ botId: $.props.botId }).pipe(
					Command.match({
						onSuccess: () => ComposerMessage.SucceededCancel(),
						onFailure: (error) => ComposerMessage.FailedCancel({ message: error.message }),
					}),
				),
			);
		},
		SucceededCancel: ($) => $.model,
		FailedCancel: ($, { message }) => $.emit(ComposerEvents.Failed({ message })),
	},
	view: (h, model) => {
		const bots = AsyncResult.getOrElse(h.queries.bots, () => []);
		const suggestions = model.highlight === null ? [] : matches(bots, h.props.botId, model.draft, model.pictures.length > 0);
		const active = Math.min(model.highlight ?? 0, suggestions.length - 1);
		const empty = model.draft.trim() === "" && model.pictures.length === 0;
		const starting = h.props.botId === null && h.props.working;
		const stopping = h.props.botId !== null && h.props.working && empty;
		return h.form
			.class(h.props.botId === null ? "w-full" : FORM)
			.on("submit", ComposerMessage.RequestedSend())
			.dropTarget({ accepts: ["Files"], dropEffect: "copy" })
			.on("drop", dropped)
			.children(
				suggestions.length > 0 && h.div.key("suggestions").class("mb-2 rounded-2xl border bg-popover p-1.5 text-popover-foreground shadow-sm").children(
					h.p.class("px-2 py-1 text-xs text-muted-foreground").children("Perguntar direto"),
					suggestions.map((bot, index) =>
						Button(h, { variant: "ghost", class: `w-full justify-start gap-2 ${index === active ? "bg-muted" : ""}` })
							.key(bot.id)
							.on("click", ComposerMessage.Mentioned({ name: bot.name }))
							.children(Avatar(h, { name: bot.name, state: "idle", size: 20 }), h.span.class("truncate").children(bot.name)),
					),
				),
				previewOf(h, model.pictures.find((picture) => picture.id === model.preview)),
				h.div.key("composer").attrs({ role: "group", "data-slot": "input-group" }).class(GROUP).children(
					model.pictures.length > 0 &&
						h.ul.class(TILES).children(
							model.pictures.map((picture) =>
								h.li.key(picture.id).class("relative").children(
									h.button.class(TILE)
										.attrs({ type: "button", "aria-label": "Ampliar anexo" })
										.on("click", ComposerMessage.OpenedPreview({ id: picture.id }))
										.children(tileOf(h, picture)),
									h.button
										.attrs({ type: "button", "aria-label": VIDEOS.has(picture.mimeType) ? "Tirar o vídeo" : "Tirar a imagem" })
										.class(REMOVE)
										.on("click", ComposerMessage.ClickedRemovePicture({ id: picture.id }))
										.children(Icon(h, "close", "size-4")),
								),
							),
						),
					h.div.class(ROW).children(
						h.div.attrs({ role: "group", "data-slot": "input-group-addon", "data-align": "inline-start" }).class(ADDON, "pl-1.5").children(
							h.button
								.attrs({ type: "button", "aria-label": "Anexar imagem ou vídeo", title: "Anexar imagem ou vídeo" })
								.class(ATTACH)
								.disabled(starting)
								.on("click", ComposerMessage.ClickedAttach())
								.children(Icon(h, "paperclip")),
						),
						h.textarea
							.ref(Input)
							.attrs({
								rows: "1",
								"aria-label": "Mensagem",
								placeholder: h.props.botId === null ? "Escreva sua primeira mensagem…" : `Mensagem para ${h.props.name}`,
								"data-slot": "input-group-control",
							})
							.class(TEXTAREA)
							.disabled(starting)
							.value(model.draft)
							.onMount(FocusPadding())
							.on("input", ({ value }) => ComposerMessage.UpdatedDraft({ text: value }))
							.on("keydown", pressedKey(suggestions, active), { preventDefault: true })
							.on("paste", pasted, { preventDefault: true }),
						h.div.attrs({ role: "group", "data-slot": "input-group-addon", "data-align": "inline-end" }).class(ADDON, "pr-1.5").children(
							stopping
								? h.button
										.attrs({ type: "button", "aria-label": "Parar", "data-slot": "button", "data-size": "icon-sm" })
										.class(ACTION)
										.on("click", ComposerMessage.ClickedStop())
										.children(h.span.attr("aria-hidden", "true").class("size-3 rounded-[3px] bg-current"))
								: h.button
										.attrs({
											type: "submit",
											"aria-label": "Enviar",
											"aria-disabled": `${empty || starting || model.sending !== null}`,
											"data-slot": "button",
											"data-size": "icon-sm",
										})
										.class(SEND)
										.children(starting ? Icon(h, "loader", "size-4 animate-spin") : Icon(h, "arrow-up")),
						),
					),
				),
			);
	},
}).pipe(Component.provide(Layer.mergeAll(NewId.layer, ReadPictures.layer).pipe(Layer.provide(SecureRandom.layerWebCrypto))));
