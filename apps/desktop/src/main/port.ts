import * as Port from "@mimo/contracts/port";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NetAddress from "effect/net/NetAddress";
import * as Queue from "effect/Queue";
import * as Socket from "effect/socket/Socket";
import * as SocketServer from "effect/socket/SocketServer";
import { ipcMain, type IpcMainEvent, type MessagePortMain } from "electron";
import * as Window from "./window.ts";

const socketOf = (port: MessagePortMain) => Port.socketOf({
	listen: (received, closed) => {
		port.on("message", (event) => received(event.data));
		port.on("close", closed);
		port.start();
	},
	send: (data) => port.postMessage(data),
	close: () => port.close(),
});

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
					Effect.catchCause((cause) => Effect.logError("renderer.connection_failed", cause)),
					Effect.scoped,
					Effect.forkIn(scope),
				);
			}
		}).pipe(Effect.scoped),
	});
}));
