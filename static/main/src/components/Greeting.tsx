import { useEffect, useState } from "react";
import { Text } from "@atlaskit/primitives";
import { useForgeClient } from "../forge";

type Myself = { displayName?: unknown };

/**
 * "Hello, <displayName>" for the current user, from Jira's
 * /rest/api/3/myself. Shows nothing while loading or if the request fails.
 */
export function Greeting() {
  const { requestJira } = useForgeClient();
  const [displayName, setDisplayName] = useState<string | undefined>();

  useEffect(() => {
    let ignore = false;
    (async () => {
      try {
        const response = await requestJira("/rest/api/3/myself", {
          headers: { Accept: "application/json" },
        });
        if (!response.ok) return;
        const { displayName } = (await response.json()) as Myself;
        if (!ignore && typeof displayName === "string" && displayName) {
          setDisplayName(displayName);
        }
      } catch {
        // The greeting is decoration: a failure just leaves it out.
      }
    })();
    return () => {
      ignore = true;
    };
  }, [requestJira]);

  return displayName ? <Text>Hello, {displayName}</Text> : null;
}
