import { useMutation } from "@tanstack/react-query";
import type { UseMutationResult } from "@tanstack/react-query";
import type { ImageToPoseOptions, ImageToPoseResult } from "@uthana/client";
import { useUthanaMutationScope, useUthanaClient } from "../UthanaProvider";

type PoseInput = ImageToPoseOptions & { file: Blob };

/** Submit a still image and receive the job to poll. */
export function useUthanaItp(): UseMutationResult<ImageToPoseResult, Error, PoseInput> {
  const client = useUthanaClient();
  const scope = useUthanaMutationScope(client);
  return useMutation({
    mutationKey: ["uthana", "pose", ...scope],
    retry: false,
    mutationFn: ({ file, ...options }: PoseInput) => client.itp.create(file, options),
  });
}
