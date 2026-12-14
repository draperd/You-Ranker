import { useCallback, useEffect, useState } from "react";
import Heading from "@atlaskit/heading";
import { Box, Inline, Stack } from "@atlaskit/primitives";
import SectionMessage, {
  SectionMessageAction,
} from "@atlaskit/section-message";
import type { Todo } from "@backend/todos";
import { AddTodoForm } from "./components/AddTodoForm";
import { Greeting } from "./components/Greeting";
import { LoadError } from "./components/LoadError";
import { LoadIndicator } from "./components/LoadIndicator";
import { TodoFooter } from "./components/TodoFooter";
import type { TodoFilter } from "./components/TodoFilters";
import { TodoList } from "./components/TodoList";
import { useForgeClient, type InvokePayload } from "./forge";

type LoadState =
  | { status: "loading" }
  | { status: "failed"; detail: string }
  | { status: "loaded" };

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/**
 * The todo list a resolver answered with. invoke() only wraps the body as
 * `{ body, metadata }` when metadata is requested, which this app never does,
 * but unwrap it anyway rather than cast.
 */
function asTodos(response: Todo[] | { body: Todo[] }): Todo[] {
  const todos = Array.isArray(response) ? response : response?.body;
  if (!Array.isArray(todos)) {
    throw new Error("Unexpected response from the to do resolver");
  }
  return todos;
}

const EMPTY_MESSAGES: Record<TodoFilter, string> = {
  all: "Nothing to do",
  active: "Nothing left to do",
  completed: "Nothing completed yet",
};

function App() {
  const { invoke } = useForgeClient();
  const [todos, setTodos] = useState<Todo[]>([]);
  const [loadState, setLoadState] = useState<LoadState>({ status: "loading" });
  const [saveError, setSaveError] = useState<string | undefined>();
  const [filter, setFilter] = useState<TodoFilter>("all");

  const load = useCallback(async () => {
    setLoadState({ status: "loading" });
    try {
      setTodos(asTodos(await invoke<Todo[]>("getTodos")));
      setLoadState({ status: "loaded" });
    } catch (error) {
      setLoadState({ status: "failed", detail: errorMessage(error) });
    }
  }, [invoke]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Runs a mutation resolver; resolves to true if it succeeded. */
  const mutate = async (
    functionKey: string,
    payload?: InvokePayload
  ): Promise<boolean> => {
    setSaveError(undefined);
    try {
      setTodos(asTodos(await invoke<Todo[]>(functionKey, payload)));
      return true;
    } catch (error) {
      setSaveError(errorMessage(error));
      return false;
    }
  };

  const activeCount = todos.filter((todo) => !todo.done).length;
  const completedCount = todos.length - activeCount;
  const visible = todos.filter((todo) =>
    filter === "all" ? true : filter === "active" ? !todo.done : todo.done
  );

  return (
    <Box padding="space.250">
      <Stack space="space.250">
        <Inline spread="space-between" alignBlock="center">
          <Heading size="large">To Do</Heading>
          <Greeting />
        </Inline>
        {loadState.status === "loading" && (
          <LoadIndicator label="Loading your to dos..." />
        )}
        {loadState.status === "failed" && (
          <LoadError
            message="Couldn't load your to dos"
            detail={loadState.detail}
            onRetry={() => void load()}
          />
        )}
        {loadState.status === "loaded" && (
          <>
            <AddTodoForm onAdd={(title) => mutate("addTodo", { title })} />
            {saveError !== undefined && (
              <Box role="alert">
                <SectionMessage
                  appearance="warning"
                  title="Couldn't save your change"
                  actions={
                    <SectionMessageAction
                      onClick={() => setSaveError(undefined)}
                    >
                      Dismiss
                    </SectionMessageAction>
                  }
                >
                  <p>{saveError}</p>
                </SectionMessage>
              </Box>
            )}
            <TodoList
              todos={visible}
              emptyMessage={
                todos.length === 0 ? EMPTY_MESSAGES.all : EMPTY_MESSAGES[filter]
              }
              onToggle={(todo) =>
                void mutate("updateTodo", { id: todo.id, done: !todo.done })
              }
              onRename={(todo, title) =>
                mutate("updateTodo", { id: todo.id, title })
              }
              onDelete={(todo) => void mutate("deleteTodo", { id: todo.id })}
            />
            {todos.length > 0 && (
              <TodoFooter
                activeCount={activeCount}
                completedCount={completedCount}
                filter={filter}
                onFilterChange={setFilter}
                onClearCompleted={() => void mutate("clearCompleted")}
              />
            )}
          </>
        )}
      </Stack>
    </Box>
  );
}

export default App;
