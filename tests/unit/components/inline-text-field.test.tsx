import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { InlineTextField } from "@/components/ui/inline-text-field";

function startEditing(onSave: (value: string) => string | void) {
    render(<InlineTextField label="Account name" value="Joint" display="Joint" onSave={onSave} />);
    fireEvent.click(screen.getByRole("button", { name: "Joint" }));
    return screen.getByRole("textbox", { name: "Account name" });
}

it("saves a trimmed value once when focus leaves the field", () => {
    const save = vi.fn();
    const input = startEditing(save);
    fireEvent.change(input, { target: { value: "  Savings " } });
    fireEvent.blur(input);
    expect(save).toHaveBeenCalledExactlyOnceWith("Savings");
    expect(screen.queryByRole("textbox")).toBeNull();
});

it("cancels with Escape and restores keyboard focus", async () => {
    const save = vi.fn();
    const input = startEditing(save);
    fireEvent.change(input, { target: { value: "Discard me" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(save).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: "Joint" })).toHaveFocus());
});

it("keeps rejected edits open for correction and ignores Enter during composition", () => {
    const save = vi.fn((name: string) => (name === "Other" ? "Already in use" : undefined));
    const input = startEditing(save);
    fireEvent.change(input, { target: { value: "Other" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(save).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("alert")).toHaveTextContent("Already in use");
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: "Bills" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(save).toHaveBeenLastCalledWith("Bills");
    expect(screen.queryByRole("textbox")).toBeNull();
});
