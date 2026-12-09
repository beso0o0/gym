export type DomainErrorCode = "NOT_FOUND" | "CONFLICT" | "CLASS_FULL" | "INVALID_STATE";

/** Thrown by the data layer. "Not found" also covers "exists but not yours". */
export class DomainError extends Error {
  constructor(readonly code: DomainErrorCode) {
    super(code);
    this.name = "DomainError";
  }
}
