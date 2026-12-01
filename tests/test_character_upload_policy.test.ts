import { UthanaClient } from "@uthana/client";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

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
