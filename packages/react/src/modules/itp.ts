import { useMutation } from "@tanstack/react-query";
import type { UseMutationResult } from "@tanstack/react-query";
import type { ImageToPoseOptions, ImageToPoseResult } from "@uthana/client";
import { useUthanaClient } from "../UthanaProvider";

type PoseInput = ImageToPoseOptions & { file: Blob };

/** Submit a still image and receive the job to poll. */
export function useUthanaItp(): UseMutationResult<ImageToPoseResult, Error, PoseInput> {
  const client = useUthanaClient();
  return useMutation({
    retry: false,
    mutationFn: ({ file, ...options }: PoseInput) => client.itp.create(file, options),
  });
}
