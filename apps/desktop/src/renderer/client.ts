import * as Port from "@mimo/contracts/port";
import { Rpcs } from "@mimo/contracts/rpcs";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import type * as RpcClientError from "effect/rpc/RpcClientError";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";

const connect = Effect.sync(() => {
	const { port1, port2 } = new MessageChannel();
	window.postMessage("rpc", "*", [port2]);
	return Port.socketOf({
		listen: (received) => {
			port1.addEventListener("message", (event) => received(event.data));
			port1.start();
		},
		send: (data) => port1.postMessage(data),
		close: () => port1.close(),
	});
});

export class Client extends Context.Service<Client, RpcClient.FromGroup<typeof Rpcs, RpcClientError.RpcClientError>>()("Client.Client") {}

const socket = Layer.effect(Socket.Socket, Socket.fromWebSocket(connect, { disableReconnects: true }));

export const layer = Layer.effect(Client, RpcClient.make(Rpcs)).pipe(
	Layer.provide(RpcClient.layerProtocolSocket()),
	Layer.provide(socket),
	Layer.provide(RpcSerialization.layerJson),
);
