import { useState, useEffect } from "react";
import App from "./App";
import { useForgeClient, type FullContext } from "./forge";

function RenderView() {
  const client = useForgeClient();
  const forgeView = client.view;
  const [forgeContext, setForgeContext] = useState<FullContext | undefined>();
  // StrictMode (React 18) runs effects mount -> cleanup -> mount in dev, so
  // ignore results that resolve after the effect has been cleaned up.
  useEffect(() => {
    let ignore = false;
    // theme.enable() is idempotent, so running it twice is harmless.
    forgeView.theme.enable();
    forgeView.getContext().then((forgeContext) => {
      if (!ignore) setForgeContext(forgeContext);
    });
    return () => {
      ignore = true;
    };
  }, [forgeView]);

  return forgeContext ? <App context={forgeContext} /> : null;
}

export default RenderView;
