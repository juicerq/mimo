import * as Browser from "@agent/browser.ts";
import * as BrowserContract from "@mimo/contracts/browser";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { join } from "node:path";
import * as Schema from "effect/Schema";
import { MessageChannelMain, WebContentsView, session, type BrowserWindow, type BrowserWindowConstructorOptions, type WebContents } from "electron";
import * as Vault from "./vault.ts";
import * as Snapshot from "./snapshot.ts";
import * as Window from "./window.ts";

const WIDTH = 1280;
const HEIGHT = 800;
const PARKED = { x: 1 - WIDTH, y: 1 - HEIGHT, width: WIDTH, height: HEIGHT };
const TOP_BAR = 56;
const FOOT_BAR = 52;
const PHOTO_WIDTH = 480;
const PHOTO_QUALITY = 70;
const SCROLL_STEP = 700;
const SELECT_ALL = process.platform === "darwin" ? "meta" : "control";
const AFTER_LOAD = Duration.millis(800);
const AFTER_ACT = Duration.millis(400);
const SHOT_WAIT = Duration.millis(1500);
const WEB = /^https?:\/\//u;

const LEGACY_PARTITION = "persist:browser";

const partitionOf = (profile: BrowserContract.ProfileId) => `persist:profile-${profile}`;

const pageOf = (profile: BrowserContract.ProfileId) => ({
	partition: partitionOf(profile),
	preload: join(import.meta.dirname, "../preload/login.cjs"),
	sandbox: true,
	contextIsolation: true,
	nodeIntegration: false,
	backgroundThrottling: false,
	disableBlinkFeatures: "FedCm",
}) as const;

const decodeBox = Schema.decodeUnknownOption(Schema.Struct({ model: Schema.Struct({ content: Schema.Array(Schema.Number).check(Schema.isMinLength(8)) }) }));

const failed = (reason: string) => new Browser.Failed({ reason });

function nodeId(ref: string): Effect.Effect<number, Browser.Failed> {
	const id = Number(ref.slice(1));
	if (!Number.isInteger(id) || id <= 0) {
		return Effect.fail(failed(`${ref} não é um ref desta página. Use um ref do último look.`));
	}
	return Effect.succeed(id);
}

function center(content: readonly number[]): { x: number; y: number } {
	const [left = 0, top = 0, , , right = 0, bottom = 0] = content;
	return { x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) };
}

const make = (window: BrowserWindow, profile: BrowserContract.ProfileId): { readonly view: Browser.View; readonly close: Effect.Effect<void> } => {
	const preferences = pageOf(profile);
	const view = new WebContentsView({ webPreferences: preferences });
	const wired = new WeakSet<WebContents>();
	const state = { popup: Option.none<WebContentsView>(), shown: false, asking: false, editing: false, manual: false };

	const contents = () => Option.match(state.popup, { onNone: () => view.webContents, onSome: (popup) => popup.webContents });

	const listeners = new Set<() => void>();
	const changed = () => {
		for (const listener of listeners) {
			listener();
		}
	};
	const locations = Stream.callback<string>((queue) => Effect.acquireRelease(
		Effect.sync(() => {
			const tell = () => {
				const current = contents();
				const url = current.isDestroyed() ? "" : current.getURL();
				Queue.offerUnsafe(queue, WEB.test(url) && URL.canParse(url) ? new URL(url).origin : "");
			};
			listeners.add(tell);
			tell();
			return tell;
		}),
		(tell) => Effect.sync(() => listeners.delete(tell)),
	)).pipe(Stream.changes);

	const stage = () => {
		const { width, height } = window.getContentBounds();
		const foot = state.asking ? FOOT_BAR : 0;
		return { x: 0, y: TOP_BAR, width, height: Math.max(0, height - TOP_BAR - foot) };
	};

	const place = () => {
		const bounds = state.shown ? stage() : PARKED;
		view.setBounds(bounds);
		Option.map(state.popup, (popup) => popup.setBounds(bounds));
	};

	const adopt = (options: BrowserWindowConstructorOptions): WebContents => {
		const popup = new WebContentsView({ ...options, webPreferences: preferences });
		state.popup = Option.some(popup);
		popup.setBounds(view.getBounds());
		popup.setVisible(!state.editing);
		window.contentView.addChildView(popup);
		guard(popup.webContents);
		changed();
		popup.webContents.once("destroyed", () => {
			if (Option.contains(state.popup, popup)) {
				state.popup = Option.none();
				changed();
			}
			if (!window.isDestroyed()) {
				window.contentView.removeChildView(popup);
			}
		});
		return popup.webContents;
	};

	const guard = (watched: WebContents) => {
		watched.on("did-navigate", changed);
		watched.setWindowOpenHandler(({ url }) => {
			if (!WEB.test(url) || Option.isSome(state.popup)) {
				return { action: "deny" };
			}
			return { action: "allow", overrideBrowserWindowOptions: { webPreferences: preferences }, createWindow: adopt };
		});
		watched.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
		watched.on("will-navigate", (event, url) => {
			if (!WEB.test(url)) {
				event.preventDefault();
			}
		});
	};

	view.setBounds(PARKED);
	window.contentView.addChildView(view);
	guard(view.webContents);
	window.on("resize", place);

	const send = (method: string, params?: object) => Effect.tryPromise({
		try: () => {
			const current = contents();
			if (!wired.has(current)) {
				current.debugger.attach("1.3");
				wired.add(current);
			}
			return current.debugger.sendCommand(method, params);
		},
		catch: (error) => failed(`O navegador não respondeu: ${String(error)}`),
	});

	const settle = (pause: Duration.Duration) => Effect.callback<void>((resume) => {
		const current = contents();
		if (!current.isLoadingMainFrame()) {
			resume(Effect.void);
			return;
		}
		const done = () => {
			cleanup();
			resume(Effect.void);
		};
		const cleanup = () => {
			current.off("did-stop-loading", done);
			current.off("destroyed", done);
		};
		current.once("did-stop-loading", done);
		current.once("destroyed", done);
		return Effect.sync(cleanup);
	}).pipe(Effect.andThen(Effect.sleep(pause)));

	const settleLogin = settle(AFTER_LOAD).pipe(Effect.timeoutOption("8 seconds"));

	const spot = Effect.fn("Page.spot")(function* (ref: string) {
		const backendNodeId = yield* nodeId(ref);
		yield* send("DOM.scrollIntoViewIfNeeded", { backendNodeId }).pipe(Effect.ignore);
		const box = yield* send("DOM.getBoxModel", { backendNodeId }).pipe(
			Effect.mapError(() => failed(`${ref} já não está na página. Faça um look antes de agir de novo.`)),
		);
		return yield* Option.match(decodeBox(box), {
			onNone: () => Effect.fail(failed(`${ref} não tem posição na página. Faça um look antes de agir de novo.`)),
			onSome: (decoded) => Effect.succeed(center(decoded.model.content)),
		});
	});

	const click = Effect.fn("Page.click")(function* (ref: string) {
		const at = yield* spot(ref);
		const current = contents();
		current.sendInputEvent({ type: "mouseMove", ...at });
		current.sendInputEvent({ type: "mouseDown", ...at, button: "left", clickCount: 1 });
		current.sendInputEvent({ type: "mouseUp", ...at, button: "left", clickCount: 1 });
		yield* settle(AFTER_ACT);
		if (contents() !== current) {
			yield* settleLogin;
		}
	});

	const save = () => {
		const target = view.webContents.session;
		void target.cookies.flushStore();
		target.flushStorageData();
	};

	const close = Effect.sync(() => {
		save();
		window.off("resize", place);
		Option.map(state.popup, (popup) => {
			state.popup = Option.none();
			if (!popup.webContents.isDestroyed()) {
				popup.webContents.close();
			}
		});
		if (!window.isDestroyed()) {
			window.contentView.removeChildView(view);
		}
		view.webContents.close();
	});

	const photo = Effect.gen(function* () {
		const image = yield* Effect.tryPromise({ try: () => contents().capturePage(undefined, { stayHidden: true }), catch: () => failed("A foto da página falhou.") }).pipe(
			Effect.timeoutOption(SHOT_WAIT),
			Effect.orElseSucceed(() => Option.none()),
		);
		if (Option.isNone(image) || image.value.isEmpty()) {
			return null;
		}
		const jpeg = image.value.resize({ width: PHOTO_WIDTH }).toJPEG(PHOTO_QUALITY);
		return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
	});

	const attempts = new Set<string>();

	const exchange = (current: WebContents, channel: "fill-login" | "registration" | "login-ready", payload: object) =>
		Effect.callback<unknown, Browser.Failed>((resume) => {
			const { port1, port2 } = new MessageChannelMain();
			port1.once("message", ({ data }) => {
				port1.close();
				resume(Effect.succeed(data));
			});
			port1.start();
			try {
				current.mainFrame.postMessage(channel, payload, [port2]);
			} catch {
				port1.close();
				port2.close();
				resume(Effect.fail(failed("A página mudou. Tente de novo.")));
			}
			return Effect.sync(() => port1.close());
		}).pipe(Effect.timeoutOrElse({ duration: "4 seconds", orElse: () => Effect.fail(failed("A página não respondeu.")) }));

	const registration = Effect.gen(function* () {
		const current = contents();
		if (current.isDestroyed() || current.isLoadingMainFrame() || !current.getURL().startsWith("https://")) {
			return null;
		}
		const result = yield* exchange(current, "registration", {}).pipe(Effect.orElseSucceed(() => null));
		return Option.getOrNull(Schema.decodeUnknownOption(BrowserContract.Registration)(result));
	});

	const enter = Effect.fnUntraced(function* (origin: string, { username, password }: { readonly username: string; readonly password: string }, intent: "fill" | "login" | "signup", details?: BrowserContract.SignupData) {
		const current = contents();
		if (current.isDestroyed() || current.isLoadingMainFrame() || !origin.startsWith("https://") || !URL.canParse(current.getURL()) || new URL(current.getURL()).origin !== origin) {
			return yield* new Browser.Failed({ reason: "A página mudou. Confira o endereço e tente de novo.", unsent: true });
		}
		state.manual = true;
		const sent = yield* exchange(current, "fill-login", { origin, username, password, intent, details });
		if (sent !== true) {
			return yield* new Browser.Failed({ reason: "Confira se os dados correspondem ao formulário e às regras de senha do site.", unsent: true });
		}
		if (intent !== "fill") {
			yield* settleLogin;
		}
	});

	const opened: Browser.View = {
		locations,
		loginReady: (origin) => exchange(contents(), "login-ready", {}).pipe(Effect.map((result) => result === origin), Effect.orElseSucceed(() => false)),
		registration,
		enter,
		login: Effect.fnUntraced(function* (origin: string, sealed: string) {
			if (attempts.has(origin) || !sealed.startsWith(Vault.AUTOMATIC)) {
				return yield* failed("Conclua o login manualmente.");
			}
			attempts.add(origin);
			const login = yield* Vault.unlock(profile, origin, null, sealed).pipe(Effect.mapError(() => failed("Login indisponível.")));
			yield* enter(origin, login, "login");
		}),
		open: (url) => Effect.tryPromise({
			try: () => contents().loadURL(url),
			catch: (error) => failed(`A página não abriu: ${error instanceof Error ? error.message : String(error)}`),
		}).pipe(Effect.andThen(settle(AFTER_LOAD))),
		read: Effect.gen(function* () {
			const result = Snapshot.read(yield* send("Accessibility.getFullAXTree"), state.manual);
			if (Option.isNone(result)) {
				return yield* failed("A página veio num formato que o mimo não entende.");
			}
			const { snapshot, allowPhoto } = result.value;
			const page = { url: contents().getURL(), title: contents().getTitle(), snapshot };
			return { page, photo: allowPhoto ? yield* photo : null };
		}),
		click,
		fill: Effect.fn("Page.fill")(function* (ref: string, text: string) {
			yield* click(ref);
			const current = contents();
			current.sendInputEvent({ type: "keyDown", keyCode: "a", modifiers: [SELECT_ALL] });
			current.sendInputEvent({ type: "keyUp", keyCode: "a", modifiers: [SELECT_ALL] });
			yield* Effect.promise(() => current.insertText(text));
			yield* settle(AFTER_ACT);
		}),
		press: (key) => Effect.sync(() => {
			contents().sendInputEvent({ type: "keyDown", keyCode: key });
			contents().sendInputEvent({ type: "keyUp", keyCode: key });
		}).pipe(Effect.andThen(settle(AFTER_LOAD))),
		scroll: (direction) => send("Input.dispatchMouseEvent", {
			type: "mouseWheel",
			x: Math.round(WIDTH / 2),
			y: Math.round(HEIGHT / 2),
			deltaX: 0,
			deltaY: direction === "down" ? SCROLL_STEP : -SCROLL_STEP,
		}).pipe(Effect.andThen(settle(AFTER_ACT))),
		present: (open, asking, editing) => Effect.sync(() => {
			state.editing = editing;
			view.setVisible(!editing);
			Option.map(state.popup, (popup) => popup.setVisible(!editing));
			state.shown = open;
			state.asking = asking;
			place();
			if (open) {
				state.manual = true;
				if (editing) {
					window.webContents.focus();
				} else {
					contents().focus();
				}
				return;
			}
			save();
		}),
	};
	return { view: opened, close };
};

const inspect = (profile: BrowserContract.ProfileId) => Effect.tryPromise({
	try: async () => {
		const cookies = await session.fromPartition(partitionOf(profile)).cookies.get({ secure: true, httpOnly: true, session: false });
		const domains = cookies.map((cookie) => cookie.domain?.replace(/^\./u, "") ?? "");
		return {
			google: domains.filter((domain) => domain === "google.com" || domain === "accounts.google.com").length,
			domains: new Set(domains).size,
		};
	},
	catch: () => failed("Não consegui verificar os sites do perfil."),
}).pipe(Effect.catch(() => Effect.logWarning("browser.profile_inspection_failed").pipe(Effect.as({ google: 0, domains: 0 }))));

const erase = (profile: BrowserContract.ProfileId, origin?: string) => wipe(partitionOf(profile), origin);

const wipe = (partition: string, origin?: string) => Effect.tryPromise({
	try: async () => {
		const target = session.fromPartition(partition);
		if (origin !== undefined) {
			await target.clearData({ origins: [origin], originMatchingMode: "origin-in-all-contexts" });
			return;
		}
		await target.clearStorageData();
		await target.clearCache();
		await target.clearAuthCache();
	},
	catch: (error) => failed(`Não consegui apagar os dados do perfil: ${String(error)}`),
});

export const layer = Layer.effect(Browser.Views, Effect.gen(function* () {
	const window = yield* Window.Service;
	yield* wipe(LEGACY_PARTITION).pipe(Effect.ignore);
	return Browser.Views.of({
		inspect,
		make: (profile) => Effect.acquireRelease(Effect.sync(() => make(window.window, profile)), (page) => page.close).pipe(Effect.map((page) => page.view)),
		erase,
	});
}));
