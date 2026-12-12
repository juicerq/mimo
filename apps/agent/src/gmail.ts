import type * as Login from "@mimo/contracts/login";
import * as Cache from "effect/Cache";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Hex from "effect/encoding/Hex";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Home from "./home.ts";
import * as Mail from "./mail.ts";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const API_URL = "https://gmail.googleapis.com/gmail/v1/users/me";
const SCOPES = ["https://www.googleapis.com/auth/gmail.modify"];
const REDIRECT = new URL("http://127.0.0.1:53682/oauth2callback");
const REFRESH_SKEW_SECONDS = 60;
const MAX_THREAD_MESSAGES = 20;

const Account = Schema.Struct({ email: Schema.NonEmptyString, refreshToken: Schema.NonEmptyString });
type Account = typeof Account.Type;

const Store = Schema.fromJsonString(Schema.Struct({ accounts: Schema.Array(Account) }));

const Token = Schema.Struct({
	access_token: Schema.String,
	expires_in: Schema.Number,
	refresh_token: Schema.optionalKey(Schema.String),
});

const Profile = Schema.Struct({ emailAddress: Schema.NonEmptyString });

const Reference = Schema.Struct({ id: Schema.String, threadId: Schema.String });

const List = Schema.Struct({
	messages: Schema.optionalKey(Schema.Array(Reference)),
	resultSizeEstimate: Schema.optionalKey(Schema.Number),
});

const Metadata = Schema.Struct({
	messages: Schema.NonEmptyArray(Schema.Struct({
		id: Schema.NonEmptyString,
		labelIds: Schema.Array(Schema.String),
		internalDate: Schema.NumberFromString,
	})),
});
const Thread = Schema.Struct({ id: Schema.String, messages: Schema.optionalKey(Schema.Array(Mail.Message)) });

const Receipt = Schema.Struct({ id: Schema.String, threadId: Schema.optionalKey(Schema.String) });

const Draft = Schema.Struct({
	id: Schema.String,
	message: Schema.optionalKey(Schema.Struct({ id: Schema.String, threadId: Schema.optionalKey(Schema.String) })),
});

class Failed extends Schema.TaggedError<Failed>()("Gmail.Failed", {
	reason: Schema.String,
}) {
	override get message(): string {
		return this.reason;
	}
}

interface Unread {
	readonly account: string;
	readonly estimatedTotal: number | null;
	readonly emails: readonly {
		readonly id: string;
		readonly threadId: string;
		readonly from: string | null;
		readonly subject: string | null;
		readonly date: string | null;
		readonly snippet: string | null;
	}[];
}

interface Conversation {
	readonly account: string;
	readonly threadId: string;
	readonly subject: string | null;
	readonly messages: readonly {
		readonly id: string;
		readonly from: string | null;
		readonly to: string | null;
		readonly date: string | null;
		readonly body: string;
	}[];
	readonly omittedMessages: number;
}

interface Letter {
	readonly threadId?: string | undefined;
	readonly to?: string | undefined;
	readonly cc?: string | undefined;
	readonly subject?: string | undefined;
	readonly body: string;
}

interface Drafted {
	readonly account: string;
	readonly draftId: string;
	readonly threadId: string | null;
	readonly to: string;
	readonly subject: string;
}

interface Sent {
	readonly account: string;
	readonly messageId: string;
	readonly threadId: string | null;
	readonly to: string;
	readonly subject: string;
}

interface Interaction {
	readonly emit: (event: Login.Event) => Effect.Effect<void>;
	readonly ask: (prompt: Login.Prompt) => Effect.Effect<string>;
}

export interface Interface {
	readonly accounts: Effect.Effect<readonly string[]>;
	readonly resolve: (query: Option.Option<string>) => Effect.Effect<string, Failed>;
	readonly disconnect: (query: Option.Option<string>) => Effect.Effect<{ readonly email: string; readonly revoked: boolean }, Failed>;
	readonly unread: (account: string, limit: number) => Effect.Effect<Unread, Failed>;
	readonly incoming: (account: string, threadId: string, since: number) => Effect.Effect<readonly string[], Failed>;
	readonly thread: (account: string, threadId: string) => Effect.Effect<Conversation, Failed>;
	readonly draft: (account: string, letter: Letter) => Effect.Effect<Drafted, Failed>;
	readonly send: (account: string, letter: Letter & { readonly to: string; readonly subject: string }) => Effect.Effect<Sent, Failed>;
	readonly connect: (interaction: Interaction) => Effect.Effect<string, Failed>;
}

export class Service extends Context.Service<Service, Interface>()("Gmail.Service") {}

const PAGE_STYLE = [
	"*{margin:0;padding:0;box-sizing:border-box}",
	"html,body{height:100%}",
	"body{display:flex;align-items:center;justify-content:center;background:#0B0B0C;color:#C9C9CC;",
	"font:14px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace}",
	"main{max-width:34rem;padding:2rem;text-align:center}",
	"h1{font-size:14px;font-weight:400;color:#F2F2F3;letter-spacing:.02em}",
	"p{margin-top:.75rem;color:#6B6B6F}",
].join("");

interface Page {
	readonly heading: string;
	readonly detail: string;
	readonly status: number;
}

const escapeHtml = (text: string) => text.replaceAll(/[&<>"]/gu, (character) => `&#${character.charCodeAt(0)};`);

const pageHtml = (page: Page) => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">`
	+ `<meta name="viewport" content="width=device-width,initial-scale=1">`
	+ `<title>mimo</title><style>${PAGE_STYLE}</style></head>`
	+ `<body><main><h1>${escapeHtml(page.heading)}</h1><p>${escapeHtml(page.detail)}</p></main></body></html>`;

function callback(url: URL, state: string): { readonly page: Page; readonly code: Option.Option<string> } {
	if (url.pathname !== REDIRECT.pathname || url.searchParams.get("state") !== state) {
		return { page: { heading: "Link inválido", detail: "Volte ao Mimo e abra o link de autorização de novo.", status: 404 }, code: Option.none() };
	}
	const error = url.searchParams.get("error");
	if (error !== null) {
		return { page: { heading: "Autorização recusada", detail: error, status: 400 }, code: Option.none() };
	}
	const code = url.searchParams.get("code");
	if (code === null) {
		return { page: { heading: "Link inválido", detail: "O Google não devolveu o código de autorização.", status: 400 }, code: Option.none() };
	}
	return { page: { heading: "Conta conectada", detail: "Pode fechar esta aba e voltar ao Mimo.", status: 200 }, code: Option.some(code) };
}

function pastedCode(answer: string): Effect.Effect<string, Failed> {
	const trimmed = answer.trim();
	if (!trimmed.startsWith("http")) {
		return Effect.succeed(trimmed);
	}
	const code = URL.canParse(trimmed) ? new URL(trimmed).searchParams.get("code") : null;
	if (code === null) {
		return Effect.fail(new Failed({ reason: "A URL colada não tem o parâmetro code." }));
	}
	return Effect.succeed(code);
}

const accountList = (accounts: readonly Account[]) => accounts.map((account) => account.email).join(", ");

const make = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem;
	const home = yield* Home.Service;
	const http = yield* HttpClient.HttpClient;
	const digest = yield* Digest.Digest;
	const random = yield* SecureRandom.SecureRandom;
	const clientId = yield* Config.option(Config.String("GMAIL_CLIENT_ID"));
	const clientSecret = yield* Config.option(Config.Redacted("GMAIL_CLIENT_SECRET"));
	const storePath = home.data("gmail", "accounts.json");
	const writing = yield* Semaphore.make(1);

	const client = Effect.gen(function* () {
		if (Option.isNone(clientId)) {
			return yield* new Failed({ reason: "Gmail não está configurado: defina GMAIL_CLIENT_ID em ~/.mimo/.env. Veja .env.example." });
		}
		if (Option.isNone(clientSecret)) {
			return yield* new Failed({ reason: "Gmail não está configurado: defina GMAIL_CLIENT_SECRET em ~/.mimo/.env. Veja .env.example." });
		}
		return { id: clientId.value, secret: Redacted.value(clientSecret.value) };
	});

	const stored = fs.readFileString(storePath).pipe(
		Effect.flatMap(Schema.decodeEffect(Store)),
		Effect.map((store) => store.accounts),
		Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed<readonly Account[]>([])),
		Effect.orDie,
	);

	const store = (change: (accounts: readonly Account[]) => readonly Account[]) => writing.withPermit(Effect.gen(function* () {
		const accounts = change(yield* stored);
		const text = yield* Schema.encodeEffect(Store)({ accounts });
		yield* fs.makeDirectory(home.data("gmail"), { recursive: true, mode: 0o700 });
		const staging = `${storePath}.tmp`;
		yield* fs.writeFileString(staging, `${text}\n`, { mode: 0o600 });
		yield* fs.rename(staging, storePath);
	})).pipe(Effect.orDie);

	const requestToken = (grant: Readonly<Record<string, string>>) => Effect.gen(function* () {
		const credentials = yield* client;
		const response = yield* http.execute(HttpClientRequest.post(TOKEN_URL).pipe(
			HttpClientRequest.bodyUrlParams({ client_id: credentials.id, client_secret: credentials.secret, ...grant }),
		)).pipe(Effect.mapError(() => new Failed({ reason: "Não deu para falar com o Google para pedir o token." })));
		if (response.status >= 400) {
			const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
			return yield* new Failed({ reason: `O Google recusou a requisição de token (${response.status}): ${text.slice(0, 300)}` });
		}
		return yield* HttpClientResponse.schemaBodyJson(Token)(response).pipe(
			Effect.mapError(() => new Failed({ reason: "O Google devolveu um token num formato inesperado." })),
		);
	});

	const tokens = yield* Cache.makeWith((email: string) => Effect.gen(function* () {
		const account = (yield* stored).find((candidate) => candidate.email === email);
		if (!account) {
			return yield* new Failed({ reason: `Conta "${email}" não está mais conectada.` });
		}
		const token = yield* requestToken({ grant_type: "refresh_token", refresh_token: account.refreshToken });
		return { accessToken: token.access_token, lifetime: Math.max(0, token.expires_in - REFRESH_SKEW_SECONDS) };
	}), {
		capacity: 16,
		timeToLive: (exit) => Exit.isSuccess(exit) ? Duration.seconds(exit.value.lifetime) : Duration.zero,
	});

	const call = <S extends Schema.Constraint>(
		token: string,
		request: HttpClientRequest.HttpClientRequest,
		schema: S,
	): Effect.Effect<S["Type"], Failed, S["DecodingServices"]> => Effect.gen(function* () {
		const response = yield* http.execute(request.pipe(HttpClientRequest.prependUrl(API_URL), HttpClientRequest.bearerToken(token))).pipe(
			Effect.mapError(() => new Failed({ reason: "Não deu para falar com o Gmail." })),
		);
		if (response.status >= 400) {
			const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
			return yield* new Failed({ reason: `O Gmail respondeu ${response.status}: ${text.slice(0, 300)}` });
		}
		return yield* HttpClientResponse.schemaBodyJson(schema)(response).pipe(
			Effect.mapError(() => new Failed({ reason: "O Gmail respondeu num formato inesperado." })),
		);
	});

	const gmail = <S extends Schema.Constraint>(account: string, request: HttpClientRequest.HttpClientRequest, schema: S) => Effect.gen(function* () {
		const token = yield* Cache.get(tokens, account);
		return yield* call(token.accessToken, request, schema);
	});

	const accounts = stored.pipe(Effect.map((list) => list.map((account) => account.email)), Effect.withSpan("Gmail.accounts"));

	const find = Effect.fn("Gmail.find")(function* (query: Option.Option<string>) {
		const list = yield* stored;
		if (Option.isSome(query)) {
			const wanted = query.value.toLowerCase();
			const found = list.find((account) => account.email.toLowerCase() === wanted);
			if (found) {
				return found;
			}
			return yield* new Failed({ reason: `Conta "${query.value}" não encontrada. Conectadas: ${accountList(list)}.` });
		}
		const [only, ...others] = list;
		if (!only) {
			return yield* new Failed({ reason: "Nenhuma conta do Gmail conectada. Chame connect_gmail para conectar uma." });
		}
		if (others.length > 0) {
			return yield* new Failed({ reason: `Mais de uma conta conectada: ${accountList(list)}. Informe qual no parâmetro account.` });
		}
		return only;
	});

	const resolve = Effect.fn("Gmail.resolve")(function* (query: Option.Option<string>) {
		return (yield* find(query)).email;
	});

	const disconnect = Effect.fn("Gmail.disconnect")(function* (query: Option.Option<string>) {
		const account = yield* find(query);
		yield* store((list) => list.filter((existing) => existing.email !== account.email));
		yield* Cache.invalidate(tokens, account.email);
		const revoked = yield* http.execute(HttpClientRequest.post(REVOKE_URL).pipe(HttpClientRequest.setUrlParams({ token: account.refreshToken }))).pipe(
			Effect.map((response) => response.status < 400),
			Effect.orElseSucceed(() => false),
		);
		return { email: account.email, revoked };
	});

	const unread = Effect.fn("Gmail.unread")(function* (account: string, limit: number) {
		const list = yield* gmail(account, HttpClientRequest.get("/messages").pipe(HttpClientRequest.setUrlParams({
			q: "is:unread in:inbox",
			maxResults: String(limit),
			fields: "messages(id,threadId),resultSizeEstimate",
		})), List);
		const emails = yield* Effect.forEach(list.messages ?? [], (reference) => gmail(
			account,
			HttpClientRequest.get(`/messages/${encodeURIComponent(reference.id)}`).pipe(HttpClientRequest.setUrlParams([
				["format", "metadata"],
				["fields", "id,threadId,snippet,payload/headers"],
				["metadataHeaders", "From"],
				["metadataHeaders", "Subject"],
				["metadataHeaders", "Date"],
			])),
			Mail.Message,
		).pipe(Effect.map((message) => ({
			id: reference.id,
			threadId: reference.threadId,
			from: Mail.header(message.payload?.headers, "From"),
			subject: Mail.header(message.payload?.headers, "Subject"),
			date: Mail.header(message.payload?.headers, "Date"),
			snippet: message.snippet ?? null,
		}))), { concurrency: 5 });
		return { account, estimatedTotal: list.resultSizeEstimate ?? null, emails };
	});

	const incoming = Effect.fn("Gmail.incoming")(function* (account: string, threadId: string, since: number) {
		const connected = yield* resolve(Option.some(account));
		const found = yield* gmail(connected, HttpClientRequest.get(`/threads/${encodeURIComponent(threadId)}`).pipe(
			HttpClientRequest.setUrlParams({ format: "metadata", fields: "messages(id,labelIds,internalDate)" }),
		), Metadata).pipe(Effect.timeoutOrElse({ duration: "30 seconds", orElse: () => Effect.fail(new Failed({ reason: "O Gmail demorou demais para responder." })) }));
		return found.messages.filter((item) => item.internalDate >= since && !item.labelIds.includes("SENT") && !item.labelIds.includes("DRAFT")).map((item) => item.id);
	});

	const thread = Effect.fn("Gmail.thread")(function* (account: string, threadId: string) {
		const found = yield* gmail(account, HttpClientRequest.get(`/threads/${encodeURIComponent(threadId)}`).pipe(HttpClientRequest.setUrlParams({ format: "full" })), Thread);
		const messages = found.messages ?? [];
		const kept = messages.slice(-MAX_THREAD_MESSAGES);
		return {
			account,
			threadId: found.id,
			subject: Mail.header(messages.at(0)?.payload?.headers, "Subject"),
			messages: kept.map((message) => ({
				id: message.id,
				from: Mail.header(message.payload?.headers, "From"),
				to: Mail.header(message.payload?.headers, "To"),
				date: Mail.header(message.payload?.headers, "Date"),
				body: Mail.body(message),
			})),
			omittedMessages: messages.length - kept.length,
		};
	});

	const lastHeaders = (account: string, threadId: string) => gmail(
		account,
		HttpClientRequest.get(`/threads/${encodeURIComponent(threadId)}`).pipe(HttpClientRequest.setUrlParams([
			["format", "metadata"],
			["metadataHeaders", "From"],
			["metadataHeaders", "Reply-To"],
			["metadataHeaders", "Subject"],
			["metadataHeaders", "Message-ID"],
		])),
		Thread,
	).pipe(Effect.map((found) => found.messages?.at(-1)?.payload?.headers));

	const envelope = Effect.fn("Gmail.envelope")(function* (account: string, letter: Letter) {
		if (letter.threadId === undefined) {
			if (!letter.to || !letter.subject) {
				return yield* new Failed({ reason: "Para um rascunho novo, informe to e subject; para responder, informe threadId." });
			}
			return { to: letter.to, subject: letter.subject, cc: letter.cc };
		}
		const headers = yield* lastHeaders(account, letter.threadId);
		const to = letter.to ?? Mail.header(headers, "Reply-To") ?? Mail.header(headers, "From");
		const subject = letter.subject ?? Mail.replySubject(Mail.header(headers, "Subject"));
		if (!to || !subject) {
			return yield* new Failed({ reason: `A thread ${letter.threadId} não tem destinatário ou assunto; informe to e subject.` });
		}
		return { to, subject, cc: letter.cc, inReplyTo: Mail.header(headers, "Message-ID") ?? undefined };
	});

	const draft = Effect.fn("Gmail.draft")(function* (account: string, letter: Letter) {
		const addressed = yield* envelope(account, letter);
		const request = yield* HttpClientRequest.post("/drafts").pipe(HttpClientRequest.bodyJson({
			message: { raw: Mail.raw(addressed, letter.body), ...letter.threadId !== undefined && { threadId: letter.threadId } },
		}), Effect.orDie);
		const created = yield* gmail(account, request, Draft);
		return {
			account,
			draftId: created.id,
			threadId: created.message?.threadId ?? letter.threadId ?? null,
			to: addressed.to,
			subject: addressed.subject,
		};
	});

	const send = Effect.fn("Gmail.send")(function* (account: string, letter: Letter & { readonly to: string; readonly subject: string }) {
		const inReplyTo = letter.threadId === undefined ? undefined : Mail.header(yield* lastHeaders(account, letter.threadId), "Message-ID") ?? undefined;
		const request = yield* HttpClientRequest.post("/messages/send").pipe(HttpClientRequest.bodyJson({
			raw: Mail.raw({ to: letter.to, subject: letter.subject, cc: letter.cc, inReplyTo }, letter.body),
			...letter.threadId !== undefined && { threadId: letter.threadId },
		}), Effect.orDie);
		const sent = yield* gmail(account, request, Receipt);
		return { account, messageId: sent.id, threadId: sent.threadId ?? null, to: letter.to, subject: letter.subject };
	});

	const connect = Effect.fn("Gmail.connect")(function* (interaction: Interaction) {
		const credentials = yield* client;
		const verifier = Base64Url.encode(yield* random.randomBytes(32));
		const challenge = Base64Url.encode(yield* Effect.fromResult(Hex.decode(yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(verifier)))).pipe(Effect.orDie));
		const state = yield* random.uuidV4();
		const received = yield* Deferred.make<string>();

		const NodeHttpServer = yield* Effect.promise(() => import("@effect/platform-node/NodeHttpServer"));
		const { createServer } = yield* Effect.promise(() => import("node:http"));
		const server = yield* NodeHttpServer.make(() => createServer(), { port: Number(REDIRECT.port), host: REDIRECT.hostname }).pipe(
			Effect.mapError(() => new Failed({ reason: `A porta ${REDIRECT.port} está ocupada; feche o que estiver usando e tente de novo.` })),
		);
		yield* server.serve(Effect.gen(function* () {
			const request = yield* HttpServerRequest.HttpServerRequest;
			const answered = callback(new URL(request.url, REDIRECT), state);
			if (Option.isSome(answered.code)) {
				yield* Deferred.succeed(received, answered.code.value);
			}
			return HttpServerResponse.text(pageHtml(answered.page), { status: answered.page.status, contentType: "text/html; charset=utf-8" });
		}));

		const params = new URLSearchParams({
			client_id: credentials.id,
			redirect_uri: REDIRECT.href,
			response_type: "code",
			scope: SCOPES.join(" "),
			access_type: "offline",
			prompt: "consent",
			state,
			code_challenge: challenge,
			code_challenge_method: "S256",
		});
		yield* interaction.emit({
			type: "url",
			url: `${AUTH_URL}?${params.toString()}`,
			instructions: "Abra o link e autorize a conta. A autorização volta sozinha para o Mimo.",
		});
		const code = yield* Effect.raceFirst(
			Deferred.await(received),
			interaction.ask({ kind: "text", message: "Ou cole aqui o código de autorização ou a URL de redirecionamento:", options: [] }).pipe(Effect.flatMap(pastedCode)),
		);
		const token = yield* requestToken({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: REDIRECT.href });
		if (token.refresh_token === undefined) {
			return yield* new Failed({ reason: "O Google não devolveu um refresh token. Remova o acesso do app em https://myaccount.google.com/permissions e rode de novo." });
		}
		const profile = yield* call(token.access_token, HttpClientRequest.get("/profile"), Profile);
		const refreshToken = token.refresh_token;
		yield* store((list) => [...list.filter((existing) => existing.email !== profile.emailAddress), { email: profile.emailAddress, refreshToken }]);
		yield* Cache.invalidate(tokens, profile.emailAddress);
		yield* interaction.emit({ type: "info", text: `Conta ${profile.emailAddress} conectada.` });
		return profile.emailAddress;
	}, Effect.scoped);

	return Service.of({ accounts, resolve, disconnect, unread, incoming, thread, draft, send, connect });
});

export const layer = Layer.effect(Service, make);
