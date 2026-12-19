export type CaptureFailure = "activation" | "unsupported" | "insecure" | "dismissed" | "failed";

function errorName(error: unknown): string {
  if (!error || typeof error !== "object" || !("name" in error)) return "";
  return String(error.name);
}

function errorMessage(error: unknown): string {
  if (!error || typeof error !== "object" || !("message" in error)) return "";
  return String(error.message);
}

/**
 * A brand-new tab does not inherit the click that opened the share link.
 * getDisplayMedia then rejects immediately, before any picker is shown.
 * That is an activation failure, not the person dismissing the prompt.
 * A slow NotAllowedError is the picker being closed.
 */
export function classifyCaptureFailure(error: unknown, elapsedMs: number): CaptureFailure {
  const name = errorName(error);
  const message = errorMessage(error);
  if (name === "SecurityError" || /secure context|https|insecure/i.test(message)) return "insecure";
  if (name === "NotSupportedError" || name === "TypeError") return "unsupported";
  if (/user gesture|user activation|transient activation/i.test(message)) return "activation";
  if (name === "NotAllowedError" && elapsedMs < 300 && !/denied by user|user denied|dismiss/i.test(message)) {
    return "activation";
  }
  if (name === "NotAllowedError" || name === "AbortError") return "dismissed";
  return "failed";
}
