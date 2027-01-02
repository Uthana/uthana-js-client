/**
 * (c) Copyright 2026 Uthana, Inc. All Rights Reserved
 *
 * GraphQL query and mutation strings for the Uthana API.
 */

export const CREATE_T2M = `
mutation CreateT2m(
  $prompt: String!,
  $character_id: String,
  $model: String!,
  $foot_ik: Boolean,
  $enhance_prompt: Boolean,
  $steps: Int,
  $cfg_scale: Float,
  $length: Float,
  $seed: Int,
  $retargeting_ik: Boolean
) {
  create_text_to_motion(
    prompt: $prompt,
    character_id: $character_id,
    model: $model,
    foot_ik: $foot_ik,
    enhance_prompt: $enhance_prompt,
    steps: $steps,
    cfg_scale: $cfg_scale,
    length: $length,
    seed: $seed,
    retargeting_ik: $retargeting_ik
  ) {
    motion {
      id
      name
    }
  }
}
`;

export const CREATE_CHARACTER = `
mutation CreateCharacter(
  $name: String!,
  $file: Upload!,
  $auto_rig: Boolean,
  $auto_rig_front_facing: Boolean,
  $rerig_target: String,
  $include_fingers: Boolean
) {
  create_character(
    name: $name,
    file: $file,
    auto_rig: $auto_rig,
    auto_rig_front_facing: $auto_rig_front_facing
    rerig_target: $rerig_target
    include_fingers: $include_fingers
  ) {
    character {
      id
      name
    }
    auto_rig_confidence
    message
  }
}
`;

export const CREATE_IMAGE_TO_POSE = `
mutation CreateImageToPose($file: Upload!, $motion_name: String!, $character_id: String, $request_id: String) {
  create_image_to_pose(file: $file, motion_name: $motion_name, character_id: $character_id, request_id: $request_id) {
    job { id status }
  }
}
`;

export const CREATE_VIDEO_TO_MOTION = `
mutation CreateVideoToMotion($file: Upload!, $motion_name: String!, $model: String) {
  create_video_to_motion(file: $file, motion_name: $motion_name, model: $model) {
    job {
      id
      status
      model
    }
  }
}
`;

export const CREATE_TRIMMED_VIDEO_TO_MOTION = `
mutation CreateVideoToMotion($file: Upload!, $motion_name: String!, $model: String, $trim: VideoTrimInput!) {
  create_video_to_motion(file: $file, motion_name: $motion_name, model: $model, trim: $trim) {
    job {
      id
      status
      model
    }
  }
}
`;

export const CREATE_TEXT_TO_MOTION_JOB = `
mutation CreateTextToMotionJob(
  $prompt: String!,
  $model: String!,
  $character_id: String,
  $length: Float,
  $rewrite_prompt: Boolean,
  $fast: Boolean
) {
  create_text_to_motion_job(
    prompt: $prompt,
    model: $model,
    character_id: $character_id,
    length: $length,
    rewrite_prompt: $rewrite_prompt,
    fast: $fast
  ) {
    job {
      id
      status
      est_processing_time
    }
  }
}
`;

export const CREATE_MOTION_EDIT_JOB = `
mutation CreateMotionEditJob($motion_id: ID!, $prompt: String!, $character_id: ID) {
  create_motion_edit_job(
    motion_id: $motion_id
    prompt: $prompt
    character_id: $character_id
  ) {
    job { id status }
  }
}
`;

export const GET_JOB = `
query GetJob($job_id: String!) {
  job(job_id: $job_id) {
    id
    status
    created_at
    started_at
    ended_at
    result
  }
}
`;

export const LIST_JOBS = `
query ListJobs($method: String) {
  jobs(method: $method) {
    id
    status
    method
    created_at
    started_at
    ended_at
  }
}
`;

export const LIST_MOTIONS = `
query {
  motions {
    id
    name
    created
  }
}
`;

export const GET_MOTION_BY_ID = `
query GetMotionById($motionId: String!) {
  motion(id: $motionId) {
    id
    name
    org_id
    created
    updated
    favorite {
      created
      updated
    }
    rating {
      score
      created
      updated
    }
    tags
    assets {
      id
      uid
      type
      sha256
      metadata
    }
  }
}
`;

export const MOTION_CATALOG = `
query MotionCatalog {
  org { id }
  motions(app_ids: ["motion_viewer"]) { id org_id name created tags }
}
`;

export const TRIM_MOTION = `
mutation TrimMotion($motion_id: String!, $name: String!, $start: Float!, $end: Float!) {
  trim_and_loop_motion(
    motion_id: $motion_id, motion_name: $name, start: $start, end: $end, loop: false
  ) {
    motion { id name }
  }
}
`;

export const MIRROR_MOTION = `
mutation MirrorMotion($motion_id: String!, $motion_name: String) {
  mirror_motion(motion_id: $motion_id, motion_name: $motion_name) {
    motion { id name }
  }
}
`;

export const CREATE_ENHANCED_STITCHED_MOTION = `
mutation CreateEnhancedStitchedMotion($stitch_input: MotionStitchInput!) {
  create_enhanced_stitched_motion(stitch_input: $stitch_input) {
    motion { id name }
  }
}
`;

export const CREATE_LOOPED_MOTION = `
mutation CreateLoopedMotion(
  $character_id: String!, $motion_id: String!,
  $trim_start_pct: Float, $trim_end_pct: Float, $zone_duration: Float,
  $loop_mode: String!, $zone_mode: String, $zone_end_position: ZoneEndPositionInput
) {
  create_looped_motion(
    character_id: $character_id, motion_id: $motion_id,
    trim_start_pct: $trim_start_pct, trim_end_pct: $trim_end_pct,
    zone_duration: $zone_duration, loop_mode: $loop_mode,
    zone_mode: $zone_mode, zone_end_position: $zone_end_position
  ) { motion { id name } }
}
`;

export const GET_USAGE = `
query Usage {
  org {
    motion_download_secs_per_month motion_download_secs_per_month_remaining
    characters_allowed characters_allowed_remaining
    payg_enabled payg_total_usd payg_auto_recharge_enabled
  }
  subscription { status secs_per_month characters }
  payg_prices { model_key billing_unit unit_price }
}
`;

export const GET_PRICES = `
query Prices {
  payg_prices { model_key billing_unit unit_price }
}
`;

export const RATE_MOTION = `
mutation RateMotion($motion_id: String!, $score: Int!) {
  rate_motion(motion_id: $motion_id, score: $score) {
    motion_rating {
      motion_id
      score
    }
  }
}
`;

export const LIST_CHARACTERS = `
query {
  characters {
    id
    name
    created
    updated
  }
}
`;

export const CREATE_IMAGE_FROM_TEXT = `
mutation CreateImageFromText($prompt: String!) {
  create_image_from_text(prompt: $prompt) {
    character_id
    images {
      key
      url
    }
  }
}
`;

export const CREATE_IMAGE_FROM_IMAGE = `
mutation CreateImageFromImage($file: Upload!) {
  create_image_from_image(file: $file) {
    character_id
    image {
      key
      url
    }
  }
}
`;

export const CREATE_CHARACTER_FROM_IMAGE = `
mutation CreateCharacterFromImage(
  $character_id: String!,
  $image_key: String!,
  $prompt: String!,
  $name: String,
  $rerig_target: String,
  $include_fingers: Boolean
) {
  create_character_from_image(
    character_id: $character_id,
    image_key: $image_key,
    prompt: $prompt,
    name: $name,
    rerig_target: $rerig_target,
    include_fingers: $include_fingers
  ) {
    character {
      id
      name
    }
    auto_rig_confidence
  }
}
`;

export const RENAME_CHARACTER = `
mutation RenameCharacter($character_id: String!, $name: String!) {
  update_character(character_id: $character_id, name: $name) {
    character {
      id
      name
    }
  }
}
`;

export const DELETE_CHARACTER = `
mutation DeleteCharacter($character_id: String!) {
  update_character(character_id: $character_id, deleted: true) {
    character {
      id
      name
    }
  }
}
`;

export const GET_USER = `
query {
  user {
    id
    name
    email
    email_verified
  }
}
`;

export const GET_ORG = `
query {
  org {
    id
    name
    motion_download_secs_per_month
    motion_download_secs_per_month_remaining
  }
}
`;

export const CREATE_MOTION_FROM_GLTF = `
mutation create_motion_from_gltf(
  $gltf: String!, $motionName: String!, $characterId: String, $sourceMotionId: String
) {
  create_motion_from_gltf(
    gltf: $gltf, motion_name: $motionName,
    character_id: $characterId, motion_id: $sourceMotionId
  ) {
    motion { id }
  }
}
`;

export const CREATE_LOCOMOTION = `
mutation CreateLocomotion(
  $character_id: String!,
  $strides: Int,
  $move_speed: Float,
  $style_id: String,
  $travel_angle: Float
) {
  create_locomotion(
    character_id: $character_id,
    strides: $strides,
    move_speed: $move_speed,
    style_id: $style_id,
    travel_angle: $travel_angle
  ) {
    motion {
      id
      name
    }
  }
}
`;

export const LIST_LOCOMOTION_STYLES = `
query LocomotionStyles {
  locomotion_styles
}
`;

export const UPDATE_MOTION = `
mutation UpdateMotion($motion_id: String!, $name: String, $deleted: Boolean) {
  update_motion(motion_id: $motion_id, name: $name, deleted: $deleted) {
    motion { id name org_id created updated deleted }
  }
}
`;

export const FAVORITE_MOTION = `
mutation FavoriteMotion($motion_id: String!, $favorite: Boolean!) {
  favorite_motion(motion_id: $motion_id, favorite: $favorite) { __typename }
}
`;

export const CLEAR_MOTION_RATING = `
mutation ClearMotionRating($motion_id: String!) {
  clear_motion_rating(motion_id: $motion_id) { ok }
}
`;

export const GET_MOTION_DOWNLOADS = `
query GetMotionDownloads {
  motion_downloads {
    motion_id
    character_id
    secs
    created
    motion {
      id
      name
      org_id
      created
      updated
    }
  }
}
`;

export const MOTION_DOWNLOAD_ALLOWED = `
query motion_download_allowed($characterId: String, $motionId: String) {
  motion_download_allowed(character_id: $characterId, motion_id: $motionId) {
    allowed
    reason
  }
}
`;

export const STITCH = `
  mutation Stitch($input: StitchInput!) {
    stitch(input: $input) {
      motion { id name }
      resolved_steps
    }
  }
`;

export const LIST_CHARACTERS_PAGED = `
query CharactersPaged(
    $query: String, $source: String, $order: String, $limit: Int, $cursor: String
) {
    characters_paged(
        query: $query, source: $source, order: $order, limit: $limit, cursor: $cursor
    ) {
        items { id name org_id created updated }
        next_cursor
    }
}
`;

export const LIST_MOTIONS_PAGED = `
query MotionsPaged(
    $query: String, $source: String, $order: String, $limit: Int, $cursor: String, $method: String
) {
    motions_paged(
        query: $query, source: $source, order: $order, limit: $limit,
        cursor: $cursor, method: $method
    ) {
        items { id name org_id created updated tags }
        next_cursor
    }
}
`;

export const GET_CHARACTER = `
query GetCharacter($character_id: String!) {
  character(id: $character_id) { id name org_id created updated }
}
`;

export const UPDATE_CHARACTER = `
mutation UpdateCharacter($character_id: String!, $name: String, $deleted: Boolean) {
  update_character(character_id: $character_id, name: $name, deleted: $deleted) {
    character { id name org_id created updated deleted }
  }
}
`;

export const CREATE_SHARE_LINK = `
mutation CreateShareLink($character_id: String!, $motion_id: String!, $start: Float!, $end: Float!, $fps: Int!, $wd: Int!, $ht: Int!) {
  create_share_link(character_id: $character_id, motion_id: $motion_id, start: $start, end: $end, fps: $fps, wd: $wd, ht: $ht) { png_url }
}
`;
