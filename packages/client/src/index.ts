/**
 * (c) Copyright 2026 Uthana, Inc. All Rights Reserved
 *
 * Uthana JS/TS client for the Uthana API.
 */

export { UthanaClient } from "./client";
export type { UthanaClientOptions } from "./client";
export { UthanaError } from "./errors";
export {
  CharactersModule,
  ItpModule,
  JobsModule,
  MotionDownloadsModule,
  MotionsModule,
  OrgModule,
  TtmModule,
  VtmModule,
} from "./modules/index";
export type {
  ModifyCharacterParams,
  ModifyMotionParams,
  MotionRatingValue,
  ShareLink,
  RobotFormat,
  LedgerEntry,
  LedgerOptions,
  AssetOrder,
  AssetSource,
  AssetPageOptions,
  CharacterPage,
  MotionPage,
  MotionEditOptions,
  MotionPageOptions,
  Character,
  CharacterPreviewResult,
  CreateCharacterResult,
  CreateFromGeneratedImageResult,
  CreateLocomotionOptions,
  DownloadAllowed,
  ImageToPoseOptions,
  ImageToPoseResult,
  Job,
  ModelType,
  Motion,
  MotionCatalog,
  MotionDownloadRecord,
  Org,
  OutputFormat,
  PaygPrice,
  TextToMotionResult,
  TtmJobModelType,
  TtmModelType,
  User,
  VideoToMotionResult,
  VtmModelType,
  VideoTrim,
} from "./types";
export type {
  StitchInput,
  StitchResult,
  MotionStep,
  ResolvedMotionStep,
  PelvisState,
  Quaternion,
  StitchParams,
  Vector3,
} from "./stitch";
export { validateStitchInput, validateStitchParams } from "./stitch";
export {
  DEFAULT_BYTE_UPLOAD_MAX,
  DEFAULT_OUTPUT_FORMAT,
  DEFAULT_TIMEOUT,
  SUPPORTED_VIDEO_FORMATS,
  UthanaCharacters,
} from "./types";
export { detectMeshFormat } from "./utils";
