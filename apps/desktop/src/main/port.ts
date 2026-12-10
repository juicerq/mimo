import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NetAddress from "effect/net/NetAddress";
import * as Queue from "effect/Queue";
import * as Socket from "effect/socket/Socket";
import * as SocketServer from "effect/socket/SocketServer";
import { ipcMain, type IpcMainEvent, type MessagePortMain } from "electron";
import * as Window from "./window.ts";

type Listener = (event: Socket.WebSocketEvent) => void;
type Kind = "open" | "message" | "error" | "close";

const socketOf = (port: MessagePortMain): Socket.WebSocketLike => {
	const listeners = new Map<Kind, Set<Listener>>();
	const state = { open: true };
	const pending: Socket.WebSocketEvent[] = [];
	const emit = (kind: Kind, event: Socket.WebSocketEvent) => {
		const current = listeners.get(kind);
		if (kind === "message" && (current === undefined || current.size === 0)) {
			pending.push(event);
			return;
		}
		for (const listener of current ?? []) {
			listener(event);
		}
	};
	port.on("message", (event) => emit("message", { type: "message", data: event.data }));
	port.on("close", () => {
		state.open = false;
		emit("close", { type: "close", code: 1000, reason: "" });
	});
	port.start();
	return {
		get readyState() {
			if (state.open) {
				return 1;
			}
			return 3;
		},
		addEventListener: (kind, listener, options) => {
			const wrapped: Listener = options?.once === true
				? (event) => {
					listeners.get(kind)?.delete(wrapped);
					listener(event);
				}
				: listener;
			const set = listeners.get(kind) ?? new Set();
			set.add(wrapped);
			listeners.set(kind, set);
			if (kind === "message") {
				for (const event of pending.splice(0)) {
					emit("message", event);
				}
			}
		},
		removeEventListener: (kind, listener) => {
			listeners.get(kind)?.delete(listener);
		},
		close: () => {
			state.open = false;
			port.close();
		},
		send: (data) => port.postMessage(data),
	};
};

export const layer = Layer.effect(SocketServer.SocketServer, Effect.gen(function* () {
	const { window } = yield* Window.Service;
	const ports = yield* Queue.unbounded<MessagePortMain>();
	yield* Effect.acquireRelease(
		Effect.sync(() => {
			const listener = (event: IpcMainEvent) => {
				if (event.sender !== window.webContents) {
					return;
				}
				for (const port of event.ports) {
					Queue.offerUnsafe(ports, port);
				}
			};
			ipcMain.on("rpc", listener);
			return listener;
		}),
		(listener) => Effect.sync(() => ipcMain.off("rpc", listener)),
	);
	return SocketServer.SocketServer.of({
		address: NetAddress.unixPathAddress("electron-message-port"),
		run: (handler) => Effect.gen(function* () {
			const scope = yield* Effect.scope;
			while (true) {
				const port = yield* Queue.take(ports);
				yield* Socket.fromWebSocket(Effect.succeed(socketOf(port)), { disableReconnects: true }).pipe(
					Effect.flatMap(handler),
					Effect.catchCause((cause) => Effect.logError("Renderer connection failed", cause)),
					Effect.scoped,
					Effect.forkIn(scope),
				);
			}
		}).pipe(Effect.scoped),
	});
}));
