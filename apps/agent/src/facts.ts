import type * as Conversation from "@mimo/contracts/conversation";
import * as Option from "effect/Option";
import * as ToolResults from "@mimo/contracts/tools";
import * as Schema from "effect/Schema";
import * as Transcript from "./transcript.ts";

export const SPEAK = "send_message";
export const SPEECH_PREFIX = "speech:";
const ASK = "ask_bot";

const Warning = Schema.fromJsonString(Schema.Struct({ warning: Schema.NonEmptyString }));
const Asked = Schema.Struct({ bot: Schema.String, prompt: Schema.optionalKey(Schema.String), direct: Schema.optionalKey(Schema.Boolean) });
const Answered = Schema.fromJsonString(ToolResults.Answered);

const decodeWarning = Schema.decodeUnknownOption(Warning);
const decodeAsked = Schema.decodeUnknownOption(Asked);
const decodeAnswered = Schema.decodeUnknownOption(Answered);
const decodeQuoted = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.String));

function warningOf(output: string): Option.Option<string> {
	return Option.map(decodeWarning(output), (parsed) => parsed.warning);
}

export function entryEvent(entry: Transcript.Entry): Conversation.Event {
	switch (entry.kind) {
		case "routine":
			return { type: "routine", name: entry.name, prompt: entry.text };
		case "external":
			return { type: "external", from: entry.from, text: entry.text, images: entry.images };
		case "ask":
			return { type: "user", text: entry.text, images: [] };
		case "answer":
			return { type: "answered", peer: entry.peer, text: entry.text, failed: entry.failed };
		case "summary":
			return { type: "summary", text: entry.text };
		case "resume":
			return { type: "resumed" };
		case "user":
			return { type: "user", text: entry.text, images: entry.images };
	}
}

export function showsWork(name: string): boolean {
	return name !== SPEAK && name !== ASK;
}

export function callEvent(call: { id: string; name: string; input: unknown }, original: string | null): Option.Option<Conversation.Event> {
	if (call.name === SPEAK) {
		return Option.none();
	}
	if (call.name === ASK) {
		const asked = decodeAsked(call.input);
		if (Option.isSome(asked)) {
			const { bot, prompt, direct } = asked.value;
			const text = prompt ?? (direct ? original : null);
			if (text) {
				return Option.some({ type: "asked", id: call.id, peer: bot, prompt: text });
			}
		}
	}
	return Option.some({ type: "tool", id: call.id, toolName: call.name, input: call.input });
}

export function resultEvents(call: { id: string; name: string }, output: string, failed: boolean): readonly Conversation.Event[] {
	const warning = Option.toArray(Option.map(warningOf(output), (message): Conversation.Event => ({ type: "tool-warned", message })));
	if (call.name === SPEAK) {
		return warning;
	}
	if (failed) {
		return [{ type: "tool-failed", id: call.id, toolName: call.name, message: Option.getOrElse(decodeQuoted(output), () => output) }];
	}
	if (call.name === ASK) {
		return Option.toArray(Option.map(decodeAnswered(output), (answer): Conversation.Event => ({ type: "answered", peer: answer.bot, text: answer.reply, failed: false })));
	}
	return [...warning, { type: "tool-result", id: call.id, toolName: call.name, output }];
}
