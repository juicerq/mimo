import { createHash, randomUUID } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as Contract from "@mimo/contracts/whatsapp";
import type * as Baileys from "baileys";
import { safeStorage } from "electron";
import * as Schema from "effect/Schema";

const LIMIT = 16 * 1024 * 1024;

const chatRow = Schema.decodeUnknownSync(Contract.Chat);
const data = Schema.decodeUnknownSync(Schema.Uint8Array);
const seq = Schema.decodeUnknownSync(Schema.Number);

const digest = (text: string) => createHash("sha256").update(text).digest("hex");

const nameOf = (name: string) => name.replaceAll(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 100);

const textOf = (body: Baileys.WAMessage["message"]) => body?.conversation ?? body?.extendedTextMessage?.text ?? body?.imageMessage?.caption ?? body?.documentMessage?.caption ?? "";

const describe = (message: Baileys.WAMessage) => {
	const body = message.message;
	const document = body?.documentMessage;
	const image = body?.imageMessage;
	return {
		id: message.key.id,
		fromMe: message.key.fromMe === true,
		from: message.key.participant ?? message.key.remoteJid,
		at: Number(message.messageTimestamp),
		text: textOf(body),
		...image && { image: true },
		...document && { document: document.fileName ?? "documento" },
	};
};

const extension = (type: string | null | undefined) => {
	switch (type ?? "") {
		case "image/jpeg": return "jpg";
		case "image/png": return "png";
		case "image/webp": return "webp";
		case "application/pdf": return "pdf";
		case "text/plain": return "txt";
		case "text/csv": return "csv";
	}
	return "bin";
};

export function open(dir: string, library: typeof Baileys) {
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const fileName = join(dir, "device.sqlite");
	const db = new DatabaseSync(fileName);
	chmodSync(fileName, 0o600);
	db.exec(`
		CREATE TABLE IF NOT EXISTS state (name TEXT PRIMARY KEY, content BLOB NOT NULL);
		CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, content BLOB NOT NULL);
		CREATE TABLE IF NOT EXISTS messages (
			seq INTEGER PRIMARY KEY AUTOINCREMENT, chat TEXT NOT NULL, stamp INTEGER NOT NULL,
			key TEXT NOT NULL UNIQUE, incoming INTEGER NOT NULL, content BLOB NOT NULL
		);
		CREATE INDEX IF NOT EXISTS recent ON messages(chat, stamp DESC);
		CREATE INDEX IF NOT EXISTS received ON messages(chat, incoming, seq DESC);
	`);
	const seal = (key: string, value: unknown) => safeStorage.encryptString(JSON.stringify({ key, value }, library.BufferJSON.replacer));
	const unpack = <A>(key: string, value: unknown): A => {
		const decoded: { key: string; value: A } = JSON.parse(safeStorage.decryptString(Buffer.from(data(value))), library.BufferJSON.reviver);
		if (decoded.key !== key) {
			throw new Error("Registro inválido no cofre do WhatsApp.");
		}
		return decoded.value;
	};

	const put = db.prepare("INSERT OR REPLACE INTO state VALUES (?,?)");
	const get = db.prepare("SELECT content FROM state WHERE name = ?");
	const remove = db.prepare("DELETE FROM state WHERE name = ?");
	const save = (key: string, value: unknown) => put.run(key, seal(key, value));
	const load = <A>(key: string) => {
		const row = get.get(key);
		if (row) {
			return unpack<A>(key, row["content"]);
		}
		return null;
	};
	const atomic = (work: () => void) => {
		db.exec("BEGIN IMMEDIATE");
		try {
			work();
			db.exec("COMMIT");
		} catch (error) {
			db.exec("ROLLBACK");
			throw error;
		}
	};

	const auth = (): Baileys.AuthenticationState => ({
		creds: load<Baileys.AuthenticationCreds>("creds") ?? library.initAuthCreds(),
		keys: {
			get: <T extends Baileys.SignalDataType>(type: T, ids: string[]) => {
				const result: Record<string, Baileys.SignalDataTypeMap[T]> = {};
				for (const id of ids) {
					const key = digest(`${type}:${id}`);
					const entry = load<Baileys.SignalDataTypeMap[T]>(key);
					if (entry !== null) {
						result[id] = entry;
					}
				}
				return result;
			},
			set: (updates) => atomic(() => {
				for (const [type, entries] of Object.entries(updates)) {
					for (const [id, value] of Object.entries(entries)) {
						const key = digest(`${type}:${id}`);
						if (value == null) {
							remove.run(key);
						} else {
							save(key, value);
						}
					}
				}
			}),
		},
	});

	const contacts = new Map<string, Contract.Chat>();
	const chats = () => [...contacts.values()];
	const contact = (id: string) => {
		const chat = contacts.get(id);
		if (!chat) {
			throw new Error("Conversa não encontrada.");
		}
		return chat;
	};
	const session = () => {
		try {
			const token = load<string>("session") ?? randomUUID();
			save("session", token);
			for (const row of db.prepare("SELECT id, content FROM chats").iterate()) {
				const chat = chatRow(unpack(String(row["id"]), row["content"]));
				contacts.set(chat.id, chat);
			}
			return token;
		} catch (error) {
			db.close();
			throw error;
		}
	};
	const token = session();

	const remember = (address: string, title?: string | null) => {
		if (!/^(?:\d+@(?:s\.whatsapp\.net|lid)|[\d-]+@g\.us)$/u.test(address)) {
			return null;
		}
		const id = digest(`${token}:${address}`).slice(0, 32);
		const previous = contacts.get(id);
		const name = nameOf(title ?? "") || previous?.name || address.split("@")[0] || address;
		if (previous?.name !== name) {
			const chat = { id, name, address };
			db.prepare("INSERT OR REPLACE INTO chats VALUES (?, ?)").run(id, seal(id, chat));
			contacts.set(id, chat);
		}
		return id;
	};

	const add = db.prepare("INSERT OR IGNORE INTO messages(chat, stamp, key, incoming, content) VALUES (?,?,?,?,?)");
	const keyOf = (chat: string, id: string) => digest(`${chat}:${id}`);
	const disappearing = (body: Baileys.WAMessageContent) =>
		body.extendedTextMessage?.contextInfo?.expiration || body.imageMessage?.contextInfo?.expiration || body.documentMessage?.contextInfo?.expiration;

	const visible = (body: Baileys.WAMessageContent) =>
		!body.protocolMessage && !body.viewOnceMessage && !body.viewOnceMessageV2 && !body.ephemeralMessage && !body.imageMessage?.viewOnce &&
		!disappearing(body) &&
		!!(textOf(body) || body.imageMessage || body.documentMessage);

	const append = (message: Baileys.WAMessage, live: boolean) => {
		const { remoteJid, id, fromMe } = message.key;
		const body = message.message;
		if (!remoteJid || !id || !body || !visible(body)) {
			return false;
		}
		const chat = remember(remoteJid);
		if (!chat) {
			return false;
		}
		const key = keyOf(chat, id);
		const incoming = live && fromMe === false;
		const stamp = Number(message.messageTimestamp ?? 0);
		const inserted = add.run(chat, stamp, key, incoming ? 1 : 0, seal(key, { key: message.key, messageTimestamp: stamp, message: body }));
		return incoming && inserted.changes !== 0;
	};

	const removeMessage = (address: string, id?: string | null) => {
		const chat = digest(`${token}:${address}`).slice(0, 32);
		if (id) {
			db.prepare("DELETE FROM messages WHERE key = ?").run(keyOf(chat, id));
		} else {
			db.prepare("DELETE FROM messages WHERE chat = ?").run(chat);
		}
	};

	const receive = (messages: readonly Baileys.WAMessage[], live: boolean) => {
		let changed = false;
		atomic(() => {
			for (const message of messages) {
				changed = append(message, live) || changed;
			}
		});
		return changed;
	};
	const latest = (id: string) => seq(db.prepare("SELECT coalesce(max(seq), 0) AS value FROM messages WHERE chat = ? AND incoming = 1").get(id)?.["value"]);
	const read = (id: string, limit: number) => db.prepare("SELECT key,content FROM messages WHERE chat = ? ORDER BY stamp DESC, seq DESC LIMIT ?").all(id, limit)
		.map((row) => describe(unpack<Baileys.WAMessage>(String(row["key"]), row["content"]))).reverse();

	const download = async (chat: string, id: string) => {
		const key = keyOf(chat, id);
		const row = db.prepare("SELECT content FROM messages WHERE chat = ? AND key = ?").get(chat, key);
		const message = unpack<Baileys.WAMessage>(key, row?.["content"]);
		const media = message.message?.imageMessage ?? message.message?.documentMessage;
		if (!media || Number(media.fileLength) > LIMIT) {
			throw new Error("Anexo indisponível.");
		}
		const stream = await library.downloadMediaMessage(message, "stream", {});
		const chunks = [];
		let total = 0;
		for await (const chunk of stream) {
			const bytes = data(chunk);
			total += bytes.byteLength;
			if (total > LIMIT) {
				throw new Error("Anexo grande demais.");
			}
			chunks.push(bytes);
		}
		const file = join(dir, `${randomUUID()}.${extension(media.mimetype)}`);
		await writeFile(file, Buffer.concat(chunks), { mode: 0o600, flag: "wx" });
		return file;
	};

	return {
		auth, chats, contact, remember, receive, read, latest, download, removeMessage,
		save: (creds: Baileys.AuthenticationCreds) => save("creds", creds),
		close: () => db.close(),
	};
}
