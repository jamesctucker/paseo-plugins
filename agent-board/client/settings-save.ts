export const SETTINGS_CHANNELS = ["jira", "github", "linear"] as const;

export type SettingsChannel = (typeof SETTINGS_CHANNELS)[number];

export interface SettingsDraft<Values extends { credential: string }> {
  revision: string;
  values: Values;
  changed: boolean;
  edit: string | null | undefined;
  account?: { domain: string; email: string };
}

export type SettingsWriteResult =
  | { status: "saved"; revision: string }
  | { status: "conflict" | "invalid"; error: string };

export interface SettingsSaveOperations<Values extends { credential: string }> {
  seal: (input: {
    channel: SettingsChannel;
    secret: string;
    domain?: string;
    email?: string;
  }) => Promise<{ credential: string }>;
  write: (
    channel: SettingsChannel,
    input: { values: Values; revision: string },
  ) => Promise<SettingsWriteResult>;
}

export interface SettingsSaveSuccess<Values extends { credential: string }> {
  channel: SettingsChannel;
  revision: string;
  values: Values;
}

export interface SettingsSaveResult<Values extends { credential: string }> {
  saved: SettingsSaveSuccess<Values>[];
  failed: SettingsChannel | null;
}

export async function saveSettings<Values extends { credential: string }>(
  drafts: Record<SettingsChannel, SettingsDraft<Values>>,
  operations: SettingsSaveOperations<Values>,
): Promise<SettingsSaveResult<Values>> {
  const saved: SettingsSaveSuccess<Values>[] = [];

  for (const channel of SETTINGS_CHANNELS) {
    const draft = drafts[channel];
    if (!draft.changed && draft.edit === undefined) continue;

    try {
      let credential = draft.values.credential;
      if (draft.edit === null) credential = "";
      else if (draft.edit !== undefined) {
        credential = (await operations.seal({ channel, secret: draft.edit, ...draft.account })).credential;
      }
      const values = { ...draft.values, credential };
      const result = await operations.write(channel, { values, revision: draft.revision });
      if (result.status !== "saved") return { saved, failed: channel };
      saved.push({ channel, revision: result.revision, values });
    } catch {
      return { saved, failed: channel };
    }
  }

  return { saved, failed: null };
}
