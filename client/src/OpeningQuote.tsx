import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { attributionLines, quoteScale, randomQuote } from "./quotes";

export function OpeningQuote() {
  const [quote, setQuote] = useState(randomQuote);
  return (
    <div className="opening-quote">
      <div aria-live="polite" aria-atomic="true">
        <h2 className={`lobby-quote is-${quoteScale(quote)}`}>{quote.lines.join("\n")}</h2>
        <p className="lobby-attribution">
          {attributionLines(quote.attribution).map((line, index) => (
            <span key={index}>{index === 0 ? `— ${line}` : line}</span>
          ))}
        </p>
      </div>
      <button
        type="button"
        className="quote-refresh"
        aria-label="Show another quote"
        title="Show another quote"
        onClick={() => setQuote(randomQuote(Math.random, quote))}
      >
        <RefreshCw size={17} strokeWidth={1.7} aria-hidden="true" />
      </button>
    </div>
  );
}
