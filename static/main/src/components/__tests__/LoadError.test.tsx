import { fireEvent, render, screen } from "@testing-library/react";
import { LoadError } from "../LoadError";

describe("LoadError", () => {
  it("is an alert showing the message and the detail", () => {
    render(
      <LoadError
        message="Couldn't load your to dos"
        detail="Resolver getTodos failed"
        onRetry={vi.fn()}
      />
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveAttribute("data-testid", "load-error");
    expect(alert).toHaveTextContent("Couldn't load your to dos");
    expect(alert).toHaveTextContent("Resolver getTodos failed");
  });

  it("renders without a detail", () => {
    render(<LoadError message="Something failed" onRetry={vi.fn()} />);

    expect(screen.getByRole("alert")).toHaveTextContent("Something failed");
  });

  it("calls onRetry when Try again is clicked", () => {
    const onRetry = vi.fn();
    render(<LoadError message="Something failed" onRetry={onRetry} />);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
