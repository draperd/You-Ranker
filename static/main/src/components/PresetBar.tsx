import { useCallback, useMemo, useState, type KeyboardEvent } from "react";
import Button from "@atlaskit/button/new";
import Select from "@atlaskit/select";
import { Box, Inline, Stack, Text } from "@atlaskit/primitives";
import Spinner from "@atlaskit/spinner";
import SectionMessage, {
  SectionMessageAction,
} from "@atlaskit/section-message";
import TextArea from "@atlaskit/textarea";
import { type Preset, type PresetStore, uniqueName } from "../storage";
import { deliverExport } from "./exportPresets";
import {
  DeleteConfirmDialog,
  ImportDialog,
  ManualExportDialog,
  NameDialog,
  type NameDialogMode,
} from "./PresetDialogs";

export type PresetBarProps = {
  /** The preset store. */
  store: PresetStore;
  /** Presets to show initially; the component keeps its own copy. */
  initialPresets: Preset[];
  /** Initially selected preset id, or null. */
  initialSelectedId: string | null;
  /**
   * Transient, context-driven presets (the backlog/sprint actions' defaults,
   * see ranker/contextPresets.ts): shown ahead of the saved ones and
   * selectable, but never written to the store. Save/Rename/Delete stay
   * disabled while one is selected; "Save as" persists it explicitly.
   */
  contextPresets?: Preset[];
  /** A user-visible notice set when a context preset had to fall back. */
  contextNotice?: string | null;
  /** Whether a run is in progress. */
  running: boolean;
  /** Called when the user wants to run the current JQL. */
  onRun: (jql: string) => void;
};

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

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

type SelectOption = { label: string; value: string };

export function PresetBar({
  store,
  initialPresets,
  initialSelectedId,
  contextPresets = [],
  contextNotice = null,
  running,
  onRun,
}: PresetBarProps) {
  const [presets, setPresets] = useState<Preset[]>(initialPresets);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialSelectedId
  );
  // The transient presets' ids, so selecting one never touches the store.
  const contextIds = useMemo(
    () => new Set(contextPresets.map((p) => p.id)),
    [contextPresets]
  );
  const allPresets = useMemo(
    () => [...contextPresets, ...presets],
    [contextPresets, presets]
  );
  const selected = useMemo(
    () => allPresets.find((p) => p.id === selectedId) ?? null,
    [allPresets, selectedId]
  );
  // A context preset has no stored counterpart: saving it by id would throw.
  const selectedIsContext = selected !== null && contextIds.has(selected.id);
  const [jql, setJql] = useState(selected?.jql ?? "");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastExportJson, setLastExportJson] = useState<string | null>(null);

  const [nameDialogOpen, setNameDialogOpen] = useState(false);
  const [nameDialogMode, setNameDialogMode] =
    useState<NameDialogMode>("save-as");
  const [nameDialogDefault, setNameDialogDefault] = useState("");
  const [nameDialogError, setNameDialogError] = useState<string | null>(null);

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [importDialogErrors, setImportDialogErrors] = useState<string[] | null>(
    null
  );

  const [manualExportOpen, setManualExportOpen] = useState(false);
  const [manualExportJson, setManualExportJson] = useState("");

  const options: SelectOption[] = useMemo(
    () => allPresets.map((p) => ({ label: p.name, value: p.id })),
    [allPresets]
  );

  const dirty = selected !== null && jql !== selected.jql;

  const clearFeedback = () => {
    setError(null);
    setNotice(null);
  };

  const handleSelect = useCallback(
    async (option: SelectOption | null) => {
      clearFeedback();
      if (!option) return;
      const preset = allPresets.find((p) => p.id === option.value) ?? null;
      if (!preset) return;
      setSelectedId(preset.id);
      setJql(preset.jql);
      // A context preset isn't stored, so it can't be the last used one.
      if (contextIds.has(preset.id)) return;
      try {
        await store.setLastUsedId(preset.id);
      } catch (e) {
        setError(messageOf(e));
      }
    },
    [allPresets, contextIds, store]
  );

  const refreshPresets = async (): Promise<Preset[]> => {
    const list = await store.list();
    setPresets(list);
    return list;
  };

  const selectFirst = (list: Preset[]) => {
    const first = list[0] ?? null;
    setSelectedId(first?.id ?? null);
    if (first) {
      setJql(first.jql);
    }
    return first;
  };

  const handleSave = async () => {
    if (!selected || selectedIsContext) return;
    clearFeedback();
    try {
      const saved = await store.save({
        id: selected.id,
        name: selected.name,
        jql,
      });
      setPresets((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
      setNotice("Preset saved.");
    } catch (e) {
      setError(messageOf(e));
    }
  };

  const openNameDialog = (mode: NameDialogMode, defaultName: string) => {
    setNameDialogMode(mode);
    setNameDialogDefault(defaultName);
    setNameDialogError(null);
    setNameDialogOpen(true);
  };

  const handleSaveAs = () => {
    clearFeedback();
    const taken = new Set(presets.map((p) => p.name.toLowerCase()));
    const defaultName = uniqueName(selected?.name ?? "New preset", taken);
    openNameDialog("save-as", defaultName);
  };

  const handleRename = () => {
    if (!selected) return;
    clearFeedback();
    openNameDialog("rename", selected.name);
  };

  const submitName = async (name: string) => {
    if (nameDialogMode === "save-as") {
      try {
        await store.save({ name, jql });
        const list = await refreshPresets();
        const created = list.find((p) => p.name === name) ?? list[0] ?? null;
        if (created) {
          setSelectedId(created.id);
          setJql(created.jql);
          await store.setLastUsedId(created.id);
        }
        setNameDialogOpen(false);
        setNotice(`Saved preset "${name}".`);
      } catch (e) {
        setNameDialogError(messageOf(e));
      }
    } else {
      if (!selected) return;
      try {
        const renamed = await store.rename(selected.id, name);
        setPresets((prev) =>
          prev.map((p) => (p.id === renamed.id ? renamed : p))
        );
        setNameDialogOpen(false);
        setNotice(`Renamed preset to "${name}".`);
      } catch (e) {
        setNameDialogError(messageOf(e));
      }
    }
  };

  const handleDelete = () => {
    if (!selected) return;
    clearFeedback();
    setDeleteDialogOpen(true);
  };

  const confirmDelete = async () => {
    if (!selected) return;
    try {
      await store.delete(selected.id);
      const list = await refreshPresets();
      const first = selectFirst(list);
      if (first) {
        try {
          await store.setLastUsedId(first.id);
        } catch (e) {
          setError(messageOf(e));
        }
      }
      setDeleteDialogOpen(false);
      setNotice(`Deleted preset "${selected.name}".`);
    } catch (e) {
      setDeleteDialogOpen(false);
      setError(messageOf(e));
    }
  };

  const handleExport = async () => {
    clearFeedback();
    try {
      const json = await store.exportPresets();
      setLastExportJson(json);
      const result = await deliverExport(json);
      if (result === "downloaded") {
        setNotice(
          'Downloaded you-ranker-presets.json. If the download did not start, click "Show JSON".'
        );
      } else if (result === "copied") {
        setNotice("Copied your presets to the clipboard.");
      } else {
        setManualExportJson(json);
        setManualExportOpen(true);
      }
    } catch (e) {
      setError(messageOf(e));
    }
  };

  const handleImport = () => {
    clearFeedback();
    setImportDialogErrors(null);
    setImportDialogOpen(true);
  };

  const submitImport = async (json: string, mode: "merge" | "replace") => {
    try {
      const result = await store.importPresets(json, { mode });
      if (!result.ok) {
        setImportDialogErrors(
          result.errors.map((err) => `${err.message} (${err.path})`)
        );
        return;
      }
      const list = await refreshPresets();
      const stillExists = list.some((p) => p.id === selectedId);
      if (!stillExists) {
        const first = selectFirst(list);
        if (first) {
          try {
            await store.setLastUsedId(first.id);
          } catch (e) {
            setError(messageOf(e));
          }
        }
      } else if (mode === "replace") {
        const first = list[0] ?? null;
        if (first) {
          try {
            await store.setLastUsedId(first.id);
          } catch (e) {
            setError(messageOf(e));
          }
        }
      }
      setImportDialogOpen(false);
      const count = result.added;
      const renameLines = result.renamed.map(
        (r) => `Renamed "${r.from}" to "${r.to}"`
      );
      setNotice(
        [
          `Imported ${count} preset${count === 1 ? "" : "s"}`,
          ...renameLines,
        ].join("\n")
      );
    } catch (e) {
      setImportDialogErrors([messageOf(e)]);
    }
  };

  const showManualExport = () => {
    if (lastExportJson) {
      setManualExportJson(lastExportJson);
      setManualExportOpen(true);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (jql.trim()) onRun(jql);
    }
  };

  const selectedOption = options.find((o) => o.value === selectedId) ?? null;

  return (
    <Stack space="space.150" testId="preset-bar">
      <Stack space="space.050">
        <FieldLabel htmlFor="preset-select">Preset</FieldLabel>
        <Select<SelectOption>
          inputId="preset-select"
          testId="preset"
          isClearable={false}
          placeholder="No presets yet"
          options={options}
          value={selectedOption}
          onChange={handleSelect}
        />
        {contextNotice === null ? null : (
          <Box role="status" testId="context-preset-notice">
            <SectionMessage appearance="warning">
              {contextNotice}
            </SectionMessage>
          </Box>
        )}
      </Stack>

      <Stack space="space.050">
        <FieldLabel htmlFor="preset-jql">JQL</FieldLabel>
        <TextArea
          id="preset-jql"
          testId="preset-jql"
          value={jql}
          onChange={(e) => {
            clearFeedback();
            setJql(e.currentTarget.value);
          }}
          onKeyDown={handleKeyDown}
          isMonospaced
          minimumRows={3}
          resize="vertical"
        />
        {dirty ? (
          <Text testId="preset-dirty" color="color.text.subtle">
            Unsaved changes
          </Text>
        ) : null}
      </Stack>

      <Inline shouldWrap space="space.100" alignBlock="center">
        <Button
          appearance="primary"
          isDisabled={running || jql.trim() === ""}
          aria-busy={running}
          onClick={() => {
            clearFeedback();
            onRun(jql);
          }}
        >
          Run
        </Button>
        {running ? (
          <Spinner size="small" testId="preset-run-spinner" label="Running" />
        ) : null}
        <Button
          isDisabled={!dirty || selectedIsContext}
          onClick={() => {
            void handleSave();
          }}
        >
          Save
        </Button>
        <Button
          onClick={() => {
            void handleSaveAs();
          }}
        >
          Save as
        </Button>
        <Button
          isDisabled={selected === null || selectedIsContext}
          onClick={handleRename}
        >
          Rename
        </Button>
        <Button
          isDisabled={selected === null || selectedIsContext}
          onClick={handleDelete}
        >
          Delete
        </Button>
        <Button
          onClick={() => {
            void handleExport();
          }}
        >
          Export
        </Button>
        <Button onClick={handleImport}>Import</Button>
      </Inline>

      {error ? (
        <Box role="alert" testId="preset-error">
          <SectionMessage
            appearance="error"
            title="Couldn't update your presets"
          >
            <p>{error}</p>
          </SectionMessage>
        </Box>
      ) : null}

      {notice ? (
        <Box role="status" testId="preset-notice">
          <SectionMessage
            appearance="success"
            title={notice.split("\n")[0] ?? "Done"}
            actions={
              lastExportJson ? (
                <SectionMessageAction onClick={showManualExport}>
                  Show JSON
                </SectionMessageAction>
              ) : undefined
            }
          >
            {notice
              .split("\n")
              .slice(1)
              .map((line, i) => (
                <p key={i}>{line}</p>
              ))}
          </SectionMessage>
        </Box>
      ) : null}

      <NameDialog
        open={nameDialogOpen}
        mode={nameDialogMode}
        defaultName={nameDialogDefault}
        onClose={() => setNameDialogOpen(false)}
        onSubmit={submitName}
        error={nameDialogError}
      />

      <DeleteConfirmDialog
        open={deleteDialogOpen}
        presetName={selected?.name ?? ""}
        onClose={() => setDeleteDialogOpen(false)}
        onConfirm={() => {
          void confirmDelete();
        }}
      />

      <ImportDialog
        open={importDialogOpen}
        onClose={() => setImportDialogOpen(false)}
        onImport={submitImport}
        errors={importDialogErrors}
      />

      <ManualExportDialog
        open={manualExportOpen}
        json={manualExportJson}
        onClose={() => setManualExportOpen(false)}
      />
    </Stack>
  );
}
