import { KeyboardEvent, useEffect, useRef, useState } from "react";
import { IconButton } from "@atlaskit/button/new";
import { Checkbox } from "@atlaskit/checkbox";
import DeleteIcon from "@atlaskit/icon/core/delete";
import EditIcon from "@atlaskit/icon/core/edit";
import { Box, Inline, xcss } from "@atlaskit/primitives";
import Textfield from "@atlaskit/textfield";
import type { Todo } from "@backend/todos";

const growStyles = xcss({ flexGrow: 1 });

type TodoItemProps = {
  todo: Todo;
  onToggle: (todo: Todo) => void;
  /** Renames a todo; resolves to true on success, which ends editing. */
  onRename: (todo: Todo, title: string) => Promise<boolean>;
  onDelete: (todo: Todo) => void;
};

export function TodoItem({
  todo,
  onToggle,
  onRename,
  onDelete,
}: TodoItemProps) {
  const [draft, setDraft] = useState<string | undefined>();
  const isEditing = draft !== undefined;
  const inputRef = useRef<HTMLInputElement>(null);

  // Move focus into the field when editing starts.
  useEffect(() => {
    if (isEditing) inputRef.current?.focus();
  }, [isEditing]);

  const save = async () => {
    if (draft === undefined) return;
    const title = draft.trim();
    if (title === "" || title === todo.title) {
      setDraft(undefined);
      return;
    }
    if (await onRename(todo, title)) setDraft(undefined);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void save();
    } else if (event.key === "Escape") {
      event.preventDefault();
      setDraft(undefined);
    }
  };

  return (
    <Box as="li">
      <Inline space="space.100" alignBlock="center">
        {isEditing ? (
          <Box xcss={growStyles}>
            <Textfield
              aria-label={`Edit title of ${todo.title}`}
              value={draft}
              maxLength={500}
              ref={inputRef}
              onChange={(event) => setDraft(event.currentTarget.value)}
              onKeyDown={handleKeyDown}
            />
          </Box>
        ) : (
          <Box xcss={growStyles} onDoubleClick={() => setDraft(todo.title)}>
            <Checkbox
              label={todo.title}
              isChecked={todo.done}
              onChange={() => onToggle(todo)}
            />
          </Box>
        )}
        {!isEditing && (
          <IconButton
            appearance="subtle"
            icon={EditIcon}
            label={`Edit ${todo.title}`}
            onClick={() => setDraft(todo.title)}
          />
        )}
        <IconButton
          appearance="subtle"
          icon={DeleteIcon}
          label={`Delete ${todo.title}`}
          onClick={() => onDelete(todo)}
        />
      </Inline>
    </Box>
  );
}
