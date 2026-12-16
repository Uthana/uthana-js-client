import { isAmbiguousTransportError, UthanaError } from "../errors";
import { CREATE_IMAGE_TO_POSE } from "../graphql";
import type { ImageToPoseOptions, ImageToPoseResult } from "../types";
import { basename, stem } from "../utils";
import { BaseModule } from "./base";

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_MOTION_NAME_CHARACTERS = 200;

function defaultMotionName(filename: string): string {
  const name = stem(filename);
  if (!name.trim() || Array.from(name).length > MAX_MOTION_NAME_CHARACTERS) {
    return "pose";
  }
  return name;
}

function checkImageSize(size: number): void {
  if (size === 0 || size > MAX_IMAGE_BYTES) {
    throw new UthanaError(400, "Choose a nonempty pose image of at most 20 MiB.", "client");
  }
}

export class ItpModule extends BaseModule {
  /** Submit a browser File or Blob. Poll the returned ID with jobs.wait(). */
  async create(file: Blob, options?: ImageToPoseOptions): Promise<ImageToPoseResult> {
    if (!(file instanceof Blob)) {
      throw new UthanaError(400, "Pass a File or Blob, or use createFromBytes.", "client");
    }
    checkImageSize(file.size);
    const name = "name" in file && typeof file.name === "string" ? file.name : "pose";
    return this.submit(name, file, options);
  }

  /** Submit a byte snapshot, including a Node Buffer. */
  async createFromBytes(
    filename: string,
    content: Uint8Array | ArrayBuffer,
    options?: ImageToPoseOptions,
  ): Promise<ImageToPoseResult> {
    if (!(content instanceof Uint8Array || content instanceof ArrayBuffer)) {
      throw new UthanaError(400, "Pass the pose image as a Uint8Array or ArrayBuffer.", "client");
    }
    checkImageSize(content.byteLength);
    const blob = new Blob([content instanceof ArrayBuffer ? content : new Uint8Array(content)]);
    return this.submit(filename, blob, options);
  }

  private async submit(
    name: string,
    image: Blob,
    options?: ImageToPoseOptions,
  ): Promise<ImageToPoseResult> {
    const filename = basename(name.replaceAll("\\", "/"));
    const variables = {
      motion_name: options?.motion_name ?? defaultMotionName(filename),
      character_id: options?.character_id,
      request_id: options?.request_id,
    };
    let job: unknown;
    try {
      job = await this._client._graphqlUpload<unknown>(
        CREATE_IMAGE_TO_POSE,
        variables,
        "file",
        image,
        {
          path: "create_image_to_pose.job",
          filename,
        },
      );
    } catch (error) {
      if (
        !isAmbiguousTransportError(error) &&
        !(error instanceof UthanaError && error.statusCode >= 500)
      ) {
        throw error;
      }
      throw new UthanaError(
        502,
        "Pose submission was not confirmed. Check existing jobs before submitting again.",
        "uncertain",
      );
    }
    if (
      !job ||
      typeof job !== "object" ||
      !("id" in job) ||
      typeof job.id !== "string" ||
      !job.id ||
      !("status" in job) ||
      typeof job.status !== "string"
    ) {
      throw new UthanaError(
        502,
        "Pose submission returned no valid job. Check existing jobs before submitting again.",
        "uncertain",
      );
    }
    return { id: job.id, status: job.status };
  }
}
