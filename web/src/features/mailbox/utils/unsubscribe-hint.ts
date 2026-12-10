/**
 * Cheap pre-check for a mailing-list message: the word for unsubscribing, in English or Chinese
 * (escaped to keep the source English-only). The reader imports only this, and loads the link
 * finder and its chip when it matches.
 */
export const UNSUBSCRIBE_HINT_RE =
  /unsubscribe|opt[- ]?out|\u9000\u8ba2|\u53d6\u6d88\u8ba2\u9605/iu;
