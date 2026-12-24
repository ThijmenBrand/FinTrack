import { describe, it, expect } from "vitest";
import { parseDayInput, parseSearch, type SearchContext } from "./search-query";

// A Thursday.
const ctx: SearchContext = { today: "2026-12-24", startDay: 1 };
const parse = (s: string, c = ctx) => parseSearch(s, c);
const words = (s: string) => parse(s).terms.map((t) => t.any.map((a) => a.text).join("|"));
const range = (s: string, c = ctx) => {
  const { ranges } = parse(s, c);
  expect(ranges).toHaveLength(1);
  return [ranges[0].from, ranges[0].to];
};

describe("parseSearch: words and periods together", () => {
  it.each([
    ["tuincentrum vorige week", ["tuincentrum"], ["2026-12-14", "2026-12-20"]],
    ["vorige maand, kleding", ["kleding"], ["2026-11-01", "2026-11-30"]],
    ["vorige maand,kleding", ["kleding"], ["2026-11-01", "2026-11-30"]],
    ["clothing last month", ["clothing"], ["2026-11-01", "2026-11-30"]],
    ["wat heb ik uitgegeven aan kleding in maart", ["uitgegeven", "kleding"], ["2026-03-01", "2026-03-31"]],
    ["kleding 2025", ["kleding"], ["2025-01-01", "2025-12-31"]],
    ["jumbo 3 weken geleden", ["jumbo"], ["2026-11-30", "2026-12-06"]],
  ])("%s", (input, terms, dates) => {
    expect(words(input)).toEqual(terms);
    expect(range(input)).toEqual(dates);
  });
});

describe("parseSearch: periods", () => {
  it.each([
    ["vandaag", "2026-12-24", "2026-12-24"],
    ["gisteren", "2026-12-23", "2026-12-23"],
    ["deze week", "2026-12-21", "2026-12-27"],
    ["afgelopen week", "2026-12-18", "2026-12-24"],
    ["afgelopen 10 dagen", "2026-12-15", "2026-12-24"],
    ["afgelopen drie maanden", "2026-10-01", "2026-12-24"],
    ["last year", "2025-01-01", "2025-12-31"],
    ["vorig weekend", "2026-12-19", "2026-12-20"],
    ["afgelopen vrijdag", "2026-12-18", "2026-12-18"],
    ["vorige week dinsdag", "2026-12-15", "2026-12-15"],
    ["december", "2026-12-01", "2026-12-31"],
    ["vorige december", "2025-12-01", "2025-12-31"],
    ["3 december", "2026-12-03", "2026-12-03"],
    ["28 dec", "2025-12-28", "2025-12-28"],
    ["3rd march 2025", "2025-03-03", "2025-03-03"],
    ["maart 2025", "2025-03-01", "2025-03-31"],
    ["2026-07", "2026-07-01", "2026-07-31"],
    ["q3 2025", "2025-07-01", "2025-09-30"],
    ["zomer 2025", "2025-06-01", "2025-08-31"],
    ["vorige zomer", "2026-06-01", "2026-08-31"],
    ["van 1 maart tot 15 april", "2026-03-01", "2026-04-15"],
    ["tussen 10 en 20 december", "2026-12-10", "2026-12-20"],
    ["november tot februari", "2025-11-01", "2026-02-28"],
    ["1-3-2026 t/m 15-3-2026", "2026-03-01", "2026-03-15"],
    ["week 51", "2026-12-14", "2026-12-20"],
    ["week 1 2025", "2024-12-30", "2025-01-05"],
    ["de week van 1 december", "2026-11-30", "2026-12-06"],
    ["begin december", "2026-12-01", "2026-12-10"],
    ["eind februari 2024", "2024-02-21", "2024-02-29"],
    ["1 maart - 15 april", "2026-03-01", "2026-04-15"],
    ["sinds oktober", "2026-10-01", undefined],
    ["voor 1 maart 2026", undefined, "2026-02-28"],
    ["na 1 maart 2026", "2026-03-02", undefined],
  ])("%s", (input, from, to) => {
    expect(range(input)).toEqual([from, to]);
    expect(parse(input).terms).toEqual([]);
  });

  it("means the financial month by a month, like the period presets", () => {
    expect(range("vorige maand", { today: "2026-12-24", startDay: 25 })).toEqual(["2026-10-25", "2026-11-24"]);
    expect(range("deze maand", { today: "2026-12-26", startDay: 25 })).toEqual(["2026-12-25", "2027-01-24"]);
  });

  it("takes several months as either one", () => {
    expect(parse("maart en april").ranges).toHaveLength(2);
  });

  it("leaves words that only resemble a period alone", () => {
    expect(words("jan")).toEqual(["jan"]);
    expect(words("cadeau voor sinterklaas")).toEqual(["cadeau", "sinterklaas"]);
    expect(words("zomervakantie")).toEqual(["zomervakantie"]);
    expect(words('"vorige week"')).toEqual(["vorige week"]);
  });
});

describe("parseSearch: amounts", () => {
  const amount = (s: string) => {
    const { amounts, terms } = parse(s);
    expect(terms).toEqual([]);
    expect(amounts).toHaveLength(1);
    return amounts[0];
  };

  it("reads comparisons in words and symbols", () => {
    for (const s of [">50", "> 50", "boven 50", "meer dan €50", "more than 50 euro"]) {
      expect(amount(s).min).toBeCloseTo(50.005);
      expect(amount(s).max).toBeUndefined();
    }
    expect(amount("onder 12,50").max).toBeCloseTo(12.495);
    expect(amount("tussen 10 en 20")).toEqual({ min: 9.995, max: 20.005 });
    expect(amount("tussen 2000 en 2500")).toEqual({ min: 1999.995, max: 2500.005 });
    expect(amount("€10-€20")).toEqual({ min: 9.995, max: 20.005 });
    expect(amount("vanaf 2000").min).toBeCloseTo(1999.995);
    expect(amount("~100")).toEqual({ min: 90, max: 110.00000000000001 });
    expect(amount("rond 100")).toEqual(amount("~100"));
    expect(amount("€ 1.250,00").min).toBeCloseTo(1249.995);
  });

  it("lets a bare number be text or an amount, whatever its sign", () => {
    const [term] = parse("-12,50").terms;
    expect(term.negated).toBe(false);
    expect(term.any[0].text).toBe("12 50");
    expect(term.any[0].amount!.min).toBeCloseTo(12.495);
    expect(parse("1250").terms[0].any[0].amount!.min).toBeCloseTo(1249.995);
  });

  it("reads a lone year as the year, and as an amount with a currency", () => {
    expect(range("2025")).toEqual(["2025-01-01", "2025-12-31"]);
    expect(amount("€2025").min).toBeCloseTo(2024.995);
    expect(amount("kosten boven 1000").min).toBeCloseTo(1000.005);
  });

  it("lets a full date be text or that day", () => {
    expect(parse("28-07-2026").terms[0].any[0].day).toBe("2026-07-28");
  });
});

describe("parseSearch: combining", () => {
  it("excludes, joins and quotes", () => {
    expect(parse("supermarkt -jumbo").terms.map((t) => t.negated)).toEqual([false, true]);
    expect(parse("boodschappen zonder lidl").terms.map((t) => t.negated)).toEqual([false, true]);
    expect(words("albert heijn of jumbo")).toEqual(["albert heijn|jumbo"]);
    expect(words("kleding maart of april jumbo")).toEqual(["kleding", "jumbo"]);
    expect(words("jumbo of lidl")).toEqual(["jumbo|lidl"]);
    expect(parse('"albert heijn"').terms[0].any[0].exact).toBe(true);
  });

  it("keeps a phrase the lexicon knows, and an IBAN, in one piece", () => {
    expect(words("openbaar vervoer")).toEqual(["openbaar vervoer"]);
    expect(words("NL91 ABNA 0417 1643 00")).toEqual(["nl91abna0417164300"]);
  });

  it("is not thrown by words every JavaScript object knows", () => {
    for (const s of ["constructor", "vorige constructor", "3 constructor geleden", "toString"]) {
      expect(parse(s).ranges).toEqual([]);
    }
  });

  it("searches filler words when there is nothing else", () => {
    expect(words("de")).toEqual(["de"]);
    expect(parse("   ").terms).toEqual([]);
  });
});

describe("parseDayInput", () => {
  it("normalises ISO and day-first dates to one ISO day", () => {
    expect(parseDayInput("2026-08-22")).toBe("2026-08-22");
    expect(parseDayInput("22-08-2026")).toBe("2026-08-22");
    expect(parseDayInput("1/7/2026")).toBe("2026-07-01");
    expect(parseDayInput("1.7.2026")).toBe("2026-07-01");
    expect(parseDayInput(" 2026-8-2 ")).toBe("2026-08-02");
  });

  it("rejects days that never existed", () => {
    expect(parseDayInput("2026-13-01")).toBeNull();
    expect(parseDayInput("2026-02-30")).toBeNull();
    expect(parseDayInput("2024-02-29")).toBe("2024-02-29"); // leap year
    expect(parseDayInput("2026-00-10")).toBeNull();
  });

  it("rejects anything that is not a date", () => {
    expect(parseDayInput("albert heijn")).toBeNull();
    expect(parseDayInput("12.50")).toBeNull();
    expect(parseDayInput("2026-07")).toBeNull();
  });
});
