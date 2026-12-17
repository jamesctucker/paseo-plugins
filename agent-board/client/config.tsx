import { settingsRpc } from "@getpaseo/plugin";
import { useState } from "react";
import { Text, View } from "react-native";
import type { PluginSurfaceProps, SettingsState } from "@getpaseo/plugin/client";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsInput, SettingsSection } from "@getpaseo/plugin/client/ui";
import type { z } from "zod";
import { sealCredentialRpc } from "../shared/contracts";
import { githubConfigDoc, jiraConfigDoc, linearConfigDoc } from "../shared/settings";

type Ready<S extends z.ZodType> = Extract<SettingsState<S>, { status: "ready" }>;
type Sources = {
  jira: Ready<typeof jiraConfigDoc.schema>;
  github: Ready<typeof githubConfigDoc.schema>;
  linear: Ready<typeof linearConfigDoc.schema>;
};

export function ConfigScreen({ theme, host }: PluginSurfaceProps) {
  const jira = useSettings(jiraConfigDoc);
  const github = useSettings(githubConfigDoc);
  const linear = useSettings(linearConfigDoc);
  if (jira.status !== "ready" || github.status !== "ready" || linear.status !== "ready") {
    const loading = [jira, github, linear].some((s) => s.status === "loading");
    return (
      <Text style={{ color: loading ? theme.colors.foregroundMuted : theme.colors.statusDanger, padding: 16 }}>
        {loading ? "Loading settings…" : "Could not load tracker settings. Check the host connection and credential key."}
      </Text>
    );
  }
  return <ConfigForm key={host.id} jira={jira} github={github} linear={linear} />;
}

const writes = {
  jira: settingsRpc(jiraConfigDoc.id).write,
  github: settingsRpc(githubConfigDoc.id).write,
  linear: settingsRpc(linearConfigDoc.id).write,
};

function ConfigForm({ jira, github, linear }: Sources) {
  const write = { jira: useRpc(writes.jira), github: useRpc(writes.github), linear: useRpc(writes.linear) };
  const seal = useRpc(sealCredentialRpc);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [jiraDraft, setJira] = useState(jira.values);
  const [linearDraft, setLinear] = useState(linear.values);
  // Pin each revision to the displayed values. A change in a second window
  // must cause a conflict rather than authorizing a stale save.
  const [base, setBase] = useState({
    jira: { revision: jira.revision, values: jira.values },
    github: { revision: github.revision, values: github.values },
    linear: { revision: linear.revision, values: linear.values },
  });
  const [edits, setEdits] = useState<Partial<Record<keyof Sources, string | null>>>({});
  const siteChanged = jiraDraft.domain.trim() !== base.jira.values.domain.trim()
    || jiraDraft.email.trim() !== base.jira.values.email.trim();
  const needsToken = siteChanged && !!base.jira.values.credential && edits.jira === undefined;
  const changed = {
    jira: JSON.stringify(jiraDraft) !== JSON.stringify(base.jira.values),
    linear: JSON.stringify(linearDraft) !== JSON.stringify(base.linear.values),
    github: false,
  };
  const dirty = changed.jira || changed.linear || Object.keys(edits).length > 0;

  function jiraField(key: Exclude<keyof typeof jiraDraft, "credential">) {
    return {
      initialValue: jiraDraft[key],
      disabled: saving,
      onChangeText: (text: string) => {
        setMessage("");
        setJira({ ...jiraDraft, [key]: text });
      },
    };
  }

  function credentialField(channel: keyof Sources, label: string) {
    const configured = Boolean(base[channel].values.credential);
    const remove = edits[channel] === null;
    function change(value: string | null) {
      setMessage("");
      const next = { ...edits };
      if (value === "") delete next[channel];
      else next[channel] = value;
      setEdits(next);
    }
    return (
      <>
        <SettingsInput
          key={channel + attempt + String(remove)}
          label={label}
          hint={remove ? "Will be removed on save" : configured ? "Saved on host. Leave blank to keep." : "Encrypted on the host"}
          placeholder={configured ? "Replace credential" : "Enter credential"}
          secureTextEntry
          disabled={saving || remove}
          onChangeText={(text) => change(text.trim())}
        />
        {configured ? (
          <SettingsAction
            label="Saved credential"
            actionLabel={remove ? "Undo removal" : "Remove"}
            disabled={saving}
            onPress={() => change(remove ? "" : null)}
          />
        ) : null}
      </>
    );
  }

  async function credential(channel: keyof Sources) {
    const secret = edits[channel];
    if (secret === undefined) return base[channel].values.credential;
    if (secret === null) return "";
    const account = channel === "jira" ? { domain: jiraDraft.domain, email: jiraDraft.email } : {};
    return (await seal({ channel, secret, ...account })).credential;
  }

  async function save() {
    if (!dirty || saving || needsToken) return;
    setSaving(true);
    try {
      for (const channel of ["jira", "github", "linear"] as const) {
        const draft = { jira: jiraDraft, github: base.github.values, linear: linearDraft }[channel];
        if (!changed[channel] && edits[channel] === undefined) continue;
        const values = { ...draft, credential: await credential(channel) };
        const result = await write[channel]({ values, revision: base[channel].revision });
        if (result.status !== "saved") throw new Error();
        const updated = { revision: result.revision, values };
        setBase((previous) => ({ ...previous, [channel]: updated }));
        if (channel === "jira") setJira(jiraConfigDoc.schema.parse(values));
        if (channel === "linear") setLinear(linearConfigDoc.schema.parse(values));
      }
      setMessage("Saved");
    } catch {
      setMessage("Some changes could not be saved. Reopen settings to check before retrying.");
    } finally {
      setAttempt((n) => n + 1);
      setEdits({});
      setSaving(false);
    }
  }

  return (
    <View style={{ gap: 8 }}>
      <SettingsSection title="Jira">
        <SettingsCard>
          <SettingsInput label="Site domain" hint="Atlassian site name, HTTPS URL or trusted host" placeholder="acme" {...jiraField("domain")} />
          <SettingsInput label="Email" placeholder="you@example.com" {...jiraField("email")} />
          {credentialField("jira", "API token")}
          <SettingsInput label="Assigned JQL" hint="Overrides the default assigned-to-me list" {...jiraField("jql")} />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="GitHub">
        <SettingsCard>{credentialField("github", "Personal access token")}</SettingsCard>
      </SettingsSection>
      <SettingsSection title="Linear">
        <SettingsCard>{credentialField("linear", "API key")}</SettingsCard>
      </SettingsSection>
      <SettingsSection title="Board">
        <SettingsCard>
          <SettingsInput label="Jira spawn provider" hint="Work lane for Jira cards" {...jiraField("spawnProviderJira")} />
          <SettingsInput
            label="Linear spawn provider"
            hint="Personal lane for Linear cards"
            initialValue={linearDraft.spawnProviderLinear}
            disabled={saving}
            onChangeText={(text) => {
              setMessage("");
              setLinear({ ...linearDraft, spawnProviderLinear: text });
            }}
          />
          <SettingsInput label="Fallback spawn provider" hint="Prompt and GitHub cards" {...jiraField("spawnProvider")} />
        </SettingsCard>
      </SettingsSection>
      <SettingsAction
        label="Save"
        hint={needsToken ? "Replace or remove the token when changing the Jira account." : message || undefined}
        actionLabel={saving ? "Saving…" : dirty || message !== "Saved" ? "Save" : "Saved"}
        disabled={!dirty || saving || needsToken}
        onPress={() => void save()}
      />
    </View>
  );
}
