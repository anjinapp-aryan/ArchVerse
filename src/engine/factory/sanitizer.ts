const UNSAFE_HTML_TAG_REGEX =
  /<\s*\/?\s*(script|iframe|object|embed|style|svg|math|link|meta|form|input|button|a|img)\b[^>]*>/gi;
const EVENT_HANDLER_REGEX = /\bon[a-z]{2,20}\s*=/i;
const UNSAFE_URI_REGEX = /\b(javascript|vbscript|data)\s*:/i;
const CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Checks whether AI-supplied or user-supplied text contains executable scripts,
 * inline event handlers, raw dangerous HTML elements, or unsafe URI schemes.
 */
export function containsUnsafeMarkupOrScript(value: string): boolean {
  if (UNSAFE_HTML_TAG_REGEX.test(value)) {
    UNSAFE_HTML_TAG_REGEX.lastIndex = 0;
    return true;
  }
  UNSAFE_HTML_TAG_REGEX.lastIndex = 0;
  if (EVENT_HANDLER_REGEX.test(value)) {
    return true;
  }
  if (UNSAFE_URI_REGEX.test(value)) {
    return true;
  }
  return false;
}

/**
 * Strips non-printable control characters and unsafe HTML/script tags,
 * normalizing whitespace while preserving clean prose.
 */
export function sanitizeGeneratedText(
  input: string,
  maxLength = 2000
): string {
  const withoutControls = input.replace(CONTROL_CHARS_REGEX, "");
  const withoutDangerousTags = withoutControls
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "")
    .replace(UNSAFE_HTML_TAG_REGEX, "")
    .replace(UNSAFE_URI_REGEX, "blocked-uri:");

  const trimmed = withoutDangerousTags.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  return trimmed.slice(0, maxLength).trimEnd();
}

/**
 * Allows only `https://` (or local relative `/`) URLs; rejects `javascript:`,
 * `data:`, `vbscript:`, `file:`, and arbitrary non-HTTPS protocols.
 */
export function sanitizeExternalUrl(url: string): string | null {
  const cleaned = sanitizeGeneratedText(url, 512);
  if (!cleaned) {
    return null;
  }
  if (cleaned.startsWith("/")) {
    return cleaned.startsWith("//") ? null : cleaned;
  }
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Converts a topic string into a canonical lowercase kebab-case slug suitable
 * for deterministic IDs.
 */
export function slugifyTopic(topic: string, maxLength = 48): string {
  const base = topic
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/, "");
  return base.length >= 3 ? base : "architecture-lesson";
}

/**
 * Recursively scans an arbitrary JSON payload for dangerous script/HTML strings
 * and returns offending dot-paths if any unsafe strings exist.
 */
export function findUnsafeStringsInPayload(
  value: unknown,
  pathPrefix = "root",
  depth = 0
): string[] {
  if (depth > 14 || value === null || value === undefined) {
    return [];
  }
  if (typeof value === "string") {
    return containsUnsafeMarkupOrScript(value) ? [pathPrefix] : [];
  }
  if (Array.isArray(value)) {
    const findings: string[] = [];
    for (let i = 0; i < value.length; i++) {
      findings.push(
        ...findUnsafeStringsInPayload(
          value[i],
          `${pathPrefix}[${i}]`,
          depth + 1
        )
      );
      if (findings.length >= 12) break;
    }
    return findings;
  }
  if (typeof value === "object") {
    const findings: string[] = [];
    for (const [key, entry] of Object.entries(value)) {
      findings.push(
        ...findUnsafeStringsInPayload(
          entry,
          `${pathPrefix}.${key}`,
          depth + 1
        )
      );
      if (findings.length >= 12) break;
    }
    return findings;
  }
  return [];
}
