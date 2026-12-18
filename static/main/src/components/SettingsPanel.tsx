import { useEffect, useId, useState, type KeyboardEvent } from "react";
import Button from "@atlaskit/button/new";
import { Box, Inline, Stack, Text } from "@atlaskit/primitives";
import SectionMessage, {
  SectionMessageAction,
} from "@atlaskit/section-message";
import Select from "@atlaskit/select";
import Spinner from "@atlaskit/spinner";
import Textfield from "@atlaskit/textfield";
import type { IssueLinkType } from "../jira";
import {
  MAX_ISSUES_CAP,
  type InversionPolicy,
  type RankerSettings,
  type SettingsStore,
  type TodoStrategy,
} from "../storage";

type Option<V extends string = string> = { label: string; value: V };

/** The To Do orders, in the order the menu offers them. */
export const TODO_ORDER_OPTIONS: Option<TodoStrategy>[] = [
  { label: "Keep current rank", value: "currentRank" },
  { label: "Priority", value: "priority" },
  { label: "Dates", value: "dates" },
  { label: "Created", value: "created" },
];

/** What to do with a blocker that ranks below the work it blocks. */
export const INVERSION_OPTIONS: Option<InversionPolicy>[] = [
  { label: "Warn", value: "warn" },
  { label: "Pull blockers up", value: "pullBlockerUp" },
];

export const MAX_ISSUES_ERROR = `Enter a whole number from 1 to ${MAX_ISSUES_CAP}`;

export type SettingsPanelProps = {
  /** Where the settings are saved (the user document). */
  store: SettingsStore;
  /** The current settings; every save reports the saved ones via onChange. */
  settings: RankerSettings;
  onChange: (settings: RankerSettings) => void;
  /** Jira's issue link types; called the first time the panel opens. */
  loadLinkTypes: () => Promise<IssueLinkType[]>;
  /** Forgets the cached Jira metadata (status categories etc.). */
  onClearCaches: () => void;
  /** Disables the panel (e.g. while an apply is in flight). */
  disabled?: boolean;
};

type LinkTypesState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; names: string[] }
  | { status: "failed"; detail: string };

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** A valid max issues value from the field's text, or null. */
export function parseMaxIssues(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed);
  return Number.isInteger(n) && n >= 1 && n <= MAX_ISSUES_CAP ? n : null;
}

/** A date field id from the field's text: blank means none. */
const dateFieldOf = (text: string) => {
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed;
};

const onEnter = (commit: () => void) => (event: KeyboardEvent) => {
  if (event.key === "Enter") commit();
};

function FieldLabel({
  htmlFor,
  children,
}: {
  htmlFor: string;
  children: string;
}) {
  return (
    <label htmlFor={htmlFor}>
      <Text weight="semibold">{children}</Text>
    </label>
  );
}

function Helper({ id, children }: { id: string; children: string }) {
  return (
    <Text as="p" size="small" color="color.text.subtle" id={id}>
      {children}
    </Text>
  );
}

// The ranker's settings, collapsed under a "Settings" button. Selects save
// as soon as they change; text fields save on blur or Enter. Link types are
// read from Jira only once the panel is first opened.
export function SettingsPanel({
  store,
  settings,
  onChange,
  loadLinkTypes,
  onClearCaches,
  disabled = false,
}: SettingsPanelProps) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [linkTypes, setLinkTypes] = useState<LinkTypesState>({
    status: "idle",
  });
  const [saveError, setSaveError] = useState<string | null>(null);
  const [cachesCleared, setCachesCleared] = useState(false);

  const [startDraft, setStartDraft] = useState(
    settings.todoStartDateField ?? ""
  );
  const [endDraft, setEndDraft] = useState(settings.todoEndDateField ?? "");
  const [maxDraft, setMaxDraft] = useState(String(settings.maxIssues));
  const [maxError, setMaxError] = useState(false);

  // Keep the drafts in step with settings changed elsewhere (e.g. a reset).
  useEffect(() => {
    setStartDraft(settings.todoStartDateField ?? "");
  }, [settings.todoStartDateField]);
  useEffect(() => {
    setEndDraft(settings.todoEndDateField ?? "");
  }, [settings.todoEndDateField]);
  useEffect(() => {
    setMaxDraft(String(settings.maxIssues));
    setMaxError(false);
  }, [settings.maxIssues]);

  const fetchLinkTypes = () => {
    setLinkTypes({ status: "loading" });
    loadLinkTypes().then(
      (types) =>
        setLinkTypes({ status: "ready", names: types.map((t) => t.name) }),
      (error: unknown) =>
        setLinkTypes({ status: "failed", detail: messageOf(error) })
    );
  };

  const toggle = () => {
    if (!expanded && linkTypes.status === "idle") fetchLinkTypes();
    setExpanded(!expanded);
  };

  const save = (partial: Partial<RankerSettings>) => {
    store.save(partial).then(
      (saved) => {
        setSaveError(null);
        onChange(saved);
      },
      (error: unknown) => setSaveError(messageOf(error))
    );
  };

  const reset = () => {
    store.reset().then(
      (defaults) => {
        setSaveError(null);
        setStartDraft(defaults.todoStartDateField ?? "");
        setEndDraft(defaults.todoEndDateField ?? "");
        setMaxDraft(String(defaults.maxIssues));
        setMaxError(false);
        onChange(defaults);
      },
      (error: unknown) => setSaveError(messageOf(error))
    );
  };

  const commitStart = () => {
    const next = dateFieldOf(startDraft);
    if (next === settings.todoStartDateField) {
      setStartDraft(next ?? "");
    } else {
      save({ todoStartDateField: next });
    }
  };

  const commitEnd = () => {
    const next = dateFieldOf(endDraft);
    if (next === settings.todoEndDateField) {
      setEndDraft(next ?? "");
    } else {
      save({ todoEndDateField: next });
    }
  };

  const commitMax = () => {
    const next = parseMaxIssues(maxDraft);
    if (next === null) {
      setMaxError(true);
      return;
    }
    setMaxError(false);
    if (next === settings.maxIssues) {
      setMaxDraft(String(next));
    } else {
      save({ maxIssues: next });
    }
  };

  // Jira's names plus the selected ones, so a stale name can be removed.
  const jiraNames = linkTypes.status === "ready" ? linkTypes.names : [];
  const linkTypeOptions: Option[] = [
    ...jiraNames,
    ...settings.linkTypeNames.filter(
      (name) =>
        !jiraNames.some((jira) => jira.toLowerCase() === name.toLowerCase())
    ),
  ].map((name) => ({ label: name, value: name }));
  const selectedLinkTypes = settings.linkTypeNames.map((name) => ({
    label: name,
    value: name,
  }));

  const ids = {
    linkTypes: "settings-link-types",
    todoOrder: "settings-todo-order",
    start: "settings-start-date-field",
    end: "settings-end-date-field",
    dateHelp: `${id}-date-help`,
    inversions: "settings-inversions",
    inversionsHelp: `${id}-inversions-help`,
    max: "settings-max-issues",
    maxHelp: `${id}-max-help`,
  };

  return (
    <Box testId="settings-panel">
      <Stack space="space.150">
        <Inline>
          <Button
            appearance="subtle"
            aria-expanded={expanded}
            aria-controls={expanded ? `${id}-fields` : undefined}
            isDisabled={disabled}
            onClick={toggle}
          >
            Settings
          </Button>
        </Inline>
        {expanded ? (
          <Box id={`${id}-fields`}>
            <Stack space="space.200">
              {saveError === null ? null : (
                <Box role="alert" testId="settings-error">
                  <SectionMessage
                    appearance="error"
                    title="Couldn't save your settings"
                  >
                    <p>{saveError}</p>
                  </SectionMessage>
                </Box>
              )}

              <Stack space="space.050">
                <FieldLabel htmlFor={ids.linkTypes}>Link types</FieldLabel>
                <Select<Option, true>
                  inputId={ids.linkTypes}
                  testId="settings-link-types"
                  isMulti
                  isClearable={false}
                  isLoading={linkTypes.status === "loading"}
                  options={linkTypeOptions}
                  value={selectedLinkTypes}
                  onChange={(selected) =>
                    save({ linkTypeNames: selected.map((o) => o.value) })
                  }
                />
                {linkTypes.status === "loading" ? (
                  <Inline space="space.100" alignBlock="center">
                    <Spinner size="small" />
                    <Text color="color.text.subtle">Loading link types…</Text>
                  </Inline>
                ) : null}
                {linkTypes.status === "failed" ? (
                  <Box role="alert" testId="settings-link-types-error">
                    <SectionMessage
                      appearance="warning"
                      title="Couldn't load the link types"
                      actions={
                        <SectionMessageAction onClick={fetchLinkTypes}>
                          Retry
                        </SectionMessageAction>
                      }
                    >
                      <p>{linkTypes.detail}</p>
                    </SectionMessage>
                  </Box>
                ) : null}
                {settings.linkTypeNames.length === 0 ? (
                  <Text as="p" size="small" color="color.text.subtle">
                    No link types selected: dependencies are ignored.
                  </Text>
                ) : null}
              </Stack>

              <Stack space="space.050">
                <FieldLabel htmlFor={ids.todoOrder}>To Do order</FieldLabel>
                <Select<Option<TodoStrategy>>
                  inputId={ids.todoOrder}
                  testId="settings-todo-order"
                  options={TODO_ORDER_OPTIONS}
                  value={TODO_ORDER_OPTIONS.find(
                    (o) => o.value === settings.todoStrategy
                  )}
                  onChange={(option) => {
                    if (option) save({ todoStrategy: option.value });
                  }}
                />
              </Stack>

              {settings.todoStrategy === "dates" ? (
                <Stack space="space.100">
                  <Stack space="space.050">
                    <FieldLabel htmlFor={ids.start}>
                      Start date field
                    </FieldLabel>
                    <Textfield
                      id={ids.start}
                      testId="settings-start-date-field"
                      aria-describedby={ids.dateHelp}
                      placeholder="customfield_10015"
                      value={startDraft}
                      onChange={(e) => setStartDraft(e.currentTarget.value)}
                      onBlur={commitStart}
                      onKeyDown={onEnter(commitStart)}
                    />
                  </Stack>
                  <Stack space="space.050">
                    <FieldLabel htmlFor={ids.end}>End date field</FieldLabel>
                    <Textfield
                      id={ids.end}
                      testId="settings-end-date-field"
                      aria-describedby={ids.dateHelp}
                      placeholder="duedate"
                      value={endDraft}
                      onChange={(e) => setEndDraft(e.currentTarget.value)}
                      onBlur={commitEnd}
                      onKeyDown={onEnter(commitEnd)}
                    />
                  </Stack>
                  <Helper id={ids.dateHelp}>
                    Jira field ids, e.g. customfield_10015 or duedate. Leave one
                    blank to order by the other date only.
                  </Helper>
                </Stack>
              ) : null}

              <Stack space="space.050">
                <FieldLabel htmlFor={ids.inversions}>Inversions</FieldLabel>
                <Select<Option<InversionPolicy>>
                  inputId={ids.inversions}
                  testId="settings-inversions"
                  aria-describedby={ids.inversionsHelp}
                  options={INVERSION_OPTIONS}
                  value={INVERSION_OPTIONS.find(
                    (o) => o.value === settings.inversionPolicy
                  )}
                  onChange={(option) => {
                    if (option) save({ inversionPolicy: option.value });
                  }}
                />
                <Helper id={ids.inversionsHelp}>
                  When a blocker ranks below the work it blocks
                </Helper>
              </Stack>

              <Stack space="space.050">
                <FieldLabel htmlFor={ids.max}>Max issues</FieldLabel>
                <Textfield
                  id={ids.max}
                  testId="settings-max-issues"
                  type="number"
                  min={1}
                  max={MAX_ISSUES_CAP}
                  aria-describedby={ids.maxHelp}
                  isInvalid={maxError}
                  value={maxDraft}
                  onChange={(e) => setMaxDraft(e.currentTarget.value)}
                  onBlur={commitMax}
                  onKeyDown={onEnter(commitMax)}
                />
                <Box id={ids.maxHelp}>
                  {maxError ? (
                    <Text
                      as="p"
                      size="small"
                      color="color.text.danger"
                      testId="settings-max-issues-error"
                    >
                      {MAX_ISSUES_ERROR}
                    </Text>
                  ) : (
                    <Text as="p" size="small" color="color.text.subtle">
                      The most issues one run may rank.
                    </Text>
                  )}
                </Box>
              </Stack>

              <Inline space="space.100" alignBlock="center">
                <Button onClick={reset}>Reset to defaults</Button>
                <Button
                  onClick={() => {
                    onClearCaches();
                    setCachesCleared(true);
                  }}
                >
                  Clear caches
                </Button>
                {cachesCleared ? (
                  <Text color="color.text.subtle" testId="caches-cleared">
                    Caches cleared
                  </Text>
                ) : null}
              </Inline>
            </Stack>
          </Box>
        ) : null}
      </Stack>
    </Box>
  );
}
