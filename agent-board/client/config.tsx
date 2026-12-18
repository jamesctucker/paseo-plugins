import { settingsRpc } from "@getpaseo/plugin";
import { useState } from "react";
import { Text, View } from "react-native";
import type { PluginSurfaceProps, SettingsState } from "@getpaseo/plugin/client";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsInput, SettingsSection } from "@getpaseo/plugin/client/ui";
import type { z } from "zod";
import { sealCredentialRpc } from "../shared/contracts";
import {
  githubConfigDoc,
  jiraConfigDoc,
  linearConfigDoc,
  type GitHubConfig,
  type JiraConfig,
  type LinearConfig,
} from "../shared/settings";
import { saveSettings } from "./settings-save";

type Ready<S extends z.ZodType> = Extract<SettingsState<S>, { status: "ready" }>;
type Sources = {
  jira: Ready<typeof jiraConfigDoc.schema>;
  github: Ready<typeof githubConfigDoc.schema>;
  linear: Ready<typeof linearConfigDoc.schema>;
};

export function ConfigScreen({ theme, host, onOpenIntegrations }: PluginSurfaceProps & { onOpenIntegrations(): void }) {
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
  return <ConfigForm key={host.id} jira={jira} github={github} linear={linear} onOpenIntegrations={onOpenIntegrations} />;
}

const writes = {
  jira: settingsRpc(jiraConfigDoc.id).write,
  github: settingsRpc(githubConfigDoc.id).write,
  linear: settingsRpc(linearConfigDoc.id).write,
};

function ConfigForm({ jira, github, linear, onOpenIntegrations }: Sources & { onOpenIntegrations(): void }) {
  const write = { jira: useRpc(writes.jira), github: useRpc(writes.github), linear: useRpc(writes.linear) };
  const seal = useRpc(sealCredentialRpc);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [attempts, setAttempts] = useState({ jira: 0, github: 0, linear: 0 });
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
          key={channel + attempts[channel] + String(remove)}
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

  async function save() {
    if (!dirty || saving || needsToken) return;
    setSaving(true);
    try {
      const result = await saveSettings<JiraConfig | GitHubConfig | LinearConfig>(
        {
          jira: {
            revision: base.jira.revision,
            values: jiraDraft,
            changed: changed.jira,
            edit: edits.jira,
            account: { domain: jiraDraft.domain, email: jiraDraft.email },
          },
          github: {
            revision: base.github.revision,
            values: base.github.values,
            changed: changed.github,
            edit: edits.github,
          },
          linear: {
            revision: base.linear.revision,
            values: linearDraft,
            changed: changed.linear,
            edit: edits.linear,
          },
        },
        { seal, write: (channel, input) => write[channel](input) },
      );
      for (const { channel, revision, values } of result.saved) {
        setBase((previous) => ({ ...previous, [channel]: { revision, values } }));
        if (channel === "jira") setJira(jiraConfigDoc.schema.parse(values));
        if (channel === "linear") setLinear(linearConfigDoc.schema.parse(values));
        setEdits((previous) => {
          const next = { ...previous };
          delete next[channel];
          return next;
        });
        setAttempts((previous) => ({ ...previous, [channel]: previous[channel] + 1 }));
      }
      setMessage(
        result.failed === null
          ? "Saved"
          : "Some changes could not be saved. Your edits are still here; retry to save them.",
      );
    } catch {
      setMessage("Some changes could not be saved. Your edits are still here; retry to save them.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={{ gap: 8 }}>
      <SettingsSection title="Integrations">
        <SettingsCard>
          <SettingsAction
            label="Board integrations"
            hint="Choose which trackers appear on Agent Board. Credentials and existing cards are preserved when you remove one."
            actionLabel="Manage"
            onPress={onOpenIntegrations}
          />
        </SettingsCard>
      </SettingsSection>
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
