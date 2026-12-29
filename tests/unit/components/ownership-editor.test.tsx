import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";

import { OwnershipEditor } from "@/components/features/accounts/OwnershipEditor";

vi.mock("@/hooks/index", () => ({ useIsHydrated: () => true }));
vi.mock("@/lib/crdt/context", () => ({
    useActivePeople: () => ({
        alex: { id: "alex", name: "Alex" },
        sam: { id: "sam", name: "Sam" },
        lee: { id: "lee", name: "Lee" }
    })
}));

function Editor({ initial }: { initial: Record<string, number> }) {
    const [ownerships, setOwnerships] = useState(initial);
    return <OwnershipEditor ownerships={ownerships} onChange={setOwnerships} />;
}

function share(name: string) {
    return screen.getByRole("spinbutton", { name: "Ownership percentage for " + name });
}

it("leaves partial input alone and adjusts other shares proportionally", () => {
    render(<Editor initial={{ alex: 40, sam: 20, lee: 40 }} />);
    fireEvent.change(share("Alex"), { target: { value: "" } });
    expect(share("Alex")).toHaveDisplayValue("");
    expect(share("Sam")).toHaveValue(20);
    fireEvent.change(share("Alex"), { target: { value: "2" } });
    expect(share("Alex")).toHaveDisplayValue("2");
    fireEvent.change(share("Alex"), { target: { value: "25.75" } });
    fireEvent.blur(share("Alex"));
    expect(share("Sam")).toHaveValue(24.75);
    expect(share("Lee")).toHaveValue(49.5);
    expect(screen.getByText("Total: 100.00%")).toBeVisible();
});

it("shares the remainder equally when no other owner has a positive share", () => {
    render(<Editor initial={{ alex: 100, sam: 0, lee: 0 }} />);
    fireEvent.change(share("Alex"), { target: { value: "30" } });
    expect(share("Sam")).toHaveValue(35);
    expect(share("Lee")).toHaveValue(35);
    fireEvent.click(screen.getByRole("button", { name: "Split equally" }));
    expect(share("Alex")).toHaveValue(33.33);
    expect(screen.getByText("Total: 100.00%")).toBeVisible();
});

it("keeps one owner at 100% and redistributes when a sole contributor is removed", () => {
    render(<Editor initial={{ alex: 100 }} />);
    expect(share("Alex")).toHaveAttribute("readonly");
    fireEvent.click(screen.getByRole("button", { name: "Add owner" }));
    fireEvent.click(screen.getByRole("button", { name: "Sam" }));
    expect(share("Alex")).toHaveValue(50);
    fireEvent.change(share("Sam"), { target: { value: "0" } });
    fireEvent.blur(share("Sam"));
    fireEvent.click(screen.getByRole("button", { name: "Remove Alex as owner" }));
    expect(share("Sam")).toHaveValue(100);
    expect(share("Sam")).toHaveAttribute("readonly");
});

it("allows repairing a stored zero total without adding an owner", () => {
    render(<Editor initial={{ alex: 0 }} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Ownerships must sum to 100%");
    fireEvent.click(screen.getByRole("button", { name: "Normalize to 100%" }));
    expect(share("Alex")).toHaveValue(100);
    expect(screen.queryByRole("alert")).toBeNull();
});

it("does not persist invalid entries or display the CRDT container ID as a person", () => {
    const onChange = vi.fn();
    render(<OwnershipEditor ownerships={{ alex: 60, sam: 40, $cid: 12 }} onChange={onChange} />);
    expect(screen.getAllByRole("spinbutton")).toHaveLength(2);
    fireEvent.change(share("Alex"), { target: { value: "101" } });
    expect(share("Alex")).toHaveAttribute("aria-invalid", "true");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(share("Alex"));
    expect(share("Alex")).toHaveValue(60);
    fireEvent.change(share("Alex"), { target: { value: "35" } });
    expect(onChange).toHaveBeenCalledWith({ alex: 35, sam: 65 });
});
