import { UthanaClient } from "@uthana/client";
import { JSDOM } from "jsdom";
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";

const images: Record<string, string> = JSON.parse(
  readFileSync(new URL("./fixtures/pose-images.json", import.meta.url), "utf8"),
);

function imageBytes(key: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(Buffer.from(images[key], "base64"));
}

function replaceXmpWithIso(jpeg: Buffer, from: number, metadata: Buffer): number {
  const payload = Buffer.concat([Buffer.from("urn:iso:std:iso:ts:21496:-1\0"), metadata]);
  const xmp = jpeg.indexOf("http://ns.adobe.com/xap/1.0/\0", from);
  const end = xmp - 2 + jpeg.readUInt16BE(xmp - 2);
  const padding = xmp + payload.length;
  jpeg[xmp - 3] = 0xe2;
  jpeg.writeUInt16BE(payload.length + 2, xmp - 2);
  payload.copy(jpeg, xmp);
  // Use an ignorable segment to keep the MPF byte ranges unchanged.
  jpeg.writeUInt16BE(0xffef, padding);
  jpeg.writeUInt16BE(end - padding - 2, padding + 2);
  return padding - metadata.length;
}

const client = new UthanaClient("synthetic-key");
afterEach(() => vi.unstubAllGlobals());

describe("image-to-pose uploads", () => {
  it("accepts a fractional timeout using the normal GraphQL rounding", async () => {
    const timed = new UthanaClient("synthetic-key", { timeout: 0.2505 });
    const send = vi
      .fn()
      .mockResolvedValue(
        Response.json({ data: { create_image_to_pose: { job: { id: "job1", status: "READY" } } } }),
      );
    vi.stubGlobal("fetch", send);
    await expect(timed.itp.createFromBytes("pose.jpg", imageBytes("jpeg"))).resolves.toEqual({
      id: "job1",
      status: "READY",
    });
    expect(send).toHaveBeenCalledOnce();
  });

  it("uses the fallback deadline for an upload whose response body stalls", async () => {
    vi.stubGlobal("AbortSignal", {});
    const timed = new UthanaClient("synthetic-key", { timeout: 0.025 });
    const send = vi.fn(
      async (_url: string, { signal }: RequestInit) =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              signal?.addEventListener("abort", () => controller.error(signal.reason), {
                once: true,
              });
            },
          }),
        ),
    );
    vi.stubGlobal("fetch", send);
    await expect(timed.itp.createFromBytes("pose.jpg", imageBytes("jpeg"))).rejects.toMatchObject({
      kind: "uncertain",
    });
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][1].signal?.aborted).toBe(true);
  });

  it.each(["attribute", "alias", "element"])(
    "accepts an Ultra HDR gain map using the XMP %s form",
    async (form) => {
      const bytes = imageBytes("ultraHdrJpeg");
      const buffer = Buffer.from(bytes.buffer);
      const auxiliary = buffer.lastIndexOf(Buffer.from([0xff, 0xd8]));
      const header = "http://ns.adobe.com/xap/1.0/\0";
      const xmp = buffer.indexOf(header, auxiliary);
      const end = xmp - 2 + buffer.readUInt16BE(xmp - 2);
      const start = xmp + header.length;
      let packet = buffer.toString("utf8", start, end);
      if (form === "alias") {
        packet = packet.replaceAll("hdrgm", "gain_");
      } else if (form === "element") {
        packet = packet
          .replace(/\n +/g, "\n ")
          .replace(' hdrgm:Version="1.0">', "><hdrgm:Version>1.0</hdrgm:Version>");
      }
      buffer.write(packet.padEnd(end - start, " "), start);
      const upload = vi
        .spyOn(client, "_graphqlUpload")
        .mockResolvedValue({ id: "job1", status: "READY" });
      try {
        await expect(client.itp.createFromBytes("pose.jpg", bytes)).resolves.toEqual({
          id: "job1",
          status: "READY",
        });
        const [[, , , image]] = upload.mock.calls;
        expect(new Uint8Array(await image.arrayBuffer())).toEqual(bytes);
      } finally {
        upload.mockRestore();
      }
    },
  );

  it("requires enough ISO metadata for the gain map's declared channel count", async () => {
    const jpeg = Buffer.from(imageBytes("ultraHdrJpeg"));
    const auxiliary = jpeg.lastIndexOf(Buffer.from([0xff, 0xd8]));
    const values = Buffer.alloc(5 + 7 * 8);
    for (let offset = 9; offset < values.length; offset += 8) values.writeUInt32BE(1, offset);
    replaceXmpWithIso(jpeg, 0, Buffer.alloc(4));
    const metadata = replaceXmpWithIso(jpeg, auxiliary, values);
    const upload = vi
      .spyOn(client, "_graphqlUpload")
      .mockResolvedValue({ id: "job1", status: "READY" });
    try {
      await expect(client.itp.createFromBytes("pose.jpg", jpeg)).resolves.toEqual({
        id: "job1",
        status: "READY",
      });
      jpeg[metadata + 4] = 0x80; // The same payload is too short for a three-channel gain map.
      await expect(client.itp.createFromBytes("pose.jpg", jpeg)).rejects.toMatchObject({
        kind: "client",
      });
      expect(upload).toHaveBeenCalledOnce();
    } finally {
      upload.mockRestore();
    }
  });

  it("accepts a File selected in another browser window", async () => {
    const browser = new JSDOM("<iframe></iframe>");
    const frame = browser.window.frames[0];
    const bytes = imageBytes("jpeg");
    const file = Object.assign(new frame.File([bytes], "pose.jpg"), {
      // jsdom does not implement Blob.arrayBuffer.
      arrayBuffer: async () => bytes.buffer,
    });
    vi.stubGlobal("Blob", browser.window.Blob);
    expect(file).not.toBeInstanceOf(Blob);
    const upload = vi
      .spyOn(client, "_graphqlUpload")
      .mockResolvedValue({ id: "job1", status: "READY" });
    try {
      await expect(client.itp.create(file)).resolves.toEqual({ id: "job1", status: "READY" });
      expect(upload.mock.calls[0][3]).toBe(file);
    } finally {
      upload.mockRestore();
      browser.window.close();
    }
  });

  it("accepts typed arrays and buffers from another window", async () => {
    const bytes = imageBytes("jpeg");
    const view: Uint8Array = runInNewContext("new Uint8Array(bytes)", { bytes });
    expect(view).not.toBeInstanceOf(Uint8Array);
    expect(view.buffer).not.toBeInstanceOf(ArrayBuffer);
    const upload = vi
      .spyOn(client, "_graphqlUpload")
      .mockResolvedValue({ id: "job1", status: "READY" });
    try {
      for (const content of [view, view.buffer as ArrayBuffer]) {
        await expect(client.itp.createFromBytes("pose.jpg", content)).resolves.toEqual({
          id: "job1",
          status: "READY",
        });
      }
    } finally {
      upload.mockRestore();
    }
  });

  it.each(["browser", "node"])(
    "submits the %s snapshot and returns a pollable job",
    async (source) => {
      const jpeg = imageBytes("jpeg");
      const scan = Buffer.from(jpeg).indexOf(Buffer.from([0xff, 0xda]));
      const bytes = new Uint8Array([...jpeg, 0, 0, 0xff, 0xd8, ...jpeg.subarray(scan)]);
      const send = vi.fn(async (_url: string, init: RequestInit) => {
        const form = init.body;
        expect(form).toBeInstanceOf(FormData);
        if (!(form instanceof FormData)) throw new Error("Expected multipart");
        const op = JSON.parse(String(form.get("operations")));
        expect(op.query).toContain("create_image_to_pose(");
        expect(op.variables).toEqual({
          file: null,
          motion_name: "wave",
          character_id: "c1",
          request_id: "p1",
        });
        expect(JSON.parse(String(form.get("map")))).toEqual({ "0": ["variables.file"] });
        const image = form.get("0");
        if (!(image instanceof File)) throw new Error("Expected image");
        expect(image.name).toBe("wave.jpg");
        expect(new Uint8Array(await image.arrayBuffer())).toEqual(bytes);
        return Response.json({
          data: { create_image_to_pose: { job: { id: "job1", status: "READY" } } },
        });
      });
      vi.stubGlobal("fetch", send);
      const options = { character_id: "c1", request_id: "p1" };
      const job =
        source === "node"
          ? await client.itp.createFromBytes("folder/wave.jpg", Buffer.from(bytes), options)
          : await client.itp.create(new File([bytes], "wave.jpg"), options);
      expect(job).toEqual({ id: "job1", status: "READY" });
      expect(send).toHaveBeenCalledTimes(1);
    },
  );

  it.each([null, [], "invalid", undefined])(
    "only accepts a confirmed pose job from its GraphQL data envelope",
    async (data) => {
      const send = vi.fn().mockResolvedValue(
        Response.json({
          data,
          create_image_to_pose: { job: { id: "unconfirmed-job", status: "READY" } },
        }),
      );
      vi.stubGlobal("fetch", send);
      await expect(
        client.itp.createFromBytes("pose.jpg", imageBytes("jpeg")),
      ).rejects.toMatchObject({
        kind: "uncertain",
      });
      expect(send).toHaveBeenCalledOnce();
    },
  );

  it.each([
    [".png", undefined, "pose"],
    ["  .jpg", undefined, "pose"],
    ["a".repeat(201) + ".webp", undefined, "pose"],
    ["😀".repeat(200) + ".png", undefined, "😀".repeat(200)],
    [".png", "Wave", "Wave"],
    ["wave.jpg", "", ""],
    ["wave.jpg", "a".repeat(201), "a".repeat(201)],
  ])(
    "uses a fallback only for unusable derived names (case %#)",
    async (filename, motionName, expected) => {
      const upload = vi
        .spyOn(client, "_graphqlUpload")
        .mockResolvedValue({ id: "job1", status: "READY" });
      try {
        await client.itp.createFromBytes(filename, imageBytes("png"), {
          motion_name: motionName,
        });
        expect(upload.mock.calls[0][1].motion_name).toBe(expected);
      } finally {
        upload.mockRestore();
      }
    },
  );

  it("rejects empty and oversized snapshots before a request", async () => {
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    for (const length of [0, 20 * 1024 * 1024 + 1]) {
      const content = new Uint8Array(length);
      await expect(client.itp.createFromBytes("p.png", content)).rejects.toMatchObject({
        kind: "client",
      });
      await expect(client.itp.create(new Blob([content]))).rejects.toMatchObject({
        kind: "client",
      });
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("captures submission options when the call starts", async () => {
    const upload = vi
      .spyOn(client, "_graphqlUpload")
      .mockResolvedValue({ id: "job1", status: "READY" });
    try {
      const options = { motion_name: "First", character_id: "c1", request_id: "p1" };
      const request = client.itp.create(new Blob([imageBytes("png")]), options);
      Object.assign(options, { motion_name: "Second", character_id: "c2", request_id: "p2" });
      await request;
      expect(upload.mock.calls[0][1]).toEqual({
        motion_name: "First",
        character_id: "c1",
        request_id: "p1",
      });
    } finally {
      upload.mockRestore();
    }
  });

  it("accepts exactly 20 MiB and preserves the supplied motion name", async () => {
    const upload = vi
      .spyOn(client, "_graphqlUpload")
      .mockResolvedValue({ id: "job1", status: "READY" });
    try {
      const bytes = new ArrayBuffer(20 * 1024 * 1024);
      new Uint8Array(bytes).set(imageBytes("webp"));
      const options = { motion_name: "My pose" };
      await client.itp.createFromBytes("pose.webp", bytes, options);
      await client.itp.create(new Blob([bytes]), options);
      for (const [, variables, , blob] of upload.mock.calls) {
        expect(variables.motion_name).toBe("My pose");
        expect(blob.size).toBe(bytes.byteLength);
      }
      expect(upload).toHaveBeenCalledTimes(2);
    } finally {
      upload.mockRestore();
    }
  });

  it("preserves a pose rejection and reports an unconfirmed job without retrying", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ errors: [{ type: "PoseImageError", message: "Invalid image" }] }),
      )
      .mockResolvedValueOnce(Response.json({ data: { create_image_to_pose: null } }))
      .mockResolvedValueOnce(
        Response.json({ data: { create_image_to_pose: { job: { id: " ", status: "READY" } } } }),
      )
      .mockResolvedValueOnce(
        Response.json({ data: { create_image_to_pose: { job: { id: "job1", status: " " } } } }),
      )
      .mockRejectedValueOnce(new TypeError("connection lost"));
    vi.stubGlobal("fetch", send);
    const submit = () =>
      client.itp.create(new Blob([imageBytes("png")]), { motion_name: "pose", request_id: "p2" });
    await expect(submit()).rejects.toMatchObject({
      kind: "graphql",
      graphqlError: { type: "PoseImageError" },
    });
    await expect(submit()).rejects.toMatchObject({ kind: "uncertain" });
    await expect(submit()).rejects.toMatchObject({ kind: "uncertain" });
    await expect(submit()).rejects.toMatchObject({ kind: "uncertain" });
    await expect(submit()).rejects.toMatchObject({ kind: "uncertain" });
    expect(send).toHaveBeenCalledTimes(5);
  });

  it("rejects unsupported, truncated, animated and oversized images before upload", async () => {
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    const overPixelLimit = imageBytes("png");
    // Replace the IHDR dimensions for this metadata-only check.
    const header = new DataView(overPixelLimit.buffer);
    header.setUint32(16, 5001);
    header.setUint32(20, 4000);
    const truncatedWebp = imageBytes("webp").slice(0, -6);
    const shortRiff = truncatedWebp.slice();
    new DataView(shortRiff.buffer).setUint32(4, shortRiff.length - 8, true);
    const png = imageBytes("png");
    const pngWithoutPixels = new Uint8Array([...png.subarray(0, 33), ...png.subarray(-12)]);
    const jpeg = imageBytes("jpeg");
    const truncatedJpeg = jpeg.slice(0, -8);
    const hdr = imageBytes("ultraHdrJpeg");
    const auxiliary = Buffer.from(hdr).lastIndexOf(Buffer.from([0xff, 0xd8]));
    const namespaceOnlyGainMap = hdr.slice();
    const version = Buffer.from(hdr).indexOf('hdrgm:Version="1.0"', auxiliary);
    namespaceOnlyGainMap.set(new TextEncoder().encode('hdrgm:Unknown="1.0"'), version);
    const noGainMapDeclaration = Buffer.from(hdr);
    const semantic = noGainMapDeclaration.indexOf('Item:Semantic="GainMap"');
    noGainMapDeclaration.write('Item:Semantic="Unknown"', semantic);
    const shortPrimary = Buffer.from(hdr);
    const tiff = shortPrimary.indexOf("MPF\0") + 4;
    const mpEntry = shortPrimary.indexOf(Buffer.from([0x02, 0xb0]), tiff);
    const entries = tiff + shortPrimary.readUInt32LE(mpEntry + 8);
    shortPrimary.writeUInt32LE(auxiliary - 1, entries + 4);
    const extraImage = Buffer.from(hdr);
    const imageCount = extraImage.indexOf(Buffer.from([0x01, 0xb0]), tiff);
    extraImage.writeUInt32LE(3, imageCount + 8);
    const mixedSignals = Buffer.from(hdr);
    replaceXmpWithIso(mixedSignals, 0, Buffer.alloc(4));
    const shiftedGainMap = new Uint8Array([
      ...hdr.subarray(0, auxiliary),
      0,
      ...hdr.subarray(auxiliary),
    ]);
    const scanHeader = Buffer.from(jpeg).indexOf(Buffer.from([0xff, 0xda])) + 2;
    const scanData = scanHeader + new DataView(jpeg.buffer).getUint16(scanHeader);
    const jpegWithoutPixels = new Uint8Array([...jpeg.subarray(0, scanData), 0xff, 0xd9]);
    const animatedWebp = imageBytes("animatedWebp");
    const featureFlags = new DataView(animatedWebp.buffer);
    featureFlags.setUint8(20, featureFlags.getUint8(20) | 0x80);
    const invalid = [
      [imageBytes("gif"), "readable"],
      [truncatedJpeg, "readable"],
      [shiftedGainMap, "readable"],
      [namespaceOnlyGainMap, "readable"],
      [new Uint8Array(noGainMapDeclaration), "readable"],
      [new Uint8Array(shortPrimary), "readable"],
      [new Uint8Array(extraImage), "readable"],
      [new Uint8Array(mixedSignals), "readable"],
      [hdr.subarray(0, auxiliary), "readable"],
      [hdr.subarray(0, hdr.length - 8), "readable"],
      [jpegWithoutPixels, "readable"],
      [new Uint8Array([...truncatedJpeg, ...jpeg]), "readable"],
      [new Uint8Array([...jpeg, ...jpeg]), "readable"],
      [new Uint8Array([...jpeg, 0, 0xff, 0xd8, 0x20, ...jpeg]), "readable"],
      [new Uint8Array([...jpeg, ...imageBytes("jpegWithTruncatedPreview")]), "readable"],
      [imageBytes("png").slice(0, -6), "readable"],
      [pngWithoutPixels, "readable"],
      [imageBytes("pngWithSeparatedData"), "readable"],
      [truncatedWebp, "readable"],
      [shortRiff, "readable"],
      [imageBytes("animatedPng"), "Export one frame"],
      [imageBytes("animatedWebp"), "Export one frame"],
      [animatedWebp, "Export one frame"],
      [overPixelLimit, "20 megapixels"],
    ] as const;
    for (const [content, message] of invalid) {
      for (const upload of [
        client.itp.create(new Blob([content])),
        client.itp.createFromBytes("pose.png", content),
      ]) {
        await expect(upload).rejects.toMatchObject({
          kind: "client",
          message: expect.stringContaining(message),
        });
      }
    }
    expect(send).not.toHaveBeenCalled();
  });

  it.each(["{broken JSON", "null", '{"errors":[]}', '{"errors":[{"type":"PoseImageError"}]}'])(
    "treats invalid successful responses as uncertain",
    async (body) => {
      const send = vi.fn().mockResolvedValue(new Response(body, { status: 200 }));
      vi.stubGlobal("fetch", send);
      await expect(client.itp.create(new Blob([imageBytes("png")]))).rejects.toMatchObject({
        kind: "uncertain",
      });
      expect(send).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    { path: undefined, type: undefined, hasData: false, kind: "graphql" },
    { path: null, type: undefined, hasData: false, kind: "uncertain" },
    { path: ["unexpected_field"], type: undefined, hasData: false, kind: "uncertain" },
    { path: undefined, type: undefined, hasData: true, kind: "uncertain" },
    { path: ["create_image_to_pose"], type: "PoseImageError", hasData: true, kind: "graphql" },
    {
      path: ["create_image_to_pose"],
      type: "PoseImageError",
      hasData: true,
      job: { id: "job1", status: "READY" },
      kind: "uncertain",
    },
    { path: ["create_image_to_pose"], type: undefined, hasData: true, kind: "uncertain" },
    {
      path: ["create_image_to_pose", "job", "status"],
      type: undefined,
      hasData: true,
      kind: "uncertain",
    },
  ])(
    "classifies pose GraphQL execution errors as $kind",
    async ({ path, type, hasData, job, kind }) => {
      const send = vi.fn().mockResolvedValue(
        Response.json({
          ...(hasData ? { data: { create_image_to_pose: job ? { job } : null } } : {}),
          errors: [{ message: "Pose mutation error", path, type }],
        }),
      );
      vi.stubGlobal("fetch", send);
      await expect(client.itp.create(new Blob([imageBytes("png")]))).rejects.toMatchObject({
        kind,
      });
      expect(send).toHaveBeenCalledTimes(1);
    },
  );

  it("bounds the decoded response body and cancels an oversized upload response", async () => {
    const encoded = new TextEncoder().encode(
      JSON.stringify({
        data: { create_image_to_pose: { job: { id: "job1", status: "READY" } } },
        message: "é",
      }),
    );
    const exactLimit = new UthanaClient("synthetic-key", {
      maxMutationResponseBytes: encoded.byteLength,
    });
    const belowLimit = new UthanaClient("synthetic-key", {
      maxMutationResponseBytes: encoded.byteLength - 1,
    });
    const cancel = vi.fn();
    const oversizedResponse = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoded);
      },
      cancel,
    });
    const send = vi
      .fn()
      .mockResolvedValueOnce(new Response(encoded))
      .mockResolvedValueOnce(new Response(oversizedResponse));
    vi.stubGlobal("fetch", send);
    const image = new Blob([imageBytes("png")]);
    await expect(exactLimit.itp.create(image)).resolves.toEqual({ id: "job1", status: "READY" });
    await expect(belowLimit.itp.create(image)).rejects.toMatchObject({
      kind: "uncertain",
      apiMessage: expect.stringContaining("maxMutationResponseBytes"),
    });
    expect(cancel).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("rejects empty GraphQL error arrays before falling back to a missing result", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ errors: [] })));
    await expect(
      client._graphqlUpload(
        "mutation { create_video_to_motion { job { id } } }",
        {},
        "file",
        new Blob(["clip"]),
        { path: "create_video_to_motion.job", pathDefault: {} },
      ),
    ).rejects.toMatchObject({ kind: "uncertain" });
  });

  it.each([429, 503, 504])(
    "bounds HTTP %i error bodies while preserving the outcome",
    async (status) => {
      const cancel = vi.fn();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("bounded diagnostic"));
        },
        cancel,
      });
      const bounded = new UthanaClient("synthetic-key", { maxMutationResponseBytes: 7 });
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(stream, { status })));
      await expect(bounded.itp.create(new Blob([imageBytes("png")]))).rejects.toMatchObject({
        statusCode: status,
        kind: "uncertain",
      });
      expect(cancel).toHaveBeenCalledOnce();
    },
  );

  it.each([429, 504])("keeps HTTP %i when reading the error body fails", async (status) => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new TypeError("Connection dropped while reading the body"));
      },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(stream, { status })));
    await expect(client.itp.createFromBytes("pose.jpg", imageBytes("jpeg"))).rejects.toMatchObject({
      statusCode: status,
      kind: "uncertain",
    });
  });
});

it.each([
  {
    body: {
      data: { create_image_to_pose: { job: { id: "j1" } } },
      errors: [{ message: "bad", path: ["create_image_to_pose"], type: "PoseImageError" }],
    },
    kind: "uncertain",
  },
  {
    body: { errors: [{ message: "bad", path: ["create_image_to_pose", "job", "id"] }] },
    kind: "uncertain",
  },
  {
    body: { errors: [{ message: "bad", path: ["create_image_to_pose"], type: "PoseImageError" }] },
    kind: "uncertain",
  },
  {
    body: {
      data: null,
      errors: [{ message: "bad", path: ["create_image_to_pose"], type: "PoseImageError" }],
    },
    kind: "graphql",
  },
])("checks pose execution before classifying an HTTP 400 as $kind", async ({ body, kind }) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(body, { status: 400 })));
  await expect(client.itp.createFromBytes("pose.png", imageBytes("png"))).rejects.toMatchObject({
    kind,
  });
});

it("preserves HTTP 429 for a complete GraphQL rate limit response", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(Response.json({ errors: [{ message: "slow down" }] }, { status: 429 })),
  );
  await expect(client.itp.createFromBytes("pose.png", imageBytes("png"))).rejects.toMatchObject({
    kind: "http",
    statusCode: 429,
  });
});

it.each([
  [400, 1],
  [400, 8],
  [400, 32],
  [429, 8],
  [429, 32],
])("keeps HTTP %i uncertain at byte %i", async (status, limit) => {
  const bounded = new UthanaClient("test", { maxMutationResponseBytes: limit });
  const body = { data: { create_image_to_pose: { job: { id: "j1" } } } };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(body, { status })));
  await expect(bounded.itp.createFromBytes("pose.png", imageBytes("png"))).rejects.toMatchObject({
    kind: "uncertain",
    statusCode: status,
    apiMessage: expect.stringContaining("maxMutationResponseBytes"),
  });
});

it("keeps a lost video upload response uncertain after HTTP headers arrive", async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.error(new TypeError("Connection dropped"));
    },
  });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(stream, { status: 504 })));
  await expect(
    client._graphqlUpload(
      "mutation { create_video_to_motion { job { id } } }",
      {},
      "file",
      new Blob(["clip"]),
      { path: "create_video_to_motion.job" },
    ),
  ).rejects.toMatchObject({ kind: "uncertain", statusCode: 504 });
});

it.each([[], false, "invalid", {}, { other: null }].map((data) => ({ data })))(
  "keeps malformed pose data uncertain despite a rejection",
  async ({ data }) => {
    const errors = [{ message: "bad", type: "PoseImageError", path: ["create_image_to_pose"] }];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data, errors })));
    await expect(client.itp.createFromBytes("pose.jpg", imageBytes("jpeg"))).rejects.toMatchObject({
      kind: "uncertain",
    });
  },
);

it.each(["Request timeout", '{"errors":[{"message":"Request timeout"}]}'])(
  "keeps HTTP 408 pose submissions uncertain for %s",
  async (body) => {
    const request = vi.fn().mockResolvedValue(new Response(body, { status: 408 }));
    vi.stubGlobal("fetch", request);
    await expect(client.itp.createFromBytes("pose.png", imageBytes("png"))).rejects.toMatchObject({
      statusCode: 408,
      kind: "uncertain",
    });
    expect(request).toHaveBeenCalledTimes(1);
  },
);

it.each(["ANIM", "ANMF"])("rejects a WebP with an unflagged %s chunk", async (chunk) => {
  const bytes = Buffer.concat([imageBytes("webp"), Buffer.from(chunk), Buffer.alloc(4)]);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  vi.stubGlobal("fetch", vi.fn());
  await expect(
    client.itp.createFromBytes("pose.webp", new Uint8Array(bytes)),
  ).rejects.toMatchObject({
    kind: "client",
    message: expect.stringContaining("Export one frame"),
  });
  expect(fetch).not.toHaveBeenCalled();
});

it.each(["", "[]", "null", "false", "{}", "invalid"])(
  "keeps a malformed GraphQL pose denial uncertain (%j)",
  async (body) => {
    const response = new Response(body, {
      status: 400,
      headers: { "Content-Type": "application/graphql-response+json" },
    });
    const send = vi.fn().mockResolvedValue(response);
    vi.stubGlobal("fetch", send);
    await expect(client.itp.createFromBytes("pose.png", imageBytes("png"))).rejects.toMatchObject({
      kind: "uncertain",
      statusCode: 400,
    });
    expect(send).toHaveBeenCalledOnce();
  },
);

it.each([
  [401, ""],
  [413, "Upload too large"],
  [429, "Slow down"],
] as const)("preserves a complete gateway rejection (HTTP %i)", async (status, message) => {
  const send = vi.fn().mockResolvedValue(new Response(message, { status }));
  vi.stubGlobal("fetch", send);
  await expect(client.itp.createFromBytes("pose.png", imageBytes("png"))).rejects.toMatchObject({
    kind: "http",
    statusCode: status,
  });
  expect(send).toHaveBeenCalledOnce();
});

it("blocks redirect replay on pose uploads", async () => {
  const send = vi
    .fn()
    .mockResolvedValue(new Response(null, { status: 307, headers: { Location: "/receipt" } }));
  vi.stubGlobal("fetch", send);
  await expect(client.itp.createFromBytes("pose.png", imageBytes("png"))).rejects.toMatchObject({
    kind: "uncertain",
  });
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0][1].redirect).toBe("error");
});
