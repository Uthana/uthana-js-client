import { isAmbiguousTransportError, UthanaError } from "../errors";
import { CREATE_IMAGE_TO_POSE } from "../graphql";
import type { ImageToPoseOptions, ImageToPoseResult } from "../types";
import { basename, stem } from "../utils";
import { BaseModule } from "./base";
import { checkPoseImageSize, validatePoseImage } from "./pose-image";

const MAX_MOTION_NAME_CHARACTERS = 200;
const arrayBufferLength = Object.getOwnPropertyDescriptor(
  ArrayBuffer.prototype,
  "byteLength",
)!.get!;
const typedArrayName = Object.getOwnPropertyDescriptor(
  Object.getPrototypeOf(Uint8Array.prototype),
  Symbol.toStringTag,
)!.get!;

function defaultMotionName(filename: string): string {
  const name = stem(filename);
  if (!name.trim() || Array.from(name).length > MAX_MOTION_NAME_CHARACTERS) {
    return "pose";
  }
  return name;
}

/** Turn a photo into a single frame of 3D body and hand motion for a character. */
export class ItpModule extends BaseModule {
  /** Submit a browser File or Blob. Poll the returned ID with jobs.wait(). */
  async create(file: Blob, options?: ImageToPoseOptions): Promise<ImageToPoseResult> {
    try {
      // The native Blob method checks the underlying type across browser windows.
      Blob.prototype.slice.call(file, 0, 0);
    } catch {
      throw new UthanaError(400, "Pass a File or Blob, or use createFromBytes.", "client");
    }
    const name = "name" in file && typeof file.name === "string" ? file.name : "pose";
    return this.submit(name, file, options);
  }

  /** Submit a byte snapshot, including a Node Buffer. */
  async createFromBytes(
    filename: string,
    content: Uint8Array | ArrayBuffer,
    options?: ImageToPoseOptions,
  ): Promise<ImageToPoseResult> {
    // Native accessors recognize their underlying types across browser windows.
    const isByteView = typedArrayName.call(content) === "Uint8Array";
    let size: number;
    try {
      size = isByteView ? content.byteLength : arrayBufferLength.call(content);
    } catch {
      throw new UthanaError(400, "Pass the pose image as a Uint8Array or ArrayBuffer.", "client");
    }
    checkPoseImageSize(size);
    const snapshot = isByteView ? new Uint8Array(content as Uint8Array) : (content as ArrayBuffer);
    const blob = new Blob([snapshot]);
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
    await validatePoseImage(image);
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
      const isServerError =
        error instanceof UthanaError && error.kind === "http" && error.statusCode >= 500;
      if (!isAmbiguousTransportError(error) && !isServerError) {
        throw error;
      }
      throw new UthanaError(
        isServerError ? error.statusCode : 502,
        "Pose submission was not confirmed. Check existing jobs before submitting again.",
        "uncertain",
      );
    }
    if (
      !job ||
      typeof job !== "object" ||
      !("id" in job) ||
      typeof job.id !== "string" ||
      !job.id.trim() ||
      !("status" in job) ||
      typeof job.status !== "string" ||
      !job.status.trim()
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
