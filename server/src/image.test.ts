import { expect, test } from "vitest";
import { sniffImage } from "./image.js";

test("recognizes raster images by magic bytes", () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(sniffImage(png)).toBe("image/png");
  expect(sniffImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(
    "image/jpeg",
  );
  expect(sniffImage(new TextEncoder().encode("GIF89a"))).toBe("image/gif");
  expect(sniffImage(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe(
    "image/webp",
  );
});

test("rejects html and svg", () => {
  expect(
    sniffImage(new TextEncoder().encode("<html><script>")),
  ).toBeUndefined();
  expect(sniffImage(new TextEncoder().encode("<svg xmlns="))).toBeUndefined();
});
