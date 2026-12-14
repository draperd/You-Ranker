import Heading from "@atlaskit/heading";
import { Box, Stack, Text } from "@atlaskit/primitives";
import type { FullContext } from "./forge";

/**
 * Which issues the ranker works on, for the page it was opened from: the
 * project page names its project, the global page covers every project.
 */
export function scopeLabel(context: FullContext): string {
  const { extension } = context;
  if (extension.type === "jira:projectPage") {
    const project: unknown = extension.project;
    if (typeof project === "object" && project !== null && "key" in project) {
      const { key } = project;
      if (typeof key === "string" && key !== "") return `Project ${key}`;
    }
  }
  return "All projects";
}

type AppProps = {
  /** The module context, read once by RenderView through view.getContext(). */
  context: FullContext;
};

// The You Ranker shell: presets, preview and the ranking run land here later
// (jira/, ranking/, storage/ and ranker/).
function App({ context }: AppProps) {
  return (
    <Box padding="space.250">
      <Stack space="space.250">
        <Heading size="large">You Ranker</Heading>
        <Text as="p">
          Re-rank Jira issues in one click: Done, then In Progress, then To Do,
          respecting Blocks links.
        </Text>
        <Text as="p" weight="semibold">
          {scopeLabel(context)}
        </Text>
        <Text as="p" color="color.text.subtlest">
          Pick a preset and press Run
        </Text>
      </Stack>
    </Box>
  );
}

export default App;
