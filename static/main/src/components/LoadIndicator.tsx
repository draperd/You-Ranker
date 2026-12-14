import { Inline } from "@atlaskit/primitives";
import Spinner from "@atlaskit/spinner";

type LoadIndicatorProps = {
  /** What is loading, e.g. "Loading your to dos...". */
  label: string;
};

export const LoadIndicator = ({ label }: LoadIndicatorProps) => (
  <Inline space="space.100" alignBlock="center">
    <Spinner />
    {label}
  </Inline>
);
