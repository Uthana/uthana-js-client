/**
 * (c) Copyright 2026 Uthana, Inc. All Rights Reserved
 *
 * Integration tests against the real Uthana API.
 *
 * Required env:
 *   UTHANA_API_KEY   — skips entire suite when absent or set to "xxx"
 *   UTHANA_DOMAIN    — optional custom domain (defaults to uthana.com)
 *
 * Optional env:
 *   UTHANA_LONG_TESTS=true — enables long-running tests (vtm, character
 *                            generation from text). These are skipped by
 *                            default due to their runtime (up to 5 min).
 */

import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import {
  type CreateFromGeneratedImageResult,
  UthanaClient,
  UthanaCharacters,
} from "@uthana/client";
import { beforeAll, describe, expect, it } from "vitest";

const FIXTURES_DIR = resolve(import.meta.dirname, "fixtures");

const API_KEY = process.env.UTHANA_API_KEY;
const DOMAIN = process.env.UTHANA_DOMAIN;

const shouldRun = !!API_KEY && API_KEY !== "xxx";
const shouldRunLong = shouldRun && process.env.UTHANA_LONG_TESTS === "true";

/** Long integration tests only when `UTHANA_LONG_TESTS=true`. */
const itLong = it.skipIf(!shouldRunLong);

/** Video-to-motion FINISHED payload shape (job `result` is loosely typed). */
function vtmMotionIdFromJobResult(result: unknown): string | undefined {
  const outer = result as { result?: { id?: string } } | null | undefined;
  return outer?.result?.id;
}

describe.skipIf(!shouldRun)("UthanaClient integration", () => {
  let client: UthanaClient;

  beforeAll(() => {
    client = new UthanaClient(API_KEY!, {
      domain: DOMAIN ?? undefined,
    });
  });

  it("org.getUser returns user", async () => {
    const user = await client.org.getUser();
    expect(user).toBeDefined();
    expect(typeof user?.id).toBe("string");
  });

  it("org.getOrg returns org", async () => {
    const org = await client.org.getOrg();
    expect(org).toBeDefined();
    expect(typeof org?.id).toBe("string");
  });

  it("motions.list returns array", async () => {
    const motions = await client.motions.list();
    expect(Array.isArray(motions)).toBe(true);
  });

  it("characters.list returns array", async () => {
    const characters = await client.characters.list();
    expect(Array.isArray(characters)).toBe(true);
  });

  it("jobs.list returns array", async () => {
    const jobs = await client.jobs.list();
    expect(Array.isArray(jobs)).toBe(true);
  });

  it("ttm.create (vqvae-v1) + motions.download glb", async () => {
    const result = await client.ttm.create("a person walking forward", { model: "vqvae-v1" });
    expect(result.character_id).toBeTruthy();
    expect(result.motion_id).toBeTruthy();

    const data = await client.motions.download(result.character_id, result.motion_id, {
      output_format: "glb",
      fps: 30,
    });
    expect(data.byteLength).toBeGreaterThan(0);
  }, 30_000);

  it("ttm.create (vqvae-v1) + motions.download fbx", async () => {
    const result = await client.ttm.create("a person walking forward", { model: "vqvae-v1" });
    expect(result.character_id).toBeTruthy();
    expect(result.motion_id).toBeTruthy();

    const data = await client.motions.download(result.character_id, result.motion_id, {
      output_format: "fbx",
      fps: 60,
    });
    expect(data.byteLength).toBeGreaterThan(0);
  }, 30_000);

  it("ttm.create (diffusion-v2) + motions.download glb", async () => {
    const result = await client.ttm.create("a person dancing", { model: "diffusion-v2" });
    expect(result.character_id).toBeTruthy();
    expect(result.motion_id).toBeTruthy();

    const data = await client.motions.download(result.character_id, result.motion_id, {
      output_format: "glb",
      fps: 30,
    });
    expect(data.byteLength).toBeGreaterThan(0);
  }, 60_000);

  it("characters.createFromFile (glb) + characters.download", async () => {
    // A unique name per run makes the first upload a fresh check (the name is part of
    // the server's duplicate check), so it must return a real score.
    const name = `sdk-test-pig-${randomUUID()}`;
    const result = await client.characters.createFromFile(`${FIXTURES_DIR}/pig.glb`, { name });
    expect(result.character_id).toBeTruthy();
    expect(result.url).toBeTruthy();
    expect(result.auto_rig_confidence).not.toBeNull();
    expect(result.auto_rig_confidence).toBeLessThan(0.5);

    // The same file and name again matches duplicate detection: same character, no score.
    const repeat = await client.characters.createFromFile(`${FIXTURES_DIR}/pig.glb`, { name });
    expect(repeat.character_id).toBe(result.character_id);
    expect(repeat.auto_rig_confidence).toBeNull();

    const data = await client.characters.download(result.character_id, { output_format: "glb" });
    expect(data.byteLength).toBeGreaterThan(0);
  }, 60_000);

  it("characters.createFromFile (fbx) + characters.download", async () => {
    // A unique name per run makes the first upload a fresh check (the name is part of
    // the server's duplicate check), so it must return a real score.
    const name = `sdk-test-wrestler-${randomUUID()}`;
    const result = await client.characters.createFromFile(`${FIXTURES_DIR}/wrestler.fbx`, { name });
    expect(result.character_id).toBeTruthy();
    expect(result.url).toBeTruthy();
    expect(result.auto_rig_confidence).not.toBeNull();
    expect(result.auto_rig_confidence).toBeGreaterThan(0.5);

    // The same file and name again matches duplicate detection: same character, no score.
    const repeat = await client.characters.createFromFile(`${FIXTURES_DIR}/wrestler.fbx`, { name });
    expect(repeat.character_id).toBe(result.character_id);
    expect(repeat.auto_rig_confidence).toBeNull();

    const data = await client.characters.download(result.character_id, { output_format: "fbx" });
    expect(data.byteLength).toBeGreaterThan(0);
  }, 60_000);

  itLong(
    "characters.createFromPrompt + characters.download",
    async () => {
      const result = (await client.characters.createFromPrompt({
        prompt: "a futuristic soldier in heavy armor",
        onPreviewsReady: (previews) => previews[0]?.key ?? null,
      })) as CreateFromGeneratedImageResult;

      const characterId = result.character?.id;
      expect(characterId).toBeTruthy();

      const data = await client.characters.download(characterId!, { output_format: "glb" });
      expect(data.byteLength).toBeGreaterThan(0);
    },
    120_000,
  );

  itLong(
    "vtm.create submits job and polls to FINISHED",
    async () => {
      const job = await client.vtm.create(`${FIXTURES_DIR}/dance.mp4`);
      expect(job.id).toBeTruthy();
      expect(job.status).toBeTruthy();

      const jobId = job.id!;
      const finished = await client.jobs.wait(jobId, {
        intervalMs: 3000,
        timeoutMs: 300_000,
      });
      expect(finished.status).toBe("FINISHED");

      const motionId = vtmMotionIdFromJobResult(finished.result);
      expect(motionId).toBeTruthy();

      const data = await client.motions.download(UthanaCharacters.tar, motionId!, {
        output_format: "glb",
        fps: 30,
      });
      expect(data.byteLength).toBeGreaterThan(0);
    },
    300_000,
  );
});
