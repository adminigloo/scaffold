/**
 * A logo's own width and height in pixels, read from its first bytes — pure.
 *
 * WHY: an email draws the company's logo in its header, and Outlook for
 * Windows ignores CSS sizes: without a `width` and `height` written on the
 * image, a 1200 px upload is drawn 1200 px wide and pushes the whole email
 * off the screen. Knowing the logo's shape lets the email give the size it is
 * drawn at (comms' `emailLogoSize`), so it is never stretched or blown up.
 * Recorded at upload (`setLogo`), where the bytes already are.
 *
 * Only the three types `setLogo` accepts: PNG (the IHDR chunk), JPEG (the
 * first start-of-frame marker) and WebP (VP8, VP8L or VP8X). Reads headers
 * only, every offset bounds-checked: a truncated or odd file gives null, never
 * a throw and never a read past the end. Null just means "size unknown", and
 * the logo is still saved.
 */

export interface ImageSize {
  readonly width: number;
  readonly height: number;
}

/** The largest side believed; anything bigger is a corrupt header. */
const MAX_SIDE = 100_000;

const sized = (width: number, height: number): ImageSize | null =>
  Number.isInteger(width) && Number.isInteger(height) && width >= 1 && height >= 1 && width <= MAX_SIDE && height <= MAX_SIDE
    ? { width, height }
    : null;

const be16 = (b: Uint8Array, i: number): number => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0);
const be32 = (b: Uint8Array, i: number): number => (((b[i] ?? 0) << 24) >>> 0) + (((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0));
const le16 = (b: Uint8Array, i: number): number => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8);
const le24 = (b: Uint8Array, i: number): number => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8) | ((b[i + 2] ?? 0) << 16);
const ascii = (b: Uint8Array, i: number, n: number): string => String.fromCharCode(...b.subarray(i, i + n));

/** PNG: the IHDR chunk comes first, width then height, big-endian, at bytes 16 to 23. */
function pngSize(b: Uint8Array): ImageSize | null {
  if (b.length < 24 || ascii(b, 12, 4) !== "IHDR") return null;
  return sized(be32(b, 16), be32(b, 20));
}

/**
 * JPEG: walk the markers to the first start-of-frame (SOF0 to SOF15, less
 * DHT C4, JPG C8 and DAC CC), whose payload is precision, height, width.
 */
function jpegSize(b: Uint8Array): ImageSize | null {
  let i = 2; // past SOI (FF D8)
  while (i + 1 < b.length) {
    if (b[i] !== 0xff) return null;
    // Fill bytes: any number of FFs before a marker.
    while (i < b.length && b[i] === 0xff) i++;
    if (i >= b.length) return null;
    const marker = b[i] as number;
    i++;
    // Markers with no length: TEM, RST0..7, SOI. EOI or SOS before a frame: no size.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (marker === 0xd9 || marker === 0xda) return null;
    if (i + 1 >= b.length) return null;
    const length = be16(b, i);
    if (length < 2) return null;
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      if (length < 7 || i + 6 >= b.length) return null;
      return sized(be16(b, i + 5), be16(b, i + 3));
    }
    i += length;
  }
  return null;
}

/** WebP: the first chunk after "WEBP" says which kind, and where its size is. */
function webpSize(b: Uint8Array): ImageSize | null {
  if (b.length < 30) return null;
  const chunk = ascii(b, 12, 4);
  if (chunk === "VP8 ") {
    // Lossy: a 3-byte frame tag, the start code 9D 01 2A, then 14-bit width and height.
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return sized(le16(b, 26) & 0x3fff, le16(b, 28) & 0x3fff);
  }
  if (chunk === "VP8L") {
    // Lossless: the signature 2F, then width-1 and height-1 in 14 bits each.
    if (b[20] !== 0x2f) return null;
    const bits = ((b[21] ?? 0) | ((b[22] ?? 0) << 8) | ((b[23] ?? 0) << 16) | ((b[24] ?? 0) << 24)) >>> 0;
    return sized((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  if (chunk === "VP8X") {
    // Extended: the canvas's width-1 and height-1, 24 bits each, at 24 and 27.
    return sized(le24(b, 24) + 1, le24(b, 27) + 1);
  }
  return null;
}

/**
 * The image's width and height in pixels, or null when the header can't be
 * read. `ext` is the type `setLogo` matched by its magic bytes.
 */
export function imageSize(ext: string, bytes: Uint8Array): ImageSize | null {
  try {
    switch (ext) {
      case "png":
        return pngSize(bytes);
      case "jpg":
        return jpegSize(bytes);
      case "webp":
        return webpSize(bytes);
      default:
        return null;
    }
  } catch {
    return null;
  }
}
