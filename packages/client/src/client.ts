/**
 * (c) Copyright 2026 Uthana, Inc. All Rights Reserved
 */

import { Graffle } from "graffle";
import { Throws } from "graffle/extensions/throws";
import { getOperationAST, parse } from "graphql";
import { UthanaError, isAmbiguousTransportError } from "./errors";
import { CREATE_T2M } from "./graphql";
import { models, normalizeModelName } from "./models";
import { CharactersModule } from "./modules/characters";
import { JobsModule } from "./modules/jobs";
import { MotionDownloadsModule } from "./modules/motionDownloads";
import { MotionsModule } from "./modules/motions";
import { OrgModule } from "./modules/org";
import { TtmModule } from "./modules/ttm";
import { ItpModule } from "./modules/itp";
import { VtmModule } from "./modules/vtm";
import type { CreateCharacterResult, ModelType, OutputFormat } from "./types";
import { DEFAULT_TIMEOUT } from "./types";

const MAX_TIMEOUT_MS = 2_147_483_647;
const INVALID_MUTATION_RESPONSE =
  "Submission could not be confirmed. Inspect existing work before resubmitting.";

// These mutations can save or queue a paid result before GraphQL resolves its fields.
const paidFields = ["create_motion_edit_job", "mirror_motion", "create_text_to_motion"];
const rejections = [
  "LoginRequired",
  "RoleRequired",
  "UserAccessRequired",
  "RegionRestricted",
  "JobLimitExceeded",
  "InsufficientBalance",
];

function checkMutationResponse(
  json: Record<string, unknown>,
  mutationField?: string,
  status = 200,
): void {
  const failed = status < 200 || status >= 300;
  if (
    mutationField &&
    json.data != null &&
    (typeof json.data !== "object" || Array.isArray(json.data) || !(mutationField in json.data))
  ) {
    throw new UthanaError(failed ? status : 502, INVALID_MUTATION_RESPONSE, "uncertain");
  }
  const hasMutationData =
    mutationField &&
    json.data !== null &&
    typeof json.data === "object" &&
    (json.data as Record<string, unknown>)[mutationField] != null;
  if (failed && hasMutationData) {
    throw new UthanaError(status, INVALID_MUTATION_RESPONSE, "uncertain");
  }
  if (json.errors !== undefined) {
    const errors = json.errors;
    const hasValidErrors =
      Array.isArray(errors) &&
      errors.length > 0 &&
      errors.every(
        (error: unknown) =>
          error !== null &&
          typeof error === "object" &&
          "message" in error &&
          typeof error.message === "string" &&
          Boolean(error.message.trim()),
      );
    if (!hasValidErrors) {
      throw new UthanaError(failed ? status : 502, INVALID_MUTATION_RESPONSE, "uncertain");
    }
    if (mutationField) {
      const hasExecutionData = "data" in json;
      const hasUnconfirmedExecutionError = errors.some(
        (error: { path?: unknown; type?: unknown }) => {
          const isRejection =
            hasExecutionData &&
            !hasMutationData &&
            Array.isArray(error.path) &&
            error.path[0] === mutationField &&
            error.path.length === 1 &&
            typeof error.type === "string" &&
            (rejections.includes(error.type) ||
              (mutationField === "create_motion_edit_job" &&
                error.type === "InvalidMotionEditPrompt") ||
              (mutationField === "create_image_to_pose" && error.type === "PoseImageError"));
          return (hasExecutionData || "path" in error) && !isRejection;
        },
      );
      if (hasUnconfirmedExecutionError) {
        throw new UthanaError(failed ? status : 502, INVALID_MUTATION_RESPONSE, "uncertain");
      }
    }
    const first = errors[0] as {
      message: string;
      type?: string;
      details?: Record<string, unknown>;
    };
    if (failed && status !== 400) throw new UthanaError(status, first.message, "http", first);
    throw new UthanaError(400, first.message, "graphql", first);
  }

  if (failed || (mutationField && json.data == null)) {
    throw new UthanaError(failed ? status : 502, INVALID_MUTATION_RESPONSE, "uncertain");
  }
}

function graphqlDeadline(timeoutSeconds: number): { signal: AbortSignal; clear: () => void } {
  if (
    typeof timeoutSeconds !== "number" ||
    !Number.isFinite(timeoutSeconds) ||
    timeoutSeconds <= 0 ||
    timeoutSeconds > MAX_TIMEOUT_MS / 1000
  ) {
    throw new Error("GraphQL timeoutSeconds must be positive and at most 2147483.647 seconds");
  }
  const timeoutMs = Math.ceil(timeoutSeconds * 1000);
  if (typeof AbortSignal.timeout === "function") {
    return { signal: AbortSignal.timeout(timeoutMs), clear: () => {} };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException("GraphQL request timed out", "TimeoutError"));
  }, timeoutMs);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

/** Options for UthanaClient construction. */
export interface UthanaClientOptions {
  /** Delegated bearer token. Supply an empty apiKey when using this option. */
  accessToken?: string;
  /** API host (e.g. "uthana.com"). Defaults to production when omitted. */
  domain?: string;
  /** Request timeout in seconds. */
  timeout?: number;
  /** Maximum decoded GraphQL query response size; omit for unlimited. */
  maxResponseBytes?: number | null;
  /**
   * Optional bound for GraphQL mutation responses. Overflow after a successful HTTP
   * response raises kind="uncertain" (do not blindly resubmit).
   */
  maxMutationResponseBytes?: number | null;
}

/**
 * Main client for the Uthana API. Use modules for organized access:
 * - ttm: text to motion
 * - itp: image to pose
 * - vtm: video to motion
 * - characters: character management
 * - motions: motion management
 * - org: user and organization info
 * - jobs: async job polling
 */
export class UthanaClient {
  readonly baseUrl: string;
  readonly graphqlUrl: string;
  readonly timeout: number;
  private readonly _maxResponseBytes: number | null;
  private readonly _maxMutationResponseBytes: number | null;

  readonly ttm: TtmModule;
  readonly itp: ItpModule;
  readonly vtm: VtmModule;
  readonly characters: CharactersModule;
  readonly motions: MotionsModule;
  readonly motionDownloads: MotionDownloadsModule;
  readonly org: OrgModule;
  readonly jobs: JobsModule;

  private readonly _graffle;
  private readonly _authHeader: string;

  constructor(
    public readonly apiKey: string,
    options: UthanaClientOptions = {},
  ) {
    const accessToken =
      typeof options.accessToken === "string" ? options.accessToken.trim() : undefined;
    if (
      options.accessToken !== undefined &&
      (typeof options.accessToken !== "string" || !accessToken || /\s/.test(accessToken))
    ) {
      throw new Error("accessToken must be nonempty and without whitespace");
    }
    if (accessToken && apiKey) {
      throw new Error("Supply either apiKey or accessToken, not both");
    }
    const domain = options.domain ?? "uthana.com";
    this.baseUrl = `https://${domain}`;
    this.graphqlUrl = `${this.baseUrl}/graphql`;
    this.timeout = options.timeout ?? DEFAULT_TIMEOUT;
    this._maxResponseBytes = options.maxResponseBytes ?? null;
    this._maxMutationResponseBytes = options.maxMutationResponseBytes ?? null;
    this._authHeader = accessToken
      ? `Bearer ${accessToken}`
      : "Basic " +
        (typeof globalThis.btoa !== "undefined"
          ? globalThis.btoa(`${apiKey}:`)
          : Buffer.from(`${apiKey}:`).toString("base64"));

    this._graffle = Graffle.create()
      .transport({
        url: this.graphqlUrl,
        headers: {
          Authorization: this._authHeader,
        },
      })
      .use(Throws);

    this.ttm = new TtmModule(this);
    this.itp = new ItpModule(this);
    this.vtm = new VtmModule(this);
    this.characters = new CharactersModule(this);
    this.motions = new MotionsModule(this);
    this.motionDownloads = new MotionDownloadsModule(this);
    this.org = new OrgModule(this);
    this.jobs = new JobsModule(this);
  }

  /** Execute a GraphQL query (async). Optionally extract path from data. Supports Blob/File in variables for uploads. */
  async _graphql<T = unknown>(
    query: string,
    variables: Record<string, unknown> = {},
    options?: {
      path?: string;
      pathDefault?: unknown;
      /** Override request timeout in seconds. */
      timeoutSeconds?: number;
    },
  ): Promise<T> {
    // Graffle can mistake fields like subscription and arguments like query for operations in raw text.
    const document = parse(query);
    const operation = getOperationAST(document);
    const isMutating = operation?.operation !== "query";
    const field = options?.path?.split(".", 1)[0];
    if (isMutating && field && paidFields.includes(field)) {
      // Inspect the decoded stream before a GraphQL parser buffers or discards the receipt.
      return this._postMutation<T>(JSON.stringify({ query, variables }), options ?? {}, field);
    }
    const { signal, clear } = graphqlDeadline(options?.timeoutSeconds ?? this.timeout);
    let result: Record<string, unknown>;
    try {
      const transport = this._graffle.transport({
        raw: { signal, ...(isMutating ? { redirect: "error" as const } : {}) },
      });
      // Graffle checks only the first definition when no operation name is supplied.
      const request =
        operation && document.definitions[0] !== operation
          ? {
              ...document,
              definitions: [operation, ...document.definitions.filter((d) => d !== operation)],
            }
          : document;
      result = (await transport.gql(request).$send(variables)) as Record<string, unknown>;
    } catch (error) {
      if (isMutating && isAmbiguousTransportError(error)) {
        throw new UthanaError(
          502,
          "The mutation response was lost and the operation may have succeeded. Inspect existing work before resubmitting.",
          "uncertain",
        );
      }
      throw error;
    } finally {
      clear();
    }
    const limit = isMutating ? this._maxMutationResponseBytes : this._maxResponseBytes;
    if (limit != null && new TextEncoder().encode(JSON.stringify(result)).byteLength > limit) {
      throw new UthanaError(
        502,
        isMutating
          ? "Mutation response exceeded maxMutationResponseBytes; the operation may have succeeded. Inspect existing work before resubmitting."
          : "Query response exceeded maxResponseBytes",
        isMutating ? "uncertain" : "response_too_large",
      );
    }
    const data = (result?.data ?? result) as Record<string, unknown>;

    if (options?.path) {
      const parts = options.path.split(".");
      let out: unknown = data;
      for (const key of parts) {
        out = (out as Record<string, unknown>)?.[key];
      }
      if (out === undefined || (out === null && options.pathDefault != null)) {
        return (options.pathDefault ?? {}) as T;
      }
      return out as T;
    }
    return data as T;
  }

  /**
   * Execute a GraphQL mutation with a single file upload using the multipart request spec.
   * Uses fetch directly so the Authorization header is always forwarded correctly.
   * @param variablePath - dot-path of the file variable (e.g. "file")
   */
  async _graphqlUpload<T = unknown>(
    query: string,
    variables: Record<string, unknown>,
    variablePath: string,
    blob: Blob,
    {
      path,
      pathDefault,
      filename,
      timeoutSeconds = this.timeout,
    }: {
      path?: string;
      pathDefault?: unknown;
      filename?: string;
      /** Override request timeout in seconds. */
      timeoutSeconds?: number;
    } = {},
  ): Promise<T> {
    const isPose = path?.split(".", 1)[0] === "create_image_to_pose";
    const nulledVars = { ...variables, [variablePath]: null };
    const form = new FormData();
    form.append("operations", JSON.stringify({ query, variables: nulledVars }));
    form.append("map", JSON.stringify({ "0": [`variables.${variablePath}`] }));
    form.append("0", blob, filename);

    return this._postMutation<T>(
      form,
      { path, pathDefault, timeoutSeconds },
      isPose ? "create_image_to_pose" : undefined,
    );
  }

  private async _postMutation<T>(
    body: FormData | string,
    {
      path,
      pathDefault,
      timeoutSeconds = this.timeout,
    }: { path?: string; pathDefault?: unknown; timeoutSeconds?: number },
    field?: string,
  ): Promise<T> {
    const { signal, clear } = graphqlDeadline(timeoutSeconds);
    let payload: unknown;
    let status = 502;
    try {
      const res = await fetch(this.graphqlUrl, {
        method: "POST",
        redirect: "error",
        headers: {
          Authorization: this._authHeader,
          ...(typeof body === "string"
            ? {
                "Content-Type": "application/json",
                Accept: "application/graphql-response+json, application/json",
              }
            : {}),
        },
        body,
        signal,
      });
      status = res.status;
      if (
        res.type === "opaqueredirect" ||
        (status >= 300 && status < 400) ||
        status === 408 ||
        status === 499 || // The gateway lost the client connection while work could still be running.
        status >= 500
      ) {
        void res.body?.cancel().catch(() => {});
        throw new UthanaError(status || 502, INVALID_MUTATION_RESPONSE, "uncertain");
      }
      const bounded = this._boundMutationResponse(res, field !== undefined);
      if (res.ok) {
        payload = await bounded.json();
      } else {
        const message = await bounded.text();
        const mediaType = res.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
        const isJson =
          mediaType === "application/json" ||
          mediaType?.endsWith("+json") ||
          message.trimStart().startsWith("{") ||
          message.trimStart().startsWith("[");
        if (!field || !isJson) {
          throw new UthanaError(status, message, "http");
        }
        payload = JSON.parse(message);
      }
    } catch (error) {
      if (error instanceof UthanaError) {
        throw error;
      }
      throw new UthanaError(status >= 400 ? status : 502, INVALID_MUTATION_RESPONSE, "uncertain");
    } finally {
      clear();
    }
    if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
      throw new UthanaError(status >= 400 ? status : 502, INVALID_MUTATION_RESPONSE, "uncertain");
    }
    const json = payload as Record<string, unknown>;
    checkMutationResponse(json, field, status);
    const data = (json.data ?? json) as Record<string, unknown>;
    if (path) {
      const parts = path.split(".");
      let out: unknown = data;
      for (const key of parts) {
        out = (out as Record<string, unknown>)?.[key];
      }
      if (out === undefined) {
        return (pathDefault ?? {}) as T;
      }
      return out as T;
    }
    return data as T;
  }

  private _boundMutationResponse(response: Response, requireCompleteError: boolean): Response {
    const limit = this._maxMutationResponseBytes;
    if (limit == null || response.body == null) {
      return response;
    }
    let bytesRead = 0;
    const boundedBody = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          const remaining = limit - bytesRead;
          if (chunk.byteLength > remaining) {
            if (!response.ok && !requireCompleteError) {
              if (remaining > 0) {
                controller.enqueue(chunk.subarray(0, remaining));
              }
              controller.terminate();
              return;
            }
            throw new UthanaError(
              response.ok ? 502 : response.status,
              "Mutation response exceeded maxMutationResponseBytes; the operation may have succeeded. Inspect existing work before resubmitting.",
              "uncertain",
            );
          }
          bytesRead += chunk.byteLength;
          controller.enqueue(chunk);
        },
      }),
    );
    return new Response(boundedBody);
  }

  _motionUrl(options: {
    character_id: string;
    motion_id: string;
    output_format: OutputFormat;
    fps?: number | null;
    no_mesh?: boolean | null;
    in_place?: boolean | null;
    roblox_compatible?: boolean | null;
    speed_multiplier?: number | null;
    torso_only?: boolean | null;
  }): string {
    const ext = options.output_format.toLowerCase();
    let url = `${this.baseUrl}/motion/file/motion_viewer/${options.character_id}/${options.motion_id}/${ext}/${options.character_id}-${options.motion_id}.${ext}`;
    const params: string[] = [];
    if (options.fps != null) params.push(`fps=${options.fps}`);
    if (options.no_mesh != null) params.push(`no_mesh=${options.no_mesh ? "true" : "false"}`);
    for (const [key, value] of [
      ["in_place", options.in_place],
      ["roblox_compatible", options.roblox_compatible],
      ["torso_only", options.torso_only],
    ] as const) {
      if (value != null) params.push(`${key}=${value ? "true" : "false"}`);
    }
    if (options.speed_multiplier != null)
      params.push(`speed_multiplier=${options.speed_multiplier}`);
    if (params.length) url += `?${params.join("&")}`;
    return url;
  }

  _buildCharacterOutput(result: Record<string, unknown>, ext: string): CreateCharacterResult {
    const data = (result.data ?? result) as Record<string, unknown>;
    const createChar = data.create_character as Record<string, unknown> | undefined;
    const character = createChar?.character as Record<string, unknown> | undefined;
    const characterId = character?.id;
    if (typeof characterId !== "string" || !characterId) {
      throw new UthanaError(
        502,
        "The upload response has no character ID. Inspect existing characters before resubmitting.",
        "uncertain",
      );
    }
    const autoRigConf = createChar?.auto_rig_confidence as number | undefined;
    const message = createChar?.message as string | undefined;
    const url = `${this.baseUrl}/motion/bundle/${characterId}/character.${ext}`;
    return {
      url,
      character_id: characterId,
      auto_rig_confidence: autoRigConf ?? null,
      message: message ?? null,
    };
  }

  /** Resolve model to server string and build CreateT2m variables. */
  _prepareTextToMotion(options: {
    model: ModelType;
    prompt: string;
    character_id?: string | null;
    foot_ik?: boolean | null;
    enhance_prompt?: boolean | null;
    steps?: number | null;
    length?: number | null;
    cfg_scale?: number | null;
    seed?: number | null;
    internal_ik?: boolean | null;
  }): { mutation: string; variables: Record<string, unknown> } {
    let model = options.model;
    if (model === "auto") model = models.ttm.default;

    const serverModel = normalizeModelName(model as string);

    return {
      mutation: CREATE_T2M,
      variables: {
        prompt: options.prompt,
        character_id: options.character_id,
        model: serverModel,
        foot_ik: options.foot_ik,
        enhance_prompt: options.enhance_prompt,
        steps: options.steps,
        cfg_scale: options.cfg_scale,
        length: options.length,
        seed: options.seed,
        retargeting_ik: options.internal_ik,
      },
    };
  }

  /** Raw fetch for non-GraphQL requests (e.g. file downloads). Throws UthanaError on !ok. */
  async _fetch(
    url: string,
    { timeoutSeconds = this.timeout, ...rest }: RequestInit & { timeoutSeconds?: number } = {},
  ): Promise<{ arrayBuffer: () => Promise<ArrayBuffer>; text: () => Promise<string> }> {
    const res = await fetch(url, {
      ...rest,
      headers: {
        Authorization: this._authHeader,
        ...rest.headers,
      },
      signal: AbortSignal.timeout(timeoutSeconds * 1000),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new UthanaError(res.status, text, "http");
    }
    return {
      arrayBuffer: () => res.arrayBuffer(),
      text: () => res.text(),
    };
  }

  /** Fetch bytes with an optional response size bound. */
  async _requestBytes(
    url: string,
    options?: { maxBytes?: number | null; timeoutSeconds?: number },
  ): Promise<ArrayBuffer> {
    const res = await this._fetch(url, { timeoutSeconds: options?.timeoutSeconds });
    const buf = await res.arrayBuffer();
    if (options?.maxBytes != null && buf.byteLength > options.maxBytes) {
      throw new UthanaError(502, "Response exceeded maxBytes", "response_too_large");
    }
    return buf;
  }
}
