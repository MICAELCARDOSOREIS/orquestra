import type { DetailedHTMLProps, HTMLAttributes } from "react";
import type { OrquestraApi } from "../../shared/types.ts";

declare global {
	interface Window {
		orquestra: OrquestraApi;
	}
}

declare module "react" {
	namespace JSX {
		interface IntrinsicElements {
			webview: DetailedHTMLProps<
				HTMLAttributes<HTMLElement> & {
					src?: string;
					partition?: string;
					allowpopups?: string;
				},
				HTMLElement
			>;
		}
	}
}

export {};
