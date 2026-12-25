import { z } from 'zod';

export const CreateProjectSchema = z.object({
  name: z.string().min(1).max(100)
});

export const UpdateProjectSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  defaultEnvironmentId: z.string().trim().min(1).nullable().optional(),
  autoRepairOnFailure: z.boolean().optional(),
  // Days of run history and artifacts to keep. 0 keeps everything, null falls back to the server default.
  runRetentionDays: z.number().int().min(0).max(3650).nullable().optional()
}).refine(
  (value) =>
    value.name !== undefined ||
    value.defaultEnvironmentId !== undefined ||
    value.autoRepairOnFailure !== undefined ||
    value.runRetentionDays !== undefined,
  {
    message: 'Provide a name, a default environment, the auto repair setting, or the run retention window to update.'
  }
);

export type CreateProjectDto = z.infer<typeof CreateProjectSchema>;
export type UpdateProjectDto = z.infer<typeof UpdateProjectSchema>;
