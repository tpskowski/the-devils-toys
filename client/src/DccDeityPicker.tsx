import { useMemo } from "react";

export function DccDeityPicker({
  alignment,
  names,
  markdown,
  selected,
  onSelect
}: {
  alignment: string;
  names: string[];
  markdown: string;
  selected: string;
  onSelect: (name: string) => void;
}) {
  const descriptions = useMemo(() => {
    const entries = new Map<string, string>();
    const section = markdown.split(/#### +GODS OF THE ETERNAL STRUGGLE/i)[1]?.split(/^#/m)[0] ?? "";
    for (const line of section.split("\n")) {
      const entry = line.replace(/^\*\*[^*]+\*\*\s*/, "").trim();
      const comma = entry.indexOf(",");
      if (comma > 0) {
        const description = entry.slice(comma + 1).trim();
        entries.set(entry.slice(0, comma), description.charAt(0).toUpperCase() + description.slice(1));
      }
    }
    return entries;
  }, [markdown]);
  return (
    <fieldset className="dcc-class-picker">
      <legend>{alignment} deities</legend>
      <div className="dcc-faith-options">
        {names.map((name) => (
          <label className="dcc-alignment-option" key={name}>
            <input
              type="radio"
              name="cleric-deity"
              value={name}
              checked={selected === name}
              onChange={() => onSelect(name)}
              required
            />
            <strong>{name}</strong>
            {descriptions.has(name) && <span>{descriptions.get(name)}</span>}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
