/**
 * ExtensionError and the MAILCHIMP_* codes emitted by src/outbound.ts.
 * Extension-emitted errors use the `<SLUG_SCREAMING_CASE>_*` prefix; gateway-substrate
 * errors use `K9O_*`.
 */

export class ExtensionError extends Error {
  constructor(
    public readonly code: string,
    message?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message ?? code);
    this.name = "ExtensionError";
  }
}

export const MailchimpErrorCode = {
  VALIDATION_ERROR: "MAILCHIMP_VALIDATION_ERROR",
  AUTH_FAILED: "MAILCHIMP_AUTH_FAILED",
  NOT_FOUND: "MAILCHIMP_NOT_FOUND",
  RATE_LIMITED: "MAILCHIMP_RATE_LIMITED",
  API_ERROR: "MAILCHIMP_API_ERROR",
  CREDENTIAL_BROKER_UNAVAILABLE: "MAILCHIMP_CREDENTIAL_BROKER_UNAVAILABLE",
  /**
   * HTTP 422 (spec section 7). Reserved for `email.send`, which is NOT built: Mandrill authenticates with its key inside the
   * JSON request body, which no platform credential shape can inject, and an extension may not hold the key. Nothing emits
   * this code until a body-key credential shape exists and the Mandrill role is declared (see manifest.ts).
   */
  SEND_DISABLED: "MAILCHIMP_SEND_DISABLED",
} as const;
