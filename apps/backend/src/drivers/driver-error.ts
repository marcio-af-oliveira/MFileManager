export type DriverErrorCode =
  | "AUTH_FAILED"
  | "TWO_FACTOR_REQUIRED"
  | "RATE_LIMITED"
  | "PERMISSION_DENIED"
  | "PATH_NOT_FOUND"
  | "QUOTA_EXCEEDED"
  | "UNREACHABLE"
  | "TLS_ERROR"
  | "INVALID_CONFIG"
  | "UNKNOWN";

export class DriverError extends Error {
  constructor(
    readonly code: DriverErrorCode,
    message: string
  ) {
    super(message);
    this.name = "DriverError";
  }
}

export const describeError = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const NETWORK_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "EPIPE"]);
const TLS_CODE_PATTERN = /CERT|SSL|TLS/i;

// Maps Node socket and TLS failures to typed errors. Returns null for anything else.
export const classifyNodeError = (error: unknown): DriverError | null => {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code !== "string") {
    return null;
  }
  if (TLS_CODE_PATTERN.test(code)) {
    return new DriverError("TLS_ERROR", `TLS error (${code}): ${describeError(error)}`);
  }
  if (NETWORK_CODES.has(code)) {
    return new DriverError("UNREACHABLE", `Host unreachable (${code}): ${describeError(error)}`);
  }
  return null;
};

export const toDriverError = (error: unknown): DriverError => {
  if (error instanceof DriverError) {
    return error;
  }
  return classifyNodeError(error) ?? new DriverError("UNKNOWN", describeError(error));
};
