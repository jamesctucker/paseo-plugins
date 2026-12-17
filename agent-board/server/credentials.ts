import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { RpcInput } from "@getpaseo/plugin";
import type { sealCredentialRpc } from "../shared/contracts";
import type { githubConfigDoc, jiraConfigDoc, linearConfigDoc } from "../shared/settings";

type Channel = RpcInput<typeof sealCredentialRpc>["channel"];
type TrackerDoc = typeof githubConfigDoc | typeof jiraConfigDoc | typeof linearConfigDoc;
interface Account {
  domain?: string;
  email?: string;
}

function readKey(directory: string, create: boolean) {
  const path = join(directory, "key");
  if (create) mkdirSync(directory, { recursive: true, mode: 0o700 });
  const dir = lstatSync(directory);
  if (!dir.isDirectory() || (dir.mode & 0o077) || (process.getuid && dir.uid !== process.getuid())) {
    throw new Error("Agent Board requires a private credential directory.");
  }
  if (create) {
    try {
      writeFileSync(path, randomBytes(32), { flag: "wx", mode: 0o600, flush: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const file = fstatSync(fd);
    if (!file.isFile() || file.size !== 32 || (file.mode & 0o077) || (process.getuid && file.uid !== process.getuid())) {
      throw new Error("Unsafe Agent Board credential key.");
    }
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

// A client may edit the settings document. Never let it move an existing
// token to another tracker or send it to a different Jira site or user.
function binding(channel: Channel, account: Account) {
  const identity = channel === "jira" ? [account.domain?.trim(), account.email?.trim()] : [];
  return Buffer.from(JSON.stringify(["agent-board", "v1", channel, ...identity]));
}

export function createVault(directory = join(process.env.PASEO_HOME || join(homedir(), ".paseo"), "agent-board-private")) {
  return {
    seal(channel: Channel, secret: string, account: Account = {}) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", readKey(directory, true), iv);
      cipher.setAAD(binding(channel, account));
      const body = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
      return "v1." + [iv, body, cipher.getAuthTag()].map((bytes) => bytes.toString("base64url")).join(".");
    },

    open(channel: Channel, settings: Account & { credential: string }): string {
      if (!settings.credential) return "";
      try {
        const [version, iv, body, tag] = settings.credential.split(".");
        if (version !== "v1") throw new Error();
        const decipher = createDecipheriv("aes-256-gcm", readKey(directory, false), Buffer.from(iv, "base64url"), {
          authTagLength: 16,
        });
        decipher.setAAD(binding(channel, settings));
        decipher.setAuthTag(Buffer.from(tag, "base64url"));
        return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
      } catch {
        throw new Error("Credential unavailable. Restore the host key or replace the credential in Agent Board settings.");
      }
    },
  };
}

type Vault = ReturnType<typeof createVault>;

export async function migrateCredential(vault: Vault, doc: TrackerDoc, values: unknown, version: number) {
  const legacy = doc.migrate ? await doc.migrate(values, version) : values;
  const channel = doc.id === "jira-config" ? "jira" : doc.id === "linear-config" ? "linear" : "github";
  const field = channel === "linear" ? "apiKey" : "token";
  const { [field]: secret, ...preferences } = z.record(z.string(), z.unknown()).parse(legacy ?? {});
  const parsed: Account & { credential: string } = doc.schema.parse(preferences);
  if (secret === undefined || secret === "") return parsed;
  if (typeof secret !== "string" || parsed.credential) throw new Error("Invalid legacy credential.");
  if (!secret.trim()) return parsed;
  const credential = vault.seal(channel, secret, parsed);
  const result = { ...parsed, credential };
  if (vault.open(channel, result) !== secret) throw new Error("Credential migration verification failed.");
  return result;
}

export function protectedDoc<D extends TrackerDoc>(vault: Vault, doc: D) {
  return { ...doc, migrate: (values: unknown, version: number) => migrateCredential(vault, doc, values, version) };
}
