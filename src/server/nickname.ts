import {
  RegExpMatcher,
  englishDataset,
  englishRecommendedTransformers,
} from "obscenity";

export const MIN_NICKNAME_LENGTH = 3;
export const MAX_NICKNAME_LENGTH = 20;

const ALLOWED_NICKNAME_REGEX = /^[A-Za-z0-9 _-]+$/;
const HAS_ALPHANUMERIC_REGEX = /[A-Za-z0-9]/;
const SEPARATOR_REGEX = /[ _-]+/g;

const RESERVED_NICKNAMES: ReadonlySet<string> = new Set([
  "admin",
  "administrator",
  "mod",
  "moderator",
  "system",
  "support",
  "staff",
  "official",
  "owner",
  "root",
]);

const NOT_ALLOWED_ERROR = "That nickname isn't allowed.";

const profanityMatcher = new RegExpMatcher({
  ...englishDataset.build(),
  ...englishRecommendedTransformers,
});

export type NicknameValidationResult =
  | { valid: true; nickname: string | null }
  | { valid: false; error: string };

/**
 * Trims surrounding whitespace and collapses internal whitespace runs to a single space.
 */
export function normalizeNickname(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

function isReservedNickname(normalized: string): boolean {
  const lower = normalized.toLowerCase();
  const stripped = lower.replace(SEPARATOR_REGEX, "");
  if (RESERVED_NICKNAMES.has(stripped)) {
    return true;
  }
  const tokens = lower.split(SEPARATOR_REGEX).filter(Boolean);
  return tokens.some((token) => RESERVED_NICKNAMES.has(token));
}

function containsProfanity(normalized: string): boolean {
  if (profanityMatcher.hasMatch(normalized)) {
    return true;
  }
  const stripped = normalized.replace(SEPARATOR_REGEX, "");
  return stripped.length > 0 && profanityMatcher.hasMatch(stripped);
}

/**
 * Validates and normalizes an optional player nickname.
 * Null, undefined, or whitespace-only strings represent opting out (nickname: null).
 */
export function validateNickname(raw: unknown): NicknameValidationResult {
  if (raw === null || raw === undefined) {
    return { valid: true, nickname: null };
  }

  if (typeof raw !== "string") {
    return { valid: false, error: "Nickname must be a string." };
  }

  if (raw.trim().length === 0) {
    return { valid: true, nickname: null };
  }

  const normalized = normalizeNickname(raw);

  if (normalized.length < MIN_NICKNAME_LENGTH || normalized.length > MAX_NICKNAME_LENGTH) {
    return {
      valid: false,
      error: `Nickname must be between ${MIN_NICKNAME_LENGTH} and ${MAX_NICKNAME_LENGTH} characters.`,
    };
  }

  if (!ALLOWED_NICKNAME_REGEX.test(normalized)) {
    return {
      valid: false,
      error: "Nickname may only contain letters, numbers, spaces, underscores, and hyphens.",
    };
  }

  if (!HAS_ALPHANUMERIC_REGEX.test(normalized)) {
    return {
      valid: false,
      error: "Nickname must contain at least one letter or number.",
    };
  }

  if (isReservedNickname(normalized) || containsProfanity(normalized)) {
    return { valid: false, error: NOT_ALLOWED_ERROR };
  }

  return { valid: true, nickname: normalized };
}
