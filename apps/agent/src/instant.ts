import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";

const MAX_LENGTH = 120;
const QUESTION = /^(?:quanto (?:é|e|dá|da|fica)|calcul[ae]|resolv[ae])\s*:?\s+/u;
const NUMBER_ONLY = /[?.!, ]+(?:só|so|apenas) o (?:número|numero|resultado)[.!?]*$/u;
const PERCENT = /^(\d+(?:[.,]\d+)?)\s*%\s*de\s+(\d+(?:[.,]\d+)?)$/u;

function divide(a: BigDecimal.BigDecimal, b: BigDecimal.BigDecimal) {
	const value = BigDecimal.divide(a, b);
	if (Option.isNone(value) || !BigDecimal.equals(BigDecimal.multiply(value.value, b), a)) {
		return null;
	}
	return value.value;
}

function evaluate(expression: string) {
	const tokens = expression.match(/\d+(?:[.,]\d+)?|\S/gu) ?? [];
	let position = 0;
	const atom = (): BigDecimal.BigDecimal | null => {
		const token = tokens[position++];
		if (token === "(") {
			const result = sum();
			if (tokens[position++] !== ")") {
				return null;
			}
			return result;
		}
		if (token === "-") {
			const value = atom();
			if (value) {
				return BigDecimal.negate(value);
			}
			return null;
		}
		if (!token || !/^\d+(?:[.,]\d+)?$/u.test(token) || /\.\d{3}$/u.test(token)) {
			return null;
		}
		return Option.getOrNull(BigDecimal.fromString(token.replace(",", ".")));
	};
	const product = () => {
		let value = atom();
		while (value && (tokens[position] === "*" || tokens[position] === "/")) {
			const op = tokens[position++];
			const right = atom();
			if (!right) {
				return null;
			}
			value = op === "*" ? BigDecimal.multiply(value, right) : divide(value, right);
		}
		return value;
	};
	const sum = () => {
		let value = product();
		while (value && (tokens[position] === "+" || tokens[position] === "-")) {
			const op = tokens[position++];
			const right = product();
			if (!right) {
				return null;
			}
			value = op === "+" ? BigDecimal.sum(value, right) : BigDecimal.subtract(value, right);
		}
		return value;
	};
	const value = sum();
	if (!value || position !== tokens.length || Math.abs(BigDecimal.normalize(value).scale) >= 16) {
		return null;
	}
	return BigDecimal.format(value).replace(".", ",");
}

function calculate(text: string) {
	const stripped = text.replace(NUMBER_ONLY, "").replace(/[?=]$/u, "").trim();
	if (/\b0x\d/u.test(stripped)) {
		return null;
	}
	const body = stripped.replace(QUESTION, "").replaceAll(/[×x]/gu, "*").replaceAll("÷", "/").replaceAll("−", "-");
	const expression = body.replace(PERCENT, "$1 * $2 / 100");
	if (!/\d\s*[-+*/]|\)\s*[-+*/]/u.test(expression) || !/^[\d.,()*/+ -]+$/u.test(expression)) {
		return null;
	}
	if (!QUESTION.test(stripped) && /^\d+(?:[-/]\d+){1,2}$/u.test(expression)) {
		return null;
	}
	const value = evaluate(expression);
	if (!value || NUMBER_ONLY.test(text)) {
		return value;
	}
	return `**${value}**`;
}

export function answer(message: string, now: number): string | null {
	if (message.length > MAX_LENGTH) {
		return null;
	}
	const text = message.trim().toLowerCase().replaceAll(/\s+/gu, " ");
	if (/^(?:que horas (?:são|sao)|qual (?:é |e )?a hora)(?: agora)?[?.!]?$/u.test(text)) {
		const hour = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
		return `**${hour.replace(":", "h")}**`;
	}
	if (/^(?:que dia (?:é|e) hoje|qual (?:é |e )?a data de hoje|que dia da semana (?:é|e) hoje)[?.!]?$/u.test(text)) {
		const date = new Intl.DateTimeFormat("pt-BR", { dateStyle: "full" }).format(now);
		return `Hoje é **${date}**.`;
	}
	return calculate(text);
}
