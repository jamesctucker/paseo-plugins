import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { DEFAULT_SPAWN_SPEC, WORK_SPAWN_SPEC } from "./provider";
import { referenceSchema } from "./imports";
import { IntegrationIdSchema } from "./integrations";

/**
 * Board persistence lives in host-scoped settings documents: daemon-side JSON
 * that survives restarts and reloads, so the board owns its data without a
 * private database. The board and each tracker have separate documents.
 */

export const CardRunSchema = z.object({
  serverId: z.string().min(1).optional(),
  hostLabel: z.string().min(1).optional(),
  agentId: z.string(),
  workspaceId: z.string(),
  startedAt: z.string(),
  // Owner acceptance hides a finished outcome from Review; it is never written to a tracker.
  acceptedAt: z.string().nullable().default(null),
});

export const BoardCardSchema = z.object({
  id: z.string(),
  source: z.enum(["jira", "prompt", "github", "linear"]),
  title: z.string(),
  body: z.string().default(""),
  references: z.array(referenceSchema).optional(),
  imported: z.boolean().optional(),
  // Tracker-generic fields with legacy jira names: Linear cards reuse them
  // (key ENG-123, issue URL, read-only mirrored status).
  jiraKey: z.string().optional(),
  jiraUrl: z.url().optional(),
  jiraStatus: z.string().optional(),
  /**
   * The parent issue's (or PR's) own title, denormalized at creation so the
   * group header survives the whole-issue task being archived. A card's
   * `title` is its task title; `issueTitle` is what tasks group under.
   */
  issueTitle: z.string().optional(),
  /**
   * The Linear `Route:` line, denormalized at creation. Absent = unrouted,
   * which the spawn flow treats as creative (ties-go-creative doctrine).
   * Linear-only; Jira has no route convention.
   */
  route: z.enum(["rote", "creative"]).optional(),
  github: z
    .object({
      repo: z.string(),
      number: z.number().int().positive(),
    })
    .optional(),
  /**
   * The card's day, `YYYY-MM-DD`. Null is the backlog (amendment 2026-11-20):
   * captured but not yet placed on a day, in any week.
   */
  day: z.string().nullable(),
  createdAt: z.string(),
  archivedAt: z.string().nullable().default(null),
  // Board-local blocker card ids, never synced to a tracker.
  dependsOn: z.array(z.string()).default([]),
  runs: z.array(CardRunSchema).default([]),
});

export const boardDoc = defineSettings({
  id: "board",
  scope: "host",
  version: 15,
  schema: z.object({
    cards: z.array(BoardCardSchema).default([]),
    /** Monday of the week the rollover prompt was last answered, so it asks once a week. */
    rolloverAnsweredWeek: z.string().default(""),
    /** Day the earlier-this-week carry prompt was last answered, so it asks once a day. */
    carryAnsweredDay: z.string().default(""),
    /** Today's focus hides the other days without changing their cards or navigation state. */
    focusToday: z.boolean().default(false),
    projectFolder: z.object({ workspaceId: z.string(), folder: z.string().min(1) }).optional(),
    reminderLists: z.array(z.string().min(1)).optional(),
    /** Only integrations selected on this host may read sources. */
    selectedIntegrations: z.array(IntegrationIdSchema).default([]),
    /**
     * Issue-keyed memos (see shared/notes.ts): the note belongs to the issue
     * or PR, not the ephemeral card, so it returns when the issue returns.
     * Prompt cards key on their card id and die with the card.
     */
    cardNotes: z.record(z.string(), z.object({ text: z.string(), updatedAt: z.string() })).default({}),
    /**
     * Board-local review dismissals: agentId → the agent's updatedAt stamp
     * when dismissed. The SDK exposes no silent clear-attention, so the board
     * hides that attention state; a later update makes the row reappear.
     */
    dismissedAttention: z.record(z.string(), z.string()).default({}),
    /**
     * Hand-written "Waiting on you" items (quick-add `! text`) for gates no
     * machine can detect — probes to run, grants to give, conversations owed.
     * They persist until you check them off; everything else on the
     * surface is derived and self-clears.
     */
    manualGates: z.record(z.string(), z.object({ text: z.string(), createdAt: z.string() })).default({}),
    /** Done-nag opt-outs: tracker key → cleared-at stamp. Rare by design. */
    clearedDoneNags: z.record(z.string(), z.string()).default({}),
    /** Declined link offers: `cardId:agentId` → declined-at stamp. */
    declinedLinks: z.record(z.string(), z.string()).default({}),
  }),
  // v2 added dismissedAttention, v3 added the linear card source, v4 added
  // issueTitle, v5 added gates storage + the card route, v6 added
  // declinedLinks, v7 added cardNotes, v8 made day nullable (the inbox's
  // undated state — every stored day is a string, so there is no backfill),
  // v9 traded the daily migration stamp for the weekly rollover stamp; v10
  // restored a separate daily stamp for earlier days within the current week.
  // v11 adds the run's acceptedAt, which rides the schema default, so there
  // is no backfill. v12 adds dependsOn, which also rides the schema default,
  // so there is no backfill. v13 adds focusToday, which rides the schema
  // default. v14 adds intentional integration selection; existing boards keep
  // their three previously unconditional channels, while fresh boards start empty.
  // v15 keeps personal capture opt-in, including when upgrading directly from v13.
  // All but the v4 backfill ride schema defaults:
  // every pre-v4 tracker card was a whole-issue task whose title is the issue's.
  migrate: (values, fromVersion) => {
    if (fromVersion >= 14) return values;
    const stored = { ...((values ?? {}) as Record<string, unknown>) };
    stored.selectedIntegrations = ["jira", "github", "linear"];
    if (fromVersion >= 9) return stored;
    delete stored.migrationAnsweredDay;
    if (fromVersion >= 6) return stored;
    if (fromVersion >= 4) return { ...stored, manualGates: {}, clearedDoneNags: {} };
    const doc = stored as { cards?: (Record<string, unknown> & { title?: string; issueTitle?: string; jiraKey?: string; github?: unknown })[] };
    return {
      ...doc,
      manualGates: {},
      clearedDoneNags: {},
      cards: (doc.cards ?? []).map((card) =>
        card.issueTitle === undefined && (card.jiraKey || card.github) && card.title
          ? { ...card, issueTitle: card.title }
          : card,
      ),
    };
  },
});

// Only authenticated ciphertext may travel through host settings. An empty
// string represents a tracker with no credential configured.
export const credentialSchema = z.string().regex(/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/);

export const linearConfigDoc = defineSettings({
  id: "linear-config",
  scope: "host",
  version: 3,
  schema: z.strictObject({
    credential: credentialSchema.or(z.literal("")).default(""),
    /**
     * Spawn lane for Linear cards (personal lane; amendment decision 8).
     * Falls back to the Jira doc's global spawnProvider when empty.
     */
    spawnProviderLinear: z.string().default(DEFAULT_SPAWN_SPEC),
  }),
  migrate: (values, fromVersion) => {
    if (fromVersion >= 2) return values;
    return { ...(values ?? {}), spawnProviderLinear: DEFAULT_SPAWN_SPEC };
  },
});

export const jiraConfigDoc = defineSettings({
  id: "jira-config",
  scope: "host",
  version: 4,
  schema: z.strictObject({
    /** e.g. `acme` or an explicitly trusted self-hosted domain. */
    domain: z.string().default(""),
    email: z.string().default(""),
    credential: credentialSchema.or(z.literal("")).default(""),
    /** Overrides the default assigned-to-me JQL when non-empty. */
    jql: z.string().default(""),
    /**
     * Global spawn-lane fallback (prompt and GitHub cards) in provider/model
     * form. v1 installs stored a bare provider; the migration promotes those
     * to the default spec.
     */
    spawnProvider: z.string().default(DEFAULT_SPAWN_SPEC),
    /** Spawn lane for Jira cards (work lane; amendment decision 8). */
    spawnProviderJira: z.string().default(WORK_SPAWN_SPEC),
  }),
  migrate: (values, fromVersion) => {
    if (fromVersion >= 3) return values;
    const stored = (values ?? {}) as { spawnProvider?: string };
    const spawnProvider = stored.spawnProvider ?? "";
    return {
      ...stored,
      spawnProvider: spawnProvider.includes("/") ? spawnProvider : DEFAULT_SPAWN_SPEC,
      spawnProviderJira: WORK_SPAWN_SPEC,
    };
  },
});

export const githubConfigDoc = defineSettings({
  id: "github-config",
  scope: "host",
  version: 2,
  schema: z.strictObject({
    credential: credentialSchema.or(z.literal("")).default(""),
  }),
});

/**
 * Status category, not `resolution`: work is often moved to Done without a
 * resolution being set, and those issues then sat at the top of the picker
 * (sorted by `updated`) as unpickable archive rows.
 */
export const DEFAULT_ASSIGNED_JQL =
  "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC";

// Client card/document types include drafts not yet normalized by schema defaults.
export type BoardCard = Omit<z.infer<typeof BoardCardSchema>, "runs" | "dependsOn"> & {
  runs: CardRun[];
  dependsOn?: string[];
};
export type CardRun = Omit<z.infer<typeof CardRunSchema>, "acceptedAt"> & { acceptedAt?: string | null };
export interface JiraConfig extends z.infer<typeof jiraConfigDoc.schema> {}
export interface GitHubConfig extends z.infer<typeof githubConfigDoc.schema> {}
export interface LinearConfig extends z.infer<typeof linearConfigDoc.schema> {}
export type BoardValues = Omit<z.infer<typeof boardDoc.schema>, "cards"> & { cards: BoardCard[] };

export function newCardId(): string {
  return `card-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}