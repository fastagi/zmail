/**
 * Cheap pre-check for key facts: a currency or a word that sets a date. The reader imports only
 * this, and loads the extractor and its chips when it matches, so other mail pays nothing.
 */
export const KEY_FACTS_HINT_RE =
  /[$€£¥￥]|\b(?:usd|eur|gbp|rmb|cny|due|deadline|by|before|until|expires?)\b|元|截止|到期|最晚|请于|请在|须于/iu;
