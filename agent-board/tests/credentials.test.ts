import { chmodSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { createVault, migrateCredential } from "../server/credentials";
import { createHandlers } from "../server/handlers";
import { boardDoc, githubConfigDoc, jiraConfigDoc, linearConfigDoc } from "../shared/settings";

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "agent-board-test-"));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  return { directory, vault: createVault(directory) };
}

it("migrates each legacy tracker on the host and keeps credentials out of settings reads", async () => {
  const { directory, vault } = fixture();
  const cases = [
    [githubConfigDoc, { token: "fake-github" }, 1, "github", "fake-github"],
    [linearConfigDoc, { apiKey: "fake-linear" }, 2, "linear", "fake-linear"],
    [jiraConfigDoc, { token: "fake-jira", domain: "acme", email: "test@example.org" }, 3, "jira", "fake-jira"],
  ] as const;
  for (const [doc, values, version, channel, secret] of cases) {
    const migrated = await migrateCredential(vault, doc, values, version);
    expect(JSON.stringify(migrated)).not.toContain(secret);
    const current = doc.schema.parse(migrated);
    expect(current.credential).toBeTruthy();
    expect(createVault(directory).open(channel, current)).toEqual(secret);
  }
  expect(statSync(join(directory, "key")).mode & 0o777).toBe(0o600);
});

it("keeps older provider migrations and does not create a key for empty settings", async () => {
  const { vault } = fixture();
  const values = await migrateCredential(vault, jiraConfigDoc, { spawnProvider: "opencode" }, 1);
  expect(values).toMatchObject({ credential: "", spawnProvider: expect.stringContaining("/") });
  expect(vault.open("jira", values)).toBe("");
});

it("binds sealed values to their channel and Jira account and rejects tampering", () => {
  const { vault } = fixture();
  const account = { domain: "acme", email: "test@example.org" };
  const credential = vault.seal("jira", "private", account);
  expect(vault.seal("jira", "private", account)).not.toBe(credential);
  const current = { ...account, credential };
  expect(vault.open("jira", current)).toBe("private");
  expect(() => vault.open("linear", current)).toThrow();
  expect(() => vault.open("jira", { ...current, domain: "elsewhere" })).toThrow();
  expect(() => vault.open("jira", { ...current, email: "other@example.org" })).toThrow();
  expect(() => vault.open("jira", { ...current, credential: credential.slice(0, -4) })).toThrow();
  expect(() => fixture().vault.open("jira", current)).toThrow();
});

it("does not use a symlinked or world-readable key", () => {
  const { directory, vault } = fixture();
  const key = join(directory, "key");
  writeFileSync(key, Buffer.alloc(32));
  chmodSync(key, 0o644);
  expect(() => vault.seal("github", "fake")).toThrow();
  const other = fixture();
  symlinkSync(key, join(other.directory, "key"));
  expect(() => other.vault.seal("github", "fake")).toThrow();
});

it("rejects plaintext submitted through an old settings screen", () => {
  expect(jiraConfigDoc.schema.safeParse({ token: "legacy" }).success).toBe(false);
  expect(linearConfigDoc.schema.safeParse({ apiKey: "legacy" }).success).toBe(false);
  expect(githubConfigDoc.schema.safeParse({ token: "legacy" }).success).toBe(false);
  expect(githubConfigDoc.schema.safeParse({ credential: "plain" }).success).toBe(false);
});

it("can retry a migration without overwriting an existing sealed value", async () => {
  const { vault } = fixture();
  const migrated = await migrateCredential(vault, linearConfigDoc, { apiKey: "sample" }, 2);
  expect(await migrateCredential(vault, linearConfigDoc, migrated, 2)).toEqual(migrated);
  await expect(migrateCredential(vault, linearConfigDoc, { ...migrated, apiKey: "unexpected" }, 2)).rejects.toThrow();
});

it("fails safely if the stored key is truncated", async () => {
  const { vault, directory } = fixture();
  const legacy = { token: "secret-sentinel" };
  writeFileSync(join(directory, "key"), Buffer.alloc(16), { mode: 0o600 });
  await expect(migrateCredential(vault, githubConfigDoc, legacy, 1)).rejects.toThrow(/unsafe/i);
  expect(legacy).toEqual({ token: "secret-sentinel" });
});

afterEach(() => vi.unstubAllGlobals());

it("unseals only for tracker requests and never returns secrets to a Run or review client", async () => {
  const { vault } = fixture();
  const github = { credential: vault.seal("github", "test-only") };
  const observed: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(new URL(url).hostname).toBe("api.github.com");
    observed.push(new Headers(init.headers).get("authorization") ?? "");
    return Response.json({ items: [] });
  });
  const handlers = createHandlers(
    { readConfig: async () => jiraConfigDoc.schema.parse({}) },
    { readConfig: async () => github },
    { readConfig: async () => linearConfigDoc.schema.parse({}) },
    { readConfig: async () => boardDoc.schema.parse({ selectedIntegrations: ["github"] }) },
    vault,
  );
  const provider = await handlers.spawn.provider({ source: "github" });
  expect(Object.keys(provider)).toEqual(["provider"]);
  expect(observed).toHaveLength(0);
  expect(await handlers.github.reviewGates({})).toEqual({ reviewRequested: [], changesRequested: [] });
  expect(observed).toEqual(["Bearer test-only", "Bearer test-only"]);
});
