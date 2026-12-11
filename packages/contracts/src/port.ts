import type * as Socket from "effect/socket/Socket";

export interface Port {
	readonly listen: (received: (data: unknown) => void, closed: () => void) => void;
	readonly send: (data: unknown) => void;
	readonly close: () => void;
}

type Listener = (event: Socket.WebSocketEvent) => void;
type Kind = "open" | "message" | "error" | "close";

export const socketOf = (port: Port): Socket.WebSocketLike => {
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
	const closed = () => {
		if (!state.open) {
			return;
		}
		state.open = false;
		emit("close", { type: "close", code: 1000, reason: "" });
	};
	port.listen((data) => emit("message", { type: "message", data }), closed);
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
			port.close();
			closed();
		},
		send: (data) => port.send(data),
	};
};
