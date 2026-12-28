export class DomainError extends Error {
	readonly code: string;

	constructor(message: string, code = "DOMAIN_ERROR") {
		super(message);
		this.name = "DomainError";
		this.code = code;
	}
}

export class ValidationError extends DomainError {
	constructor(message: string) {
		super(message, "VALIDATION_ERROR");
		this.name = "ValidationError";
	}
}

export class InfrastructureError extends DomainError {
	constructor(message: string) {
		super(message, "INFRASTRUCTURE_ERROR");
		this.name = "InfrastructureError";
	}
}
