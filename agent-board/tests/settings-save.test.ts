import { describe, expect, it, vi } from "vitest";
import {
  saveSettings,
  SETTINGS_CHANNELS,
  type SettingsChannel,
  type SettingsDraft,
  type SettingsSaveOperations,
} from "../client/settings-save";

type Values = {
  credential: string;
  provider?: string;
  domain?: string;
  email?: string;
};

type Drafts = Record<SettingsChannel, SettingsDraft<Values>>;

function drafts(): Drafts {
  return {
    jira: {
      revision: "jira-1",
      values: { credential: "old-jira", domain: "acme", email: "dev@example.com" },
      changed: false,
      edit: undefined,
      account: { domain: "acme", email: "dev@example.com" },
    },
    github: { revision: "github-1", values: { credential: "old-github" }, changed: false, edit: undefined },
    linear: {
      revision: "linear-1",
      values: { credential: "old-linear", provider: "opencode/default" },
      changed: false,
      edit: undefined,
    },
  };
}

function operations(overrides: Partial<SettingsSaveOperations<Values>> = {}): SettingsSaveOperations<Values> {
  return {
    seal: vi.fn(async ({ secret }) => ({ credential: `sealed:${secret}` })),
    write: vi.fn(async (channel): Promise<{ status: "saved"; revision: string }> => ({
      status: "saved",
      revision: `${channel}-2`,
    })),
    ...overrides,
  };
}

describe("settings save", () => {
  it("saves every dirty channel in order", async () => {
    const input = drafts();
    input.jira.edit = "new-jira";
    input.github.edit = "new-github";
    input.linear.edit = "new-linear";
    const ops = operations();

    const result = await saveSettings(input, ops);

    expect(result.failed).toBeNull();
    expect(result.saved.map(({ channel }) => channel)).toEqual(SETTINGS_CHANNELS);
    expect(result.saved.map(({ values }) => values.credential)).toEqual([
      "sealed:new-jira",
      "sealed:new-github",
      "sealed:new-linear",
    ]);
    expect(ops.seal).toHaveBeenCalledTimes(3);
    expect(ops.write).toHaveBeenCalledTimes(3);
  });

  it("stops at the first failure without consuming later edits", async () => {
    const input = drafts();
    input.jira.edit = "new-jira";
    input.github.edit = "new-github";
    input.linear.edit = "new-linear";
    const write = vi.fn(async (): Promise<{ status: "conflict"; error: string }> => ({
      status: "conflict",
      error: "revision changed",
    }));
    const ops = operations({ write });

    const result = await saveSettings(input, ops);

    expect(result).toEqual({ saved: [], failed: "jira" });
    expect(write).toHaveBeenCalledTimes(1);
    expect(ops.seal).toHaveBeenCalledTimes(1);
    expect(input.github.edit).toBe("new-github");
    expect(input.linear.edit).toBe("new-linear");
  });

  it("reseals a surviving credential replacement on retry instead of writing the old credential", async () => {
    const input = drafts();
    input.jira.edit = "replacement";
    let fail = true;
    const written: string[] = [];
    const ops = operations({
      write: async (_channel, { values }) => {
        written.push(values.credential);
        if (fail) {
          fail = false;
          return { status: "conflict", error: "try again" };
        }
        return { status: "saved", revision: "jira-2" };
      },
    });

    expect((await saveSettings(input, ops)).failed).toBe("jira");
    expect(input.jira.edit).toBe("replacement");
    expect((await saveSettings(input, ops)).failed).toBeNull();

    expect(ops.seal).toHaveBeenCalledTimes(2);
    expect(ops.seal).toHaveBeenNthCalledWith(1, {
      channel: "jira",
      secret: "replacement",
      domain: "acme",
      email: "dev@example.com",
    });
    expect(ops.seal).toHaveBeenNthCalledWith(2, {
      channel: "jira",
      secret: "replacement",
      domain: "acme",
      email: "dev@example.com",
    });
    expect(written).toEqual(["sealed:replacement", "sealed:replacement"]);
    expect(written).not.toContain("old-jira");
  });

  it("keeps a pending removal through a failed attempt", async () => {
    const input = drafts();
    input.linear.edit = null;
    let fail = true;
    const written: string[] = [];
    const ops = operations({
      write: async (_channel, { values }) => {
        written.push(values.credential);
        if (fail) {
          fail = false;
          return { status: "invalid", error: "try again" };
        }
        return { status: "saved", revision: "linear-2" };
      },
    });

    expect((await saveSettings(input, ops)).failed).toBe("linear");
    expect(input.linear.edit).toBeNull();
    expect((await saveSettings(input, ops)).failed).toBeNull();

    expect(ops.seal).not.toHaveBeenCalled();
    expect(written).toEqual(["", ""]);
  });

  it("retries a credential replacement and another channel's provider change together", async () => {
    const input = drafts();
    input.jira.edit = "new-jira";
    input.linear.changed = true;
    input.linear.values.provider = "codex/personal";
    let fail = true;
    const written: Array<{ channel: SettingsChannel; values: Values }> = [];
    const ops = operations({
      write: async (channel, { values }) => {
        written.push({ channel, values });
        if (fail) {
          fail = false;
          return { status: "conflict", error: "try again" };
        }
        return { status: "saved", revision: `${channel}-2` };
      },
    });

    expect((await saveSettings(input, ops)).failed).toBe("jira");
    expect(written).toHaveLength(1);
    const retry = await saveSettings(input, ops);

    expect(retry.failed).toBeNull();
    expect(retry.saved.map(({ channel }) => channel)).toEqual(["jira", "linear"]);
    expect(written.slice(1)).toEqual([
      { channel: "jira", values: expect.objectContaining({ credential: "sealed:new-jira" }) },
      {
        channel: "linear",
        values: expect.objectContaining({ credential: "old-linear", provider: "codex/personal" }),
      },
    ]);
  });
});
