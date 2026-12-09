/**
 * Cheap pre-check for key facts: a currency or a word that sets a date. The reader imports only
 * this, and loads the extractor and its chips when it matches, so other mail pays nothing.
 */
export const KEY_FACTS_HINT_RE =
  /[$€£¥\uffe5]|\b(?:usd|eur|gbp|rmb|cny|due|deadline|by|before|until|expires?)\b|\u5143|\u622a\u6b62|\u5230\u671f|\u6700\u665a|\u8bf7\u4e8e|\u8bf7\u5728|\u987b\u4e8e/iu;
