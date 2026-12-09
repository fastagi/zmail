/**
 * Cheap pre-check for a one-time code: a word that names one. The reader imports only this, and
 * loads the extractor and its card when it matches, so other mail pays nothing for the feature.
 */
export const VERIFICATION_HINT_RE =
  /\b(?:code|otp|passcode|pin|one[- ]time|verification)\b|\u9a8c\u8bc1\u7801|\u6821\u9a8c\u7801|\u52a8\u6001\u7801|\u5b89\u5168\u7801|\u786e\u8ba4\u7801/iu;
