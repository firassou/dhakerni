import { describe, expect, it } from "vitest";
import { matchList, normalizeListName } from "./match";
import type { SharedList } from "./schema";

const list = (id: string, name: string, deleted = false): SharedList => ({
  id,
  name,
  updatedAt: "2026-12-01T10:00:00.000Z",
  deleted,
});

describe("normalizeListName", () => {
  it("lowercases, strips accents and harakat, and trims", () => {
    expect(normalizeListName("  Épicerie ")).toBe(normalizeListName("epicerie"));
    expect(normalizeListName("صَيْدَلِيَّة")).toBe(normalizeListName("صيدلية"));
  });
});

describe("matchList", () => {
  it("matches ignoring case, accents and a leading article", () => {
    expect(matchList("Les Courses", [list("a", "courses")])?.id).toBe("a");
    expect(matchList("الكورسة", [list("a", "كورسة")])?.id).toBe("a");
    expect(matchList("the Hardware list", [list("a", "hardware")])?.id).toBe("a");
    expect(matchList("l'Épicerie", [list("a", "epicerie")])?.id).toBe("a");
  });

  it("matches plural and singular", () => {
    expect(matchList("grocery", [list("a", "Groceries")])?.id).toBe("a");
    expect(matchList("cadeaux", [list("a", "Cadeau")])?.id).toBe("a");
    expect(matchList("gifts", [list("a", "Gift")])?.id).toBe("a");
  });

  it("Derja/French/English aliases land on the same list", () => {
    for (const said of ["courses", "groceries", "كورسة", "الكورسة", "القضية", "shopping"]) {
      expect(matchList(said, [list("a", "Groceries")])?.id, said).toBe("a");
      expect(matchList(said, [list("a", "Les courses")])?.id, said).toBe("a");
    }
    for (const said of ["pharmacie", "pharmacy", "صيدلية", "الفرمسية"]) {
      expect(matchList(said, [list("p", "Pharmacy")])?.id, said).toBe("p");
    }
  });

  it("returns null when nothing matches, or for a blank name", () => {
    expect(matchList("hardware", [list("a", "Groceries")])).toBeNull();
    expect(matchList("  ", [list("a", "Groceries")])).toBeNull();
  });

  it("ignores deleted lists", () => {
    expect(matchList("groceries", [list("a", "Groceries", true)])).toBeNull();
  });

  it("with two matches returns the earliest created", () => {
    const lists = [list("002-b", "Courses"), list("001-a", "Groceries")];
    expect(matchList("groceries", lists)?.id).toBe("001-a");
  });
});
