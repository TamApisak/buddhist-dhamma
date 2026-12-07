// Tests for src/image.js: strict base64, the 512,000-byte cap, magic-byte sniffing, JPEG only,
// and the frame size read from the JPEG header.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_IMAGE_BYTES,
  MAX_IMAGE_SIDE,
  bytesToBase64,
  decodeBase64Strict,
  jpegDimensions,
  parseImageUpload,
  sniffImageType,
} from '../src/image.js';

const JPEG_MAGIC = [0xff, 0xd8, 0xff, 0xe0];
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const WEBP_MAGIC = [0x52, 0x49, 0x46, 0x46, 0x10, 0x20, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50];

/** `size` bytes that start with `magic`, then a simple pattern. */
function fileOf(magic, size) {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + 7) & 0xff;
  bytes.set(magic.slice(0, size));
  return bytes;
}

const APP0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
const sof = (width, height, marker = 0xc0) => [0xff, marker, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff,
  0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01];
const SOS = [0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00];

/** A well-formed JPEG of `size` bytes (as far as the server reads one), `width` × `height`. */
function jpegOf(size, { width = 600, height = 750, segments = [] } = {}) {
  const bytes = fileOf([0xff, 0xd8, ...APP0, ...segments.flat(), ...sof(width, height), ...SOS], size);
  bytes[size - 2] = 0xff;
  bytes[size - 1] = 0xd9;
  return bytes;
}

test('JPEG, PNG and WebP are recognized by their magic bytes', () => {
  assert.deepEqual(sniffImageType(fileOf(JPEG_MAGIC, 100)), { ext: 'jpg', mime: 'image/jpeg' });
  assert.deepEqual(sniffImageType(fileOf(PNG_MAGIC, 100)), { ext: 'png', mime: 'image/png' });
  assert.deepEqual(sniffImageType(fileOf(WEBP_MAGIC, 100)), { ext: 'webp', mime: 'image/webp' });
});

test('other files are not images', () => {
  const gif = new TextEncoder().encode('GIF89a......');
  const wave = fileOf([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45], 64); // RIFF....WAVE
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  const html = new TextEncoder().encode('<!doctype html><script>alert(1)</script>');
  for (const bytes of [gif, wave, svg, html, Uint8Array.of(0xff, 0xd8), Uint8Array.of(0x89, 0x50, 0x4e, 0x47), new Uint8Array(0)]) {
    assert.equal(sniffImageType(bytes), null);
  }
  assert.equal(sniffImageType('not bytes'), null);
  // Magic bytes count only at the start.
  const shifted = new Uint8Array(20);
  shifted.set(JPEG_MAGIC, 1);
  assert.equal(sniffImageType(shifted), null);
});

test('parseImageUpload accepts a JPEG and returns the bytes, the extension and the size', () => {
  const bytes = jpegOf(5000, { width: 640, height: 800 });
  const base64 = bytesToBase64(bytes);
  const result = parseImageUpload(base64);
  assert.equal(result.ok, true);
  assert.equal(result.ext, 'jpg');
  assert.equal(result.mime, 'image/jpeg');
  assert.equal(result.base64, base64);
  assert.deepEqual(result.bytes, bytes);
  assert.equal(result.width, 640);
  assert.equal(result.height, 800);
});

test('only JPEG: the editor UI always sends the JPEG its canvas made', () => {
  for (const magic of [PNG_MAGIC, WEBP_MAGIC]) {
    const result = parseImageUpload(bytesToBase64(fileOf(magic, 5000)));
    assert.deepEqual(result, { ok: false, message: 'รองรับเฉพาะรูปภาพแบบ JPEG' });
  }
});

test('the frame header is read: at most 1,600 pixels a side, and a JPEG without one is refused', () => {
  assert.equal(MAX_IMAGE_SIDE, 1600);
  assert.equal(parseImageUpload(bytesToBase64(jpegOf(3000, { width: 1600, height: 1600 }))).ok, true);
  for (const [width, height] of [[1601, 800], [800, 1601], [30000, 30000], [0, 800], [800, 0]]) {
    const result = parseImageUpload(bytesToBase64(jpegOf(3000, { width, height })));
    assert.equal(result.ok, false, `${width} × ${height}`);
  }
  assert.equal(parseImageUpload(bytesToBase64(jpegOf(3000, { width: 1601, height: 10 }))).message,
    'รูปภาพกว้างหรือสูงเกิน 1,600 พิกเซล กรุณาเลือกรูปใหม่');
  // Magic bytes followed by noise: no readable frame header.
  assert.equal(parseImageUpload(bytesToBase64(fileOf(JPEG_MAGIC, 3000))).message, 'ไฟล์รูปภาพไม่ถูกต้อง กรุณาเลือกรูปใหม่');
});

test('maxSide: the home page banner\'s large file may be 2,000 pixels wide; the message names the limit', () => {
  const wide = bytesToBase64(jpegOf(3000, { width: 2000, height: 1000 }));
  assert.equal(parseImageUpload(wide).ok, false, 'the default stays 1,600');
  assert.deepEqual(parseImageUpload(wide, { maxSide: 2000 }).ok, true);
  assert.equal(parseImageUpload(bytesToBase64(jpegOf(3000, { width: 2001, height: 1000 })), { maxSide: 2000 }).message,
    'รูปภาพกว้างหรือสูงเกิน 2,000 พิกเซล กรุณาเลือกรูปใหม่');
  assert.equal(parseImageUpload(bytesToBase64(jpegOf(3000, { width: 1000, height: 2001 })), { maxSide: 2000 }).ok, false);
});

test('jpegDimensions walks the segments: Exif or ICC segments, fill bytes and other frame types', () => {
  const exif = [0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // APP1 "Exif", 8 bytes
  const icc = [0xff, 0xe2, 0x00, 0x04, 0x00, 0x00]; // APP2, 4 bytes
  const fill = [0xff, 0xff]; // fill bytes before the next marker
  const dqt = [0xff, 0xdb, 0x00, 0x04, 0x00, 0x00];
  assert.deepEqual(jpegDimensions(jpegOf(500, { width: 320, height: 240, segments: [exif, icc, dqt] })), { width: 320, height: 240 });
  assert.deepEqual(jpegDimensions(jpegOf(500, { width: 10, height: 20, segments: [fill] })), { width: 10, height: 20 });
  assert.equal(jpegDimensions(jpegOf(500, { width: 10, height: 20, segments: [[0x00]] })), null, 'no marker where one must be');
  const progressive = fileOf([0xff, 0xd8, ...APP0, ...sof(800, 600, 0xc2), ...SOS], 400);
  assert.deepEqual(jpegDimensions(progressive), { width: 800, height: 600 });
  // A scan or the end of the image before any frame header; a length past the end.
  assert.equal(jpegDimensions(fileOf([0xff, 0xd8, ...APP0, ...SOS], 400)), null);
  assert.equal(jpegDimensions(Uint8Array.of(0xff, 0xd8, 0xff, 0xd9)), null);
  assert.equal(jpegDimensions(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x7f, 0xff, 0x00)), null);
  assert.equal(jpegDimensions(fileOf(PNG_MAGIC, 100)), null);
  assert.equal(jpegDimensions('not bytes'), null);
});

test('the cap is 512,000 bytes after decoding', () => {
  assert.equal(MAX_IMAGE_BYTES, 512000);
  const atCap = parseImageUpload(bytesToBase64(jpegOf(512000)));
  assert.equal(atCap.ok, true);
  assert.equal(atCap.bytes.length, 512000);

  const over = parseImageUpload(bytesToBase64(jpegOf(512001)));
  assert.equal(over.ok, false);
  assert.equal(over.message, 'รูปภาพต้องมีขนาดไม่เกิน 500 KB');

  // Oversize text is refused before decoding, even when it is not valid base64.
  const huge = parseImageUpload('A'.repeat(700000) + '!');
  assert.equal(huge.ok, false);
  assert.equal(huge.message, 'รูปภาพต้องมีขนาดไม่เกิน 500 KB');
});

test('base64 is decoded strictly', () => {
  const good = bytesToBase64(fileOf(JPEG_MAGIC, 10)); // 10 bytes: one padding char
  assert.ok(good.endsWith('='));
  assert.ok(decodeBase64Strict(good));
  const bad = [
    good.slice(0, 4) + ' ' + good.slice(4), // whitespace
    good.slice(0, 4) + '\n' + good.slice(4), // newline
    good.replace(/=+$/, ''), // missing padding
    good + '=', // extra padding
    good.replace('/', '_').replace('+', '-').replace(/[A-Z]/, '-'), // base64url characters
    'QQ==QQ==', // padding in the middle
    'QR==', // non-canonical: unused bits set
    'Q===', // impossible padding
    'data:image/jpeg;base64,' + good, // data URL prefix
    '****',
  ];
  for (const text of bad) {
    assert.equal(decodeBase64Strict(text), null, JSON.stringify(text.slice(0, 40)));
    const result = parseImageUpload(text);
    assert.equal(result.ok, false);
  }
  assert.equal(parseImageUpload('QR==').message, 'ไฟล์รูปภาพไม่ถูกต้อง กรุณาเลือกรูปใหม่');
  assert.deepEqual(decodeBase64Strict(''), new Uint8Array(0));
  assert.equal(decodeBase64Strict(null), null);
});

test('missing or non-string input asks for a photo', () => {
  for (const value of [undefined, null, '', 42, {}, []]) {
    const result = parseImageUpload(value);
    assert.equal(result.ok, false);
    assert.equal(result.message, 'กรุณาเลือกรูปภาพ');
  }
});

test('valid base64 of a non-image is refused with the type message', () => {
  const result = parseImageUpload(btoa('GIF89a' + 'x'.repeat(100)));
  assert.equal(result.ok, false);
  assert.equal(result.message, 'รองรับเฉพาะรูปภาพแบบ JPEG');
});

test('bytesToBase64 and decodeBase64Strict round-trip', () => {
  for (const size of [0, 1, 2, 3, 4, 5, 255, 256, 65537, 100000]) {
    const bytes = crypto.getRandomValues(new Uint8Array(Math.min(size, 65536)));
    const full = new Uint8Array(size);
    for (let i = 0; i < size; i += bytes.length || 1) full.set(bytes.subarray(0, Math.min(bytes.length, size - i)), i);
    const text = bytesToBase64(full);
    assert.equal(text, Buffer.from(full).toString('base64'));
    assert.deepEqual(decodeBase64Strict(text), full);
  }
});
