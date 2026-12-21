/**
 * AgriGo - Anti-Disintermediation & NLP Chat Sanitizer
 * Protects marketplace integrity by intercepting off-platform transaction attempts:
 * - Phone numbers (including spaced / obfuscated digits)
 * - WhatsApp links & usernames
 * - Email addresses (including obfuscated [at] / [dot])
 * - UPI IDs & payment links
 * - Specific physical addresses / meeting bypass cues
 *
 * Used by Freelance platforms (like Upwork, Fiverr) to prevent platform skipping.
 */

const REPLACEMENT_NOTICE = '[🔒 Contact information hidden by AgriGo security to protect direct platform trade]';

// Word-to-digit map for English and Marathi / Hindi number spellings
const WORD_DIGITS = {
  // English
  zero: '0', one: '1', two: '2', three: '3', four: '4',
  five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  // Marathi / Hindi phonetic
  ek: '1', don: '2', teen: '3', char: '4', paach: '5',
  saha: '6', saat: '7', aath: '8', nau: '9', shunya: '0'
};

/**
 * Normalize word numbers into numeric strings to catch obfuscated attempts like:
 * "call me on nine eight two three one zero..."
 */
function normalizeWordDigits(text) {
  let normalized = text;
  for (const [word, digit] of Object.entries(WORD_DIGITS)) {
    const regex = new RegExp(`\\b${word}\\b`, 'gi');
    normalized = normalized.replace(regex, digit);
  }
  return normalized;
}

/**
 * Main sanitization function
 * @param {string} rawText 
 * @returns {{ sanitizedText: string, flagged: boolean, violations: string[] }}
 */
function sanitizeMessage(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    return { sanitizedText: '', flagged: false, violations: [] };
  }

  let text = rawText;
  const violations = [];

  // 1. Check for Standard & Obfuscated Email addresses
  // e.g. user@gmail.com, user [at] gmail [dot] com
  const emailRegex = /([a-zA-Z0-9._%+-]+(?:\s*@\s*|\s*\[at\]\s*|\s*\(at\)\s*)[a-zA-Z0-9.-]+(?:\s*\.\s*|\s*\[dot\]\s*|\s*\(dot\)\s*)[a-zA-Z]{2,})/gi;
  if (emailRegex.test(text)) {
    violations.push('Email address detected');
    text = text.replace(emailRegex, REPLACEMENT_NOTICE);
  }

  // 2. Check for Social / Chat Links (WhatsApp, Telegram, Instagram)
  const socialLinkRegex = /(https?:\/\/|www\.)?(wa\.me|t\.me|instagram\.com|facebook\.com|linkedin\.com)\/[a-zA-Z0-9_.-]+/gi;
  if (socialLinkRegex.test(text)) {
    violations.push('Social messaging link detected');
    text = text.replace(socialLinkRegex, REPLACEMENT_NOTICE);
  }

  // 3. Check for UPI IDs (e.g. mobile@okaxis, user@ybl, name@paytm)
  const upiRegex = /[a-zA-Z0-9.\-_]{2,256}@(okaxis|okhdfcbank|okicici|oksbi|paytm|ybl|ibl|axl|upi|barodampay)/gi;
  if (upiRegex.test(text)) {
    violations.push('UPI ID / payment address detected');
    text = text.replace(upiRegex, REPLACEMENT_NOTICE);
  }

  // 4. Check for Phone Numbers (Indian 10-digit mobile, with or without +91 / 0, spaces, hyphens, dots)
  // Handles spaced patterns: 9 8 2 3 0 1 2 3 4 5 or 9823-012345
  const normalizedForPhone = normalizeWordDigits(text);

  // Matches 10 digits possibly separated by spaces, dots, dashes, parentheses
  const phonePattern = /(?:\+?91[\s.-]?)?(?:0[\s.-]?)?([6-9](?:[\s.-]*\d){9})/g;
  if (phonePattern.test(normalizedForPhone)) {
    violations.push('Phone number detected');
    text = text.replace(phonePattern, REPLACEMENT_NOTICE);
  }

  // 5. Check for Physical Address evasion cues + Pincode
  // e.g. "Pincode 416001", "Flat no 12", "Plot no 45", "Meet me at", "Direct visit"
  const addressCuePattern = /\b(pin\s*code|pincode|postal\s*code)\s*[:=]?\s*\d{6}\b/gi;
  if (addressCuePattern.test(text)) {
    violations.push('Direct postal / pincode address detected');
    text = text.replace(addressCuePattern, '[🔒 Location hidden]');
  }

  const directMeetingCuePattern = /\b(call\s*me\s*at|whatsapp\s*me|contact\s*me\s*on|direct\s*deal|bypass\s*fee|माझा\s*नंबर|फोन\s*करा|कॉल\s*करा)\b/gi;
  if (directMeetingCuePattern.test(text)) {
    violations.push('Off-platform meeting cue detected');
    // Replace cue softly or warn
  }

  return {
    sanitizedText: text,
    flagged: violations.length > 0,
    violations: Array.from(new Set(violations))
  };
}

module.exports = {
  sanitizeMessage,
  REPLACEMENT_NOTICE
};

