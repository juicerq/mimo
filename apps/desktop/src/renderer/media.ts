import type * as Bot from "@mimo/contracts/bot";
import * as Conversation from "@mimo/contracts/conversation";
import type * as Html from "effect/ui/html/Html";

const SCHEME = "mimo-image";

const LABELS = {
	you: { image: "Imagem que você colou", video: "Vídeo que você anexou", page: "Página" },
	bot: { image: "Imagem enviada pelo bot", video: "Vídeo enviado pelo bot", page: "Página enviada pelo bot" },
} as const;

const FRAME = "max-h-72 max-w-[min(100%,65ch)] rounded-2xl border border-border";

export const Media = <M>(h: Html.H<M>, botId: Bot.Id, names: readonly string[], owner: keyof typeof LABELS) =>
	names.map((name) => {
		const src = `${SCHEME}://${botId}/${name}`;
		const labels = LABELS[owner];
		if (Conversation.isVideoName(name)) {
			return h.video.key(name).attrs({ src, controls: "", preload: "metadata", "aria-label": labels.video }).class(FRAME, "bg-black");
		}
		if (Conversation.isPageName(name)) {
			return h.iframe
				.key(name)
				.attrs({ src, sandbox: "allow-scripts", title: labels.page, loading: "lazy" })
				.class("h-96 w-full max-w-[min(100%,48rem)] rounded-2xl border border-border bg-white");
		}
		return h.img.key(name).attrs({ src, alt: labels.image }).class(FRAME, "object-contain");
	});
