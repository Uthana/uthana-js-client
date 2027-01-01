import { UthanaClient } from "@uthana/client";
import { afterEach, expect, it, vi } from "vitest";
afterEach(() => vi.unstubAllGlobals());
it.each([
  ["test-key", undefined, `Basic ${btoa("test-key:")}`],
  ["", "test-token", "Bearer test-token"],
])(
  "preserves authentication when applying a per-request Graffle deadline",
  async (apiKey, accessToken, authorization) => {
    const request = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: { user: { id: "u" } } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", request);
    const client = new UthanaClient(apiKey, { accessToken, timeout: 1 });
    expect(await client._graphql("query Who { user { id } }")).toEqual({ user: { id: "u" } });
    const [url, init] = request.mock.calls[0];
    expect(String(url)).toBe("https://uthana.com/graphql");
    expect(new Headers(init.headers).get("Authorization")).toBe(authorization);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  },
);

it("recognizes real Graffle-wrapped network failures without retrying a paid mutation", async () => {
  const request = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
  vi.stubGlobal("fetch", request);
  await expect(new UthanaClient("test").motions.rename("m1", "Walk")).rejects.toMatchObject({
    kind: "uncertain",
  });
  expect(request).toHaveBeenCalledTimes(1);
});

it.each([
  { path: ["create_motion_edit_job"] },
  { path: ["create_motion_edit_job", "job", "id"] },
  { path: ["mirror_motion"] },
  { path: ["mirror_motion", "motion", "id"] },
  { path: ["create_text_to_motion", "motion", "id"] },
])("treats execution errors at $path as uncertain", async ({ path }) => {
  const request = vi.fn().mockResolvedValue(
    Response.json({
      data: null,
      errors: [{ message: "Submission error" }, { message: "Unavailable", path }],
    }),
  );
  vi.stubGlobal("fetch", request);
  const client = new UthanaClient("test");
  const submit =
    path[0] === "mirror_motion"
      ? client.motions.mirror("m1")
      : path[0] === "create_text_to_motion"
        ? client.ttm.create("Wave")
        : client.motions.createEditJob("m1", "Wave");
  await expect(submit).rejects.toMatchObject({
    kind: "uncertain",
  });
  expect(request).toHaveBeenCalledTimes(1);
});

it.each([
  { message: "Invalid variable" },
  { message: "Invalid variable", path: ["create_motion_edit_job"], type: "InsufficientBalance" },
  {
    message: "Invalid variable",
    path: ["create_motion_edit_job"],
    type: "InvalidMotionEditPrompt",
  },
])("preserves definitive edit validation errors", async (error) => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        Response.json({ ...("path" in error ? { data: null } : {}), errors: [error] }),
      ),
  );
  await expect(new UthanaClient("test").motions.createEditJob("m1", "Wave")).rejects.toMatchObject({
    kind: "graphql",
    apiMessage: "Invalid variable",
  });
});

it("does not treat a returned job with a rejection as safe to retry", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        data: { create_motion_edit_job: { job: { id: "j1", status: "READY" } } },
        errors: [
          { message: "Denied", path: ["create_motion_edit_job"], type: "InsufficientBalance" },
        ],
      }),
    ),
  );
  await expect(new UthanaClient("test").motions.createEditJob("m1", "Wave")).rejects.toMatchObject({
    kind: "uncertain",
  });
});

it("treats a gateway error with a GraphQL body as unconfirmed", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        Response.json({ errors: [{ message: "upstream unavailable" }] }, { status: 502 }),
      ),
  );
  await expect(new UthanaClient("test").motions.mirror("m1")).rejects.toMatchObject({
    kind: "uncertain",
    statusCode: 502,
  });
});

it("keeps an edit execution error uncertain when the result is absent", async () => {
  const error = {
    message: "Denied",
    path: ["create_motion_edit_job"],
    type: "InsufficientBalance",
  };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ errors: [error] })));
  await expect(new UthanaClient("test").motions.createEditJob("m1", "Wave")).rejects.toMatchObject({
    kind: "uncertain",
  });
});

it("treats an HTTP 408 edit response as unconfirmed", async () => {
  const request = vi
    .fn()
    .mockResolvedValue(
      Response.json({ errors: [{ message: "Request timeout" }] }, { status: 408 }),
    );
  vi.stubGlobal("fetch", request);
  await expect(new UthanaClient("test").motions.createEditJob("m1", "Wave")).rejects.toMatchObject({
    statusCode: 408,
    kind: "uncertain",
  });
  expect(request).toHaveBeenCalledTimes(1);
});
