# Uthana JS/TS Client

A JavaScript/TypeScript client for Uthana: generate lifelike human motion from text or 2D video, create and auto-rig characters, and manage your motions. Works in browser and Node.js.

📖 [Full API documentation](https://uthana.com/docs/api) · 🤖 [Context7 page](https://context7.com/websites/uthana_api)

## Packages

- **@uthana/client** — Core client (vanilla JS/TS, browser + Node.js)
- **@uthana/react** — React and react-query hooks

## Installation

For Node.js usage, use 22.12 or newer on a supported LTS line. CI tests Node.js 22, 24, and 26.

```bash
npm install @uthana/client
# or for React
npm install @uthana/react @uthana/client @tanstack/react-query
```

## Breaking changes in 0.5.1

Compared with 0.4.1:

- `motionDownloads.isAllowed` returns `{ allowed, reason }` instead of a boolean. Do not use the return value as a condition directly; read `allowed`. `useUthanaIsMotionDownloadAllowed` still returns a boolean `isAllowed` and adds `reason`.
- `motions.get` throws `UthanaError` with status 404 when the motion is missing. It used to resolve `null`.
- `OutputFormat` includes `"bvh"`. Exhaustive switches on `"glb" | "fbx"` need a `"bvh"` case.
- `Motion.tags` may be a record or a string array.

## API key

You need an Uthana account and API key. [Sign up for free](https://uthana.com), then get your API key from [account settings](https://uthana.com/app/settings) once logged in.

## Quick start

### Core client

```ts
import { UthanaClient } from "@uthana/client";

const client = new UthanaClient(process.env.UTHANA_API_KEY!);

// Text to motion
const result = await client.ttm.create("a person waving");
console.log(result.motion_id);

// List motions
const motions = await client.motions.list();

// List characters
const characters = await client.characters.list();
```

### React

With an API key, you can render motion lists on the server without setting `queryScope`. By default, show the same loading state on the server and in the browser until the browser fetches the list. To render motion rows on the server, [set a shared scope and transfer the prefetched data](docs/pagination.md#react).

This example uses a [delegated access token](docs/authentication.md#react), which requires `queryScope`. Keep API keys on the server.

```tsx
import { UthanaProvider, useUthanaMotions, useUthanaTtm } from "@uthana/react";

function App({
  accessToken,
  userId,
  orgId,
}: {
  accessToken: string;
  userId: string;
  orgId: string;
}) {
  return (
    <UthanaProvider
      apiKey=""
      options={{ accessToken }}
      queryScope={JSON.stringify([userId, orgId])}
    >
      <Dashboard />
    </UthanaProvider>
  );
}

function Dashboard() {
  const { motions } = useUthanaMotions();
  const ttm = useUthanaTtm();

  return (
    <div>
      <button onClick={() => ttm.mutate({ prompt: "a person walking" })}>Generate</button>
      <ul>
        {motions?.map((m) => (
          <li key={m.id}>{m.name}</li>
        ))}
      </ul>
    </div>
  );
}
```

#### React setup options

The hooks use TanStack Query. If you see “Invalid hook call,” run `npm ls react react-dom`. Version 0.11.0 of `@uthana/react` depends on React 18. An app using React 19 can load a second copy of React. Use matching React 18 and React DOM 18 versions so the app and hooks share one React installation.

**Let Uthana manage the cache.** The quick start above uses `UthanaProvider` alone. It creates a TanStack `QueryClient` for you and replaces it when the account or credentials change.

**Customize the cache.** If you need your own query defaults, pass the same `QueryClient` to both providers. This example uses the `Dashboard` from the quick start. Give your session a public revision number and increment it whenever you refresh the token or change request options. The React key remounts the dashboard with a fresh cache when the revision, user or organization changes. Never use the token itself as a key.

```tsx
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { UthanaProvider } from "@uthana/react";

function Layout({
  accessToken,
  userId,
  orgId,
  sessionRevision,
}: {
  accessToken: string;
  userId: string;
  orgId: string;
  sessionRevision: number;
}) {
  const queryScope = JSON.stringify([userId, orgId]);
  return (
    <SessionDashboard
      key={JSON.stringify([userId, orgId, sessionRevision])}
      accessToken={accessToken}
      queryScope={queryScope}
    />
  );
}

function SessionDashboard({
  accessToken,
  queryScope,
}: {
  accessToken: string;
  queryScope: string;
}) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <UthanaProvider
        apiKey=""
        options={{ accessToken }}
        queryScope={queryScope}
        queryClient={queryClient}
      >
        <Dashboard />
      </UthanaProvider>
    </QueryClientProvider>
  );
}
```

For delegated access, start with an empty cache. If your app already has a populated `QueryClient`, use a separate one for Uthana. See [React authentication](docs/authentication.md#react).

**Browser-only singleton.** If users supply their own API keys in a browser-only app, you can initialize `createUthanaClient(apiKey)` once before rendering hooks under your own `QueryClientProvider`. Never bundle a shared API key. Use the provider examples above for server rendering or delegated access.

## Text to motion (ttm)

Generate 3D character animations from natural language prompts.

```ts
import { UthanaClient, UthanaCharacters } from "@uthana/client";

const client = new UthanaClient(process.env.UTHANA_API_KEY!);

// Basic usage (default model: text-to-motion-1.0)
const result = await client.ttm.create("a person walking forward");

// Use a specific character (default is Tar)
const result = await client.ttm.create("a person dancing", {
  character_id: UthanaCharacters.ava,
});

// Explicit model and advanced options
const result = await client.ttm.create("a person waving hello", {
  model: "text-to-motion-2.0",
  character_id: UthanaCharacters.manny,
  length: 5.0,
  cfg_scale: 2.5,
  seed: 42,
  foot_ik: true,
  enhance_prompt: true,
  steps: 50,
  internal_ik: true,
});
```

**Available models:** `text-to-motion-1.0`, `text-to-motion-2.0`.

```tsx
// React
import { useUthanaTtm } from "@uthana/react";

function GenerateButton() {
  const ttm = useUthanaTtm();

  return (
    <button onClick={() => ttm.mutate({ prompt: "a person walking" })} disabled={ttm.isPending}>
      {ttm.isPending ? "Generating…" : "Generate"}
    </button>
  );
}
```

## Edit a motion

To raise a character’s hand without changing the rest of a wave, tell Uthana what to change and what to keep. Pass the source motion’s ID and a prompt of up to 2,000 characters. Include `character_id` if the character’s proportions affect the edit.

Uthana keeps the original and charges for each saved edit, even if it comes with a warning. Record the printed job ID so you can resume after a restart. In an app, save `job.id` alongside the source motion ID in your database before polling.

```ts
import { UthanaError } from "@uthana/client";

let job;
try {
  job = await client.motions.createEditJob(
    motionId,
    "Raise the waving hand above the head. Keep the timing and foot placement.",
  );
} catch (error) {
  if (error instanceof UthanaError && error.kind === "uncertain") {
    console.warn("Check recent jobs before resubmitting. Another saved edit costs extra.");
  }
  throw error;
}

console.log("Edit job", job.id);
const finished = await client.jobs.wait(job.id, { timeoutMs: 900_000 });
const edit = finished.result?.result;
if (
  !edit ||
  typeof edit !== "object" ||
  !("id" in edit) ||
  typeof edit.id !== "string" ||
  !edit.id.trim()
) {
  throw new Error(`Check job ${job.id} for the saved motion ID.`);
}
console.log(edit.id);
if ("warning" in edit && typeof edit.warning === "string") console.warn(edit.warning);
```

The 15-minute limit only stops the client from waiting. To resume after a timeout or restart, pass the saved ID to `await client.jobs.wait(jobId)`.

If you lost the ID or never got a response, use `await client.jobs.list("MotionEdit")` to find recent edits. Compare submission times, then inspect a candidate with `await client.jobs.get(jobId)`. A missing entry doesn’t prove the request failed. Submitting again can lead to a second charge.

See also [Timeouts and lost responses](https://uthana.com/docs/api/common-pitfalls#timeouts-and-lost-responses).

In React, import `useUthanaCreateEditJob` from `@uthana/react`. Call `const editJob = useUthanaCreateEditJob()` in your component, then `editJob.mutate({ motion_id: motionId, prompt })` in the submit handler. Use `editJob.data?.id` to poll the job.

See [uthana.com/pricing](https://uthana.com/pricing) for current rates.

## Text to motion 3.0 async job (ttm.createJob)

`text-to-motion-3.0` runs as an async job and returns a `Job` to poll — the same pattern as video-to-motion. Available to any account on the [pay-as-you-go plan](https://uthana.com/pricing).

```ts
// Submit the job
const job = await client.ttm.createJob("a person doing jumping jacks", {
  model: "text-to-motion-3.0",
  length: 8, // optional, 4–10 seconds
  rewrite_prompt: true, // optional, default true
  fast: true, // optional; omit or false for standard TTM 3.0
  character_id: UthanaCharacters.tar, // optional
});

// Poll until finished
const finished = await client.jobs.wait(job.id!);
const motionId = finished.result?.result?.id;
```

```tsx
// React — submit job, then poll with useUthanaJob
import { useUthanaCreateTtmJob, useUthanaJob } from "@uthana/react";

function TtmJobButton() {
  const createJob = useUthanaCreateTtmJob();
  const { job } = useUthanaJob(createJob.data?.id);

  return (
    <div>
      <button
        onClick={() =>
          createJob.mutate({ prompt: "a person jumping", model: "text-to-motion-3.0" })
        }
        disabled={createJob.isPending}
      >
        {createJob.isPending ? "Submitting…" : "Generate (async)"}
      </button>
      {job && <p>Status: {job.status}</p>}
    </div>
  );
}
```

## Locomotion

Controllable travel motion for a character (strides, speed, style, direction). See [Locomotion](https://uthana.com/docs/api/capabilities/locomotion).

```ts
import { UthanaClient, UthanaCharacters } from "@uthana/client";

const client = new UthanaClient(process.env.UTHANA_API_KEY!);

const styles = await client.motions.listLocomotionStyles();

const result = await client.motions.createLocomotion(UthanaCharacters.tar, {
  strides: 2,
  move_speed: 1.3,
  style_id: "neutral_male_a",
  travel_angle: 0,
});
```

```tsx
import { useUthanaCreateLocomotion, useUthanaLocomotionStyles } from "@uthana/react";

function LocomotionPanel({ characterId }: { characterId: string }) {
  const { styles } = useUthanaLocomotionStyles();
  const createLoco = useUthanaCreateLocomotion();

  return (
    <div>
      <p>Styles: {styles?.join(", ")}</p>
      <button
        onClick={() =>
          createLoco.mutate({
            character_id: characterId,
            strides: 2,
            move_speed: 1.3,
            style_id: "neutral_male_a",
            travel_angle: 0,
          })
        }
        disabled={createLoco.isPending}
      >
        Generate locomotion
      </button>
    </div>
  );
}
```

## Video to motion (vtm)

Video uploads have a hard 200 MiB maximum, including byte snapshots and calls with `maxBytes: null`. A smaller `maxBytes` still applies. The API limits organizations without an active payment method or agreement to 50 MiB.

Extract motion capture from video files. Returns a job to poll until complete.

```ts
// Default model: video-to-motion-2.0 (single base motion)
const job = await client.vtm.create(file, { motion_name: "my_dance" });

// Use video-to-motion-2.1 for DCM refinement motion IDs
const job = await client.vtm.create(file, {
  motion_name: "my_dance",
  model: "video-to-motion-2.1",
});

// Poll until finished
const finished = await client.jobs.wait(job.id!);
const motionId = finished.result?.result?.id;
```

**Available models:** `video-to-motion-2.0` (default), `video-to-motion-2.1`, `video-to-motion-3.0`.

```tsx
// React
import { useUthanaVtm } from "@uthana/react";

function UploadVideo() {
  const vtm = useUthanaVtm();

  return (
    <input
      type="file"
      accept="video/*"
      onChange={(e) => {
        const file = e.target.files?.[0];
        if (file) vtm.mutate({ file, motion_name: "my_dance" });
      }}
    />
  );
}
```

## Image to pose (itp)

Image-to-Pose turns a photo of a person into a 3D pose you can apply to a character. Uthana estimates the position of the body and hands and saves it as a single frame in your motion library. For example, you can use a photo of someone waving to set your character’s starting pose.

Choose a PNG, JPEG or WebP still up to 20 MiB and 20 megapixels. For best results, keep one person’s whole body and hands visible. Uthana charges only for a successfully saved pose.

The submission returns a job ID. Poll the job for the saved motion ID.

```ts
// Node.js
import { readFile } from "node:fs/promises";

const image = await readFile("wave.jpg");
const requestId = crypto.randomUUID();
// Save requestId with the image before submitting.
const job = await client.itp.createFromBytes("wave.jpg", image, { request_id: requestId });
const finished = await client.jobs.wait(job.id);
console.log(finished.result?.result);
```

Use the returned `id` and `character_id` to download the pose. If you lose the submission response, check `await client.jobs.list("ImageToPose")`. Reuse `requestId` only with identical inputs. If the job reports “No person detected,” choose a clearer image and a new request ID.

In a browser, pass a selected `File` to `client.itp.create(file, { request_id: requestId })`. In React, import `useUthanaItp` from `@uthana/react` and call `const pose = useUthanaItp()` under `UthanaProvider`. In the submit handler, call `pose.mutate({ file, motion_name: "Wave", request_id: requestId })`. Both accept an optional `character_id`.

Before upload, the SDK checks the file type, size, dimensions and file structure. The server decodes the pixels and checks for a person. A corrupt image can pass the local checks and still fail on the server. An Ultra HDR JPEG with a gain map indexed in its Multi-Picture Format (MPF) metadata counts as one still. The SDK applies the 20-megapixel limit to the primary image only.

See also [Timeouts and lost responses](https://uthana.com/docs/api/common-pitfalls#timeouts-and-lost-responses).

See [uthana.com/pricing](https://uthana.com/pricing) for current rates.

## Characters

Character mesh and image uploads check the organization's advertised size limit before sending the file. Caller-specified size bounds still apply.

```ts
// Upload a character (GLB or FBX)
const result = await client.characters.createFromFile(file, {
  auto_rig: true,
  front_facing: true,
  rerig_target: null,
  include_fingers: true,
});

// List characters
const characters = await client.characters.list();

// Download character mesh
const buffer = await client.characters.download(characterId);

// Text-to-character: one-shot with callback
const { character } = await client.characters.createFromPrompt({
  prompt: "a knight in armor",
  name: "Knight",
  onPreviewsReady: (previews) => previews[0].key,
});

// Text-to-character: async callback (e.g. show a picker UI and await selection)
const { character } = await client.characters.createFromPrompt({
  prompt: "a knight in armor",
  onPreviewsReady: async (previews) => {
    return await showPickerUI(previews); // returns selected key
  },
});

// Text-to-character: two-step (inspect previews before confirming)
const pending = await client.characters.createFromPrompt({ prompt: "a knight in armor" });
// pending.previews — show to user, then confirm:
const { character } = await client.characters.generateFromImage(pending, pending.previews[0].key);

// Image-to-character: upload an image file (always one-shot)
const { character } = await client.characters.createFromImage(imageFile);

// Rename or delete
await client.characters.rename(characterId, "New name");
await client.characters.delete(characterId);
```

```tsx
// React
import {
  useUthanaCharacters,
  useUthanaCreateCharacter,
  useUthanaRenameCharacter,
  useUthanaDeleteCharacter,
} from "@uthana/react";

// File upload — single step
function UploadCharacter() {
  const creator = useUthanaCreateCharacter();
  return (
    <input
      type="file"
      accept=".glb,.fbx"
      onChange={(e) => {
        const file = e.target.files?.[0];
        if (file) creator.create({ from: "file", file, auto_rig: true });
      }}
    />
  );
}

// Text prompt — auto-select first preview
function GenerateFromPrompt() {
  const creator = useUthanaCreateCharacter();
  return (
    <button
      onClick={() =>
        creator.generate({
          from: "prompt",
          prompt: "a knight in armor",
          onPreviewsReady: (previews) => previews[0].key,
        })
      }
      disabled={creator.isPending}
    >
      Generate
    </button>
  );
}

// Text prompt — manual preview selection
function GenerateWithSelection() {
  const creator = useUthanaCreateCharacter();
  return (
    <>
      <button
        onClick={() => creator.generate({ from: "prompt", prompt: "a knight in armor" })}
        disabled={creator.isPending}
      >
        Generate previews
      </button>
      {creator.isAwaitingSelection && (
        <div>
          {creator.previews?.map((p) => (
            <img key={p.key} src={p.url} onClick={() => creator.confirm({ image_key: p.key })} />
          ))}
        </div>
      )}
    </>
  );
}

// List, rename, delete
function CharacterList() {
  const { characters } = useUthanaCharacters();
  const rename = useUthanaRenameCharacter();
  const remove = useUthanaDeleteCharacter();
  return (
    <ul>
      {characters?.map((c) => (
        <li key={c.id}>
          {c.name}
          <button onClick={() => rename.mutate({ character_id: c.id!, name: "New name" })}>
            Rename
          </button>
          <button onClick={() => remove.mutate({ character_id: c.id! })}>Delete</button>
        </li>
      ))}
    </ul>
  );
}
```

## Motions

```ts
// List all motions
const motions = await client.motions.list();

// Get a single motion. Throws UthanaError 404 when the motion is missing.
const motion = await client.motions.get(motionId);

// Download motion (GLB or FBX)
const buffer = await client.motions.download(characterId, motionId, {
  output_format: "glb",
  fps: 30,
  no_mesh: false,
});

// Download preview WebM (does not charge download seconds)
const preview = await client.motions.preview(characterId, motionId);

// Rate a motion (thumbs up/down)
await client.motions.rate(motionId, "like");

// Rename, delete, favorite
await client.motions.rename(motionId, "New Name");
await client.motions.delete(motionId);
await client.motions.favorite(motionId, true);

// Bake custom GLTF animation data as a new motion for an existing character
const { motion_id } = await client.motions.bakeWithChanges(gltfString, "My motion", {
  character_id: characterId,
});

// Locomotion (controllable walk/run clips)
const styleIds = await client.motions.listLocomotionStyles();
const loco = await client.motions.createLocomotion(characterId, {
  strides: 2,
  move_speed: 1.3,
  style_id: styleIds[0] ?? "neutral_male_a",
  travel_angle: 0,
});
```

```tsx
// React
import {
  useUthanaMotions,
  useUthanaMotion,
  useUthanaMotionPreview,
  useUthanaRateMotion,
  useUthanaBakeWithChanges,
  useUthanaCreateLocomotion,
  useUthanaLocomotionStyles,
} from "@uthana/react";

function MotionList() {
  const { motions } = useUthanaMotions();
  const rate = useUthanaRateMotion();

  return (
    <ul>
      {motions?.map((m) => (
        <li key={m.id}>
          {m.name}
          <button onClick={() => rate.mutate({ motion_id: m.id!, score: "like" })}>👍</button>
        </li>
      ))}
    </ul>
  );
}

// Single motion
function MotionDetail({ motionId }: { motionId: string }) {
  const { motion } = useUthanaMotion(motionId);
  return <div>{motion?.name}</div>;
}

// Preview WebM (does not charge download seconds)
function MotionPreview({ characterId, motionId }: { characterId: string; motionId: string }) {
  const { preview } = useUthanaMotionPreview(characterId, motionId);
  const url = buffer ? URL.createObjectURL(new Blob([buffer], { type: "video/webm" })) : undefined;
  return url ? <video src={url} autoPlay loop muted /> : null;
}

// Bake custom GLTF animation data as a new motion
function BakeGltf({ characterId }: { characterId: string }) {
  const bake = useUthanaBakeWithChanges();
  return (
    <button
      onClick={() =>
        bake.mutate({
          gltf_content: "<gltf/>",
          motion_name: "My motion",
          character_id: characterId,
        })
      }
      disabled={bake.isPending}
    >
      {bake.isPending ? "Baking…" : "Bake changes"}
    </button>
  );
}
```

## Mirror a motion

To turn a right-handed swing into a left-handed swing, mirror the motion. This swaps left and right across the whole body, including steps and turns. The copy keeps the original duration and frame rate. Uthana charges per second of output and keeps the source motion.

```ts
const mirrored = await client.motions.mirror(motionId, { name: "Left-handed swing" });
console.log(mirrored.id);
```

Use the returned motion ID to preview the copy. If you omit `name`, Uthana adds `(mirrored)` to the source name. In React, use `useUthanaMirrorMotion`.

If you lose the response, [browse your organization’s motions one page at a time](docs/pagination.md#search-and-continue). Start with `await client.motions.listPaged({ source: "mine" })` and pass each `next_cursor` as `cursor` until it’s null. Compare copy names and creation times, then preview likely matches. A missing result doesn’t confirm failure. Submitting again can create a second copy and charge you again.

To narrow the search, add a word from the name, such as `query: "swing"`, and keep it on each page. Each search word needs at least three consecutive letters or digits. For a name like “Go”, omit `query`.

See [uthana.com/pricing](https://uthana.com/pricing) for current rates.

## Stitch motions

### Simple join

Join two motions with automatic positioning. The server handles sampling and alignment.

```ts
const result = await client.motions.stitch({
  character_id: characterId,
  steps: [{ motion_id: firstMotionId }, { motion_id: secondMotionId }],
});
console.log(result.motion.id, result.resolved_steps);
```

### Join with ranges and positioning

Select source intervals and place the second motion one meter forward and half a meter right of the first motion’s ending pelvis, turned 45 degrees right. Placement is relative to the first motion’s ending facing.

```ts
const positioned = await client.motions.stitch({
  character_id: characterId,
  steps: [
    {
      motion_id: firstMotionId,
      trim_start_frame: 12,
      trim_end_frame: 60,
      transition_duration_seconds: 1.5,
      transition_forward_meters: 1,
      transition_right_meters: 0.5,
      transition_facing_degrees: 45,
    },
    {
      motion_id: secondMotionId,
      trim_start_seconds: 0.5,
      trim_end_seconds: 3,
    },
  ],
});
console.log(positioned.motion.id, positioned.resolved_steps);
```

Choose ranges that fit your source motions and leave the required transition context. Frame indices use each source’s native FPS; do not mix frames and seconds within one range. Inspect `resolved_steps` and review playback before accepting the result.

See [stitching](docs/stitching.md) for native frame/second ranges, relative placement, and recovery. The existing `createStitchedMotion(characterId, prefix, suffix)` method remains available for legacy callers supplying sampled poses.

See [uthana.com/pricing](https://uthana.com/pricing) for current rates.

## Motion downloads

Check download quota and list downloaded motions.

```ts
// List motion downloads (for quota/usage)
const downloads = await client.motionDownloads.list();

// Check if download is allowed before downloading
const { allowed, reason } = await client.motionDownloads.isAllowed(characterId, motionId);
if (allowed) {
  const buffer = await client.motions.download(characterId, motionId);
}
```

```tsx
// React
import { useUthanaMotionDownloads, useUthanaIsMotionDownloadAllowed } from "@uthana/react";

function DownloadButton({ characterId, motionId }: { characterId: string; motionId: string }) {
  const { isAllowed } = useUthanaIsMotionDownloadAllowed(characterId, motionId);
  return <button disabled={!isAllowed}>Download</button>;
}
```

## Org and user

```ts
const user = await client.org.getUser();
const org = await client.org.getOrg();
```

```tsx
// React
import { useUthanaUser, useUthanaOrg } from "@uthana/react";

function OrgInfo() {
  const { user } = useUthanaUser();
  const { org } = useUthanaOrg();
  return (
    <div>
      {user?.name} — {org?.name}
    </div>
  );
}
```

## Jobs

```ts
// List jobs (optionally filter by method)
const jobs = await client.jobs.list("VideoToMotion");

// Get job status
const job = await client.jobs.get(jobId);

// Wait until job finishes or fails (polls automatically)
const finished = await client.jobs.wait(jobId, {
  intervalMs: 5000,
  timeoutMs: 120000,
});
```

```tsx
// React
import { useUthanaJobs, useUthanaJob } from "@uthana/react";

function JobStatus({ jobId }: { jobId: string }) {
  const { job } = useUthanaJob(jobId);
  return <div>{job?.status}</div>;
}

function JobList() {
  const { jobs } = useUthanaJobs("VideoToMotion");
  return (
    <ul>
      {jobs?.map((j) => (
        <li key={j.id}>
          {j.status} — {j.created}
        </li>
      ))}
    </ul>
  );
}
```

## Accessing the client directly

If you need the `UthanaClient` instance outside of a module hook — for example to call methods not covered by a hook, or to use it in a utility function — you can access it two ways:

**In a component** — `useUthanaClient()` returns the client from context (or the singleton if no `UthanaProvider` is in the tree):

```tsx
import { useUthanaClient } from "@uthana/react";

function DownloadMotion({ characterId, motionId }: { characterId: string; motionId: string }) {
  const client = useUthanaClient();

  async function download() {
    const buffer = await client.motions.download(characterId, motionId);
    // ...
  }

  return <button onClick={download}>Download</button>;
}
```

**Outside of React** — `getUthanaClient()` returns the singleton directly. Requires `createUthanaClient(apiKey)` to have been called first:

```ts
import { getUthanaClient } from "@uthana/react";

const client = getUthanaClient();
const motions = await client.motions.list();
```

## Errors

```ts
import { UthanaError } from "@uthana/client";

try {
  await client.motions.download(cid, mid);
} catch (err) {
  if (err instanceof UthanaError) {
    console.error(err.statusCode, err.apiMessage);
  }
}
```

## React hooks

| Hook                                         | Description                               |
| -------------------------------------------- | ----------------------------------------- |
| `useUthanaMotions`                           | List motions                              |
| `useUthanaMotion(id)`                        | Get single motion                         |
| `useUthanaMotionPreview(cid, mid)`           | Fetch preview WebM (no quota charge)      |
| `useUthanaRateMotion`                        | Rate motion mutation                      |
| `useUthanaCharacters`                        | List characters                           |
| `useUthanaCreateCharacter`                   | Create character (file, prompt, or image) |
| `useUthanaRenameCharacter`                   | Rename character mutation                 |
| `useUthanaDeleteCharacter`                   | Delete character mutation                 |
| `useUthanaModifyCharacter`                   | Rename, delete or restore a character     |
| `useUthanaModifyMotion`                      | Rename, delete or restore a motion        |
| `useUthanaJobs(method?)`                     | List jobs                                 |
| `useUthanaJob(id)`                           | Get job (polls when enabled)              |
| `useUthanaMotionDownloads`                   | List motion downloads                     |
| `useUthanaIsMotionDownloadAllowed(cid, mid)` | Check if download allowed                 |
| `useUthanaUser`                              | Get current user                          |
| `useUthanaOrg`                               | Get org                                   |
| `useUthanaTtm`                               | Text-to-motion sync mutation              |
| `useUthanaCreateTtmJob`                      | Text-to-motion 3.0 async job mutation     |
| `useUthanaCreateEditJob`                     | Submit an edit and get a job ID           |
| `useUthanaItp`                               | Submit a still and get a pose job ID      |
| `useUthanaVtm`                               | Video-to-motion mutation                  |
| `useUthanaLocomotionStyles`                  | List locomotion `style_id` values         |
| `useUthanaCreateLocomotion`                  | Create locomotion mutation                |
| `useUthanaMirrorMotion`                      | Save a mirrored copy (charged)            |

## Custom domain

```ts
const client = new UthanaClient(apiKey, {
  domain: "custom.uthana.com",
  timeout: 180,
});
```

## Development

```bash
npm install
npm run build
npm run lint
npm run format
npm run test:unit
```

- **lint** — ESLint
- **lint:fix** — ESLint with auto-fix
- **format** — Prettier
- **format:check** — Prettier check (no write)
- **test:coverage** — Unit tests with coverage report

Integration tests require `UTHANA_API_KEY`. You can set it via env or `.env.local`:

```bash
# Option 1: .env.local (gitignored)
# UTHANA_API_KEY=your_key
# UTHANA_DOMAIN=custom.uthana.com  # optional, for non-production

# Option 2: inline
UTHANA_API_KEY=your_key npm run test:integration
```

## VSCode

The repo includes `.vscode/settings.json` with format-on-save using Prettier. Install the recommended extensions (Prettier, ESLint) for the best experience.

## Codegen

Replace `uthana.schema` with your full schema, then:

```bash
npm run codegen
```

## Releasing and npm

Packages **`@uthana/client`** and **`@uthana/react`** are published automatically. The workflow is:

1. In a PR, run `npm run set-version -- 1.2.3` to bump versions across the monorepo, then commit and merge.
2. On merge to `main`, **`.github/workflows/release.yml`** detects that the new version is not yet on npm, builds, runs unit tests, publishes both packages via OIDC, and creates the `v1.2.3` git tag.

Re-merging the same version is a no-op — the workflow checks npm before doing anything.

### Bump version in a branch

```bash
npm run set-version -- 1.2.3
```

Writes `1.2.3` to the root, `packages/client`, and `packages/react` `package.json` files, updates the `@uthana/react` → `@uthana/client` dependency range, and refreshes the lockfile. No git operations — just commit the changes and open a PR.

### Manual publish (fallback if CI fails)

```bash
npm run release:publish-dry-run   # build + simulate, no upload
npm run release:publish           # build + publish for real
```

Both require `npm login` with access to the `@uthana` scope. After a successful manual publish, create the git tag manually if the CI workflow did not:

```bash
git tag -a v1.2.3 -m "Release v1.2.3"
git push origin v1.2.3
```

### Auth: npm Trusted Publishing (OIDC)

The release workflow uses npm **Trusted Publishers** (OIDC) — no `NPM_TOKEN` secret required. The Trusted Publisher on [npmjs.com](https://www.npmjs.com/) must be configured for both `@uthana/client` and `@uthana/react` with:

- **Repository:** `Uthana/uthana-js-client`
- **Workflow:** `release.yml`

If OIDC is not yet configured, add `NPM_TOKEN` as a repository secret and uncomment the `NODE_AUTH_TOKEN` line in `.github/workflows/release.yml`.

If `npm publish` fails with **`404`** / **`PUT ... /@uthana/... Not found`**, confirm `npm whoami`, that your account is a member of the `@uthana` org on [npmjs.com](https://www.npmjs.com/), and that `--access public` is in effect (already set in the script).

## Contributing

See [AGENTS.md](AGENTS.md) for code style, validation, testing, and review conventions.

### Trial job limits

Organizations without a valid saved payment method may have up to four queued,
delayed, or running jobs per type, shared by every member. TTM and VTM have
separate limits; selecting two VTM models uses two VTM slots. Pending generations
reserve funds, reducing the balance available for new work.

The API returns HTTP 429 and GraphQL error code `job_limit_exceeded` when the
limit is reached. Upload errors retain `UthanaError.statusCode === 429` and the
response in `apiMessage`; GraphQL errors are surfaced by the GraphQL transport.
Wait for an existing job to finish before submitting again. The client does not
retry automatically. Custom requests with multiple mutations can have earlier
successful operations; inspect their results before retrying.

For server-side asset search, ordering, and cursor pagination, see [Find characters and motions](docs/pagination.md).

See [Inspect and restore assets](docs/asset-management.md) for character detail and asset lifecycle methods.

See [Motion feedback](docs/motion-feedback.md) for readable votes, clearing and explicit favorites.
