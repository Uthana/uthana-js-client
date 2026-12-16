import { UthanaClient } from "@uthana/client";
import { Buffer } from "node:buffer";
import { afterEach, describe, expect, it, vi } from "vitest";

const client = new UthanaClient("synthetic-key");
afterEach(() => vi.unstubAllGlobals());

describe("image-to-pose uploads", () => {
  it.each(["browser", "node"])(
    "submits the %s snapshot and returns a pollable job",
    async (source) => {
      const bytes = new Uint8Array([0, 255, 12]);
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
        await client.itp.createFromBytes(filename, new Uint8Array([1]), {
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

  it("accepts exactly 20 MiB and preserves the supplied motion name", async () => {
    const upload = vi
      .spyOn(client, "_graphqlUpload")
      .mockResolvedValue({ id: "job1", status: "READY" });
    try {
      const bytes = new ArrayBuffer(20 * 1024 * 1024);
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
      .mockRejectedValueOnce(new TypeError("connection lost"));
    vi.stubGlobal("fetch", send);
    const submit = () =>
      client.itp.create(new Blob(["image"]), { motion_name: "pose", request_id: "p2" });
    await expect(submit()).rejects.toMatchObject({
      kind: "graphql",
      graphqlError: { type: "PoseImageError" },
    });
    await expect(submit()).rejects.toMatchObject({ kind: "uncertain" });
    await expect(submit()).rejects.toMatchObject({ kind: "uncertain" });
    expect(send).toHaveBeenCalledTimes(3);
  });
});
