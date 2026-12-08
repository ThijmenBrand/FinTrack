import { describe, it, expect } from "vitest";
import type { Transaction } from "@/types/api";
import { displayPot, wholeSplitPot } from "./split-pot";

const tx = (over: Partial<Transaction>): Transaction =>
  ({
    id: "t1",
    isSplitParent: false,
    groupId: null,
    groupName: null,
    splits: undefined,
    ...over,
  }) as Transaction;

const part = (groupId: string | null, groupName: string | null = groupId) =>
  tx({ id: `p-${groupId ?? "none"}-${Math.random()}`, groupId, groupName });

describe("wholeSplitPot", () => {
  it("is the shared pot when every part is in it", () => {
    const parent = tx({
      isSplitParent: true,
      splits: [part("g1", "Skiën December"), part("g1", "Skiën December")],
    });
    expect(wholeSplitPot(parent)).toEqual({ id: "g1", name: "Skiën December" });
  });

  it("is null when the parts are in different pots", () => {
    const parent = tx({ isSplitParent: true, splits: [part("g1"), part("g2")] });
    expect(wholeSplitPot(parent)).toBeNull();
  });

  it("is null when one part is in no pot at all", () => {
    const parent = tx({ isSplitParent: true, splits: [part("g1"), part(null)] });
    expect(wholeSplitPot(parent)).toBeNull();
  });

  it("is null for a parent with no parts loaded, and for a plain row", () => {
    expect(wholeSplitPot(tx({ isSplitParent: true, splits: [] }))).toBeNull();
    expect(wholeSplitPot(tx({ isSplitParent: true }))).toBeNull();
    expect(wholeSplitPot(tx({ groupId: "g1", groupName: "Pot" }))).toBeNull();
  });
});

describe("displayPot", () => {
  it("prefers the row's own pot", () => {
    expect(displayPot(tx({ groupId: "g1", groupName: "Pot" }))).toEqual({ id: "g1", name: "Pot" });
  });

  it("falls back to the pot a split's parts all share", () => {
    const parent = tx({ isSplitParent: true, splits: [part("g2", "Weekend"), part("g2", "Weekend")] });
    expect(displayPot(parent)).toEqual({ id: "g2", name: "Weekend" });
  });

  it("is null for a row in no pot", () => {
    expect(displayPot(tx({}))).toBeNull();
  });
});
