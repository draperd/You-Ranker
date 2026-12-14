import Button from "@atlaskit/button/new";
import { Box, Inline } from "@atlaskit/primitives";

export type TodoFilter = "all" | "active" | "completed";

const FILTERS: { value: TodoFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "completed", label: "Completed" },
];

type TodoFiltersProps = {
  filter: TodoFilter;
  onChange: (filter: TodoFilter) => void;
};

export function TodoFilters({ filter, onChange }: TodoFiltersProps) {
  return (
    <Box role="group" aria-label="Filter to dos">
      <Inline space="space.050">
        {FILTERS.map(({ value, label }) => (
          <Button
            key={value}
            appearance="subtle"
            isSelected={filter === value}
            aria-pressed={filter === value}
            onClick={() => onChange(value)}
          >
            {label}
          </Button>
        ))}
      </Inline>
    </Box>
  );
}
