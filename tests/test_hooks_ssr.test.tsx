import React from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider, dehydrate, hydrate } from "@tanstack/react-query";
import {
  UthanaProvider,
  useUthanaMotions,
  useUthanaMotionsPaged,
  useUthanaMirrorMotion,
} from "@uthana/react";
import { expect, it } from "vitest";

function Dashboard() {
  const { motions } = useUthanaMotions();
  useUthanaMotionsPaged();
  useUthanaMirrorMotion();
  return <span>{motions?.[0]?.name ?? "Loading"}</span>;
}

function render(cache: QueryClient, apiKey: string, queryScope?: string) {
  return renderToString(
    <QueryClientProvider client={cache}>
      <UthanaProvider apiKey={apiKey} queryScope={queryScope} queryClient={cache}>
        <Dashboard />
      </UthanaProvider>
    </QueryClientProvider>,
  );
}

it.each([undefined, "account-1"])(
  "renders motion hooks and shares prefetched data only with an explicit scope (%s)",
  (scope) => {
    const server = new QueryClient();
    expect(render(server, "server-secret", scope)).toContain("Loading");
    const list = server.getQueryCache().find({
      queryKey: ["uthana", "motions"],
      exact: false,
      predicate: (query) => query.queryKey.length === 3,
    });
    server.setQueryData(list!.queryKey, [{ id: "m1", name: "Wave" }]);
    const payload = JSON.stringify(dehydrate(server));
    expect(payload).not.toContain("server-secret");
    const next = new QueryClient();
    hydrate(next, JSON.parse(payload));
    expect(render(next, "another-secret", scope)).toContain(scope ? "Wave" : "Loading");
  },
);

it("still requires an explicit scope for delegated server rendering", () => {
  expect(() =>
    renderToString(
      <UthanaProvider apiKey="" options={{ accessToken: "test-token" }}>
        <Dashboard />
      </UthanaProvider>,
    ),
  ).toThrow("queryScope");
});
