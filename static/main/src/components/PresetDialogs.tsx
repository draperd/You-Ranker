import { useEffect, useState } from "react";
import Button from "@atlaskit/button/new";
import Modal, {
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
} from "@atlaskit/modal-dialog";
import { Box, Inline, Stack, Text } from "@atlaskit/primitives";
import { RadioGroup } from "@atlaskit/radio";
import TextArea from "@atlaskit/textarea";
import Textfield from "@atlaskit/textfield";

export type NameDialogMode = "save-as" | "rename";

export type NameDialogProps = {
  open: boolean;
  mode: NameDialogMode;
  defaultName: string;
  onClose: () => void;
  onSubmit: (name: string) => void | Promise<void>;
  error: string | null;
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

export function NameDialog({
  open,
  mode,
  defaultName,
  onClose,
  onSubmit,
  error,
}: NameDialogProps) {
  const [name, setName] = useState(defaultName);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) setName(defaultName);
  }, [open, defaultName]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onSubmit(name.trim());
    } finally {
      setBusy(false);
    }
  };

  const title = mode === "save-as" ? "Save as" : "Rename preset";
  const submitLabel = mode === "save-as" ? "Save" : "Rename";

  return (
    <Modal onClose={onClose} testId="name-dialog">
      <form onSubmit={handleSubmit}>
        <ModalHeader>
          <ModalTitle>{title}</ModalTitle>
        </ModalHeader>
        <ModalBody>
          <Stack space="space.150">
            <Stack space="space.050">
              <FieldLabel htmlFor="preset-name">Name</FieldLabel>
              <Textfield
                id="preset-name"
                testId="preset-name"
                value={name}
                onChange={(e) => setName(e.currentTarget.value)}
              />
            </Stack>
            {error ? (
              <Box role="alert" testId="name-dialog-error">
                <Text color="color.text.danger">{error}</Text>
              </Box>
            ) : null}
          </Stack>
        </ModalBody>
        <ModalFooter>
          <Inline space="space.100">
            <Button appearance="subtle" onClick={onClose}>
              Cancel
            </Button>
            <Button appearance="primary" type="submit" isDisabled={busy}>
              {submitLabel}
            </Button>
          </Inline>
        </ModalFooter>
      </form>
    </Modal>
  );
}

export type DeleteConfirmDialogProps = {
  open: boolean;
  presetName: string;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
};

export function DeleteConfirmDialog({
  open,
  presetName,
  onClose,
  onConfirm,
}: DeleteConfirmDialogProps) {
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const handleConfirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onClose} testId="delete-dialog">
      <ModalHeader>
        <ModalTitle>Delete preset?</ModalTitle>
      </ModalHeader>
      <ModalBody>
        <Text>Are you sure you want to delete &ldquo;{presetName}&rdquo;?</Text>
      </ModalBody>
      <ModalFooter>
        <Inline space="space.100">
          <Button appearance="subtle" onClick={onClose} isDisabled={busy}>
            Cancel
          </Button>
          <Button
            appearance="primary"
            onClick={handleConfirm}
            isDisabled={busy}
          >
            Delete
          </Button>
        </Inline>
      </ModalFooter>
    </Modal>
  );
}

export type ImportDialogProps = {
  open: boolean;
  onClose: () => void;
  onImport: (json: string, mode: "merge" | "replace") => void | Promise<void>;
  errors: string[] | null;
};

export function ImportDialog({
  open,
  onClose,
  onImport,
  errors,
}: ImportDialogProps) {
  const [json, setJson] = useState("");
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onImport(json, mode);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onClose} testId="import-dialog">
      <form onSubmit={handleSubmit}>
        <ModalHeader>
          <ModalTitle>Import presets</ModalTitle>
        </ModalHeader>
        <ModalBody>
          <Stack space="space.150">
            <Stack space="space.050">
              <FieldLabel htmlFor="import-json">Exported JSON</FieldLabel>
              <TextArea
                id="import-json"
                testId="import-json"
                value={json}
                onChange={(e) => setJson(e.currentTarget.value)}
                minimumRows={5}
                resize="vertical"
              />
            </Stack>
            <RadioGroup
              options={[
                {
                  name: "import-mode",
                  label: "Merge with my presets",
                  value: "merge",
                },
                {
                  name: "import-mode",
                  label: "Replace my presets",
                  value: "replace",
                },
              ]}
              value={mode}
              onChange={(e) =>
                setMode(e.currentTarget.value as "merge" | "replace")
              }
            />
            {errors && errors.length > 0 ? (
              <Box role="alert" testId="import-dialog-error">
                <Stack space="space.050">
                  {errors.map((err, i) => (
                    <Text key={i} color="color.text.danger">
                      {err}
                    </Text>
                  ))}
                </Stack>
              </Box>
            ) : null}
          </Stack>
        </ModalBody>
        <ModalFooter>
          <Inline space="space.100">
            <Button appearance="subtle" onClick={onClose} isDisabled={busy}>
              Cancel
            </Button>
            <Button
              appearance="primary"
              type="submit"
              isDisabled={busy || json.trim() === ""}
            >
              Import
            </Button>
          </Inline>
        </ModalFooter>
      </form>
    </Modal>
  );
}

export type ManualExportDialogProps = {
  open: boolean;
  json: string;
  onClose: () => void;
};

export function ManualExportDialog({
  open,
  json,
  onClose,
}: ManualExportDialogProps) {
  if (!open) return null;

  return (
    <Modal onClose={onClose} testId="export-dialog">
      <ModalHeader>
        <ModalTitle>Your presets (JSON)</ModalTitle>
      </ModalHeader>
      <ModalBody>
        <Stack space="space.050">
          <FieldLabel htmlFor="export-json">Your presets (JSON)</FieldLabel>
          <TextArea
            id="export-json"
            testId="export-json"
            value={json}
            isReadOnly
            minimumRows={8}
            resize="vertical"
          />
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="primary" onClick={onClose}>
          Close
        </Button>
      </ModalFooter>
    </Modal>
  );
}
