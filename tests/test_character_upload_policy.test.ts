import { UthanaClient } from "@uthana/client";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each(["mesh-file", "mesh-bytes", "image-file", "image-bytes"])(
  "checks the organization limit before %s upload",
  async (operation) => {
    const category = operation.startsWith("mesh") ? "character_mesh" : "character_image";
    const request = vi
      .fn()
      .mockResolvedValue(
        Response.json({ data: { org: { upload_limits: [{ category, max_bytes: 3 }] } } }),
      );
    vi.stubGlobal("fetch", request);
    const { characters } = new UthanaClient("synthetic");
    const bytes = Uint8Array.from([103, 108, 84, 70]);
    const upload = {
      "mesh-file": () => characters.createFromFile(new File([bytes], "character.glb")),
      "mesh-bytes": () => characters.createFromBytes("character.glb", bytes),
      "image-file": () => characters.createFromImage(new File([bytes], "character.png")),
      "image-bytes": () => characters.prepareFromImageBytes("character.png", bytes),
    };
    await expect(upload[operation as keyof typeof upload]()).rejects.toThrow(
      category.replaceAll("_", " "),
    );
    expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.parse(request.mock.calls[0][1].body).query).toContain("upload_limits");
  },
);

it.each([
  { failure: "unsupported field", timeout: 1, lookupTimeout: 1 },
  { failure: "connection failure", timeout: 60, lookupTimeout: 5 },
  { failure: "malformed response", timeout: 60, lookupTimeout: 5 },
])("still uploads after a policy $failure", async ({ failure, timeout, lookupTimeout }) => {
  const request = vi
    .fn()
    .mockImplementationOnce(async () => {
      if (failure === "connection failure") throw new TypeError("fetch failed");
      if (failure === "malformed response") return Response.json({ data: [] });
      return Response.json({ errors: [{ message: "Cannot query field upload_limits" }] });
    })
    .mockResolvedValueOnce(
      Response.json({ data: { create_character: { character: { id: "ch1" } } } }),
    );
  vi.stubGlobal("fetch", request);
  const deadline = vi.spyOn(AbortSignal, "timeout");
  const { characters } = new UthanaClient("synthetic");
  await expect(
    characters.createFromBytes("character.glb", Uint8Array.of(103, 108, 84, 70), {
      timeoutSeconds: timeout,
    }),
  ).resolves.toMatchObject({ character_id: "ch1" });
  expect(request.mock.calls[1][1].body).toBeInstanceOf(FormData);
  expect(deadline.mock.calls).toEqual([[lookupTimeout * 1000], [timeout * 1000]]);
});

it.each([0, 60])(
  "still uploads after an unclassified policy error (timeout %s)",
  async (timeoutSeconds) => {
    const client = new UthanaClient("synthetic");
    vi.spyOn(client.org, "getUploadLimit").mockRejectedValueOnce(new Error("Policy unavailable"));
    const request = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ data: { create_character: { character: { id: "ch1" } } } }),
      );
    vi.stubGlobal("fetch", request);
    await expect(
      client.characters.createFromBytes("character.glb", Uint8Array.of(103, 108, 84, 70), {
        timeoutSeconds,
      }),
    ).resolves.toMatchObject({ character_id: "ch1" });
    expect(request).toHaveBeenCalledTimes(1);
  },
);

it("captures image bytes before checking the organization policy", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ data: { org: { upload_limits: [] } } }))
    .mockResolvedValueOnce(
      Response.json({
        data: {
          create_image_from_image: {
            character_id: "ch1",
            image: { key: "image1", url: "https://example.invalid/preview.png" },
          },
        },
      }),
    );
  vi.stubGlobal("fetch", request);
  const { characters } = new UthanaClient("synthetic");
  const bytes = Uint8Array.of(1, 2, 3);
  const upload = characters.prepareFromImageBytes("image.png", bytes);
  bytes.fill(0);
  await upload;
  const form: FormData = request.mock.calls[1][1].body;
  const file = form.get("0");
  expect(file).toBeInstanceOf(Blob);
  if (!(file instanceof Blob)) throw new Error("Expected multipart file");
  expect(Array.from(new Uint8Array(await file.arrayBuffer()))).toEqual([1, 2, 3]);
});

it("reports a successful upload without a character ID as uncertain", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(Response.json({ data: { org: { upload_limits: [] } } }))
      .mockResolvedValueOnce(Response.json({ data: { create_character: { character: {} } } })),
  );
  const { characters } = new UthanaClient("synthetic");
  await expect(
    characters.createFromBytes("character.glb", Uint8Array.of(103, 108, 84, 70)),
  ).rejects.toMatchObject({ kind: "uncertain" });
});

it("preserves authentication errors for callers of the organization policy lookup", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        Response.json({ errors: [{ message: "Invalid credentials" }] }, { status: 401 }),
      ),
  );
  await expect(
    new UthanaClient("synthetic").org.getUploadLimit("character_mesh"),
  ).rejects.toThrow();
});
