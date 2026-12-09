/**
 * Cheap pre-check for a one-time code: a word that names one. The reader imports only this, and
 * loads the extractor and its card when it matches, so other mail pays nothing for the feature.
 */
export const VERIFICATION_HINT_RE =
  /\b(?:code|otp|passcode|pin|one[- ]time|verification)\b|验证码|校验码|动态码|安全码|确认码/iu;
