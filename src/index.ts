import Resolver from "@forge/resolver";
import { kvs } from "@forge/kvs";
import { createTodoResolvers, KeyValueStore } from "./todos";

// Adapter: kvs.get/set are overloaded, so expose just the plain overloads.
const store: KeyValueStore = {
  get: (key) => kvs.get(key),
  set: (key, value) => kvs.set(key, value),
};

const { getTodos, addTodo, updateTodo, deleteTodo, clearCompleted } =
  createTodoResolvers(store);

const resolver = new Resolver()
  .define("getTodos", getTodos)
  .define("addTodo", addTodo)
  .define("updateTodo", updateTodo)
  .define("deleteTodo", deleteTodo)
  .define("clearCompleted", clearCompleted);

export const handler = resolver.getDefinitions();
