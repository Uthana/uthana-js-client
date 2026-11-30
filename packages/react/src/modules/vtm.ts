/**
 * (c) Copyright 2026 Uthana, Inc. All Rights Reserved
 */

import { useMutation } from "@tanstack/react-query";
import type { VideoTrim, VtmModelType } from "@uthana/client";
import { useUthanaClient } from "../UthanaProvider";

/** Hook for video-to-motion mutations. */
export function useUthanaVtm() {
  const client = useUthanaClient();
  return useMutation({
    mutationFn: (params: {
      file: File | Blob | string;
      motion_name?: string | null;
      model?: VtmModelType | null;
      trim?: VideoTrim;
    }) => client.vtm.create(params.file, params),
  });
}
