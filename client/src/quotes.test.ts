import { describe, expect, it } from "vitest";
import source from "../../quotes.md?raw";
import { attributionLines, parseQuotes, quoteScale, quotes, randomQuote } from "./quotes";

describe("parseQuotes", () => {
  it("reads a quote and the name on its last line", () => {
    expect(parseQuotes("There may be an ending, but there is no end.\nYu Miri")).toEqual([
      { lines: ["There may be an ending, but there is no end."], attribution: "Yu Miri" }
    ]);
  });

  it("preserves quotation marks exactly as written in the source", () => {
    expect(parseQuotes('"To me my X-Men!"\nProfessor Xavier')[0].lines).toEqual(['"To me my X-Men!"']);
    expect(parseQuotes("“All we have to decide.”\nGandalf")[0].lines).toEqual(["“All we have to decide.”"]);
  });

  it("keeps a verse's lines apart", () => {
    const [verse] = parseQuotes("I sang of leaves, of leaves of gold:\nOf wind I sang, a wind there came.\nTolkien");
    expect(verse.lines).toEqual(["I sang of leaves, of leaves of gold:", "Of wind I sang, a wind there came."]);
  });

  it("leaves an exchange its own marks, so the page does not speak both halves at once", () => {
    const [exchange] = parseQuotes("“Don’t you have a religion?”\n“Yes, my survival.”\nIain Banks");
    expect(exchange.lines).toEqual(["“Don’t you have a religion?”", "“Yes, my survival.”"]);
  });

  it("drops a dash of any kind in front of a name", () => {
    for (const dash of ["-", "‒", "–", "—", "―", "−"])
      expect(
        parseQuotes(`“So long.”
${dash} Douglas Adams`)[0].attribution
      ).toBe("Douglas Adams");
  });

  it("drops a dash in front of a name, and trailing spaces", () => {
    expect(parseQuotes('"We\'ve had one, yes." \n-Pippin Took')[0]).toMatchObject({
      lines: ['"We\'ve had one, yes."'],
      attribution: "Pippin Took"
    });
  });

  it("ignores a block that is only a name, or only a quote", () => {
    expect(parseQuotes("Just a line with nobody behind it")).toEqual([]);
  });
});

describe("the quotes file", () => {
  it("gives up every block it holds", () => {
    const blocks = source.split(/\r?\n\s*\r?\n/).filter((block) => block.trim());
    expect(quotes).toHaveLength(blocks.length);
    expect(quotes.length).toBeGreaterThan(20);
  });

  it("leaves no quote without words or a name", () => {
    for (const quote of quotes) {
      expect(quote.attribution).not.toBe("");
      expect(quote.lines.join("").trim()).not.toBe("");
    }
  });

  it("holds the one the page opened with before it had a file to read", () => {
    const original = quotes.find((quote) => quote.lines[0].startsWith("Those who play with the devil’s toys"));
    expect(original?.attribution).toBe("Thomas Fuller, Paraphrase of “The Witch” in The Profane State, 1642");
  });

  it("keeps the speaker and source beneath the quote", () => {
    for (const [text, speaker, work] of [
      ["He’s going home in a shoebox!", "Thunder", "Mechcommander, 1998"],
      ["The war is still coming, Charles, and I intend to fight it, by any means necessary.", "Magneto", "X-Men, 2000"],
      ["Let's just say God works too slowly.", "Magneto", "X-Men, 2000"],
      ["Only a coward feels mighty when stepping on ants.", "Apocalypse", "X-Men '97, 2026"]
    ]) {
      const quote = quotes.find((quote) => quote.lines[0].startsWith(text));
      expect(quote?.lines).toHaveLength(1);
      expect(attributionLines(quote!.attribution)).toEqual([speaker, work]);
    }
  });

  it("preserves the opening and closing dialogue marks around narrated speech", () => {
    const quote = quotes.find((quote) => quote.lines[0].includes("he sighed to no one"));
    expect(quote?.lines).toEqual([
      "“Well,” he sighed to no one in particular, and looked up into yet another alien sky. “Here we are again.”"
    ]);
  });
});

describe("attributionLines", () => {
  it("breaks at the first comma and drops it, keeping the rest together", () => {
    expect(attributionLines("H.G. Wells, Little Wars, 1913")).toEqual(["H.G. Wells", "Little Wars, 1913"]);
    expect(attributionLines("Ian Fleming, Goldfinger, 1959")).toEqual(["Ian Fleming", "Goldfinger, 1959"]);
    expect(attributionLines("The Legend of Zelda, 1986")).toEqual(["The Legend of Zelda", "1986"]);
  });

  it("leaves a name with nowhere to break on one line", () => {
    expect(attributionLines("Shinji Ikari")).toEqual(["Shinji Ikari"]);
  });

  it("gives no empty line to a comma with nothing behind it", () => {
    expect(attributionLines("Shinji Ikari,")).toEqual(["Shinji Ikari"]);
  });

  it("leaves every attribution in the file with a name on its first line", () => {
    for (const quote of quotes) {
      const [name, ...rest] = attributionLines(quote.attribution);
      expect(name.trim()).not.toBe("");
      expect(rest.length).toBeLessThanOrEqual(1);
    }
  });
});

describe("randomQuote", () => {
  it("skips the current wording on refresh even with a different credit", () => {
    const current = { ...quotes[0], attribution: "Another source" };
    expect(randomQuote(() => 0, current).lines).not.toEqual(current.lines);
  });

  it("reaches the first and the last, and never runs off the end", () => {
    expect(randomQuote(() => 0)).toBe(quotes[0]);
    expect(randomQuote(() => 0.999999)).toBe(quotes.at(-1));
    // Math.random() cannot return 1, but a caller's own source might.
    expect(randomQuote(() => 1)).toBe(quotes.at(-1));
  });
});

describe("quoteScale", () => {
  const of = (length: number) => ({ lines: ["x".repeat(length)], attribution: "Someone" });

  it("sets the short ones large and the long ones small", () => {
    expect(quoteScale(of(40))).toBe("short");
    expect(quoteScale(of(90))).toBe("short");
    expect(quoteScale(of(91))).toBe("medium");
    expect(quoteScale(of(200))).toBe("medium");
    expect(quoteScale(of(201))).toBe("long");
  });

  it("sets a quote written over many lines smaller still, however short its lines", () => {
    const column = { lines: Array.from({ length: 6 }, () => "Mayday …"), attribution: "Traveller" };
    expect(quoteScale(column)).toBe("tall");
    expect(quoteScale({ ...column, lines: column.lines.slice(0, 5) })).toBe("short");
  });

  it("measures the whole of a verse rather than its first line", () => {
    expect(quoteScale({ lines: ["x".repeat(80), "y".repeat(80)], attribution: "A" })).toBe("medium");
  });
});
