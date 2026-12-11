import { ipcRenderer } from "electron";

interface Login {
	readonly origin: string;
	readonly username: string;
	readonly password: string;
}

const visible = (field: HTMLInputElement) =>
	!field.matches(":disabled") && !field.readOnly && field.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && field.getClientRects().length > 0;

const matches = (form: HTMLFormElement | null, origin: string) =>
	form === null || (form.method === "post" && URL.canParse(form.action, document.baseURI) && new URL(form.action, document.baseURI).origin === origin);

const trusted = (origin: string) =>
	window === window.top && location.protocol === "https:" && location.origin === origin && window.isSecureContext;

const fill = ({ origin, username, password }: Login) => {
	if (!trusted(origin)) {
		return false;
	}
	const fields = [...document.querySelectorAll("input")].filter(visible);
	const passwords = fields.filter((field) => field.type === "password");
	const [secret] = passwords;
	if (passwords.length !== 1 || !secret || secret.autocomplete.includes("new-password")) {
		return false;
	}
	const form = secret.form;
	if (!matches(form, origin)) {
		return false;
	}
	const users = fields.filter((field) => field.form === form && (field.type === "email" || field.type === "text" || field.type === "tel") && !field.autocomplete.includes("one-time-code"));
	if (users.length > 1 || (users[0]?.value && users[0].value !== username)) {
		return false;
	}
	const user = users[0];
	if (user) {
		user.value = username;
	}
	secret.value = password;
	for (const field of [user, secret]) {
		if (field) {
			field.dispatchEvent(new Event("input", { bubbles: true }));
			field.dispatchEvent(new Event("change", { bubbles: true }));
		}
	}
	return true;
};

ipcRenderer.on("fill-login", ({ ports }, login: Login) => {
	const [reply] = ports;
	if (reply) {
		reply.postMessage(fill(login));
		reply.close();
	}
});
