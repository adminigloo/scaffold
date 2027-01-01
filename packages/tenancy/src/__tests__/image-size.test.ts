import { afterEach, describe, expect, it } from "vitest";
import { imageSize } from "../server/image-size.js";
import { harness, type Harness } from "./harness.js";

/**
 * A logo's own size, read from its header at upload (0.9.3), so an email can
 * write the size it draws it at (Outlook for Windows ignores CSS sizes).
 */

const be16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
const le16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const le24 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff];
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

function pngOf(width: number, height: number): Uint8Array {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), ...ascii("IHDR"), ...be32(width), ...be32(height), 8, 6, 0, 0, 0, 0, 0, 0, 0]);
}

function jpegOf(width: number, height: number, frame = 0xc0): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    // APP0 (JFIF), 16 bytes with its length.
    0xff, 0xe0, ...be16(16), ...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0,
    // A fill byte, then a quantization table segment to skip.
    0xff, 0xff, 0xdb, ...be16(5), 0, 1, 2,
    // The frame: precision, height, width.
    0xff, frame, ...be16(11), 8, ...be16(height), ...be16(width), 1, 1, 0x11, 0,
  ]);
}

const riff = (chunk: number[]) => new Uint8Array([...ascii("RIFF"), ...le24(chunk.length + 4), 0, ...ascii("WEBP"), ...chunk, ...new Array(16).fill(0)]);

describe("imageSize", () => {
  it("PNG: the IHDR chunk", () => {
    expect(imageSize("png", pngOf(1200, 300))).toEqual({ width: 1200, height: 300 });
    expect(imageSize("png", pngOf(1, 1))).toEqual({ width: 1, height: 1 });
  });

  it("JPEG: the first start-of-frame, past other segments and fill bytes; baseline and progressive", () => {
    expect(imageSize("jpg", jpegOf(640, 160))).toEqual({ width: 640, height: 160 });
    expect(imageSize("jpg", jpegOf(800, 600, 0xc2))).toEqual({ width: 800, height: 600 });
  });

  it("WebP: lossy (VP8), lossless (VP8L) and extended (VP8X)", () => {
    const vp8 = riff([...ascii("VP8 "), ...le24(30), 0, 0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(500), ...le16(100)]);
    expect(imageSize("webp", vp8)).toEqual({ width: 500, height: 100 });
    const bits = (499 & 0x3fff) | ((99 & 0x3fff) << 14);
    const vp8l = riff([...ascii("VP8L"), ...le24(10), 0, 0x2f, bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >>> 24) & 0xff]);
    expect(imageSize("webp", vp8l)).toEqual({ width: 500, height: 100 });
    const vp8x = riff([...ascii("VP8X"), ...le24(10), 0, 0, 0, 0, 0, ...le24(1999), ...le24(399)]);
    expect(imageSize("webp", vp8x)).toEqual({ width: 2000, height: 400 });
  });

  it("a truncated, empty or odd header: null, never a throw or a read past the end", () => {
    const png = pngOf(100, 50);
    for (let cut = 0; cut < 24; cut++) expect(imageSize("png", png.subarray(0, cut)), `png ${cut}`).toBeNull();
    const jpeg = jpegOf(100, 50);
    for (let cut = 0; cut < 37; cut++) expect(imageSize("jpg", jpeg.subarray(0, cut)), `jpeg ${cut}`).toBeNull();
    // Zero sides, a scan before any frame, an unknown WebP chunk, an unknown type.
    expect(imageSize("png", pngOf(0, 50))).toBeNull();
    expect(imageSize("jpg", new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 4, 0, 0]))).toBeNull();
    expect(imageSize("jpg", new Uint8Array([0xff, 0xd8, 0x00, 0xff, 0xc0]))).toBeNull();
    expect(imageSize("webp", riff([...ascii("ALPH"), 0, 0, 0, 0]))).toBeNull();
    expect(imageSize("gif", pngOf(10, 10))).toBeNull();
    expect(imageSize("png", new Uint8Array())).toBeNull();
  });
});

describe("setLogo records the logo's size; companyProfile hands it on", () => {
  let h: Harness;
  afterEach(async () => {
    await h?.close();
  });

  it("recorded on upload, replaced with the next, cleared with the logo; unknown for a header it can't read", async () => {
    h = await harness();
    const owner = await h.user("owner@acme.test");
    const tenantId = await h.company(owner, "Acme Glass");
    expect(await h.tenancy.companyProfile(tenantId)).toMatchObject({ logoUrl: null, logoWidth: null, logoHeight: null });

    await h.tenancy.setLogo({ actorUserId: owner, tenantId, file: { bytes: pngOf(1200, 300), contentType: "image/png" } });
    expect(await h.tenancy.companyProfile(tenantId)).toMatchObject({ logoWidth: 1200, logoHeight: 300 });

    await h.tenancy.setLogo({ actorUserId: owner, tenantId, file: { bytes: jpegOf(400, 400), contentType: "image/jpeg" } });
    expect(await h.tenancy.companyProfile(tenantId)).toMatchObject({ logoWidth: 400, logoHeight: 400 });

    // A PNG whose header holds no IHDR: saved, with no size (not the last logo's).
    await h.tenancy.setLogo({ actorUserId: owner, tenantId, file: { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]), contentType: "image/png" } });
    const unread = (await h.tenancy.companyProfile(tenantId))!;
    expect(unread.logoUrl).toMatch(/^https:\/\//);
    expect(unread).toMatchObject({ logoWidth: null, logoHeight: null });

    await h.tenancy.setLogo({ actorUserId: owner, tenantId, file: { bytes: pngOf(160, 80), contentType: "image/png" } });
    await h.tenancy.removeLogo({ actorUserId: owner, tenantId });
    expect(await h.tenancy.companyProfile(tenantId)).toMatchObject({ logoUrl: null, logoWidth: null, logoHeight: null });
  });
});
