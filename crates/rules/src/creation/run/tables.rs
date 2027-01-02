use super::*;
use crate::tables::Table;
use std::collections::HashMap;
fn map(tables: Vec<&Table>) -> HashMap<String, &Table> {
    tables.into_iter().map(|t| (folded(&t.name), t)).collect()
}
fn joined(join: &Value, t: &Table, column: &str, value: &str) -> String {
    match text(&join["prefixWith"]) {
        "table" => format!("{}: {value}", t.name),
        "column" if !column.is_empty() => format!("{column}: {value}"),
        _ => value.to_owned(),
    }
}
fn pick<'a>(v: &'a Value, draws: &mut Draws) -> Result<Option<&'a str>> {
    let values = list(v);
    if values.is_empty() {
        return Ok(None);
    }
    Ok(values
        .get((draws.choose)(values.len())?)
        .and_then(Value::as_str))
}
fn join(out: &mut Outcome, target: &Value, lines: Vec<String>) {
    if target.is_object() && !lines.is_empty() {
        out.join
            .push(json!({"field":target["field"],"separator":target["separator"],"lines":lines}))
    }
}
struct ResultRow<'a> {
    table: &'a Table,
    column: String,
    total: i64,
    value: &'a str,
}
impl Step<'_> {
    fn row<'a>(
        &'a self,
        out: &mut Outcome,
        draws: &mut Draws,
        entry: &Value,
        section: &str,
        tables: &[&'a Table],
    ) -> Result<Option<ResultRow<'a>>> {
        let mut by_name = map(tables.to_vec());
        let id = text(&self.step["id"]);
        let name = if let Some(packet_id) = entry["fromPacket"].as_str() {
            let packet = ledger::declared(&self.source.system["characterCreation"])
                .find(|v| v["id"] == packet_id && v["kind"] == "packet")
                .with_context(|| {
                    format!("The \"{id}\" step reads tables from a packet called \"{packet_id}\".")
                })?;
            let Some(chosen) = self.records[packet_id]["chosen"]
                .as_str()
                .filter(|s| !s.is_empty())
            else {
                return Ok(None);
            };
            // Preserve insertion order when several books contain tables with
            // the same name. The last table wins without moving the key.
            let mut all = vec![];
            let mut seen = HashSet::new();
            for t in tables
                .iter()
                .copied()
                .chain(self.source.book.additional(packet))
            {
                let name = folded(&t.name);
                if seen.insert(name.clone()) {
                    all.push(name.clone())
                }
                by_name.insert(name, t);
            }
            let selected = all
                .iter()
                .filter_map(|s| by_name.get(s).copied())
                .collect::<Vec<_>>();
            let opts = book::options(&self.source.book.markdown, &selected, packet);
            let option = opts
                .iter()
                .find(|v| folded(text(&v["name"])) == folded(chosen))
                .with_context(|| {
                    format!("The \"{packet_id}\" packet no longer offers \"{chosen}\".")
                })?;
            let pos = entry["position"].as_u64().unwrap_or(1);
            option["tables"][pos.saturating_sub(1) as usize]["name"]
                .as_str()
                .with_context(|| {
                    format!(
                        "The \"{id}\" step reads table {pos} from \"{chosen}\", which has only {}.",
                        list(&option["tables"]).len()
                    )
                })?
                .to_owned()
        } else if entry["choose"] == true && self.input["choice"].is_string() {
            let choice = text(&self.input["choice"]);
            strings(&entry["firstOf"])
                .find(|v| folded(v) == folded(choice))
                .with_context(|| {
                    format!("\"{choice}\" is not one of the tables the \"{id}\" step offers.")
                })?
                .to_owned()
        } else if let Some(s) = entry["table"].as_str() {
            s.to_owned()
        } else {
            pick(&entry["firstOf"], draws)?
                .unwrap_or_default()
                .to_owned()
        };
        ensure!(
            !name.is_empty(),
            "The {section} source has no tables configured for this roll."
        );
        let table = *by_name
            .get(&folded(&name))
            .with_context(|| format!("The {section} source has no rollable \"{name}\" table."))?;
        let wanted = if entry["columnFirstOf"].is_array() {
            pick(&entry["columnFirstOf"], draws)?
        } else {
            entry["column"].as_str()
        };
        let total = if let Some(from) = entry["fromStep"].as_str() {
            let Some(total) = self.totals[from].as_i64() else {
                return Ok(None);
            };
            out.rolled.push(json!({"label":table.name,"expression":table.dice,"total":total,"detail":format!("read at the {from} roll"),"table":table.name,"fromStep":from}));
            total
        } else {
            out.record(&table.name, &table.dice, draws)?
        };
        let value = book::cell(table, total, wanted)?
            .with_context(|| format!("The \"{}\" table has no result for {total}.", table.name))?;
        let column = wanted
            .or_else(|| table.columns.first().map(String::as_str))
            .unwrap_or_default()
            .to_owned();
        let rec = out.rolled.last_mut().context("Missing roll")?;
        rec["table"] = json!(table.name);
        if !column.is_empty() {
            rec["column"] = json!(column)
        }
        rec["result"] = json!(value);
        Ok(Some(ResultRow {
            table,
            column,
            total,
            value,
        }))
    }
    fn vice(&self, row: &ResultRow) -> Result<Value> {
        if let Some(v) = self
            .source
            .vices
            .iter()
            .find(|v| folded(text(&v["name"])) == folded(row.value))
        {
            return Ok(v.clone());
        }
        let mut beside = vec![];
        for name in &row.table.columns {
            let value = book::cell(row.table, row.total, Some(name))?.unwrap_or_default();
            if value != row.value {
                beside.push(value)
            }
        }
        Ok(
            json!({"name":row.value,"triggers":beside.first().copied().unwrap_or_default(),"satisfying":beside.get(1).copied().unwrap_or_default()}),
        )
    }
    pub(super) fn table(&self, out: &mut Outcome, draws: &mut Draws) -> Result<()> {
        let step = self.step;
        let section = text(&step["section"]);
        let tables = self.source.book.in_section(section);
        let mut offers = vec![];
        let mut lines = vec![];
        let mut result = None;
        for entry in list(&step["tables"]) {
            let Some(row) = self.row(out, draws, entry, section, &tables)? else {
                continue;
            };
            result = Some(row.total);
            if let Some(k) = entry["field"].as_str() {
                let vice =
                    crate::composition::sheets::fields(&self.source.system["characterSheet"])
                        .any(|v| v["key"] == k && v["kind"] == "vices");
                if vice {
                    out.stow.push(json!({"key":k,"items":[self.vice(&row)?]}))
                } else {
                    out.set.insert(k.into(), json!(row.value));
                }
            }
            let desc = step
                .get("joinInto")
                .map(|v| joined(v, row.table, &row.column, row.value));
            if entry["stowInto"].is_string() || step["entryInto"].is_object() {
                offers
                    .push(json!({"text":row.value,"listKey":entry["stowInto"],"description":desc}));
            }
            if let Some(line) = desc.filter(|s| !s.is_empty()) {
                lines.push(line)
            }
        }
        if let Some(total) = result {
            join(out, &step["joinInto"], lines);
            if !offers.is_empty() {
                out.extra
                    .insert("candidates".into(), self.candidates(offers));
            }
            if list(&step["tables"]).len() == 1 {
                out.extra.insert("total".into(), json!(total));
            }
        } else {
            out.extra.insert("skipped".into(), json!(true));
        }
        Ok(())
    }
    pub(super) fn packet(&self, out: &mut Outcome, draws: &mut Draws) -> Result<()> {
        let step = self.step;
        let section = text(&step["under"]);
        let book = self.source.book;
        let tables = book.packet(step);
        let options = book::options(&book.markdown, &tables, step);
        let id = text(&step["id"]);
        ensure!(
            !options.is_empty(),
            "The rules have no sections under \"{section}\"."
        );
        let by_name = |name: &str| {
            options
                .iter()
                .find(|v| folded(text(&v["name"])) == folded(name))
        };
        let chosen = if let Some(choice) = self.input["choice"].as_str().filter(|s| !s.is_empty()) {
            by_name(choice).with_context(|| {
                format!("\"{choice}\" is not one of the sections under \"{section}\".")
            })?
        } else {
            let draw = book.draw(step);
            let expr = draw
                .map(|t| t.dice.as_str())
                .or_else(|| step["dice"].as_str())
                .with_context(|| format!("The \"{id}\" step is chosen rather than rolled."))?;
            let total = out.record(text(&step["label"]), expr, draws)?;
            let chosen = if let Some(draw) = draw {
                draw.rows
                    .iter()
                    .find(|row| (row.min..=row.max).contains(&total))
                    .and_then(|r| r.cells.first())
                    .and_then(|s| by_name(s))
            } else {
                options.get(total.saturating_sub(1) as usize)
            };
            out.extra.insert("total".into(), json!(total));
            chosen.with_context(|| {
                format!(
                    "The \"{id}\" step rolled {total} on {}, and \"{section}\" has {} sections.",
                    step["dice"].as_str().unwrap_or("undefined"),
                    options.len()
                )
            })?
        };
        if let Some(k) = step["into"]["field"].as_str() {
            out.set.insert(k.into(), chosen["name"].clone());
        }
        let target = &step["into"]["joinInto"];
        let mut lines = vec![];
        let offer = |value: &str| json!({"text":value,"listKey":step["listKey"]});
        let mut offers = strings(&chosen["gear"]).map(offer).collect::<Vec<_>>();
        if step["rollTablesUnder"] != false {
            for (i, table) in list(&chosen["tables"]).iter().enumerate() {
                let mut entry = json!({"table":table["name"]});
                if let Some(reuse) = list(&step["reuse"]).iter().find(|v| v["position"] == i + 1) {
                    entry["fromStep"] = reuse["fromStep"].clone()
                }
                if let Some(row) = self.row(out, draws, &entry, section, &tables)? {
                    if target.is_object() {
                        lines.push(joined(target, row.table, &row.column, row.value))
                    }
                    if step["offerTableResults"] == true {
                        offers.push(offer(row.value))
                    }
                }
            }
        }
        join(out, target, lines);
        out.extra.insert("chosen".into(), chosen["name"].clone());
        out.extra
            .insert("candidates".into(), self.candidates(offers));
        Ok(())
    }
}
