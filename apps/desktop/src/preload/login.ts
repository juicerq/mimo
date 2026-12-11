import type * as Browser from "@mimo/contracts/browser";
import { ipcRenderer } from "electron";

interface Login {
	readonly origin: string;
	readonly username: string;
	readonly password: string;
	readonly details?: Browser.SignupData;
	readonly intent: "fill" | "login" | "signup";
}

const visible = (field: HTMLInputElement | HTMLButtonElement) =>
	!field.matches(":disabled") && field.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && field.getClientRects().length > 0;

const matches = (form: HTMLFormElement, origin: string) =>
	form.method === "post" && URL.canParse(form.action, document.baseURI) && new URL(form.action, document.baseURI).origin === origin;

const trusted = (origin: string) =>
	window === window.top && location.protocol === "https:" && location.origin === origin && window.isSecureContext;

const submitter = (form: HTMLFormElement, intent: Login["intent"]) => {
	const buttons = [...document.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input[type="submit"]')]
		.filter((button) => button.form === form && button.type === "submit" && visible(button));
	const [button] = buttons;
	if (buttons.length !== 1 || !button || button.matches("[formaction],[formmethod],[formtarget],[formnovalidate]")) {
		return null;
	}
	const label = (button.innerText || button.value || button.getAttribute("aria-label") || "").trim();
	const action = intent === "signup"
		? /^(criar (minha )?(uma )?conta|cadastrar(-me)?|cadastre-se|registrar(-me)?|sign up|register|create (an )?account)$/iu
		: /^(entrar|acessar|fazer login|iniciar sessão|login|log in|sign in)$/iu;
	if (!action.test(label)) {
		return null;
	}
	return button;
};

const accepts = (passwords: readonly HTMLInputElement[], intent: Login["intent"]) => {
	if (intent === "signup") {
		return passwords.length <= 2 && passwords.every((field) => !field.autocomplete.includes("current-password"));
	}
	return passwords.length === 1 && !passwords[0]?.autocomplete.includes("new-password");
};

const detail = (field: HTMLInputElement): Browser.SignupField | null => {
	const hint = (field.autocomplete || field.name || field.id).toLowerCase().replaceAll(/[-_ ]/gu, "");
	switch (hint) {
		case "name":
		case "nome":
		case "fullname":
			return "name";
		case "firstname":
		case "givenname":
			return "first";
		case "lastname":
		case "familyname":
		case "surname":
			return "last";
		case "username":
		case "handle":
			return "handle";
	}
	return null;
};

const identity = (fields: readonly HTMLInputElement[], intent: Login["intent"]) => {
	const email = fields.find((field) => field.type === "email" || field.autocomplete === "email" || field.name === "email");
	const extra = new Map<Browser.SignupField, HTMLInputElement>();
	const users = [];
	for (const field of fields) {
		const key = intent === "signup" ? detail(field) : null;
		if (!key || field === email || (key === "handle" && !email)) {
			users.push(field);
		} else if (extra.has(key)) {
			return null;
		} else {
			extra.set(key, field);
		}
	}
	if (users.length > 1) {
		return null;
	}
	return { user: users[0], extra };
};

const prepare = (origin: string, intent: Login["intent"]) => {
	const fields = [...document.querySelectorAll("input")].filter(visible);
	const passwords = fields.filter((field) => field.type === "password");
	const [secret] = passwords;
	if (!secret || !accepts(passwords, intent)) {
		return null;
	}
	const form = secret.form;
	if (form && !matches(form, origin)) {
		return null;
	}
	if (passwords.some((field) => field.form !== form || field.readOnly || field.value)) {
		return null;
	}
	const users = fields.filter((field) => field.form === form && ["email", "text", "tel"].includes(field.type) && !field.autocomplete.includes("one-time-code"));
	const account = identity(users, intent);
	if (!account) {
		return null;
	}
	return { form, ...account, passwords, fields };
};

const submit = (login: Pick<Login, "origin" | "intent">, form: HTMLFormElement | null, fields: readonly HTMLInputElement[]) => {
	if (!form || !matches(form, login.origin) || (form.target && form.target !== "_self")) {
		return null;
	}
	if (fields.some((field) => field.form === form && field.autocomplete.includes("one-time-code"))) {
		return null;
	}
	return submitter(form, login.intent);
};

const write = (field: HTMLInputElement, value: string) => {
	field.value = value;
	field.dispatchEvent(new Event("input", { bubbles: true }));
	field.dispatchEvent(new Event("change", { bubbles: true }));
};

const registration = (): Browser.Registration | null => {
	const origin = location.origin;
	const target = prepare(origin, "signup");
	if (!trusted(origin) || !target?.user || !submit({ origin, intent: "signup" }, target.form, target.fields)) {
		return null;
	}
	return { origin, fields: [...target.extra.keys()] };
};

const canWrite = (field: HTMLInputElement, value: string) => {
	if (field.value || field.readOnly) {
		return field.value === value;
	}
	return !field.required || value.length > 0;
};

const complete = (target: NonNullable<ReturnType<typeof prepare>>, login: Login) => {
	const { user, extra } = target;
	if (user && !canWrite(user, login.username)) {
		return false;
	}
	const values = new Map<HTMLInputElement, string>();
	for (const [key, field] of extra) {
		const value = login.details?.[key].trim() ?? "";
		if (!canWrite(field, value)) {
			return false;
		}
		if (value && !field.readOnly) {
			values.set(field, value);
		}
	}
	if (user && !user.readOnly) {
		values.set(user, login.username);
	}
	for (const [field, value] of values) {
		write(field, value);
	}
	return true;
};

const fill = (login: Login) => {
	if (!trusted(login.origin)) {
		return false;
	}
	const target = prepare(login.origin, login.intent);
	if (!target) {
		return false;
	}
	const { form, user, passwords, fields } = target;
	const button = submit(login, form, fields);
	if (login.intent !== "fill" && (!button || !user)) {
		return false;
	}
	if (!complete(target, login)) {
		return false;
	}
	for (const field of passwords) {
		write(field, login.password);
	}
	if (login.intent === "fill") {
		return true;
	}
	if (!form || !button || submit(login, form, fields) !== button || !form.checkValidity()) {
		for (const field of passwords) {
			write(field, "");
		}
		return false;
	}
	form.requestSubmit(button);
	return true;
};

ipcRenderer.on("login-ready", ({ ports }) => {
	const [reply] = ports;
	if (reply) {
		const origin = location.origin;
		const target = prepare(origin, "login");
		reply.postMessage(trusted(origin) && target?.user && submit({ origin, intent: "login" }, target.form, target.fields) ? origin : null);
		reply.close();
	}
});

ipcRenderer.on("registration", ({ ports }) => {
	const [reply] = ports;
	if (reply) {
		reply.postMessage(registration());
		reply.close();
	}
});

ipcRenderer.on("fill-login", ({ ports }, login: Login) => {
	const [reply] = ports;
	if (reply) {
		reply.postMessage(fill(login));
		reply.close();
	}
});
