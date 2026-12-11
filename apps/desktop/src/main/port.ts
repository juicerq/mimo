import * as Port from "@mimo/contracts/port";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NetAddress from "effect/net/NetAddress";
import * as Queue from "effect/Queue";
import * as Socket from "effect/socket/Socket";
import * as SocketServer from "effect/socket/SocketServer";
import type { MessagePortMain } from "electron";
import * as Early from "./early.ts";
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
	yield* Window.Service;
	const ports = yield* Queue.unbounded<MessagePortMain>();
	yield* Effect.acquireRelease(
		Effect.sync(() => Early.receive((port) => Queue.offerUnsafe(ports, port))),
		(release) => Effect.sync(release),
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
