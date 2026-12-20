export type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 429;

/** An expected failure whose message is safe to show to the client. */
export class ApiError extends Error {
  readonly status: ErrorStatus;
  readonly code: string;

  constructor(status: ErrorStatus, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export const notFound = (what: string): ApiError =>
  new ApiError(404, "not_found", `${what} not found.`);
