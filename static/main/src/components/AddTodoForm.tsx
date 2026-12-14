import { FormEvent, useState } from "react";
import Button from "@atlaskit/button/new";
import { Box, Inline, xcss } from "@atlaskit/primitives";
import Textfield from "@atlaskit/textfield";

const growStyles = xcss({ flexGrow: 1 });

type AddTodoFormProps = {
  /** Adds a todo; resolves to true on success, which clears the field. */
  onAdd: (title: string) => Promise<boolean>;
};

export function AddTodoForm({ onAdd }: AddTodoFormProps) {
  const [title, setTitle] = useState("");
  const [isAdding, setIsAdding] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (title.trim() === "" || isAdding) return;
    setIsAdding(true);
    const added = await onAdd(title);
    setIsAdding(false);
    if (added) setTitle("");
  };

  return (
    <form onSubmit={handleSubmit}>
      <Inline space="space.100" alignBlock="center">
        <Box xcss={growStyles}>
          <Textfield
            aria-label="New to do"
            placeholder="What needs doing?"
            value={title}
            maxLength={500}
            onChange={(event) => setTitle(event.currentTarget.value)}
          />
        </Box>
        <Button type="submit" appearance="primary" isDisabled={isAdding}>
          Add
        </Button>
      </Inline>
    </form>
  );
}
