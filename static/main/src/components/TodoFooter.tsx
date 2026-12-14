import Button from "@atlaskit/button/new";
import { Inline, Text } from "@atlaskit/primitives";
import { TodoFilter, TodoFilters } from "./TodoFilters";

type TodoFooterProps = {
  activeCount: number;
  completedCount: number;
  filter: TodoFilter;
  onFilterChange: (filter: TodoFilter) => void;
  onClearCompleted: () => void;
};

export function TodoFooter({
  activeCount,
  completedCount,
  filter,
  onFilterChange,
  onClearCompleted,
}: TodoFooterProps) {
  return (
    <Inline space="space.200" alignBlock="center" spread="space-between">
      <Text>
        {activeCount} {activeCount === 1 ? "item" : "items"} left
      </Text>
      <TodoFilters filter={filter} onChange={onFilterChange} />
      <Button
        appearance="subtle"
        isDisabled={completedCount === 0}
        onClick={onClearCompleted}
      >
        Clear completed
      </Button>
    </Inline>
  );
}
