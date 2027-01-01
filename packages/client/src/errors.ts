/**
 * (c) Copyright 2026 Uthana, Inc. All Rights Reserved
 */

/** Raised when the API returns an error or when client-side validation fails. */
export class UthanaError extends globalThis.Error {
  /** HTTP status code when from API, or 400 for client-side validation errors. */
  readonly statusCode: number;

  /** Raw message from the API response, or the validation message. */
  readonly apiMessage: string;

  /**
   * Error classification for callers that need to decide whether to retry.
   * - http / graphql / invalid_response / response_too_large: safe to treat as failure
   * - uncertain: operation may have succeeded; inspect existing work before resubmitting
   */
  readonly kind:
    | "http"
    | "graphql"
    | "invalid_response"
    | "response_too_large"
    | "uncertain"
    | "client";

  readonly graphqlError?: { type?: string; details?: Record<string, unknown> };

  constructor(
    statusCode: number,
    message: string,
    kind:
      | "http"
      | "graphql"
      | "invalid_response"
      | "response_too_large"
      | "uncertain"
      | "client" = "http",
    graphqlError?: { type?: string; details?: Record<string, unknown> },
  ) {
    super(`Uthana API error ${statusCode}: ${message}`);
    this.name = "UthanaError";
    this.statusCode = statusCode;
    this.apiMessage = message;
    this.kind = kind;
    if (graphqlError)
      this.graphqlError = { type: graphqlError.type, details: graphqlError.details };
    Object.setPrototypeOf(this, UthanaError.prototype);
  }
}

// These mutations can save or queue a paid result before GraphQL resolves its fields.
const paidFields = ["create_motion_edit_job", "mirror_motion", "create_text_to_motion"];
const rejections = [
  "LoginRequired",
  "RoleRequired",
  "UserAccessRequired",
  "RegionRestricted",
  "JobLimitExceeded",
  "InsufficientBalance",
];

/** Graffle wraps both network failures and individual GraphQL errors. */
export function isAmbiguousTransportError(error: unknown): boolean {
  const seen = new Set<unknown>();
  while (error instanceof Error && !seen.has(error)) {
    seen.add(error);
    if (
      "errors" in error &&
      Array.isArray(error.errors) &&
      error.errors.some((e) => {
        const context = e?.context;
        return (
          paidFields.includes(context?.path?.[0]) &&
          !(
            context.path.length === 1 &&
            (rejections.includes(context.type) ||
              (context.path[0] === "create_motion_edit_job" &&
                context.type === "InvalidMotionEditPrompt"))
          )
        );
      })
    ) {
      return true;
    }
    if ("context" in error && error.context !== null && typeof error.context === "object") {
      const context = error.context;
      if ("hookName" in context && (context.hookName === "encode" || context.hookName === "pack")) {
        return false;
      }
    }
    if (
      error instanceof TypeError ||
      error instanceof SyntaxError ||
      error.name === "AbortError" ||
      error.name === "TimeoutError"
    ) {
      return true;
    }
    error = "cause" in error ? error.cause : undefined;
  }
  return false;
}
