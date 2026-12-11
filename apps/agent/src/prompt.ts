import type * as Bot from "@mimo/contracts/bot";
import * as Option from "effect/Option";
import base from "./instructions/base.md" with { type: "text" };
import browser from "./instructions/browser.md" with { type: "text" };
import chat from "./instructions/chat.md" with { type: "text" };
import computer from "./instructions/computer.md" with { type: "text" };
import gmail from "./instructions/gmail.md" with { type: "text" };
import peers from "./instructions/peers.md" with { type: "text" };
import routines from "./instructions/routines.md" with { type: "text" };

export interface Parts {
	readonly bot: Bot.Bot;
	readonly rules: Option.Option<string>;
	readonly memory: string;
	readonly home: string;
}

export function instructions(parts: Parts): string {
	return [
		base,
		gmail,
		routines,
		peers,
		browser,
		chat,
		`${computer}\nO terminal começa em ${parts.home}.`,
		`Seu nome é ${parts.bot.name}.`,
		`# Seu propósito\n\n${parts.bot.purpose ?? "Ainda vazio."}`,
		...Option.toArray(parts.rules),
		parts.memory,
	].map((part) => part.trim()).join("\n\n");
}
