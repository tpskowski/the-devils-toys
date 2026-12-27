//! In-game time uses uniform months and a signed year line. Euclidean division
//! keeps weeks and repeating events aligned before the beginning of year one.
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
#[cfg_attr(feature = "bindings", derive(ts_rs::TS), ts(rename = "RoomCalendar"))]
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Calendar {
    pub revision: i64,
    pub year: i64,
    /// Zero-based index into the names of months. Calendar days start at one.
    pub month: i64,
    pub day: i64,
    pub segments_per_day: i64,
    pub segment: i64,
    pub days_per_week: i64,
    pub days_per_month: i64,
    pub day_names: Vec<String>,
    pub month_names: Vec<String>,
    pub segment_names: Vec<String>,
    pub events: Vec<Event>,
}
#[cfg_attr(
    feature = "bindings",
    derive(ts_rs::TS),
    ts(rename = "CalendarEventCadence")
)]
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Cadence {
    Once,
    Holiday,
    Weekly,
    Biweekly,
    Monthly,
    Interval,
}
#[cfg_attr(feature = "bindings", derive(ts_rs::TS), ts(rename = "CalendarEvent"))]
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub id: String,
    pub name: String,
    pub cadence: Cadence,
    /// Weekly events use a one-based weekday. Others use a day of the month, including the anchor date for repeating cycles.
    pub day: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "bindings", ts(optional))]
    pub month: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "bindings", ts(optional))]
    /// Year of the event or the anchor date for an interval or biweekly cycle.
    pub start_year: Option<i64>,
    pub interval_days: i64,
    pub duration_days: i64,
    /// GM-only events are omitted entirely from player views.
    pub hidden: bool,
}
impl Default for Calendar {
    fn default() -> Self {
        Self{
            revision:0,year:1,month:0,day:1,segments_per_day:1,segment:0,days_per_month:30,days_per_week:7,
            day_names:"Monday Tuesday Wednesday Thursday Friday Saturday Sunday".split_whitespace().map(String::from).collect(),
            month_names:"January February March April May June July August September October November December".split_whitespace().map(String::from).collect(),
            segment_names:vec![],events:vec![],
        }
    }
}
fn check_list(names: &mut [String], lo: usize, hi: usize) -> Result<()> {
    ensure!(
        (lo..=hi).contains(&names.len()),
        "Invalid number of calendar labels."
    );
    for label in names {
        *label = label.trim().to_owned();
        ensure!(
            (1..=40).contains(&label.encode_utf16().count()),
            "Invalid calendar label."
        );
    }
    Ok(())
}
impl Calendar {
    pub fn parse(mut value: Value) -> Result<Self> {
        let segments = value["segmentNames"]
            .as_array()
            .map_or(1, |v| v.len().max(1));
        let obj = value.as_object_mut().context("Expected a calendar.")?;
        obj.entry("segmentsPerDay").or_insert(json!(segments));
        obj.entry("revision").or_insert(json!(0));
        let week = obj.get("daysPerWeek").and_then(Value::as_i64).unwrap_or(7);
        for event in obj
            .get_mut("events")
            .and_then(Value::as_array_mut)
            .into_iter()
            .flatten()
        {
            let data = event.as_object_mut().context("Invalid calendar event.")?;
            if data.get("cadence").and_then(Value::as_str) == Some("biweekly")
                && !data.contains_key("startYear")
            {
                data.insert("startYear".into(), json!(1));
                data.insert("month".into(), json!(0));
            }
            ensure!(
                ["month", "startYear"]
                    .iter()
                    .all(|key| !data.get(*key).is_some_and(Value::is_null)),
                "Invalid event date."
            );
            data.entry("intervalDays").or_insert(json!(week));
            data.entry("durationDays").or_insert(json!(1));
            data.entry("hidden").or_insert(json!(false));
        }
        let mut c: Calendar = serde_json::from_value(value)?;
        ensure!(
            (0..=9_007_199_254_740_991).contains(&c.revision)
                && (-99999..=99999).contains(&c.year)
                && (0..100).contains(&c.month)
                && (1..=400).contains(&c.day)
                && (0..100).contains(&c.segment)
                && (1..=100).contains(&c.segments_per_day)
                && (1..=20).contains(&c.days_per_week)
                && (1..=400).contains(&c.days_per_month),
            "That calendar has an invalid date or length."
        );
        check_list(&mut c.day_names, 1, 20)?;
        check_list(&mut c.month_names, 1, 100)?;
        check_list(&mut c.segment_names, 0, 100)?;
        ensure!(
            c.events.len() <= 500,
            "This calendar already has the maximum number of entries."
        );
        for e in &mut c.events {
            e.name = e.name.trim().to_owned();
            ensure!(
                (1..=80).contains(&e.id.encode_utf16().count())
                    && (1..=100).contains(&e.name.encode_utf16().count())
                    && (1..=400).contains(&e.day)
                    && (1..=400).contains(&e.interval_days)
                    && (1..=400).contains(&e.duration_days)
                    && e.month.is_none_or(|m| (0..100).contains(&m))
                    && e.start_year.is_none_or(|n| (-99999..=99999).contains(&n)),
                "Invalid calendar event."
            );
        }
        c.month %= c.month_names.len() as i64;
        c.day = c.day.min(c.days_per_month);
        c.segment %= c.segments_per_day;
        Ok(c)
    }
    pub fn read(encoded: Option<&str>) -> Self {
        encoded
            .and_then(|s| serde_json::from_str(s).ok())
            .and_then(|input| Self::parse(input).ok())
            .unwrap_or_default()
    }
    pub fn visible(&self, gm: bool) -> Self {
        let mut view = self.clone();
        if !gm {
            view.events.retain(|e| !e.hidden);
        }
        view
    }
    pub fn view(&self, gm: bool) -> Value {
        json!(self.visible(gm))
    }
    pub fn index(&self, year: i64, month: i64, day: i64) -> i64 {
        ((year - 1) * self.month_names.len() as i64 + month) * self.days_per_month + day - 1
    }
    pub fn date_at(&self, index: i64) -> (i64, i64, i64) {
        let period = self.month_names.len() as i64 * self.days_per_month;
        (
            index.div_euclid(period) + 1,
            index.rem_euclid(period) / self.days_per_month,
            index.rem_euclid(self.days_per_month) + 1,
        )
    }
    /// Use a single date conversion even when advancing a million days.
    pub fn advance(&mut self, segments: u32) {
        let next = self.segment + i64::from(segments);
        self.segment = next % self.segments_per_day;
        let days = next / self.segments_per_day;
        (self.year, self.month, self.day) =
            self.date_at(self.index(self.year, self.month, self.day) + days);
    }
    pub fn message(&self) -> String {
        let suffix = match (self.day % 100, self.day % 10) {
            (11..=13, _) => "th",
            (_, 1) => "st",
            (_, 2) => "nd",
            (_, 3) => "rd",
            _ => "th",
        };
        let segment = if self.segments_per_day > 1 {
            let name = self
                .segment_names
                .get(self.segment as usize)
                .cloned()
                .unwrap_or_else(|| {
                    format!("segment {} of {}", self.segment + 1, self.segments_per_day)
                });
            format!("{name}, ")
        } else {
            String::new()
        };
        format!(
            "It is now {segment}{} {}{suffix}, {}.",
            self.month_names[self.month as usize], self.day, self.year
        )
    }
    pub fn events_on(&self, year: i64, month: i64, day: i64) -> Vec<Value> {
        let current = self.index(year, month, day);
        self.events
            .iter()
            .filter_map(|e| {
                // For regular cycles compute the most recent start directly, even
                // when the duration is longer than the repeat period.
                let first = self.index(e.start_year.unwrap_or(1), e.month.unwrap_or(0), e.day);
                let ago = match e.cadence {
                    Cadence::Once
                        if self.date_at(first)
                            == (e.start_year.unwrap_or(1), e.month.unwrap_or(0), e.day) =>
                    {
                        current - first
                    }
                    Cadence::Interval => (current - first).rem_euclid(e.interval_days),
                    Cadence::Biweekly => (current - first).rem_euclid(2 * self.days_per_week),
                    Cadence::Weekly if e.day <= self.days_per_week => {
                        (current - e.day + 1).rem_euclid(self.days_per_week)
                    }
                    Cadence::Monthly if e.day <= self.days_per_month => {
                        (current - e.day + 1).rem_euclid(self.days_per_month)
                    }
                    Cadence::Holiday
                        if e.day <= self.days_per_month
                            && e.month.unwrap_or(0) < self.month_names.len() as i64 =>
                    {
                        (current - first)
                            .rem_euclid(self.month_names.len() as i64 * self.days_per_month)
                    }
                    _ => return None,
                };
                (ago >= 0 && ago < e.duration_days).then(|| json!({"event":e,"dayOfRun":ago+1}))
            })
            .collect()
    }
}
pub(super) fn evaluate(op: &str, args: &Value) -> Result<Value> {
    let mut c = Calendar::parse(args[0].clone())?;
    Ok(match op {
        "calendar.read" => json!(c),
        "calendar.view" => c.view(args[1] == "gm"),
        "calendar.advance" => {
            c.advance(args.get(1).map(u32::deserialize).transpose()?.unwrap_or(1));
            json!(c)
        }
        "calendar.message" => json!(c.message()),
        "calendar.events" => {
            let n = |i: usize| {
                args[i]
                    .as_i64()
                    .filter(|v| (-1_000_000..=1_000_000).contains(v))
                    .context("Bad date")
            };
            json!(c.events_on(n(1)?, n(2)?, n(3)?))
        }
        _ => anyhow::bail!("Unknown calendar operation"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dates_round_trip_before_and_after_epoch() {
        let c = Calendar::default();
        for n in -1000..1000 {
            let (y, m, d) = c.date_at(n);
            assert_eq!(c.index(y, m, d), n);
        }
    }
    #[test]
    fn read_legacy_and_filter_hidden() {
        let mut c = json!(Calendar::default());
        c["events"] = json!([{"id":"a","name":"Always","cadence":"biweekly","day":3},{"id":"b","name":"Quiet","cadence":"weekly","day":2,"hidden":true}]);
        c["segmentNames"] = json!(["Day", "Night"]);
        c.as_object_mut().unwrap().remove("segmentsPerDay");
        let mut c = Calendar::parse(c).unwrap();
        assert_eq!(c.events[0].start_year, Some(1));
        assert_eq!(c.events_on(1, 0, 17).len(), 1);
        assert_eq!(c.view(false)["events"].as_array().unwrap().len(), 1);
        c.advance(1);
        assert_eq!(c.message(), "It is now Night, January 1st, 1.");
    }
}
