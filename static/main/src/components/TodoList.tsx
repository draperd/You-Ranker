import { Stack } from "@atlaskit/primitives";
import type { Todo } from "@backend/todos";
import { TodoItem } from "./TodoItem";

type TodoListProps = {
  todos: Todo[];
  /** Shown instead of the list when `todos` is empty. */
  emptyMessage: string;
  onToggle: (todo: Todo) => void;
  onRename: (todo: Todo, title: string) => Promise<boolean>;
  onDelete: (todo: Todo) => void;
};

export function TodoList({
  todos,
  emptyMessage,
  onToggle,
  onRename,
  onDelete,
}: TodoListProps) {
  if (todos.length === 0) return <p>{emptyMessage}</p>;
  return (
    <Stack as="ul" space="space.050" aria-label="To dos">
      {todos.map((todo) => (
        <TodoItem
          key={todo.id}
          todo={todo}
          onToggle={onToggle}
          onRename={onRename}
          onDelete={onDelete}
        />
      ))}
    </Stack>
  );
}
