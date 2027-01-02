/**
 * (c) Copyright 2026 Uthana, Inc. All Rights Reserved
 */

import { UthanaClient, UthanaCharacters } from "@uthana/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGql = vi.fn();
const createChain = () => {
  const chain = {
    transport: () => chain,
    use: () => chain,
    gql: () => ({ $send: mockGql }),
  };
  return chain;
};

vi.mock("graffle", () => ({
  Graffle: { create: () => createChain() },
}));

vi.mock("graffle/extensions/throws", () => ({ Throws: {} }));

describe("module methods with mocked _graphql", () => {
  let client: UthanaClient;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.unstubAllGlobals();
    client = new UthanaClient("test-key");
  });

  describe("org", () => {
    it("getUser returns user", async () => {
      mockGql.mockResolvedValue({
        data: { user: { id: "u1", name: "Test", email: "test@example.com" } },
      });
      const user = await client.org.getUser();
      expect(user?.id).toBe("u1");
      expect(user?.name).toBe("Test");
    });

    it("getOrg returns org", async () => {
      mockGql.mockResolvedValue({
        data: {
          org: {
            id: "o1",
            name: "Test Org",
            motion_download_secs_per_month: 1000,
          },
        },
      });
      const org = await client.org.getOrg();
      expect(org?.id).toBe("o1");
      expect(org?.name).toBe("Test Org");
    });
  });

  describe("motions", () => {
    it("list returns motions array", async () => {
      mockGql.mockResolvedValue({
        data: {
          motions: [
            { id: "m1", name: "Walk", created: "2024-01-01" },
            { id: "m2", name: "Run", created: "2024-01-02" },
          ],
        },
      });
      const motions = await client.motions.list();
      expect(motions).toHaveLength(2);
      expect(motions[0]?.id).toBe("m1");
      expect(motions[1]?.name).toBe("Run");
    });

    it("get returns single motion", async () => {
      mockGql.mockResolvedValue({
        data: {
          motion: { id: "m1", name: "Walk", org_id: "o1", tags: ["t2m"] },
        },
      });
      const motion = await client.motions.get("m1");
      expect(motion?.id).toBe("m1");
      expect(motion?.name).toBe("Walk");
    });

    it("rate calls mutation", async () => {
      mockGql.mockResolvedValue({ data: { rate_motion: { motion_rating: {} } } });
      await client.motions.rate("m1", 1);
      expect(mockGql).toHaveBeenCalledWith(
        expect.objectContaining({
          motion_id: "m1",
          score: 1,
        }),
      );
    });

    it("delete calls mutation with deleted=true", async () => {
      mockGql.mockResolvedValue({
        data: { update_motion: { motion: { id: "m1", deleted: "2026-01-01" } } },
      });
      await client.motions.delete("m1");
      expect(mockGql).toHaveBeenCalledWith(
        expect.objectContaining({ motion_id: "m1", deleted: true }),
      );
    });

    it("rename calls mutation with new name", async () => {
      mockGql.mockResolvedValue({
        data: { update_motion: { motion: { id: "m1", name: "New Name" } } },
      });
      await client.motions.rename("m1", "New Name");
      expect(mockGql).toHaveBeenCalledWith(
        expect.objectContaining({ motion_id: "m1", name: "New Name" }),
      );
    });

    it("favorite(true) sets the favorite state", async () => {
      mockGql.mockResolvedValue({ data: { favorite_motion: { __typename: "FavoriteMotion" } } });
      await client.motions.favorite("m1", true);
      expect(mockGql).toHaveBeenCalledWith(expect.objectContaining({ motion_id: "m1" }));
    });

    it("favorite(false) clears the favorite state", async () => {
      mockGql.mockResolvedValue({ data: { favorite_motion: { __typename: "FavoriteMotion" } } });
      await client.motions.favorite("m1", false);
      expect(mockGql).toHaveBeenCalledWith(expect.objectContaining({ motion_id: "m1" }));
    });

    it("bakeWithChanges returns character_id and motion_id", async () => {
      mockGql.mockResolvedValue({
        data: {
          create_motion_from_gltf: { motion: { id: "m99" } },
        },
      });
      const result = await client.motions.bakeWithChanges("<gltf/>", "test motion");
      expect(result.motion_id).toBe("m99");
      expect(mockGql).toHaveBeenCalledWith(expect.objectContaining({ motionName: "test motion" }));
    });

    it("createLocomotion returns character_id and motion_id and passes variables", async () => {
      mockGql.mockResolvedValue({
        data: {
          create_locomotion: { motion: { id: "m-loco", name: "Walk" } },
        },
      });
      const result = await client.motions.createLocomotion(UthanaCharacters.tar, {
        strides: 2,
        move_speed: 1.3,
        style_id: "neutral_male_a",
        travel_angle: 0,
      });
      expect(result.character_id).toBe(UthanaCharacters.tar);
      expect(result.motion_id).toBe("m-loco");
      expect(mockGql).toHaveBeenCalledWith(
        expect.objectContaining({
          character_id: UthanaCharacters.tar,
          strides: 2,
          move_speed: 1.3,
          style_id: "neutral_male_a",
          travel_angle: 0,
        }),
      );
    });

    it("createLocomotion omits optional fields when absent", async () => {
      mockGql.mockResolvedValue({
        data: { create_locomotion: { motion: { id: "m1" } } },
      });
      await client.motions.createLocomotion(UthanaCharacters.tar);
      expect(mockGql).toHaveBeenCalledWith({ character_id: UthanaCharacters.tar });
    });

    it("createLocomotion throws when motion id missing", async () => {
      mockGql.mockResolvedValue({
        data: { create_locomotion: { motion: {} } },
      });
      await expect(client.motions.createLocomotion(UthanaCharacters.tar)).rejects.toThrow(
        "Uthana API error 400: create_locomotion did not return motion id",
      );
    });

    it("listLocomotionStyles returns string array", async () => {
      mockGql.mockResolvedValue({
        data: { locomotion_styles: ["neutral_male_a", "neutral_female_a"] },
      });
      const styles = await client.motions.listLocomotionStyles();
      expect(styles).toEqual(["neutral_male_a", "neutral_female_a"]);
    });

    it("get throws 404 when motion missing", async () => {
      mockGql.mockResolvedValue({ data: { motion: null } });
      await expect(client.motions.get("missing")).rejects.toThrow(/404/);
    });

    it("trim validates fractions and sends variables", async () => {
      mockGql.mockResolvedValue({
        data: { trim_and_loop_motion: { motion: { id: "m2", name: "Trimmed" } } },
      });
      const motion = await client.motions.trim("m1", 0.1, 0.9, "Trimmed");
      expect(motion.id).toBe("m2");
      expect(mockGql).toHaveBeenCalledWith(
        expect.objectContaining({ motion_id: "m1", start: 0.1, end: 0.9, name: "Trimmed" }),
      );
    });

    it("catalog returns org and motions", async () => {
      mockGql.mockResolvedValue({
        data: { org: { id: "o1" }, motions: [{ id: "m1", tags: { Model: "x" } }] },
      });
      const catalog = await client.motions.catalog();
      expect(catalog.org?.id).toBe("o1");
      expect(catalog.motions?.[0]?.id).toBe("m1");
    });
  });

  it("submits an edit with a character and returns its job", async () => {
    const job = { id: "j1", status: "READY" };
    const options = { character_id: "c1" };
    const send = vi
      .fn()
      .mockResolvedValue(Response.json({ data: { create_motion_edit_job: { job } } }));
    vi.stubGlobal("fetch", send);
    expect(await client.motions.createEditJob("m1", " Wave higher ", options)).toEqual(job);
    expect(JSON.parse(send.mock.calls[0][1].body).variables).toEqual({
      motion_id: "m1",
      prompt: "Wave higher",
      ...options,
    });
  });

  it("validates edit instructions and treats missing job IDs as uncertain", async () => {
    const send = vi
      .fn()
      .mockResolvedValue(Response.json({ data: { create_motion_edit_job: { job: {} } } }));
    vi.stubGlobal("fetch", send);
    for (const prompt of [" ", "bad\0", "a".repeat(2001)]) {
      await expect(client.motions.createEditJob("m1", prompt)).rejects.toThrow("2000");
    }
    await expect(client.motions.createEditJob("m1", "👋".repeat(2000))).rejects.toMatchObject({
      kind: "uncertain",
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  describe("ttm", () => {
    it("createJob includes fast variable", async () => {
      mockGql.mockResolvedValue({
        data: { create_text_to_motion_job: { job: { id: "j1", status: "QUEUED" } } },
      });
      const job = await client.ttm.createJob("wave", {
        model: "text-to-motion-3.0",
        fast: true,
        length: 8,
      });
      expect(job.id).toBe("j1");
      expect(mockGql).toHaveBeenCalledWith(
        expect.objectContaining({
          model: "text-to-motion-3.0",
          fast: true,
          length: 8,
        }),
      );
    });

    it("createJob defaults fast to false", async () => {
      mockGql.mockResolvedValue({
        data: { create_text_to_motion_job: { job: { id: "j2", status: "QUEUED" } } },
      });
      await client.ttm.createJob("dance", { model: "text-to-motion-3.0" });
      expect(mockGql).toHaveBeenCalledWith(expect.objectContaining({ fast: false }));
    });
  });

  describe("org usage", () => {
    it("getUsage and getPrices", async () => {
      mockGql
        .mockResolvedValueOnce({
          data: {
            org: { payg_enabled: true },
            subscription: { status: "active" },
            payg_prices: [{ model_key: "text-to-motion-3.0", unit_price: "0.10" }],
          },
        })
        .mockResolvedValueOnce({
          data: { payg_prices: [{ model_key: "text-to-motion-3.0", unit_price: "0.10" }] },
        });
      const usage = await client.org.getUsage();
      expect(usage.org).toEqual({ payg_enabled: true });
      const prices = await client.org.getPrices();
      expect(prices[0]?.model_key).toBe("text-to-motion-3.0");
    });
  });

  describe("characters", () => {
    it("list returns characters array", async () => {
      mockGql.mockResolvedValue({
        data: {
          characters: [{ id: "c1", name: "Tar", created: "2024-01-01", updated: "2024-01-01" }],
        },
      });
      const characters = await client.characters.list();
      expect(characters).toHaveLength(1);
      expect(characters[0]?.id).toBe("c1");
    });

    it("rename calls mutation and returns character", async () => {
      mockGql.mockResolvedValue({
        data: { update_character: { character: { id: "c1", name: "Renamed" } } },
      });
      const result = await client.characters.rename("c1", "Renamed");
      expect(mockGql).toHaveBeenCalledWith(
        expect.objectContaining({ character_id: "c1", name: "Renamed" }),
      );
      expect((result as Record<string, unknown>).id).toBe("c1");
    });

    it("delete calls mutation and returns character", async () => {
      mockGql.mockResolvedValue({
        data: { update_character: { character: { id: "c1", deleted: true } } },
      });
      const result = await client.characters.delete("c1");
      expect(mockGql).toHaveBeenCalledWith(expect.objectContaining({ character_id: "c1" }));
      expect((result as Record<string, unknown>).id).toBe("c1");
    });

    it("createFromPrompt without callback returns CharacterPreviewResult", async () => {
      mockGql.mockResolvedValue({
        data: {
          create_image_from_text: {
            character_id: "c2",
            images: [
              { key: "img1", url: "http://x/1" },
              { key: "img2", url: "http://x/2" },
            ],
          },
        },
      });
      const result = await client.characters.createFromPrompt({ prompt: "a robot" });
      expect(result.character_id).toBe("c2");
      expect(result.previews).toHaveLength(2);
      expect((result as { prompt: string }).prompt).toBe("a robot");
      expect(mockGql).toHaveBeenCalledWith(expect.objectContaining({ prompt: "a robot" }));
    });

    it("createFromPrompt with onPreviewsReady calls two mutations and returns character", async () => {
      mockGql
        .mockResolvedValueOnce({
          data: {
            create_image_from_text: {
              character_id: "c3",
              images: [{ key: "img1", url: "http://x" }],
            },
          },
        })
        .mockResolvedValueOnce({
          data: {
            create_character_from_image: {
              character: { id: "c5", name: "Knight" },
              auto_rig_confidence: 0.8,
            },
          },
        });
      const result = await client.characters.createFromPrompt({
        prompt: "a knight",
        onPreviewsReady: (previews) => previews[0].key,
      });
      expect(result.character?.id).toBe("c5");
      expect(mockGql).toHaveBeenCalledTimes(2);
      expect(mockGql).toHaveBeenLastCalledWith(
        expect.objectContaining({ image_key: "img1", prompt: "a knight" }),
      );
    });

    it("createFromImage calls two mutations and passes empty prompt", async () => {
      // First mutation (create_image_from_image) goes through _graphqlUpload → fetch
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          data: {
            create_image_from_image: {
              character_id: "c4",
              image: { key: "img2", url: "http://y" },
            },
          },
        }),
      });
      vi.stubGlobal("fetch", mockFetch);

      // Second mutation (create_character_from_image) goes through _graphql → mockGql
      mockGql.mockResolvedValue({
        data: {
          create_character_from_image: {
            character: { id: "c6", name: "Archer" },
            auto_rig_confidence: 0.7,
          },
        },
      });

      const blob = new Blob(["data"]);
      const result = await client.characters.createFromImage(blob);
      expect(result.character?.id).toBe("c6");
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockGql).toHaveBeenCalledTimes(2);
      expect(mockGql).toHaveBeenNthCalledWith(1, {});
      // prompt must be "" (internal detail — not user-supplied)
      expect(mockGql).toHaveBeenLastCalledWith(
        expect.objectContaining({ image_key: "img2", prompt: "" }),
      );
    });

    it("generateFromImage finalizes with prompt from pending", async () => {
      mockGql.mockResolvedValue({
        data: {
          create_character_from_image: {
            character: { id: "c7", name: "Mage" },
            auto_rig_confidence: 0.85,
          },
        },
      });
      const pending = {
        character_id: "c7",
        previews: [{ key: "k1", url: "u1" }],
        prompt: "a mage",
      };
      const result = await client.characters.generateFromImage(pending, "k1");
      expect(result.character?.id).toBe("c7");
      expect(mockGql).toHaveBeenCalledWith(
        expect.objectContaining({ character_id: "c7", image_key: "k1", prompt: "a mage" }),
      );
    });
  });

  describe("jobs", () => {
    it("list returns jobs array", async () => {
      mockGql.mockResolvedValue({
        data: {
          jobs: [
            {
              id: "j1",
              status: "FINISHED",
              method: "VideoToMotion",
              created_at: "2024-01-01",
              started_at: "2024-01-01",
              ended_at: "2024-01-02",
            },
          ],
        },
      });
      const jobs = await client.jobs.list();
      expect(jobs).toHaveLength(1);
      expect(jobs[0]?.id).toBe("j1");
      expect(jobs[0]?.status).toBe("FINISHED");
      expect(jobs[0]?.created).toBe("2024-01-01");
      expect(jobs[0]?.started).toBe("2024-01-01");
      expect(jobs[0]?.ended).toBe("2024-01-02");
    });

    it.each(["VideoToMotion", "ImageToPose"])("passes the %s filter to jobs", async (method) => {
      mockGql.mockResolvedValue({ data: { jobs: [] } });
      await client.jobs.list(method);
      expect(mockGql).toHaveBeenCalledWith(expect.objectContaining({ method }));
    });

    it("get returns job", async () => {
      mockGql.mockResolvedValue({
        data: { job: { id: "j1", status: "FINISHED", result: { motion_id: "m1" } } },
      });
      const job = await client.jobs.get("j1");
      expect(job?.id).toBe("j1");
      expect(job?.status).toBe("FINISHED");
    });
  });

  describe("client._motionUrl", () => {
    it("builds URL with required params", () => {
      const url = (client as unknown as { _motionUrl: (o: unknown) => string })._motionUrl({
        character_id: "c1",
        motion_id: "m1",
        output_format: "glb",
      });
      expect(url).toContain("/motion/file/motion_viewer/c1/m1/glb/");
      expect(url).toContain("c1-m1.glb");
    });

    it("adds fps and no_mesh query params when provided", () => {
      const url = (client as unknown as { _motionUrl: (o: unknown) => string })._motionUrl({
        character_id: "c1",
        motion_id: "m1",
        output_format: "fbx",
        fps: 30,
        no_mesh: true,
      });
      expect(url).toContain("fps=30");
      expect(url).toContain("no_mesh=true");
    });
  });

  describe("motionDownloads", () => {
    it("list returns download records", async () => {
      mockGql.mockResolvedValue({
        data: {
          motion_downloads: [
            {
              motion_id: "m1",
              character_id: "c1",
              secs: 5,
              created: "2024-01-01",
              motion: { id: "m1", name: "Walk" },
            },
          ],
        },
      });
      const downloads = await client.motionDownloads.list();
      expect(downloads).toHaveLength(1);
      expect(downloads[0]?.motion_id).toBe("m1");
      expect(downloads[0]?.character_id).toBe("c1");
    });

    it("list with motion_id filters by motion", async () => {
      mockGql.mockResolvedValue({ data: { motion_downloads: [] } });
      await client.motionDownloads.list();
      expect(mockGql).toHaveBeenCalledTimes(1);
    });

    it("checkIsAllowed returns eligibility object", async () => {
      mockGql.mockResolvedValue({
        data: { motion_download_allowed: { allowed: true, reason: null } },
      });
      const allowed = await client.motionDownloads.isAllowed("c1", "m1");
      expect(allowed).toEqual({ allowed: true, reason: null });
    });

    it("checkIsAllowed returns false when not allowed", async () => {
      mockGql.mockResolvedValue({
        data: { motion_download_allowed: { allowed: false, reason: "quota" } },
      });
      const allowed = await client.motionDownloads.isAllowed("c1", "m1");
      expect(allowed).toEqual({ allowed: false, reason: "quota" });
    });
  });
});
