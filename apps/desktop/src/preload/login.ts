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
	!field.matches(":disabled") && displayed(field);

const displayed = (field: HTMLElement) =>
	!field.closest("[inert]") && field.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && field.getClientRects().length > 0;

const matches = (form: HTMLFormElement, origin: string) =>
	form.method === "post" && URL.canParse(form.action, document.baseURI) && new URL(form.action, document.baseURI).origin === origin;

const trusted = (origin: string) =>
	window === window.top && location.protocol === "https:" && location.origin === origin && window.isSecureContext;

const SIGN_IN = /^(entrar|acessar|fazer login|iniciar sessão|login|log in|sign in)$/iu;
const SIGN_UP = /^(criar (minha )?(uma )?conta|cadastrar(-me)?|cadastre-se|registrar(-me)?|sign up|register|create (an )?account)$/iu;
const NEXT = /^(continuar|avançar|próximo|continue|next)$/iu;

const submitter = (form: HTMLFormElement, action: RegExp) => {
	const buttons = [...document.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input[type="submit"]')]
		.filter((button) => button.form === form && button.type === "submit" && displayed(button))
		.filter((button) => action.test((button.innerText || button.value || button.getAttribute("aria-label") || "").trim()));
	const [button] = buttons;
	if (buttons.length !== 1 || !button || button.matches("[formaction],[formmethod],[formtarget],[formnovalidate]")) {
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

const scripted = (form: HTMLFormElement) =>
	!form.hasAttribute("method") && !form.hasAttribute("action") && !form.target && new URL(form.action).origin === location.origin;

const prepare = (origin: string, intent: Login["intent"]) => {
	const fields = [...document.querySelectorAll("input")].filter(visible);
	const passwords = fields.filter((field) => field.type === "password");
	const [secret] = passwords;
	if (!secret || !accepts(passwords, intent)) {
		return null;
	}
	const form = secret.form;
	if (form && !matches(form, origin) && !(intent === "login" && scripted(form))) {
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

const enabled = (form: HTMLFormElement, action: RegExp) => {
	const button = submitter(form, action);
	if (!button || button.disabled) {
		return null;
	}
	return button;
};

const signupButton = (origin: string, form: HTMLFormElement | null, fields: readonly HTMLInputElement[]) => {
	if (!form || !matches(form, origin) || (form.target && form.target !== "_self")) {
		return null;
	}
	if (fields.some((field) => field.form === form && field.autocomplete.includes("one-time-code"))) {
		return null;
	}
	return enabled(form, SIGN_UP);
};

const write = (field: HTMLInputElement, value: string) => {
	field.value = value;
	field.dispatchEvent(new Event("input", { bubbles: true }));
	field.dispatchEvent(new Event("change", { bubbles: true }));
};

const registration = (): Browser.Registration | null => {
	const origin = location.origin;
	const target = prepare(origin, "signup");
	if (!trusted(origin) || !target?.user || !signupButton(origin, target.form, target.fields)) {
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

const passwordStep = (origin: string) => {
	const target = prepare(origin, "login");
	if (!target?.form || target.fields.some((field) => field.autocomplete.includes("one-time-code"))) {
		return null;
	}
	const { form, user, passwords: [password] } = target;
	const button = submitter(form, SIGN_IN);
	if (!button || !password || (form.target && form.target !== "_self")) {
		return null;
	}
	return { form, user, password };
};

const usernameStep = () => {
	const fields = [...document.querySelectorAll("input")].filter(visible);
	const [user] = fields;
	if (fields.length !== 1 || !user?.form || !scripted(user.form) || !user.autocomplete.split(" ").includes("username")) {
		return null;
	}
	if (!user.form.querySelector('input[type="password"]:not([autocomplete="new-password"])')) {
		return null;
	}
	return user;
};

const preventNavigation = (form: HTMLFormElement) => {
	if (scripted(form)) {
		form.addEventListener("submit", (event) => event.preventDefault(), { capture: true });
	}
};

const waitFor = async <A>(read: () => A | null, attempts: number) => {
	for (let attempt = 0; attempt < attempts; attempt++) {
		const result = read();
		if (result !== null) {
			return result;
		}
		await new Promise((resolve) => window.setTimeout(resolve, 80));
	}
	return null;
};

const advance = async (user: HTMLInputElement, login: Login) => {
	const form = user.form;
	if (!form || !canWrite(user, login.username)) {
		return null;
	}
	preventNavigation(form);
	write(user, login.username);
	const button = await waitFor(() => enabled(form, NEXT), 6);
	if (!button || !scripted(form) || !form.checkValidity()) {
		return null;
	}
	button.click();
	return waitFor(() => passwordStep(login.origin), 30);
};

const signIn = async (login: Login) => {
	if (!trusted(login.origin)) {
		return false;
	}
	const first = usernameStep();
	const target = first ? await advance(first, login) : passwordStep(login.origin);
	if (!target || (!first && !target.user)) {
		return false;
	}
	const { form, user, password } = target;
	if (user && !canWrite(user, login.username)) {
		return false;
	}
	preventNavigation(form);
	if (user && !user.value) {
		write(user, login.username);
	}
	if (!visible(password) || password.type !== "password" || password.form !== form) {
		return false;
	}
	write(password, login.password);
	const button = await waitFor(() => enabled(form, SIGN_IN), 6);
	if (!button || !ready(form, button, password, login)) {
		write(password, "");
		return false;
	}
	button.click();
	return true;
};

const ready = (form: HTMLFormElement, button: HTMLButtonElement | HTMLInputElement, password: HTMLInputElement, login: Login) =>
	trusted(login.origin) && form.isConnected && (!form.target || form.target === "_self") && (matches(form, login.origin) || scripted(form))
	&& password.form === form && password.type === "password" && password.value === login.password
	&& enabled(form, SIGN_IN) === button && form.checkValidity();

const fill = (login: Login) => {
	if (!trusted(login.origin)) {
		return false;
	}
	const target = prepare(login.origin, login.intent);
	if (!target) {
		return false;
	}
	const { form, user, passwords, fields } = target;
	const button = login.intent === "signup" ? signupButton(login.origin, form, fields) : null;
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
	if (!form || !button || signupButton(login.origin, form, fields) !== button || !form.checkValidity()) {
		for (const field of passwords) {
			write(field, "");
		}
		return false;
	}
	form.requestSubmit(button);
	return true;
};

const loginOrigin = () => {
	const origin = location.origin;
	if (!trusted(origin) || !(passwordStep(origin)?.user || usernameStep())) {
		return null;
	}
	return origin;
};

ipcRenderer.on("login-ready", ({ ports }) => {
	const [reply] = ports;
	if (reply) {
		void waitFor(loginOrigin, 40).then((origin) => reply.postMessage(origin), () => reply.postMessage(null)).finally(() => reply.close());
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
		if (login.intent === "login") {
			void signIn(login).then((sent) => reply.postMessage(sent), () => reply.postMessage(false)).finally(() => reply.close());
			return;
		}
		reply.postMessage(fill(login));
		reply.close();
	}
});
