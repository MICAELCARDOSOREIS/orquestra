export interface MobileDevice {
	id: string;
	name: string;
	createdAt: number;
	lastSeenAt: number;
}

export interface MobileAccessStatus {
	enabled: boolean;
	/** Endereço em uso; `null` se não estiver no ar. */
	url: string | null;
	error: string | null;
	devices: MobileDevice[];
}

export interface MobilePairing {
	code: string;
	/** Endereço com o código no fragmento, que não vai ao servidor nem a registros. */
	link: string;
	expiresAt: number;
}
