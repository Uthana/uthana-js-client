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

it.each([408, 499])("treats an HTTP %i edit response as unconfirmed", async (status) => {
  const request = vi
    .fn()
    .mockResolvedValue(Response.json({ errors: [{ message: "Request timeout" }] }, { status }));
  vi.stubGlobal("fetch", request);
  await expect(new UthanaClient("test").motions.createEditJob("m1", "Wave")).rejects.toMatchObject({
    statusCode: status,
    kind: "uncertain",
  });
  expect(request).toHaveBeenCalledTimes(1);
});

it.each([301, 302, 303, 307, 308])(
  "does not follow HTTP %i for paid submissions",
  async (status) => {
    const send = vi.fn().mockImplementation(
      async () =>
        new Response(null, {
          status,
          headers: { Location: "/receipt" },
        }),
    );
    vi.stubGlobal("fetch", send);
    const client = new UthanaClient("", { accessToken: "test-token" });
    for (const submit of [
      () => client.motions.createEditJob("m1", "Wave"),
      () => client.motions.mirror("m1"),
      () => client.ttm.create("Wave"),
    ]) {
      await expect(submit()).rejects.toMatchObject({ kind: "uncertain", statusCode: status });
      expect(send).toHaveBeenCalledOnce();
      const init = send.mock.calls[0][1];
      expect(init.redirect).toBe("error");
      expect(new Headers(init.headers).get("Authorization")).toBe("Bearer test-token");
      send.mockClear();
    }
  },
);

it.each(["null", "true", '{"errors":[null]}', '{"errors":"bad"}', "{}", '\ufeff {"data":'])(
  "keeps malformed paid responses uncertain for %s",
  async (body) => {
    const response = new Response(body, {
      status: 400,
      headers: { "Content-Type": "application/graphql-response+json" },
    });
    const send = vi.fn().mockResolvedValue(response);
    vi.stubGlobal("fetch", send);
    const client = new UthanaClient("test");
    await expect(client.motions.createEditJob("m1", "Wave")).rejects.toMatchObject({
      kind: "uncertain",
      statusCode: 400,
    });
    expect(send).toHaveBeenCalledOnce();
  },
);

it.each([null, {}, { id: "" }, { id: "  " }, { id: 42 }])(
  "rejects missing TTM receipts %j",
  async (motion) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ data: { create_text_to_motion: { motion } } })),
    );
    await expect(new UthanaClient("test").ttm.create("Wave")).rejects.toMatchObject({
      kind: "uncertain",
    });
  },
);

it.each([255, 256, 257])(
  "bounds streamed HTTP errors at 256 bytes, received %i",
  async (size) => {
    const bytes = new TextEncoder().encode('{"errors":[{"message":"bad"}]}'.padEnd(size));
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, -1));
        controller.enqueue(bytes.slice(-1));
        if (size <= 256) controller.close();
      },
      cancel,
    });
    const send = vi.fn().mockResolvedValue(new Response(stream, { status: 400 }));
    vi.stubGlobal("fetch", send);
    const client = new UthanaClient("test", { maxMutationResponseBytes: 256 });
    await expect(client.motions.createEditJob("m1", "Wave")).rejects.toMatchObject({
      kind: size > 256 ? "uncertain" : "graphql",
      statusCode: 400,
    });
    expect(cancel).toHaveBeenCalledTimes(size > 256 ? 1 : 0);
    expect(send).toHaveBeenCalledOnce();
  },
  2000,
);

it("returns a confirmed TTM motion with the selected character", async () => {
  const data = { create_text_to_motion: { motion: { id: "m1" } } };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data })));
  await expect(
    new UthanaClient("test").ttm.create("Wave", { character_id: "c1" }),
  ).resolves.toEqual({ character_id: "c1", motion_id: "m1" });
});

it("keeps a fetch redirect error uncertain without retrying the edit", async () => {
  const send = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
  vi.stubGlobal("fetch", send);
  await expect(new UthanaClient("test").motions.createEditJob("m1", "Wave")).rejects.toMatchObject({
    kind: "uncertain",
  });
  expect(send).toHaveBeenCalledOnce();
});

it.each([408, 499, 500, 503, 504])(
  "keeps a complete HTTP %i video upload error uncertain",
  async (status) => {
    const send = vi.fn().mockResolvedValue(new Response("Gateway failed", { status }));
    vi.stubGlobal("fetch", send);
    const client = new UthanaClient("test");
    await expect(client.vtm.createFromBytes("test.mp4", new Uint8Array([1]))).rejects.toMatchObject(
      { kind: "uncertain", statusCode: status },
    );
    expect(send).toHaveBeenCalledOnce();
  },
);

it.each(["motions", "characters"] as const)(
  "pages through %s without mistaking query arguments for operations",
  async (asset) => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ data: { [`${asset}_paged`]: { items: [], next_cursor: "more" } } }),
      )
      .mockResolvedValueOnce(
        Response.json({
          data: { [`${asset}_paged`]: { items: [{ name: "Go" }], next_cursor: null } },
        }),
      );
    vi.stubGlobal("fetch", request);
    const module = new UthanaClient("test")[asset];
    const first = await module.listPaged({ source: "mine" });
    const second = await module.listPaged({ source: "mine", cursor: first.next_cursor! });
    expect(JSON.parse(request.mock.calls[1][1].body).variables).toEqual({
      source: "mine",
      cursor: "more",
    });
    expect(second.items[0].name).toBe("Go");
  },
);

it("reads the subscription field as part of a usage query", async () => {
  const usage = { subscription: { status: "active" } };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: usage })));
  expect(await new UthanaClient("test").org.getUsage()).toEqual(usage);
});
