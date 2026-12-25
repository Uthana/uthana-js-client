import { imageSize } from "image-size";
import { UthanaError } from "../errors";

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 20_000_000;
const UNREADABLE_IMAGE = "Choose a readable PNG, JPEG, or WebP pose image.";
const ANIMATED_IMAGE = "Choose a still pose image. Export one frame as PNG, JPEG, or WebP.";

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

function jpegEnd(
  bytes: Uint8Array<ArrayBuffer>,
  data: DataView,
  start: number,
  limit: number,
): number | undefined {
  // Walk segments and scans so embedded thumbnails cannot supply the primary image's end marker.
  let offset = start + 2;
  let isScan = false;
  let hasScanData = false;
  while (offset < limit) {
    if (isScan) {
      const nextMarker = bytes.indexOf(0xff, offset);
      if (nextMarker === -1 || nextMarker >= limit) {
        return undefined;
      }
      hasScanData ||= nextMarker > offset;
      offset = nextMarker;
    } else if (bytes[offset] !== 0xff) {
      return undefined;
    }
    while (offset < limit && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset === limit) {
      return undefined;
    }
    const marker = bytes[offset];
    offset += 1;
    if (marker === undefined) {
      return undefined;
    }
    if (isScan && (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7))) {
      hasScanData ||= marker === 0x00;
      continue; // An escaped data byte or restart marker.
    }
    if (marker === 0xd9) {
      return hasScanData ? offset : undefined;
    }
    if (marker === 0xd8 || marker === 0x00 || offset + 2 > limit) {
      return undefined;
    }
    if (marker === 0x01) {
      continue; // Standalone temporary marker used by arithmetic coding.
    }
    const length = data.getUint16(offset);
    if (length < 2 || offset + length > limit) {
      return undefined;
    }
    offset += length;
    isScan = marker === 0xda;
  }
  return undefined;
}

function hasSingleJpegImage(bytes: Uint8Array<ArrayBuffer>, data: DataView): boolean {
  const end = jpegEnd(bytes, data, 0, bytes.length);
  if (end === undefined) {
    return false;
  }
  let candidate: number | undefined;
  for (let next = bytes.indexOf(0xff, end); next !== -1; next = bytes.indexOf(0xff, next + 1)) {
    if (bytes[next + 1] !== 0xd8) {
      continue;
    }
    // Bound each candidate by the next start marker so scanning padding stays linear.
    if (candidate !== undefined && jpegEnd(bytes, data, candidate, next) !== undefined) {
      return false;
    }
    candidate = next;
  }
  return candidate === undefined || jpegEnd(bytes, data, candidate, bytes.length) === undefined;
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
