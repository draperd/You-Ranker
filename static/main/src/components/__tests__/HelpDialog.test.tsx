import { fireEvent, render, screen, within } from "@testing-library/react";
import { HelpDialog } from "../HelpDialog";

const renderDialog = (isOpen = true) => {
  const onClose = vi.fn();
  render(<HelpDialog isOpen={isOpen} onClose={onClose} />);
  return { onClose };
};

describe("HelpDialog", () => {
  it("renders nothing while closed", () => {
    renderDialog(false);
    expect(screen.queryByTestId("help-dialog")).not.toBeInTheDocument();
  });

  it("explains what it does, how to use it and what the settings mean", () => {
    renderDialog();
    const dialog = screen.getByTestId("help-dialog");
    expect(
      within(dialog).getByRole("heading", { name: "What it does" })
    ).toBeVisible();
    expect(
      within(dialog).getByRole("heading", { name: "How to use it" })
    ).toBeVisible();
    expect(
      within(dialog).getByRole("heading", { name: "What the settings mean" })
    ).toBeVisible();
    expect(dialog).toHaveTextContent(
      "Rank is one global order, so only the relative order of the issues in the set changes."
    );
  });

  it("quotes the apply-verification messages the app really shows", () => {
    renderDialog();
    const dialog = screen.getByTestId("help-dialog");
    expect(dialog).toHaveTextContent("already in order");
    expect(dialog).toHaveTextContent("issues still out of order");
    expect(dialog).toHaveTextContent("Undo last apply");
    expect(dialog).not.toHaveTextContent("0 further moves");
  });

  it("closes with the footer button", () => {
    const { onClose } = renderDialog();
    const dialog = screen.getByTestId("help-dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes with Escape", () => {
    const { onClose } = renderDialog();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes with the header's close button", () => {
    const { onClose } = renderDialog();
    fireEvent.click(screen.getByTestId("help-dialog--close-button"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
