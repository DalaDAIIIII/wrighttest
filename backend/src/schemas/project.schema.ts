import { z } from 'zod';

export const CreateProjectSchema = z.object({
  name: z.string().min(1).max(100)
});

export const UpdateProjectSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  defaultEnvironmentId: z.string().trim().min(1).nullable().optional(),
  autoRepairOnFailure: z.boolean().optional()
}).refine(
  (value) =>
    value.name !== undefined ||
    value.defaultEnvironmentId !== undefined ||
    value.autoRepairOnFailure !== undefined,
  {
    message: 'Provide a name, a default environment, or the auto repair setting to update.'
  }
);

export type CreateProjectDto = z.infer<typeof CreateProjectSchema>;
export type UpdateProjectDto = z.infer<typeof UpdateProjectSchema>;
