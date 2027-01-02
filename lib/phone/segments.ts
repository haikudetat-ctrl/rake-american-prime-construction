import { SegmentedMessage } from "sms-segments-calculator";

// How many SMS segments a text will be sent (and billed) as.
//
// The rules are fiddly enough to borrow rather than rewrite: 160 characters
// in one text but 153 in each part of a longer one, some characters (€ [ ] ~)
// counting double, and one emoji switching the whole message to an encoding
// that fits 70. This is Twilio's own calculator (MIT), the one behind their
// public segment tool, and the only place it is imported, so replacing or
// removing it is a one-file change.
//
// It weighs about 12 KB gzipped (mostly a grapheme table), so the composer
// loads this module on demand, and only once a text is long enough to matter.

export type Segments = {
  /** Texts the carrier will bill for. */
  count: number;
  /** True when a character outside the basic SMS alphabet (an emoji, say) shortened every part. */
  unicode: boolean;
};

/**
 * Counts as Twilio will with Smart Encoding on, which swaps curly quotes, long
 * dashes and similar look-alikes for plain ones before sending. Smart Encoding
 * is a Messaging Service setting (Content settings). If it is ever turned off,
 * a text with those characters can cost more parts than this says.
 */
export function countSegments(text: string): Segments {
  const message = new SegmentedMessage(text, "auto", true);
  return { count: message.segmentsCount, unicode: message.encodingName === "UCS-2" };
}
