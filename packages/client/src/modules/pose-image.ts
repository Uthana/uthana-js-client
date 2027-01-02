import { imageSize } from "image-size";
import { SaxesParser } from "saxes";
import { UthanaError } from "../errors";

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 20_000_000;
const UNREADABLE_IMAGE = "Choose a readable PNG, JPEG, or WebP pose image.";
const ANIMATED_IMAGE = "Choose a still pose image. Export one frame as PNG, JPEG, or WebP.";
const XMP_HEADER = "http://ns.adobe.com/xap/1.0/\0";
const HDR_GAIN_MAP_NAMESPACE = "http://ns.adobe.com/hdr-gain-map/1.0/";
const XMP_CONTAINER_NAMESPACE = "http://ns.google.com/photos/1.0/container/";
const XMP_CONTAINER_ITEM_NAMESPACE = "http://ns.google.com/photos/1.0/container/item/";
const ISO_GAIN_MAP_HEADER = "urn:iso:std:iso:ts:21496:-1\0";

type JpegMetadata = {
  hasXmpGainMap?: boolean;
  hasIsoGainMap?: boolean;
  mpf?: [primaryLength: number, auxiliaryStart: number, auxiliaryEnd: number];
};

function hasXmpGainMapMetadata(packet: string, primary: boolean): boolean {
  const parser = new SaxesParser({ xmlns: true });
  let hasVersion = false;
  let declaresGainMap = false;
  let inDirectory = false;
  let inItem = false;
  let text = "";
  const readProperty = (uri: string, name: string, value: string) => {
    if (uri === HDR_GAIN_MAP_NAMESPACE && name === "Version" && value.trim() === "1.0") {
      hasVersion = true;
    }
    if (
      inItem &&
      uri === XMP_CONTAINER_ITEM_NAMESPACE &&
      name === "Semantic" &&
      value.trim() === "GainMap"
    ) {
      declaresGainMap = true;
    }
  };
  parser.on("doctype", () => {
    throw new Error("A JPEG XMP packet cannot contain a document type declaration");
  });
  parser.on("opentag", (tag) => {
    if (tag.uri === XMP_CONTAINER_NAMESPACE) {
      if (tag.local === "Directory") inDirectory = true;
      if (tag.local === "Item" && inDirectory) inItem = true;
    }
    for (const attribute of Object.values(tag.attributes)) {
      readProperty(attribute.uri, attribute.local, attribute.value);
    }
    text = "";
  });
  const appendText = (value: string) => {
    text += value;
  };
  parser.on("text", appendText);
  parser.on("cdata", appendText);
  parser.on("closetag", (tag) => {
    readProperty(tag.uri, tag.local, text);
    if (tag.uri === XMP_CONTAINER_NAMESPACE) {
      if (tag.local === "Directory") inDirectory = false;
      if (tag.local === "Item") inItem = false;
    }
    text = "";
  });
  try {
    parser.write(packet).close();
    return hasVersion && (!primary || declaresGainMap);
  } catch {
    return false;
  }
}

function hasIsoGainMapMetadata(
  data: DataView,
  start: number,
  end: number,
  primary: boolean,
): boolean {
  // The primary stores only the minimum and writer versions.
  if (end - start < 4 || data.getUint16(start) !== 0) return false;
  if (primary) return true;
  const values = start + 5;
  if (values > end) return false;
  const flags = data.getUint8(start + 4);
  const channels = (flags & 0x80) !== 0 ? 3 : 1;
  const fractions = 2 + 5 * channels; // Two headroom values and five values per channel.
  if ((flags & 0x08) !== 0) {
    // Legacy representation with one shared denominator.
    return end - values >= 4 + fractions * 4 && data.getUint32(values) !== 0;
  }
  if (end - values < fractions * 8) return false;
  for (let index = 0; index < fractions; index++) {
    if (data.getUint32(values + 8 * index + 4) === 0) return false;
  }
  return true;
}

function mpfImageSpans(data: DataView, start: number, end: number): JpegMetadata["mpf"] {
  // MPEntry is a TIFF tag containing two 16-byte records for the image and gain map.
  if (end - start < 8) {
    return undefined;
  }
  const order = data.getUint16(start);
  const isLittleEndian = order === 0x4949;
  if ((order !== 0x4d4d && !isLittleEndian) || data.getUint16(start + 2, isLittleEndian) !== 42) {
    return undefined;
  }
  const pointer = data.getUint32(start + 4, isLittleEndian);
  const directory = start + pointer;
  if (pointer < 8 || directory + 2 > end) {
    return undefined;
  }
  const count = data.getUint16(directory, isLittleEndian);
  const first = directory + 2;
  const last = first + 12 * count;
  if (last > end) {
    return undefined;
  }
  let imageCount: number | undefined;
  let spans: JpegMetadata["mpf"];
  for (let offset = first; offset < last; offset += 12) {
    const tag = data.getUint16(offset, isLittleEndian);
    const kind = data.getUint16(offset + 2, isLittleEndian);
    const size = data.getUint32(offset + 4, isLittleEndian);
    const entriesPointer = data.getUint32(offset + 8, isLittleEndian);
    if (tag === 0xb001 && kind === 4 && size === 1) {
      // NumberOfImages is stored in the value field.
      imageCount = entriesPointer;
    }
    const entries = start + entriesPointer;
    if (tag === 0xb002 && kind === 7 && size === 32 && entriesPointer >= 8 && entries + 32 <= end) {
      if (data.getUint32(entries + 8, isLittleEndian) !== 0) {
        return undefined;
      }
      const primaryLength = data.getUint32(entries + 4, isLittleEndian);
      const length = data.getUint32(entries + 20, isLittleEndian);
      const auxiliary = start + data.getUint32(entries + 24, isLittleEndian);
      spans = [primaryLength, auxiliary, auxiliary + length];
    }
  }
  return imageCount === 2 ? spans : undefined;
}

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
    if (type === 0x414e494d || type === 0x414e4d46) return true; // ANIM or ANMF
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
  metadata: JpegMetadata,
): { offset: number; isComplete: boolean } {
  // Walk segments and scans so embedded thumbnails cannot supply the primary image's end marker.
  let offset = start + 2;
  let isScan = false;
  let hasFrame = false;
  let hasScanData = false;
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
      return { offset, isComplete: hasScanData };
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
    if (marker === 0xe1 || marker === 0xe2) {
      const segment = new TextDecoder().decode(bytes.subarray(offset + 2, offset + length));
      if (marker === 0xe1 && segment.startsWith(XMP_HEADER)) {
        metadata.hasXmpGainMap ||= hasXmpGainMapMetadata(
          segment.slice(XMP_HEADER.length),
          start === 0,
        );
      } else if (marker === 0xe2) {
        metadata.hasIsoGainMap ||=
          segment.startsWith(ISO_GAIN_MAP_HEADER) &&
          hasIsoGainMapMetadata(
            data,
            offset + 2 + ISO_GAIN_MAP_HEADER.length,
            offset + length,
            start === 0,
          );
        if (segment.startsWith("MPF\0")) {
          metadata.mpf = mpfImageSpans(data, offset + 6, offset + length);
        }
      }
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
  const primaryMetadata: JpegMetadata = {};
  const primary = readJpegPicture(bytes, data, 0, primaryMetadata);
  if (!primary.isComplete) {
    return false;
  }
  // Ultra HDR stores the auxiliary JPEG in MPF. Use its byte range to identify the gain map.
  let mpf =
    primaryMetadata.hasXmpGainMap || primaryMetadata.hasIsoGainMap
      ? primaryMetadata.mpf
      : undefined;
  if (mpf && mpf[0] !== primary.offset) {
    return false;
  }
  for (let next = bytes.indexOf(0xff, primary.offset); next !== -1; ) {
    if (bytes[next + 1] !== 0xd8) {
      next = bytes.indexOf(0xff, next + 1);
      continue;
    }
    const metadata: JpegMetadata = {};
    const candidate = readJpegPicture(bytes, data, next, metadata);
    if (candidate.isComplete) {
      const matchesGainMapFormat =
        (primaryMetadata.hasXmpGainMap && metadata.hasXmpGainMap) ||
        (primaryMetadata.hasIsoGainMap && metadata.hasIsoGainMap);
      if (
        !matchesGainMapFormat ||
        mpf === undefined ||
        mpf[1] !== next ||
        mpf[2] !== candidate.offset
      ) {
        return false;
      }
      mpf = undefined;
    }
    // Resume past parsed segments, including any embedded thumbnails.
    next = bytes.indexOf(0xff, candidate.offset);
  }
  return mpf === undefined;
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
