// Image checks on the server: teacher photos (DESIGN.md §11), the club journal's covers (§11.1)
// and the home page banner (§11.2).
//
// The browser resizes the image on a canvas and always sends a JPEG as base64. The server
// decodes it strictly, caps it (512,000 bytes for a photo, 307,200 for each cover, 460,800 and
// 184,320 for the banner's two files), and accepts only a JPEG whose frame header (SOF) says it is
// at most 1,600 pixels on each side (2,000 for the banner's large file). It never trusts a
// declared type or file name. The work is linear and small: the photo route runs within the
// Workers Free CPU limit.

/** Largest accepted photo, in bytes after decoding. */
export const MAX_IMAGE_BYTES = 512000;
/** Largest accepted width and height by default, in pixels (the editor UI sends a photo of at most 800). */
export const MAX_IMAGE_SIDE = 1600;

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

// Thai messages for `fields.image` (and, with the file's size before them, `fields.cover` and `fields.banner`).
const MESSAGES = {
  missing: 'กรุณาเลือกรูปภาพ',
  malformed: 'ไฟล์รูปภาพไม่ถูกต้อง กรุณาเลือกรูปใหม่',
  tooLarge: (maxBytes) => `รูปภาพต้องมีขนาดไม่เกิน ${Math.floor(maxBytes / 1024).toLocaleString('en-US')} KB`,
  type: 'รองรับเฉพาะรูปภาพแบบ JPEG',
  dimensions: (maxSide) => `รูปภาพกว้างหรือสูงเกิน ${maxSide.toLocaleString('en-US')} พิกเซล กรุณาเลือกรูปใหม่`,
};

/** The longest base64 text that can decode to `maxBytes` bytes. */
function maxBase64Length(maxBytes) {
  return Math.ceil(maxBytes / 3) * 4;
}

/**
 * Decodes standard base64 strictly: only A–Z a–z 0–9 + /, length a multiple of 4, padding only
 * at the end, and canonical. atob() throws on characters outside the alphabet; the btoa()
 * round trip then refuses whitespace (which atob skips), missing or extra padding and non-zero
 * padding bits. There is no regular expression: on a 680 KB text that is the slow part.
 * Returns a Uint8Array, or null when the text is not strict base64.
 */
export function decodeBase64Strict(text) {
  if (typeof text !== 'string' || text.length % 4 !== 0) return null;
  let binary;
  try {
    binary = atob(text);
  } catch {
    return null;
  }
  if (btoa(binary) !== text) return null;
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Encodes bytes as standard base64. */
export function bytesToBase64(bytes) {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

/** Identifies JPEG, PNG or WebP by magic bytes. Returns { ext, mime } or null. */
export function sniffImageType(bytes) {
  if (!(bytes instanceof Uint8Array)) return null;
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (bytes.length >= PNG_MAGIC.length && PNG_MAGIC.every((value, i) => bytes[i] === value)) {
    return { ext: 'png', mime: 'image/png' };
  }
  // RIFF????WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

// Start-of-frame markers: SOF0–SOF3, SOF5–SOF7, SOF9–SOF11, SOF13–SOF15 (not DHT C4, JPG C8, DAC CC).
const SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/**
 * Width and height from a JPEG's first frame header, or null when the segments before it are not
 * well formed. It walks the marker segments after SOI by their lengths (an Exif or ICC segment
 * is skipped whole) and stops at the frame header; it never reads the compressed image data.
 */
export function jpegDimensions(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 3 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    let marker = bytes[i + 1];
    while (marker === 0xff && i + 2 < bytes.length) marker = bytes[++i + 1]; // fill bytes
    if (marker === 0xd9 || marker === 0xda) return null; // end of image, or scan data, before a frame
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2; // stand-alone markers carry no length
      continue;
    }
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (length < 2 || i + 2 + length > bytes.length) return null;
    if (SOF_MARKERS.has(marker)) {
      if (length < 7) return null;
      const height = (bytes[i + 5] << 8) | bytes[i + 6];
      const width = (bytes[i + 7] << 8) | bytes[i + 8];
      return { width, height };
    }
    i += 2 + length;
  }
  return null;
}

/**
 * Checks an uploaded photo.
 *
 * @param {unknown} imageBase64 the client's base64 text
 * @param {{ maxBytes?: number, maxSide?: number }} [options] the largest file in bytes, and the
 *   largest width and height in pixels
 * @returns {{ ok: true, bytes: Uint8Array, base64: string, ext: string, mime: string, width: number, height: number }
 *         | { ok: false, message: string }} `message` is Thai, for `fields.image`
 */
export function parseImageUpload(imageBase64, { maxBytes = MAX_IMAGE_BYTES, maxSide = MAX_IMAGE_SIDE } = {}) {
  if (typeof imageBase64 !== 'string' || imageBase64.length === 0) {
    return { ok: false, message: MESSAGES.missing };
  }
  // Refuse oversize text before decoding it.
  if (imageBase64.length > maxBase64Length(maxBytes)) return { ok: false, message: MESSAGES.tooLarge(maxBytes) };
  const bytes = decodeBase64Strict(imageBase64);
  if (!bytes) return { ok: false, message: MESSAGES.malformed };
  if (bytes.length > maxBytes) return { ok: false, message: MESSAGES.tooLarge(maxBytes) };
  const type = sniffImageType(bytes);
  // The editor UI always sends the JPEG its canvas made, so PNG and WebP come only from other clients.
  if (!type || type.ext !== 'jpg') return { ok: false, message: MESSAGES.type };
  const size = jpegDimensions(bytes);
  if (!size || size.width < 1 || size.height < 1) return { ok: false, message: MESSAGES.malformed };
  if (size.width > maxSide || size.height > maxSide) return { ok: false, message: MESSAGES.dimensions(maxSide) };
  return { ok: true, bytes, base64: imageBase64, ext: type.ext, mime: type.mime, width: size.width, height: size.height };
}
