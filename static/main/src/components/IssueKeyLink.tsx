import { Text } from "@atlaskit/primitives";
import { useForgeClient } from "../forge";

export type IssueKeyLinkProps = {
  /** The issue key, e.g. YR-1. */
  issueKey: string;
  /**
   * The site to link into. The fake contexts in tests carry no siteUrl, so a
   * missing one renders the key as plain text (an anchor without href isn't
   * a link).
   */
  siteUrl?: string;
};

/** `${siteUrl}/browse/${issueKey}`, or undefined when there's no site. */
export function issueUrl(
  siteUrl: string | undefined,
  issueKey: string
): string | undefined {
  return siteUrl ? `${siteUrl}/browse/${issueKey}` : undefined;
}

/**
 * An issue key: a link that opens the issue in Jira via client.router.open
 * (the click is prevented, so neither jsdom nor Playwright navigates), or
 * plain text when the context carries no siteUrl.
 */
export function IssueKeyLink({ issueKey, siteUrl }: IssueKeyLinkProps) {
  const client = useForgeClient();
  const href = issueUrl(siteUrl, issueKey);
  if (href === undefined) {
    return (
      <Text testId="issue-key" weight="medium">
        {issueKey}
      </Text>
    );
  }
  return (
    <a
      href={href}
      data-testid="issue-key-link"
      onClick={(event) => {
        event.preventDefault();
        void client.router.open(href);
      }}
    >
      {issueKey}
    </a>
  );
}
