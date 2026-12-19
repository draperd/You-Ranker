import React from "react";
import { createRoot } from "react-dom/client";
import RenderView from "./RenderView";
import { createOnlineClient, ForgeClientProvider } from "./forge";

import "@atlaskit/css-reset";
import "./styles.css";

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("#root element not found");

// Need to make sure the root element is 100% of the available space!!!
rootElement.style.height = "100%";

async function boot(root: HTMLElement) {
  // `npm run start:offline` (`vite --mode offline`): install a fake Forge host
  // before the Forge bridge is first imported (docs/OFFLINE_MODE.md §3.2). The
  // literal MODE check is replaced at build time, so a production build drops
  // this branch and the offline harness and fixtures with it.
  if (import.meta.env.MODE === "offline") {
    const [
      { createOfflineHost, installOfflineHost, readOfflineKnobs },
      { default: app },
    ] = await Promise.all([
      import("./forge-offline"),
      import("./offline-fixtures"),
    ]);
    // ?offlineLatency=300, ?offlineFail=503:GET /rest/..., ?offlineFailInvoke=saveData
    // (docs/OFFLINE_MODE.md)
    const knobs = readOfflineKnobs(location.search, {
      latencyMs: Number(import.meta.env.VITE_OFFLINE_LATENCY_MS ?? 0) || 0,
    });
    installOfflineHost(createOfflineHost({ ...app, knobs }));
  }
  const client = await createOnlineClient();
  // A dev-only hook for emulating the backlog/sprint action modals offline:
  // the harness can only mount the app in a modal frame when the app opens it
  // itself (docs/OFFLINE_MODE.md "Emulating the backlog and sprint actions").
  // Same literal MODE check as above, so a production build drops it.
  if (import.meta.env.MODE === "offline") {
    (window as unknown as Record<string, unknown>).__youRankerOffline = {
      openSelfModal: () =>
        client.createModal({ size: "xlarge", title: "You Ranker" }).open(),
    };
  }
  createRoot(root).render(
    <React.StrictMode>
      <ForgeClientProvider client={client}>
        <RenderView />
      </ForgeClientProvider>
    </React.StrictMode>
  );
}

boot(rootElement);
