export type ErrorCode = "validation" | "invalid_holder" | "http" | "network" | "timeout";

export class PremiumBondsError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly httpStatus?: number,
  ) {
    super(message);
    this.name = "PremiumBondsError";
  }
}

export const invalid = (message: string): never => {
  throw new PremiumBondsError("validation", message);
};
