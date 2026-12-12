import * as Browser from "@mimo/contracts/browser";
import * as Conversation from "@mimo/contracts/conversation";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { safeStorage } from "electron";
import { unzipSync } from "fflate";
import * as Pgp from "openpgp";

export const AUTOMATIC = "auto:";
const LIMIT = 16 * 1024 * 1024;
const config = { maxDecompressedMessageSize: LIMIT, maxArgon2MemoryExponent: 18 };
const refused = (reason: string) => new Conversation.Refused({ reason });
const unavailable = () => refused("O cofre do sistema está indisponível. Desbloqueie o cofre ou entre direto no site.");

const Login = Schema.Struct({
	profile: Browser.ProfileId,
	origin: Schema.String,
	username: Schema.NonEmptyString,
	password: Schema.NonEmptyString,
});
const encode = Schema.encodeEffect(Schema.fromJsonString(Login));
const decode = Schema.decodeEffect(Schema.fromJsonString(Login));
const readArchive = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({
	vaults: Schema.Record(Schema.String, Schema.Struct({ items: Schema.Array(Schema.Unknown) })),
})));
const readItem = Schema.decodeUnknownOption(Schema.Struct({
	state: Schema.Literal(1),
	data: Schema.Struct({
		type: Schema.Literal("login"),
		content: Schema.Struct({
			itemEmail: Schema.optionalKey(Schema.NullOr(Schema.String)),
			itemUsername: Schema.optionalKey(Schema.NullOr(Schema.String)),
			username: Schema.optionalKey(Schema.NullOr(Schema.String)),
			password: Schema.NonEmptyString,
			urls: Schema.Array(Schema.String),
		}),
	}),
}));

const open = async (data: Uint8Array, key: string) => {
	const message = data[0] === 45
		? await Pgp.readMessage({ armoredMessage: new TextDecoder().decode(data), config })
		: await Pgp.readMessage({ binaryMessage: data, config });
	const result = await Pgp.decrypt({ message, passwords: [key], config });
	return result.data;
};

const select = Effect.fnUntraced(function* (origin: string, source: Extract<Browser.Credential, { kind: "proton" }>) {
	const content = yield* Effect.tryPromise({
		try: async () => {
			if (source.archive.length > LIMIT) {
				throw new Error();
			}
			const file = "Proton Pass/data.pgp";
			const data = unzipSync(source.archive, { filter: (entry) => entry.name === file && entry.originalSize <= LIMIT })[file];
			if (!data || data.length > LIMIT) {
				throw new Error();
			}
			return open(data, source.passphrase);
		},
		catch: () => refused("Confira o ZIP criptografado do Proton Pass e a senha da exportação. O limite é 16 MB."),
	});
	const archive = readArchive(content);
	if (Option.isNone(archive)) {
		return yield* refused("Formato de exportação do Proton Pass desconhecido.");
	}
	const matches = [];
	for (const vault of Object.values(archive.value.vaults)) {
		for (const item of vault.items) {
			const entry = readItem(item);
			if (Option.isNone(entry)) {
				continue;
			}
			const login = entry.value.data.content;
			const username = source.username || login.itemUsername || login.itemEmail || login.username;
			if (username && [login.itemEmail, login.itemUsername, login.username].includes(username) && login.urls.some((url) => URL.canParse(url) && new URL(url).origin === origin)) {
				matches.push({ username, password: login.password });
			}
		}
	}
	const [only] = matches;
	if (!only) {
		return yield* refused("Nenhum login encontrado. Confira o endereço exato do site e o usuário.");
	}
	if (matches.length > 1) {
		return yield* refused("Há vários logins. Informe um usuário ou e-mail único ou cadastre manualmente.");
	}
	return only;
});

export const available = () => safeStorage.isEncryptionAvailable() && (process.platform !== "linux" || !["basic_text", "unknown"].includes(safeStorage.getSelectedStorageBackend()));

const generate = Effect.gen(function* () {
	const random = yield* SecureRandom.SecureRandom;
	const groups = ["abcdefghijklmnopqrstuvwxyz", "ABCDEFGHIJKLMNOPQRSTUVWXYZ", "0123456789", "!@#$%*+-_"];
	const all = groups.join("");
	const characters = yield* Effect.forEach(Array.from({ length: 24 }, (_, index) => groups[index] ?? all), (alphabet) =>
		random.intBetween(0, alphabet.length - 1).pipe(Effect.map((index) => alphabet.charAt(index))));
	return (yield* random.shuffle(characters)).join("");
});

const resolve = Effect.fnUntraced(function* (origin: string, source: Browser.Credential) {
	switch (source.kind) {
		case "generated":
			return { username: source.username, password: yield* generate };
		case "manual":
			return source;
		case "proton":
			return yield* select(origin, source);
	}
});

export const seal = Effect.fn("Vault.seal")(function* (profile: Browser.ProfileId, origin: string, key: string | null, source: Browser.Credential) {
	if (!origin.startsWith("https://") || (key !== null && key.trim().length < 12)) {
		return yield* refused("Use um site HTTPS e uma chave pessoal com pelo menos 12 caracteres.");
	}
	if (!available()) {
		return yield* unavailable();
	}
	const login = yield* resolve(origin, source);
	if (login.password === key) {
		return yield* refused("Use uma chave diferente da senha do site.");
	}
	const plain = yield* encode({ profile, origin, username: login.username, password: login.password }).pipe(Effect.mapError(() => refused("Confira o usuário e a senha.")));
	return yield* Effect.tryPromise({
		try: async () => {
			if (key === null) {
				return AUTOMATIC + safeStorage.encryptString(plain).toString("base64");
			}
			const encrypted = await Pgp.encrypt({
				message: await Pgp.createMessage({ text: plain }),
				passwords: [key],
				format: "binary",
				config: { ...config, aeadProtect: true, s2kType: Pgp.enums.s2k.argon2 },
			});
			return safeStorage.encryptString(Buffer.from(encrypted).toString("base64")).toString("base64");
		},
		catch: unavailable,
	});
});

export const unlock = Effect.fn("Vault.unlock")(function* (profile: Browser.ProfileId, origin: string, key: string | null, sealed: string) {
	if (!available()) {
		return yield* unavailable();
	}
	const invalid = () => refused("Não consegui desbloquear. Confira a chave pessoal e o cofre do sistema.");
	const plain = yield* Effect.tryPromise({
		try: async () => {
			if (sealed.startsWith(AUTOMATIC) !== (key === null)) {
				throw new Error();
			}
			if (key === null) {
				return safeStorage.decryptString(Buffer.from(sealed.slice(AUTOMATIC.length), "base64"));
			}
			return open(Buffer.from(safeStorage.decryptString(Buffer.from(sealed, "base64")), "base64"), key);
		},
		catch: invalid,
	});
	const login = yield* decode(plain).pipe(Effect.mapError(invalid));
	if (login.profile !== profile || login.origin !== origin) {
		return yield* invalid();
	}
	return login;
});
