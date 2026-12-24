import { describe, it, expect } from "vitest";
import { parseSearch } from "./search-query";
import { CONCEPTS } from "./search-lexicon";
import { DE_HU } from "./search-lexicon-de-hu";
import { editDistance, normalizeText, stem } from "./search-text";
import { searchTransactions, type SearchDoc } from "./transaction-search";

const doc = (id: string, name: string, over: Partial<SearchDoc> & { category?: string } = {}): SearchDoc => ({
  id,
  parentId: null,
  date: "2026-12-16",
  amount: -20,
  type: "expense",
  payee: [name, "Betaalautomaat"],
  categories: [over.category ?? null],
  details: [],
  iban: null,
  ...over,
});

const search = (query: string, docs: SearchDoc[]) =>
  searchTransactions(parseSearch(query, { today: "2026-12-24", startDay: 1 }), docs);
const find = (query: string, docs: SearchDoc[]) => search(query, docs).ids.sort();

describe("text folding", () => {
  it("folds accents and makes singular and plural meet", () => {
    expect(normalizeText("Pathé  Straße Fővárosi")).toBe("pathe strasse fovarosi");
    for (const [a, b] of [["fiets", "fietsen"], ["huis", "huizen"], ["boom", "bomen"], ["verzekering", "verzekeringen"]]) {
      expect(stem(a)).toBe(stem(b));
    }
    expect(stem("essen")).toBe("essen");
  });

  it("counts a swap as one slip and gives up past the limit", () => {
    expect(editDistance("albret", "albert", 2)).toBe(1);
    expect(editDistance("jumbo", "zalando", 2)).toBe(3);
  });
});

describe("lexicon", () => {
  it("hangs every German/Hungarian entry on an existing topic", () => {
    const topics = new Set(CONCEPTS.map((c) => c.words[0]));
    expect(Object.keys(DE_HU).filter((k) => !topics.has(k))).toEqual([]);
  });
});

describe("searchTransactions", () => {
  const docs = [
    doc("intratuin", "Intratuin Amsterdam"),
    doc("intratuin-old", "Intratuin Amsterdam", { date: "2026-10-01" }),
    doc("zalando", "Zalando SE", { amount: -80 }),
    doc("ah", "AH to go 1234"),
    doc("bahn", "Bahnhof Kiosk"),
    doc("salary", "Werk BV", { amount: 3000, type: "income" }),
  ];

  it("finds a garden centre by what it is, in the period asked for", () => {
    const { ids, reading } = search("tuincentrum vorige week", docs);
    expect(ids).toEqual(["intratuin"]);
    expect(reading.terms[0].related).toEqual(["Intratuin"]);
  });

  it.each(["kleding", "clothing", "Kleidung", "ruházat", "ruhazat"])("finds clothes shops for %s", (q) => {
    expect(find(q, docs)).toEqual(["zalando"]);
  });

  it("knows German and Hungarian shops", () => {
    const abroad = [doc("dm", "DM-Drogerie Markt"), doc("mol", "MOL Töltőállomás"), doc("obi", "OBI Bau- und Heimwerkermarkt")];
    expect(find("drogist", abroad)).toEqual(["dm"]);
    expect(find("tanken", abroad)).toEqual(["mol"]);
    expect(find("Baumarkt", abroad)).toEqual(["obi"]);
    expect(find("benzinkut", abroad)).toEqual(["mol"]);
  });

  it("reads a short word from the start of a word only", () => {
    expect(find("ah", docs)).toEqual(["ah"]);
  });

  it("does not find a topic inside an unrelated word", () => {
    const d = [
      doc("a", "Geldautomaat Damrak"), doc("t", "Bus", { category: "Transport" }), doc("b", "Thuisbezorgd.nl"),
      doc("s", "SPAR City"), doc("spa", "Naar spaarrekening"), doc("w", "Werkgever", { details: ["munkabér"] }), doc("r", "Autoverzekering"),
    ];
    expect(find("sport", d)).toEqual([]);
    expect(find("zorg", d)).toEqual([]);
    expect(find("auto", d)).toEqual(["r"]);
    expect(find("spar", d)).toEqual(["s"]);
    expect(find("sparen", d)).toEqual(["spa"]);
    expect(find("beer", d)).toEqual([]);
  });

  it("finds either shop, and a name the bank glued together", () => {
    const d = [doc("ah", "ALBERTHEIJN 1234"), doc("j", "Jumbo"), doc("l", "Lidl")];
    expect(find("albert heijn of jumbo", d)).toEqual(["ah", "j"]);
  });

  it("finds nothing for punctuation alone", () => {
    expect(find("!!!", docs)).toEqual([]);
  });

  it("repairs a typo and says so", () => {
    const { ids, reading } = search("tuincetrum", docs);
    expect(ids.sort()).toEqual(["intratuin", "intratuin-old"]);
    expect(reading.terms[0].corrected).toBe("tuincentrum");
    expect(find("zalnado", docs)).toEqual(["zalando"]);
  });

  it("does not take an empty period for a typo", () => {
    const { ids, reading } = search("zalando vandaag", docs);
    expect(ids).toEqual([]);
    expect(reading.terms[0].corrected).toBeUndefined();
  });

  it("combines words, amounts, types and exclusions", () => {
    expect(find("kleding > 50", docs)).toEqual(["zalando"]);
    expect(find("kleding > 100", docs)).toEqual([]);
    expect(find("inkomsten", docs)).toEqual(["salary"]);
    expect(find("tuincentrum of kleding", docs)).toEqual(["intratuin", "intratuin-old", "zalando"]);
    expect(find("betaalautomaat -intratuin -zalando -bahnhof -werk", docs)).toEqual(["ah"]);
  });

  it("looks in every detail", () => {
    const d = [doc("x", "Iets", { details: ["cadeau voor Anna", "Costa Rica", "bon.pdf"], iban: "NL91ABNA0417164300" }), doc("y", "Anders")];
    for (const q of ["anna", "costa rica", "bon.pdf", "NL91 ABNA 0417 1643 00", "0417164300"]) expect(find(q, d)).toEqual(["x"]);
  });

  it("writes names together or apart", () => {
    expect(find("mediamarkt", [doc("m", "Media Markt Berlin")])).toEqual(["m"]);
    expect(find("media markt", [doc("m", "MediaMarkt")])).toEqual(["m"]);
  });

  it("lets the user's own categories overrule the shop list, but not for a kind of shop", () => {
    const d = [
      doc("filed", "Kleine boetiek", { category: "Kleding" }),
      doc("gift", "Zalando", { category: "Cadeaus" }),
      doc("unfiled", "Zalando"),
      doc("plant", "Intratuin", { category: "Cadeaus" }),
    ];
    expect(find("kleding", d)).toEqual(["filed", "unfiled"]);
    expect(find("kledingwinkel", d)).toEqual(["filed", "gift", "unfiled"]);
    expect(find("tuincentrum", d)).toEqual(["plant"]);
  });

  it("keeps split families together, without a part that was excluded", () => {
    const family = [
      doc("parent", "Albert Heijn", { amount: -100 }),
      doc("food", "Albert Heijn", { parentId: "parent", amount: -60, category: "Boodschappen" }),
      doc("sock", "Albert Heijn", { parentId: "parent", amount: -40, category: "Kleding" }),
    ];
    expect(find("albert heijn kleding", family)).toEqual(["parent", "sock"]);
    expect(find("100", family)).toEqual(["food", "parent", "sock"]);
    expect(find("albert heijn -kleding", family)).toEqual(["food", "parent"]);
  });
});
