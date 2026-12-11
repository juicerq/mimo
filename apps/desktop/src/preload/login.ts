import { ipcRenderer } from "electron";

interface Login {
	readonly origin: string;
	readonly username: string;
	readonly password: string;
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

const prepare = ({ origin, intent, username }: Login) => {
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
	const [user] = users;
	if (users.length > 1 || (user?.value && user.value !== username)) {
		return null;
	}
	return { form, user, passwords, fields };
};

const submit = (login: Login, form: HTMLFormElement | null, fields: readonly HTMLInputElement[]) => {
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

const fill = (login: Login) => {
	if (!trusted(login.origin)) {
		return false;
	}
	const target = prepare(login);
	if (!target) {
		return false;
	}
	const { form, user, passwords, fields } = target;
	const button = submit(login, form, fields);
	if (login.intent !== "fill" && (!button || !user)) {
		return false;
	}
	if (user && !user.readOnly) {
		write(user, login.username);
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

ipcRenderer.on("fill-login", ({ ports }, login: Login) => {
	const [reply] = ports;
	if (reply) {
		reply.postMessage(fill(login));
		reply.close();
	}
});
