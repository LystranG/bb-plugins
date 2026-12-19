import { defineRpcContract, type ExperimentalHostSignals } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const WORKTRUNK_PROVIDER_ID = "worktrunk";

export const hookPolicySchema = z.enum(["auto-approve", "require-approval", "skip"]);
export type HookPolicy = z.infer<typeof hookPolicySchema>;

export const branchDeletePolicySchema = z.enum(["force-delete", "merged-only", "keep"]);
export type BranchDeletePolicy = z.infer<typeof branchDeletePolicySchema>;

export const baseBranchInputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("default") }).strict(),
  z.object({ kind: z.literal("named"), name: z.string().trim().min(1) }).strict(),
]);
export type BaseBranchInput = z.infer<typeof baseBranchInputSchema>;

const createWorktrunkInputsSchema = z
  .object({
    kind: z.literal("create").default("create"),
    baseBranch: baseBranchInputSchema.default({ kind: "default" }),
    branchName: z.string().trim().optional(),
  })
  .strict();

const existingWorktrunkInputsSchema = z
  .object({
    kind: z.literal("existing"),
    path: z.string().trim().min(1),
    branch: z.string().trim().nullable().optional(),
  })
  .strict();

// Defaulting to a create payload lets BB accept `{}` when invoked via CLI or before UI mounts.
export const worktrunkInputsSchema = z
  .union([existingWorktrunkInputsSchema, createWorktrunkInputsSchema])
  .default({ kind: "create", baseBranch: { kind: "default" } });
export type WorktrunkInputs = z.infer<typeof worktrunkInputsSchema>;

// Stored privately on the BB environment row so restore and remove distinguish adopted vs managed worktrees.
export const worktrunkResourceSchema = z.discriminatedUnion("mode", [
  z
    .object({
      mode: z.literal("adopted"),
      path: z.string().min(1),
      repositoryPath: z.string().min(1),
      branch: z.string().nullable(),
    })
    .strict(),
  z
    .object({
      mode: z.literal("managed"),
      path: z.string().min(1),
      repositoryPath: z.string().min(1),
      branch: z.string().min(1),
      baseBranch: z.string().nullable(),
    })
    .strict(),
]);
export type WorktrunkResource = z.infer<typeof worktrunkResourceSchema>;

export const worktreeSummarySchema = z
  .object({
    path: z.string().min(1),
    branch: z.string().nullable(),
    main: z.boolean(),
    detached: z.boolean(),
    locked: z.boolean(),
    prunable: z.boolean(),
  })
  .strict();
export type WorktreeSummary = z.infer<typeof worktreeSummarySchema>;

export const hostContract = defineRpcContract({
  checkAvailability: {
    experimental_retryable: true,
    input: z
      .object({
        wtBinaryPath: z.string().optional(),
      })
      .strict(),
    output: z
      .object({
        available: z.boolean(),
        binaryPath: z.string().nullable(),
        version: z.string().nullable(),
        error: z.string().nullable(),
      })
      .strict(),
  },
  listWorktrees: {
    experimental_retryable: true,
    input: z
      .object({
        repositoryPath: z.string().min(1),
        wtBinaryPath: z.string().optional(),
      })
      .strict(),
    output: z
      .object({
        defaultBranch: z.string().nullable(),
        worktrees: z.array(worktreeSummarySchema),
      })
      .strict(),
  },
  createWorktree: {
    input: z
      .object({
        repositoryPath: z.string().min(1),
        branch: z.string().min(1),
        baseBranch: z.string().nullable().optional(),
        hookPolicy: hookPolicySchema,
        wtBinaryPath: z.string().optional(),
      })
      .strict(),
    output: z
      .object({
        path: z.string().min(1),
        branch: z.string().min(1),
        baseBranch: z.string().nullable(),
        action: z.enum(["created", "existing", "already_at"]),
      })
      .strict(),
  },
  restoreWorktree: {
    input: z
      .object({
        repositoryPath: z.string().min(1),
        branch: z.string().min(1),
        baseBranch: z.string().nullable().optional(),
        hookPolicy: hookPolicySchema,
        wtBinaryPath: z.string().optional(),
      })
      .strict(),
    output: z
      .object({
        path: z.string().min(1),
        branch: z.string().min(1),
        baseBranch: z.string().nullable(),
        action: z.enum(["created", "existing", "already_at"]),
      })
      .strict(),
  },
  removeWorktree: {
    input: z
      .object({
        repositoryPath: z.string().min(1),
        worktreePath: z.string().min(1),
        branch: z.string().nullable().optional(),
        hookPolicy: hookPolicySchema,
        branchDeletePolicy: branchDeletePolicySchema,
        wtBinaryPath: z.string().optional(),
      })
      .strict(),
    output: z
      .object({
        removed: z.boolean(),
        branchOutcome: z.string().nullable(),
      })
      .strict(),
  },
  setMarker: {
    input: z
      .object({
        worktreePath: z.string().min(1),
        marker: z.string().nullable(),
        wtBinaryPath: z.string().optional(),
      })
      .strict(),
    output: z
      .object({
        ok: z.boolean(),
      })
      .strict(),
  },
});

export const hostSignals = {
  progress: {
    payload: z
      .object({
        step: z.string().optional(),
        log: z.string().optional(),
      })
      .strict(),
  },
} satisfies ExperimentalHostSignals;

export const hostStatusSchema = z
  .object({
    hostId: z.string().min(1),
    name: z.string(),
    online: z.boolean(),
    available: z.boolean(),
    version: z.string().nullable(),
    binaryPath: z.string().nullable(),
    error: z.string().nullable(),
  })
  .strict();
export type HostStatus = z.infer<typeof hostStatusSchema>;

export const appRpcContract = defineRpcContract({
  listProjectWorktrees: {
    input: z
      .object({
        projectId: z.string().min(1),
        hostId: z.string().min(1),
      })
      .strict(),
    output: z
      .object({
        available: z.boolean(),
        version: z.string().nullable(),
        defaultBranch: z.string().nullable(),
        worktrees: z.array(worktreeSummarySchema),
        error: z.string().nullable(),
      })
      .strict(),
  },
  listHostStatuses: {
    input: z.object({}).strict(),
    output: z
      .object({
        hosts: z.array(hostStatusSchema),
      })
      .strict(),
  },
});
