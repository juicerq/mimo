import { Rpcs } from "@mimo/contracts/rpcs";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import type * as RpcClientError from "effect/rpc/RpcClientError";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";

type Listener = (event: Socket.WebSocketEvent) => void;
type Kind = "open" | "message" | "error" | "close";

const socketOf = (port: MessagePort): Socket.WebSocketLike => {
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
	port.addEventListener("message", (event) => emit("message", { type: "message", data: event.data }));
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
			emit("close", { type: "close", code: 1000, reason: "" });
		},
		send: (data) => port.postMessage(data),
	};
};

const connect = Effect.sync(() => {
	const { port1, port2 } = new MessageChannel();
	window.postMessage("rpc", "*", [port2]);
	return socketOf(port1);
});

export class Client extends Context.Service<Client, RpcClient.FromGroup<typeof Rpcs, RpcClientError.RpcClientError>>()("mimo/Client") {}

const socket = Layer.effect(Socket.Socket, Socket.fromWebSocket(connect, { disableReconnects: true }));

export const layer = Layer.effect(Client, RpcClient.make(Rpcs)).pipe(
	Layer.provide(RpcClient.layerProtocolSocket()),
	Layer.provide(socket),
	Layer.provide(RpcSerialization.layerJson),
);
