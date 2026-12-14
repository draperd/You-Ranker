import { createContext, ReactNode, useContext } from "react";
import type { ForgeClient } from "./ForgeClient";

const ForgeClientContext = createContext<ForgeClient | null>(null);

type ForgeClientProviderProps = {
  client: ForgeClient;
  children?: ReactNode;
};

export function ForgeClientProvider({
  client,
  children,
}: ForgeClientProviderProps) {
  return (
    <ForgeClientContext.Provider value={client}>
      {children}
    </ForgeClientContext.Provider>
  );
}

/** The app's ForgeClient. Throws if rendered outside a ForgeClientProvider. */
export function useForgeClient(): ForgeClient {
  const client = useContext(ForgeClientContext);
  if (!client) {
    throw new Error(
      "useForgeClient() must be used inside a <ForgeClientProvider>. " +
        "Wrap the app (or the component under test) in one."
    );
  }
  return client;
}
