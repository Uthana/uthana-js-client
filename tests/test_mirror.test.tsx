// @vitest-environment jsdom

/**
 * (c) Copyright 2026 Uthana, Inc. All Rights Reserved
 */

import React from "react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { UthanaClient } from "@uthana/client";
import {
  createUthanaClient,
  UthanaProvider,
  useUthanaMirrorMotion,
  useUthanaMotions,
  useUthanaItp,
  useUthanaCreateEditJob,
} from "@uthana/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MIRROR_MOTION } from "../packages/client/src/graphql";

// Mirroring is charged, so no test in this file may reach the network.
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network access is blocked")));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mockResponse(client: UthanaClient, motion: unknown) {
  return vi.spyOn(client, "_graphql").mockResolvedValue(motion);
}

describe("motions.mirror", () => {
  it.each([
    [undefined, null],
    ["Left-handed swing", "Left-handed swing"],
  ])("sends the source and optional name %j", async (name, sentName) => {
    const client = new UthanaClient("test");
    const graphql = mockResponse(client, { id: "mirrored1", name: "Copy" });
    expect((await client.motions.mirror("motion1", { name })).id).toBe("mirrored1");
    expect(graphql).toHaveBeenCalledTimes(1);
    expect(graphql).toHaveBeenCalledWith(
      MIRROR_MOTION,
      { motion_id: "motion1", motion_name: sentName },
      { path: "mirror_motion.motion", timeoutSeconds: 360 },
    );
  });

  it.each([
    ["", undefined],
    ["  ", undefined],
    ["motion1", ""],
  ])("rejects invalid input %j %j before sending", async (motionId, name) => {
    const client = new UthanaClient("test");
    const graphql = mockResponse(client, { id: "mirrored1" });
    await expect(client.motions.mirror(motionId, { name })).rejects.toThrow(/non-empty string/);
    expect(graphql).not.toHaveBeenCalled();
  });

  it.each([null, {}, { id: " " }])("keeps a missing motion ID uncertain %j", async (motion) => {
    const client = new UthanaClient("test");
    const graphql = mockResponse(client, motion);
    await expect(client.motions.mirror("motion1")).rejects.toMatchObject({ kind: "uncertain" });
    expect(graphql).toHaveBeenCalledTimes(1);
  });
});

describe("useUthanaMirrorMotion", () => {
  function setup() {
    let scope = "account-a";
    // The provider reuses this singleton because the API key and options match.
    const client = createUthanaClient("test");
    // A retrying app default must not repeat a charged operation.
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: 2, retryDelay: 1 } },
    });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <UthanaProvider apiKey="test" queryClient={queryClient} queryScope={scope}>
          {children}
        </UthanaProvider>
      </QueryClientProvider>
    );
    return {
      client,
      queryClient,
      wrapper,
      switchAccount: () => {
        scope = "account-b";
      },
    };
  }

  it("mirrors and refreshes the motion list", async () => {
    const { client, queryClient, wrapper } = setup();
    const mirror = vi.spyOn(client.motions, "mirror").mockResolvedValue({ id: "mirrored1" });
    const mine = ["uthana", "motions", JSON.stringify([client.baseUrl, "account-a"])];
    const other = ["uthana", "motions", JSON.stringify([client.baseUrl, "account-b"])];
    for (const key of [mine, other]) {
      queryClient.setQueryData(key, []);
      queryClient.setQueryData([...key, "paged", {}], []);
    }
    const { result } = renderHook(() => useUthanaMirrorMotion(), { wrapper });
    await act(() => result.current.mutateAsync({ motionId: "motion1", name: "Copy" }));
    expect(mirror).toHaveBeenCalledWith("motion1", { name: "Copy", timeoutSeconds: undefined });
    for (const key of [mine, other]) {
      expect(queryClient.getQueryState(key)?.isInvalidated).toBe(key === mine);
      expect(queryClient.getQueryState([...key, "paged", {}])?.isInvalidated).toBe(key === mine);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refetches even when the first list is still loading at mirror completion", async () => {
    const { client, wrapper } = setup();
    let finish!: (rows: never[]) => void;
    const initial = new Promise<never[]>((resolve) => {
      finish = resolve;
    });
    const list = vi
      .spyOn(client.motions, "list")
      .mockReturnValueOnce(initial)
      .mockResolvedValue([]);
    vi.spyOn(client.motions, "mirror").mockResolvedValue({ id: "mirrored1" });
    const { result } = renderHook(
      () => ({ list: useUthanaMotions(), mirror: useUthanaMirrorMotion() }),
      { wrapper },
    );
    expect(list).toHaveBeenCalledOnce();
    await act(() => result.current.mirror.mutateAsync({ motionId: "m1" }));
    expect(list).toHaveBeenCalledTimes(2);
    await act(async () => finish([]));
    await vi.waitFor(() => expect(result.current.list.isSuccess).toBe(true));
  });

  it("keeps a pending mirror tied to the submitting account", async () => {
    const { client, queryClient, wrapper, switchAccount } = setup();
    let finish!: (motion: { id: string }) => void;
    const pending = new Promise<{ id: string }>((resolve) => {
      finish = resolve;
    });
    const mirror = vi.spyOn(client.motions, "mirror").mockReturnValue(pending);
    const key = (account: string) => [
      "uthana",
      "motions",
      JSON.stringify([client.baseUrl, account]),
    ];
    queryClient.setQueryData(key("account-a"), []);
    queryClient.setQueryData(key("account-b"), []);
    const { result, rerender } = renderHook(() => useUthanaMirrorMotion(), { wrapper });
    let request!: Promise<unknown>;
    await act(async () => {
      request = result.current.mutateAsync({ motionId: "m1" });
      await vi.waitFor(() => expect(mirror).toHaveBeenCalledOnce());
    });
    switchAccount();
    rerender();
    await act(async () => {
      finish({ id: "m2" });
      await request;
    });
    expect(queryClient.getQueryState(key("account-a"))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(key("account-b"))?.isInvalidated).toBe(false);
  });

  it("never retries a failed charged request", async () => {
    const { client, wrapper } = setup();
    const mirror = vi.spyOn(client.motions, "mirror").mockRejectedValue(new Error("failed"));
    const { result } = renderHook(() => useUthanaMirrorMotion(), { wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync({ motionId: "motion1" })).rejects.toThrow("failed");
    });
    expect(mirror).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });
});

it("does not confirm a mirror from data on HTTP 400", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        Response.json({ data: { mirror_motion: { motion: { id: "m2" } } } }, { status: 400 }),
      ),
  );
  await expect(new UthanaClient("test").motions.mirror("m1")).rejects.toMatchObject({
    kind: "uncertain",
  });
});

it.each([-1, 0, 1])(
  "counts the full decoded GraphQL body at the response limit plus %i",
  async (delta) => {
    const data = { mirror_motion: { motion: { id: "m2", name: "Café" } } };
    const size = new TextEncoder().encode(JSON.stringify({ data })).length;
    const client = new UthanaClient("test", { maxMutationResponseBytes: size + delta });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data })));
    const request = client.motions.mirror("m1");
    if (delta < 0) await expect(request).rejects.toMatchObject({ kind: "uncertain" });
    else await expect(request).resolves.toEqual(data.mirror_motion.motion);
  },
);

it.each(["credentials", "queryScope"])(
  "isolates offline pose and edit submissions after switching %s",
  async (change) => {
    const client = createUthanaClient("first");
    const pose = vi.spyOn(client.itp, "create").mockResolvedValue({ id: "p", status: "READY" });
    const edit = vi
      .spyOn(client.motions, "createEditJob")
      .mockResolvedValue({ id: "e", status: "READY" });
    const cache = new QueryClient();
    let account = "first";
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={cache}>
        <UthanaProvider
          apiKey={change === "credentials" ? account : "first"}
          queryScope={change === "queryScope" ? account : undefined}
          queryClient={cache}
        >
          {children}
        </UthanaProvider>
      </QueryClientProvider>
    );
    const { result, rerender } = renderHook(
      () => ({ pose: useUthanaItp(), edit: useUthanaCreateEditJob() }),
      { wrapper },
    );
    onlineManager.setOnline(false);
    try {
      await act(async () => {
        result.current.pose.mutate({ file: new Blob(["photo"]) });
        result.current.edit.mutate({ motion_id: "m", prompt: "wave" });
        await vi.waitFor(() =>
          expect(
            cache
              .getMutationCache()
              .getAll()
              .filter((m) => m.state.isPaused),
          ).toHaveLength(2),
        );
      });
      account = "second";
      rerender();
      await act(async () => {
        onlineManager.setOnline(true);
        await vi.waitFor(() => {
          expect(pose).toHaveBeenCalledOnce();
          expect(edit).toHaveBeenCalledOnce();
        });
      });
      expect(result.current.pose.isIdle).toBe(true);
      expect(result.current.edit.isIdle).toBe(true);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      onlineManager.setOnline(true);
      cache.clear();
    }
  },
);
