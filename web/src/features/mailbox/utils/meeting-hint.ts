/**
 * Cheap pre-check for a video-meeting link in a message body. The reader tests this before it
 * loads the meeting button, so mail without one costs nothing more.
 */
export const MEETING_HINT_RE =
  /zoom\.us\/|meet\.google\.com\/|teams\.(?:microsoft|live)\.com\/|webex\.com\/|meeting\.tencent\.com\/|vc\.feishu\.cn\//iu;
