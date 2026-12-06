export interface DccBuildField {
  key: string;
  level: number;
  label: string;
  value: number | string;
  min?: number;
  max?: number;
  options?: string[];
  allowCustom?: boolean;
}

/** Resolve the same named choices for the live form and the final server-side build. */
export class ManualDccChoices {
  level = 0;
  fields = new Map<string, DccBuildField>();
  constructor(private answers: Record<string, string | number>) {}
  number(label: string, min: number, max: number, initial = min) {
    const key = this.level + ":" + label;
    const answer = this.answers[key];
    const value =
      typeof answer === "number" && Number.isInteger(answer) && answer >= min && answer <= max ? answer : initial;
    this.fields.set(key, { key, level: this.level, label, min, max, value });
    return value;
  }
  pick(label: string, pool: string[], allowCustom = false) {
    const options = [...new Set(pool)];
    if (!options.length) throw new Error("No options available for " + label + ".");
    const key = this.level + ":" + label;
    const answer = this.answers[key];
    const value =
      typeof answer === "string" && (options.includes(answer) || (allowCustom && answer.trim()))
        ? answer.trim()
        : options[0];
    this.fields.set(key, { key, level: this.level, label, options, value, ...(allowCustom ? { allowCustom } : {}) });
    return value;
  }
}
