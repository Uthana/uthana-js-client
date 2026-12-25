import { imageSize } from "image-size";
import { UthanaError } from "../errors";

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 20_000_000;
const UNREADABLE_IMAGE = "Choose a readable PNG, JPEG, or WebP pose image.";
const ANIMATED_IMAGE = "Choose a still pose image. Export one frame as PNG, JPEG, or WebP.";
const XMP_HEADER = "http://ns.adobe.com/xap/1.0/\0";
const HDR_GAIN_MAP_NAMESPACE = "http://ns.adobe.com/hdr-gain-map/1.0/";
const ISO_GAIN_MAP_HEADER = "urn:iso:std:iso:ts:21496:-1\0";

export function checkPoseImageSize(size: number): void {
  if (size === 0 || size > MAX_IMAGE_BYTES) {
    throw new UthanaError(400, "Choose a nonempty pose image of at most 20 MiB.", "client");
  }
}

function hasPngAnimation(data: DataView): boolean {
  // Each chunk contains its data length, four-byte type, payload, and CRC.
  let hasImageData = false;
  let imageDataState: "waiting" | "reading" | "ended" = "waiting";
  for (let offset = 8; offset + 12 <= data.byteLength; ) {
    const length = data.getUint32(offset);
    const type = data.getUint32(offset + 4);
    offset += length + 12;
    if (offset > data.byteLength) {
      break;
    }
    if (type === 0x6163544c) {
      // acTL
      return true;
    }
    if (type === 0x49444154) {
      // IDAT
      if (imageDataState === "ended") {
        break;
      }
      imageDataState = "reading";
      hasImageData ||= length > 0;
    } else if (imageDataState === "reading") {
      imageDataState = "ended";
    }
    if (type === 0x49454e44) {
      // IEND
      if (hasImageData && length === 0) {
        return false;
      }
      break;
    }
  }
  throw new UthanaError(400, UNREADABLE_IMAGE, "client");
}

function hasWebpAnimation(data: DataView): boolean {
  const end = 8 + data.getUint32(4, true);
  if (end > data.byteLength) {
    throw new UthanaError(400, UNREADABLE_IMAGE, "client");
  }
  // Bit 1 of the VP8X feature flags marks an extended WebP as animated.
  if (
    end >= 30 &&
    data.getUint32(12) === 0x56503858 &&
    data.getUint32(16, true) === 10 &&
    (data.getUint8(20) & 0x02) !== 0
  ) {
    return true;
  }
  let offset = 12;
  let hasImageChunk = false;
  while (offset + 8 <= end) {
    const type = data.getUint32(offset);
    const length = data.getUint32(offset + 4, true);
    if ((type === 0x56503820 && length > 10) || (type === 0x5650384c && length > 5)) {
      hasImageChunk = true; // VP8 or VP8L pixel data
    }
    offset += 8 + length + (length % 2);
  }
  if (offset !== end || !hasImageChunk) {
    throw new UthanaError(400, UNREADABLE_IMAGE, "client");
  }
  return false;
}

function readJpegPicture(
  bytes: Uint8Array<ArrayBuffer>,
  data: DataView,
  start: number,
): { offset: number; isComplete: boolean; hasGainMap?: boolean } {
  // Walk segments and scans so embedded thumbnails cannot supply the primary image's end marker.
  let offset = start + 2;
  let isScan = false;
  let hasFrame = false;
  let hasScanData = false;
  let hasGainMap = false;
  while (offset < bytes.length) {
    if (isScan) {
      const nextMarker = bytes.indexOf(0xff, offset);
      if (nextMarker === -1) {
        return { offset: bytes.length, isComplete: false };
      }
      hasScanData ||= nextMarker > offset;
      offset = nextMarker;
    } else if (bytes[offset] !== 0xff) {
      return { offset, isComplete: false };
    }
    const markerStart = offset;
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset += 1;
    }
    const marker = bytes[offset];
    offset += 1;
    if (marker === undefined) {
      return { offset: bytes.length, isComplete: false };
    }
    if (isScan && (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7))) {
      hasScanData ||= marker === 0x00;
      continue; // An escaped data byte or restart marker.
    }
    if (marker === 0xd9) {
      return { offset, isComplete: hasScanData, hasGainMap };
    }
    if (marker === 0xd8) {
      return { offset: markerStart, isComplete: false };
    }
    if (marker === 0x00 || offset + 2 > bytes.length) {
      return { offset, isComplete: false };
    }
    if (marker === 0x01) {
      continue; // Standalone temporary marker used by arithmetic coding.
    }
    const length = data.getUint16(offset);
    if (length < 2 || offset + length > bytes.length) {
      return { offset, isComplete: false };
    }
    if (start === 0 && (marker === 0xe1 || marker === 0xe2)) {
      const metadata = new TextDecoder().decode(bytes.subarray(offset + 2, offset + length));
      hasGainMap ||=
        (marker === 0xe1 &&
          metadata.startsWith(XMP_HEADER) &&
          metadata.includes(HDR_GAIN_MAP_NAMESPACE) &&
          metadata.includes("GainMap")) ||
        (marker === 0xe2 && metadata.startsWith(ISO_GAIN_MAP_HEADER));
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (length < 11 || length !== 8 + 3 * data.getUint8(offset + 7)) {
        return { offset, isComplete: false };
      }
      hasFrame = true;
    }
    if (
      marker === 0xda &&
      (!hasFrame || length < 8 || length !== 6 + 2 * data.getUint8(offset + 2))
    ) {
      return { offset, isComplete: false };
    }
    offset += length;
    isScan = marker === 0xda;
  }
  return { offset, isComplete: false };
}

function hasSingleJpegImage(bytes: Uint8Array<ArrayBuffer>, data: DataView): boolean {
  const primary = readJpegPicture(bytes, data, 0);
  if (!primary.isComplete) {
    return false;
  }
  let hasGainMap = Boolean(primary.hasGainMap);
  for (let next = bytes.indexOf(0xff, primary.offset); next !== -1; ) {
    if (bytes[next + 1] !== 0xd8) {
      next = bytes.indexOf(0xff, next + 1);
      continue;
    }
    const candidate = readJpegPicture(bytes, data, next);
    if (candidate.isComplete) {
      if (!hasGainMap) {
        return false;
      }
      hasGainMap = false;
    }
    // Resume past parsed segments, including any embedded thumbnails.
    next = bytes.indexOf(0xff, candidate.offset);
  }
  return true;
}

export async function validatePoseImage(image: Blob): Promise<void> {
  // shortcut: This is a metadata and container check. Pixel decoding happens on the server.
  checkPoseImageSize(image.size);
  let bytes: Uint8Array<ArrayBuffer>;
  let dimensions: ReturnType<typeof imageSize>;
  try {
    bytes = new Uint8Array(await image.arrayBuffer());
    const data = new DataView(bytes.buffer);
    // Read only supported image formats through the metadata parser.
    const isPng = data.getUint32(0) === 0x89504e47 && data.getUint32(4) === 0x0d0a1a0a;
    const isJpeg = data.getUint16(0) === 0xffd8;
    const isWebp = data.getUint32(0) === 0x52494646 && data.getUint32(8) === 0x57454250;
    if (!isPng && !isJpeg && !isWebp) {
      throw new Error(UNREADABLE_IMAGE);
    }
    if (isWebp && hasWebpAnimation(data)) {
      throw new UthanaError(400, ANIMATED_IMAGE, "client");
    }
    dimensions = imageSize(bytes);
  } catch (error) {
    if (error instanceof UthanaError) {
      throw error;
    }
    throw new UthanaError(400, UNREADABLE_IMAGE, "client");
  }
  const { width, height, type } = dimensions;
  if (!width || !height || (type !== "png" && type !== "jpg" && type !== "webp")) {
    throw new UthanaError(400, UNREADABLE_IMAGE, "client");
  }
  if (width * height > MAX_IMAGE_PIXELS) {
    throw new UthanaError(400, "Choose a pose image of at most 20 megapixels.", "client");
  }
  const data = new DataView(bytes.buffer);
  if (type === "jpg" && !hasSingleJpegImage(bytes, data)) {
    throw new UthanaError(400, UNREADABLE_IMAGE, "client");
  }
  if (type === "png" && hasPngAnimation(data)) {
    throw new UthanaError(400, ANIMATED_IMAGE, "client");
  }
}
