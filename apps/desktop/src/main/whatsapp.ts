import * as WhatsApp from "@agent/whatsapp.ts";
import type * as Contract from "@mimo/contracts/whatsapp";
import type * as Baileys from "baileys";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as Vault from "./vault.ts";
import * as Store from "./whatsapp-store.ts";

const code = Schema.decodeUnknownOption(Schema.Struct({ output: Schema.Struct({ statusCode: Schema.Number }) }));
const OFF: Contract.Status = { state: "off", qr: null, detail: "Não conectado" };
const failed = (detail: string): Contract.Status => ({ state: "error", qr: null, detail });
const connecting = (detail: string): Contract.Status => ({ state: "connecting", qr: null, detail });

function make(path: string, notify: () => void): WhatsApp.Device {
	const marker = join(path, "paired");
	let state = OFF;
	let store: ReturnType<typeof Store.open> | undefined;
	let socket: Baileys.WASocket | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let generation = 0;
	let attempts = 0;

	const stop = async (remove: boolean) => {
		generation++;
		clearTimeout(timer);
		const current = socket;
		socket = undefined;
		const previous = store;
		store = undefined;
		state = OFF;
		if (remove) {
			rmSync(marker, { force: true });
		}
		try {
			if (remove && current?.user) {
				await current.logout();
			}
		} finally {
			previous?.close();
			if (remove) {
				rmSync(join(path, "device.sqlite"), { force: true });
			}
			await current?.end(new Error("Sessão encerrada."));
		}
	};

	const problem = () => {
		state = failed("Não consegui sincronizar. Confira a conexão e o cofre do sistema.");
	};

	const listen = (current: Baileys.WASocket, data: ReturnType<typeof Store.open>, auth: Baileys.AuthenticationState) => {
		const keep = (work: () => void) => {
			if (socket !== current) {
				return;
			}
			try {
				work();
			} catch {
				problem();
			}
		};
		const contacts = (items: readonly Partial<Baileys.Contact>[]) => {
			for (const contact of items) {
				if (contact.id) {
					data.remember(contact.id, contact.name ?? contact.notify);
				}
			}
		};
		const chats = (items: readonly Baileys.Chat[]) => {
			for (const chat of items) {
				if (chat.id) {
					data.remember(chat.id, chat.name);
				}
			}
		};
		current.ev.on("creds.update", () => keep(() => data.save(auth.creds)));
		current.ev.on("contacts.upsert", (items) => keep(() => contacts(items)));
		current.ev.on("contacts.update", (items) => keep(() => contacts(items)));
		current.ev.on("chats.upsert", (items) => keep(() => chats(items)));
		current.ev.on("messaging-history.set", (batch) => keep(() => {
			contacts(batch.contacts);
			chats(batch.chats);
			data.receive(batch.messages, false);
		}));
		current.ev.on("messages.delete", (event) => keep(() => {
			if ("keys" in event) {
				for (const key of event.keys) {
					if (key.remoteJid && key.id) {
						data.removeMessage(key.remoteJid, key.id);
					}
				}
			} else {
				data.removeMessage(event.jid);
			}
		}));
		current.ev.on("messages.upsert", ({ messages, type }) => keep(() => {
			if (data.receive(messages, type === "notify")) {
				notify();
			}
		}));
	};

	const connect = async () => {
		if (socket || state.state === "connecting") {
			return;
		}
		if (!Vault.available()) {
			state = failed("Desbloqueie o cofre do sistema para proteger a sessão.");
			return;
		}
		const start = ++generation;
		clearTimeout(timer);
		state = connecting("Conectando…");
		try {
			const library = await import("baileys");
			if (generation !== start) {
				return;
			}
			store ??= Store.open(path, library);
			const auth = store.auth();
			const logger = library.DEFAULT_CONNECTION_CONFIG.logger.child({});
			logger.level = "silent";
			const current = library.makeWASocket({ auth, logger, markOnlineOnConnect: false, syncFullHistory: false });
			socket = current;
			listen(current, store, auth);
			current.ev.on("connection.update", (update) => {
				if (socket !== current) {
					return;
				}
				if (update.qr && existsSync(marker)) {
					void stop(true).catch(problem);
					return;
				}
				if (update.qr) {
					void pair(update.qr, current).catch(problem);
				}
				if (update.connection === "open") {
					try {
						store?.save(auth.creds);
						writeFileSync(marker, "", { mode: 0o600 });
					} catch {
						problem();
						return;
					}
					attempts = 0;
					state = { state: "online", qr: null, detail: "Conectado" };
					notify();
				}
				if (update.connection === "close") {
					socket = undefined;
					const reason = Option.map(code(update.lastDisconnect?.error), (error) => error.output.statusCode);
					void closed(library.DisconnectReason, Option.getOrNull(reason), !!auth.creds.me).catch(problem);
				}
			});
		} catch {
			problem();
		}
	};

	const pair = async (qr: string, current: Baileys.WASocket) => {
		const encoder = await import("qrcode");
		const image = await encoder.toDataURL(qr, { margin: 4, width: 320 });
		if (socket === current && state.state === "connecting") {
			state = { ...state, qr: image, detail: "No WhatsApp do celular, toque em Dispositivos conectados → Conectar dispositivo." };
		}
	};

	const closed = async (reasons: typeof Baileys.DisconnectReason, reason: number | null, paired: boolean) => {
		if (reason === reasons.loggedOut) {
			await stop(true);
			return;
		}
		if (!paired || reason === reasons.connectionReplaced || reason === reasons.forbidden || reason === reasons.badSession) {
			state = failed("Conexão encerrada. Confira o dispositivo no celular.");
			return;
		}
		const delay = reason === reasons.restartRequired ? 0 : Math.min(60, 2 ** ++attempts);
		state = connecting("Reconectando…");
		timer = setTimeout(() => {
			state = OFF;
			void connect().catch(problem);
		}, delay * 1000);
	};

	if (existsSync(marker)) {
		void connect().catch(problem);
	}

	return {
		status: () => state,
		connect,
		close: () => stop(false),
		disconnect: () => stop(true),
		chats: () => store?.chats() ?? [],
		latest: (chat) => store?.latest(chat) ?? 0,
		read: (chat, limit) => store?.read(chat, limit) ?? [],
		download: async (chat, id) => {
			if (!store) {
				throw new Error("WhatsApp desconectado.");
			}
			return store.download(chat, id);
		},
		send: async (chat, text) => {
			if (!store || !socket || state.state !== "online") {
				throw new Error("WhatsApp desconectado.");
			}
			const sent = await socket.sendMessage(store.contact(chat).address, { text, linkPreview: null });
			if (!sent?.key.id) {
				throw new Error("Envio não confirmado.");
			}
			store.receive([sent], false);
			return sent.key.id;
		},
	};
}

export const layer = Layer.succeed(WhatsApp.Transport, { make });
