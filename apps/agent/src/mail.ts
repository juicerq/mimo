import * as Base64Url from "effect/encoding/Base64Url";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const MAX_BODY_CHARACTERS = 6_000;

export const Header = Schema.Struct({ name: Schema.String, value: Schema.String });
export type Header = typeof Header.Type;

export interface Part {
	readonly mimeType?: string;
	readonly headers?: readonly Header[];
	readonly body?: { readonly data?: string };
	readonly parts?: readonly Part[];
}

export const Part: Schema.Codec<Part> = Schema.Struct({
	mimeType: Schema.optionalKey(Schema.String),
	headers: Schema.optionalKey(Schema.Array(Header)),
	body: Schema.optionalKey(Schema.Struct({ data: Schema.optionalKey(Schema.String) })),
	parts: Schema.optionalKey(Schema.Array(Schema.suspend((): Schema.Codec<Part> => Part))),
});

export const Message = Schema.Struct({
	id: Schema.String,
	threadId: Schema.String,
	snippet: Schema.optionalKey(Schema.String),
	payload: Schema.optionalKey(Part),
});
export type Message = typeof Message.Type;

export interface Envelope {
	readonly to: string;
	readonly subject: string;
	readonly cc?: string | undefined;
	readonly inReplyTo?: string | undefined;
}

const decoder = new TextDecoder();

export function header(headers: readonly Header[] | undefined, name: string): string | null {
	const wanted = name.toLowerCase();
	const found = headers?.find((candidate) => candidate.name.toLowerCase() === wanted)?.value.trim();
	if (!found) {
		return null;
	}
	return found;
}

function truncate(text: string, max: number): string {
	if (text.length <= max) {
		return text;
	}
	return `${text.slice(0, max)}\n[... truncado em ${max} caracteres]`;
}

export function htmlToText(html: string): string {
	return html
		.replaceAll(/<(script|style)\b[\s\S]*?<\/\1>/giu, " ")
		.replaceAll(/<br\s*\/?>/giu, "\n")
		.replaceAll(/<\/(p|div|li|tr|h[1-6]|blockquote)>/giu, "\n")
		.replaceAll(/<[^>]+>/gu, " ")
		.replaceAll(/&nbsp;/giu, " ")
		.replaceAll(/&lt;/giu, "<")
		.replaceAll(/&gt;/giu, ">")
		.replaceAll(/&quot;/giu, "\"")
		.replaceAll(/&#39;/giu, "'")
		.replaceAll(/&amp;/giu, "&")
		.replaceAll(/[ \t]+/gu, " ")
		.replaceAll(/\s*\n\s*/gu, "\n")
		.replaceAll(/\n{3,}/gu, "\n\n")
		.trim();
}

function findPart(part: Part, mimeType: string): Option.Option<string> {
	if (part.mimeType === mimeType && part.body?.data) {
		const decoded = Base64Url.decode(part.body.data);
		if (Result.isSuccess(decoded)) {
			const text = decoder.decode(decoded.success);
			if (text.trim() !== "") {
				return Option.some(text);
			}
		}
	}
	for (const child of part.parts ?? []) {
		const found = findPart(child, mimeType);
		if (Option.isSome(found)) {
			return found;
		}
	}
	return Option.none();
}

export function body(message: Message): string {
	const payload = message.payload;
	const candidates = payload
		? [findPart(payload, "text/plain"), Option.map(findPart(payload, "text/html"), htmlToText)]
		: [];
	const text = [...candidates.flatMap((candidate) => Option.toArray(candidate)), message.snippet ?? ""].find((value) => value.trim() !== "");
	return truncate(text ?? "(corpo vazio)", MAX_BODY_CHARACTERS);
}

function safeHeader(value: string): string {
	return value.replaceAll(/[\r\n]+/gu, " ").trim();
}

export function raw(envelope: Envelope, text: string): string {
	const headers = [
		`To: ${safeHeader(envelope.to)}`,
		...envelope.cc ? [`Cc: ${safeHeader(envelope.cc)}`] : [],
		`Subject: ${safeHeader(envelope.subject)}`,
		...envelope.inReplyTo ? [`In-Reply-To: ${safeHeader(envelope.inReplyTo)}`, `References: ${safeHeader(envelope.inReplyTo)}`] : [],
		"Content-Type: text/plain; charset=utf-8",
		"MIME-Version: 1.0",
	];
	return Base64Url.encode([...headers, "", text].join("\r\n"));
}

export function replySubject(subject: string | null): string | null {
	if (!subject) {
		return null;
	}
	if (/^re:/iu.test(subject)) {
		return subject;
	}
	return `Re: ${subject}`;
}
