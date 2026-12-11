import * as Facts from "./facts.ts";
import * as Transcript from "./transcript.ts";

const RESPONSE_CHARACTERS = 12_000;
const SNIPPET_CHARACTERS = 600;
const SNIPPET_LEAD = 120;

export interface Message {
	readonly messageId: number;
	readonly kind: "user" | "assistant" | "tool_call" | "tool_result";
	readonly text: string;
}

function project(item: Transcript.Item): readonly Omit<Message, "messageId">[] {
	switch (item.kind) {
		case "entry":
			return [{ kind: "user", text: item.text }];
		case "result":
			return [{ kind: "tool_result", text: JSON.stringify({ toolName: item.name, isError: item.failed, output: item.output }) }];
		case "assistant":
			return [
				...item.text ? [{ kind: "assistant" as const, text: item.text }] : [],
				...item.calls.filter((call) => !call.id.startsWith(Facts.SPEECH_PREFIX)).map((call) => ({ kind: "tool_call" as const, text: JSON.stringify({ toolName: call.name, input: call.input }) })),
			];
	}
}

export function messages(archive: readonly Transcript.Item[]): readonly Message[] {
	return archive.flatMap(project).map((message, messageId) => ({ ...message, messageId }));
}

const normalize = (text: string) => text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();

export function search(history: readonly Message[], input: { readonly query: string; readonly offset: number; readonly limit: number }) {
	const terms = normalize(input.query).split(/\s+/u).filter(Boolean);
	const matches = history.flatMap((message) => {
		const text = normalize(message.text);
		if (terms.length === 0 && message.kind !== "user") {
			return [];
		}
		if (!terms.every((term) => text.includes(term))) {
			return [];
		}
		const first = terms[0];
		const start = Math.max(0, (first === undefined ? 0 : text.indexOf(first)) - SNIPPET_LEAD);
		return [{ messageId: message.messageId, kind: message.kind, snippet: message.text.slice(start, start + SNIPPET_CHARACTERS) }];
	});
	const end = Math.min(input.offset + input.limit, matches.length);
	return { matches: matches.slice(input.offset, end), nextOffset: end < matches.length ? end : null, total: matches.length };
}

export function read(history: readonly Message[], input: { readonly messageId: number; readonly offset: number; readonly limit: number }) {
	const found: Message[] = [];
	let remaining = RESPONSE_CHARACTERS;
	for (const message of history.slice(input.messageId, input.messageId + input.limit)) {
		const offset = message.messageId === input.messageId ? input.offset : 0;
		const text = message.text.slice(offset, offset + remaining);
		found.push({ ...message, text });
		remaining -= text.length;
		if (offset + text.length < message.text.length) {
			return { messages: found, next: { messageId: message.messageId, offset: offset + text.length }, totalMessages: history.length };
		}
	}
	const nextMessageId = input.messageId + found.length;
	return { messages: found, next: nextMessageId < history.length ? { messageId: nextMessageId, offset: 0 } : null, totalMessages: history.length };
}
