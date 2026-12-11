import { Rpcs } from "@mimo/contracts/rpcs";
import * as Layer from "effect/Layer";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Port from "./port.ts";

export const layer = RpcServer.layer(Rpcs).pipe(
	Layer.provide(RpcServer.layerProtocolSocketServer),
	Layer.provide(RpcSerialization.layerJson),
	Layer.provide(Port.layer),
);
