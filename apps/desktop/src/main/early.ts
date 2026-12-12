import { BrowserWindow, ipcMain, nativeTheme, protocol, shell, type IpcMainEvent, type MessagePortMain } from "electron";
import { extname, join } from "node:path";

const IMAGE_SCHEME = "mimo-image";
const APP_SCHEME = "mimo-app";
const APP_HOST = "renderer";
const RENDERER = join(import.meta.dirname, "../renderer");

export function claim(): void {
	protocol.registerSchemesAsPrivileged([
		{ scheme: IMAGE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
		{ scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
	]);
}

const serve = () => protocol.registerFileProtocol(APP_SCHEME, (request, respond) => {
	const file = join(RENDERER, decodeURIComponent(new URL(request.url).pathname));
	if (!file.startsWith(RENDERER)) {
		respond({ statusCode: 404 });
		return;
	}
	respond({ path: file });
	scripts.left.delete(extname(file));
	if (scripts.left.size === 0) {
		setImmediate(scripts.served);
	}
});

type Handler = (request: Request) => Response | Promise<Response>;

const waiting: (() => void)[] = [];
const pictures: { handler: Handler | undefined } = { handler: undefined };

const deferImages = () => protocol.handle(IMAGE_SCHEME, (request) => {
	const ready = pictures.handler;
	if (ready !== undefined) {
		return ready(request);
	}
	return new Promise<Response>((resolve) => {
		waiting.push(() => resolve(Promise.resolve(pictures.handler?.(request) ?? new Response("", { status: 404 }))));
	});
});

export const images = (handler?: Handler): void => {
	pictures.handler = handler;
	for (const resume of waiting.splice(0)) {
		resume();
	}
};

const scripts: { served: () => void; left: Set<string> } = { served: () => {}, left: new Set([".js", ".css"]) };
export const served = new Promise<void>((resolve) => {
	scripts.served = resolve;
});

const pending: MessagePortMain[] = [];
const state: { window: BrowserWindow | undefined; deliver: ((port: MessagePortMain) => void) | undefined } = { window: undefined, deliver: undefined };

const open = (): BrowserWindow => {
	const window = new BrowserWindow({
		show: false,
		width: 1100,
		height: 720,
		minWidth: 720,
		minHeight: 400,
		frame: false,
		title: "mimo",
		icon: join(import.meta.dirname, "../../resources/icon.png"),
		backgroundColor: nativeTheme.shouldUseDarkColors ? "#0a0a0a" : "#ffffff",
		webPreferences: { preload: join(import.meta.dirname, "../preload/index.cjs"), v8CacheOptions: "bypassHeatCheck" },
	});
	window.maximize();
	window.show();
	window.webContents.on("will-navigate", (event) => event.preventDefault());
	window.webContents.setWindowOpenHandler(({ url }) => {
		if (/^https?:\/\//u.test(url)) {
			void shell.openExternal(url);
		}
		return { action: "deny" };
	});
	ipcMain.on("rpc", (event: IpcMainEvent) => {
		if (event.sender !== window.webContents) {
			return;
		}
		for (const port of event.ports) {
			if (state.deliver === undefined) {
				pending.push(port);
			} else {
				state.deliver(port);
			}
		}
	});
	deferImages();
	const devServer = process.env["ELECTRON_RENDERER_URL"];
	if (devServer !== undefined && devServer !== "") {
		scripts.served();
		void window.loadURL(devServer);
	} else {
		serve();
		void window.loadURL(`${APP_SCHEME}://${APP_HOST}/index.html`);
	}
	return window;
};

export const window = (): BrowserWindow => {
	state.window ??= open();
	return state.window;
};

export const receive = (deliver: (port: MessagePortMain) => void): (() => void) => {
	state.deliver = deliver;
	for (const port of pending.splice(0)) {
		deliver(port);
	}
	return () => {
		state.deliver = undefined;
	};
};
