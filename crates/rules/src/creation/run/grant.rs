use super::*;
fn draw<'a>(
    out: &mut Outcome,
    draws: &mut Draws,
    expression: &str,
    label: &str,
    options: &'a [Value],
) -> Result<&'a Value> {
    let d = expression.to_ascii_lowercase();
    let sides = d
        .strip_prefix("1d")
        .or_else(|| d.strip_prefix('d'))
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(0);
    ensure!(
        sides > 0 && !options.is_empty() && sides.is_multiple_of(options.len()),
        "The equipment die must divide evenly among its choices."
    );
    let n = out.record(label, expression, draws)?;
    let index = n.saturating_sub(1) as usize / (sides / options.len());
    options
        .get(index)
        .context("Choose a set available to the current group.")
}
impl Step<'_> {
    pub(super) fn grant(&self, out: &mut Outcome, draws: &mut Draws) -> Result<()> {
        let s = self.step;
        if let Some(rule) = s.get("entryChoices") {
            let options = ledger::eligible(rule, self.sheet, self.records);
            let selected = strings(&self.input["selectedEntries"]).collect::<Vec<_>>();
            let marked = strings(&self.input["markedEntries"]).collect::<Vec<_>>();
            let Some(options) = options
                .filter(|_| self.input["selectedEntries"].is_array() && s["entryInto"].is_object())
            else {
                bail!("Complete the required choices before selecting entries.")
            };
            let maximum = rule["maximum"].as_u64().unwrap_or(0);
            ensure!(
                selected.len() as u64 <= maximum
                    && selected.iter().collect::<HashSet<_>>().len() == selected.len()
                    && selected.iter().all(|s| options.contains(s)),
                "Choose up to {maximum} distinct eligible entries."
            );
            ensure!(
                marked.len() <= ledger::limit(rule, self.sheet)
                    && marked.iter().collect::<HashSet<_>>().len() == marked.len()
                    && marked.iter().all(|s| selected.contains(s)),
                "Mark only selected entries, within the current allowance."
            );
            out.stow.push(json!({"key":s["entryInto"]["field"],"items":ledger::entries(rule,&selected,&marked)}));
        }
        let mut rolls = list(&s["roll"]).iter().collect::<Vec<_>>();
        if let Some(loadouts) = s.get("loadouts") {
            let key = render(&self.sheet[text(&loadouts["field"])]);
            let group = loadouts["groups"]
                .get(&key)
                .context("Choose the group that supplies this equipment first.")?;
            let expr = text(&loadouts["dice"]);
            let sets = list(&group["sets"]);
            let set = if let Some(choice) = self.input.get("choice") {
                sets.iter()
                    .find(|v| v["name"] == *choice)
                    .context("Choose a set available to the current group.")?
            } else {
                draw(out, draws, expr, text(&s["label"]), sets)?
            };
            out.extra.insert("chosen".into(), set["name"].clone());
            for name in keys(&set["lists"]) {
                let mut items = vec![];
                for item in list(&set["lists"][name]) {
                    items.push(if item.is_string() {
                        item
                    } else {
                        draw(
                            out,
                            draws,
                            expr,
                            &strings(item).collect::<Vec<_>>().join(" / "),
                            list(item),
                        )?
                    })
                }
                out.stow.push(json!({"key":name,"items":items}));
            }
            rolls.extend(list(&group["roll"]));
        }
        if !list(&s["items"]).is_empty() && s["listKey"].is_string() {
            out.stow
                .push(json!({"key":s["listKey"],"items":change::fixed(s,self.source.stock)}))
        }
        for roll in rolls {
            let n = out.record(text(&roll["label"]), text(&roll["dice"]), draws)?;
            let k = text(&roll["field"]);
            if s["loadouts"].is_object() {
                let sum = out
                    .add
                    .get(k)
                    .and_then(Value::as_i64)
                    .unwrap_or_default()
                    .saturating_add(n);
                out.add.insert(k.into(), json!(sum));
            } else {
                out.set.insert(k.into(), json!(n));
            }
        }
        let mut offers = strings(&s["reviewFrom"])
            .flat_map(|id| list(&self.records[id]["candidates"]))
            .cloned()
            .collect::<Vec<_>>();
        // Preserve the catalogue ID and the reviewed variant separately.
        if self.source.system["id"] == "boy-problems"
            && s["id"] == "kit"
            && let Some(choice) = self.input["choice"].as_str()
        {
            let chosen = choice.trim();
            if self.sheet["role"] == "The Grifter" {
                ensure!(
                    offers.len() == 1
                        && offers[0]["itemId"] == "boy-problems/pocketknife"
                        && matches!(chosen, "Pocketknife" | "Laser pocketknife"),
                    "Choose a regular or laser pocketknife for the Grifter."
                );
            } else {
                ensure!(
                    self.sheet["role"] == "The Leader"
                        && offers.len() == 1
                        && offers[0]["itemId"] == "boy-problems/something-cool"
                        && !chosen.is_empty()
                        && !chosen.contains(['\r', '\n']),
                    "Choose one accessory for the Leader."
                );
            }
            offers[0]["label"] = json!(chosen);
            out.extra.insert("chosen".into(), json!(chosen));
        }
        if !offers.is_empty() {
            out.extra.insert("candidates".into(), Value::Array(offers));
        }
        Ok(())
    }
}
