/** Errors whose message is safe to show to an MCP caller or the PWA. */
export class ForgeError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly httpStatus = 400,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ForgeError";
  }
}

export const notFound = (what: string) => new ForgeError("not_found", `${what} not found`, 404);
export const forbidden = (message: string) => new ForgeError("forbidden", message, 403);
export const invalid = (message: string, details?: unknown) =>
  new ForgeError("invalid", message, 400, details);
export const conflict = (message: string) => new ForgeError("conflict", message, 409);
