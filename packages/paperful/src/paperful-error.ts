// The errors the SDK throws. PaperfulError carries the API's own error
// body (api.md, Errors); the other two are raised before or around a
// response. Classes only here, for instanceof checks in caller code.
export type PaperfulErrorFields = {
  readonly status: number;
  readonly type: string;
  readonly code: string;
  readonly message: string;
  readonly param: string | null;
  readonly docURL: string | null;
  readonly requestID: string | null;
};

export class PaperfulError extends Error {
  readonly status: number;
  readonly type: string;
  readonly code: string;
  readonly param: string | null;
  readonly docURL: string | null;
  readonly requestID: string | null;

  constructor(fields: PaperfulErrorFields) {
    super(fields.message);
    this.name = 'PaperfulError';
    this.status = fields.status;
    this.type = fields.type;
    this.code = fields.code;
    this.param = fields.param;
    this.docURL = fields.docURL;
    this.requestID = fields.requestID;
  }
}

// No response arrived (network failure or timeout) after every retry.
export class PaperfulConnectionError extends Error {
  constructor(message: string, options?: { readonly cause: unknown }) {
    super(message, options);
    this.name = 'PaperfulConnectionError';
  }
}

export const WEBHOOK_FAILURES = ['missing_headers', 'timestamp_invalid', 'timestamp_outside_tolerance', 'secret_invalid', 'no_matching_signature', 'body_invalid'] as const;
export type WebhookFailure = (typeof WEBHOOK_FAILURES)[number];

export class PaperfulWebhookError extends Error {
  readonly reason: WebhookFailure;

  constructor(reason: WebhookFailure) {
    super(`Webhook not verified: ${reason}.`);
    this.name = 'PaperfulWebhookError';
    this.reason = reason;
  }
}
