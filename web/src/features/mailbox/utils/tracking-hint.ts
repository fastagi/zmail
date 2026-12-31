/**
 * Cheap pre-check for a shipping notice. The reader tests this before it loads the tracking chip,
 * so other mail costs nothing more. The Chinese words are written as escapes to keep the source
 * English-only: \u5feb\u9012 courier, \u8fd0\u5355 waybill, \u7269\u6d41 logistics.
 */
export const TRACKING_HINT_RE =
  /tracking|shipped|shipment|on its way|out for delivery|\u5feb\u9012|\u8fd0\u5355|\u7269\u6d41/iu;
