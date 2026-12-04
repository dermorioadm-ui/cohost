import { describe, expect, it } from "vitest";
import { icalFeedUrl } from "@/lib/api";

describe("icalFeedUrl", () => {
  it("leva o id do anúncio em `exceto`, e não o canal", () => {
    const id = "2b831abd-35e8-47e1-b3f9-65ce0a1c3ba3";
    const url = icalFeedUrl("tok", id);
    expect(url).toContain("t=tok");
    expect(url).toContain(`exceto=${id}`);
    expect(url).not.toContain("para=");
  });

  it("sem anúncio, não manda `exceto` (devolve todas as reservas)", () => {
    expect(icalFeedUrl("tok")).not.toContain("exceto");
  });

  it("escapa o token", () => {
    expect(icalFeedUrl("a b&c")).toContain("t=a%20b%26c");
  });
});
