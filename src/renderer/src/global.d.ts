import type { OrquestraApi } from "../../shared/types.ts";

declare global {
	interface Window {
		orquestra: OrquestraApi;
	}
}

export {};
