declare module "@novnc/novnc" {
	export interface RFBOptions {
		shared?: boolean;
		repeaterID?: string;
		credentials?: {
			username?: string;
			password?: string;
			target?: string;
		};
		wsProtocols?: string[];
	}

	export default class RFB {
		scaleViewport: boolean;
		resizeSession: boolean;
		clipViewport: boolean;
		qualityLevel: number;
		compressionLevel: number;
		focusOnClick: boolean;
		background: string;
		constructor(target: HTMLElement, url: string, options?: RFBOptions);
		addEventListener(type: string, listener: (event: CustomEvent) => void): void;
		removeEventListener(type: string, listener: (event: CustomEvent) => void): void;
		disconnect(): void;
		focus(): void;
		blur(): void;
		sendCredentials(credentials: { username?: string; password?: string }): void;
		clipboardPasteFrom(text: string): void;
		sendCtrlAltDel(): void;
	}
}
