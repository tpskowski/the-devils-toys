//! Plan B votes bind to persistent character identities. A change in the
//! active roster invalidates an outstanding vote, even within the same shot.
use super::*;
const LEDGER: &str = "$director.core.plan-b";
const OPTIONS: [&str; 3] = ["backup", "bullet", "bluff"];
struct State {
    ledger: Vec<Value>,
    campaign: Value,
    mission: String,
    shot: String,
    shot_key: String,
    spent: Vec<Value>,
    shot_spent: bool,
    replaced: bool,
}
impl State {
    fn read(g: &Game, state: &Value) -> Result<Self> {
        let ledger = list(&stored(g, "ledger", &state[LEDGER], json!([]))?).to_vec();
        let mission = text(&state["mission"]).trim().to_owned();
        let shot = text(&state["shot"]).trim().to_owned();
        let key = mission.to_lowercase();
        let shot_key = shot.to_lowercase();
        let campaign = ledger
            .iter()
            .find(|c| c["key"] == key)
            .cloned()
            .unwrap_or_else(|| {
                let legacy = OPTIONS
                    .iter()
                    .filter(|k| ledger.is_empty() && state[**k] == true)
                    .collect::<Vec<_>>();
                json!({"key":key,"legacy":legacy,"uses":[]})
            });
        let mut spent = vec![];
        for option in list(&campaign["legacy"])
            .iter()
            .chain(list(&campaign["uses"]).iter().map(|u| &u["option"]))
        {
            if !spent.contains(option) {
                spent.push(option.clone())
            }
        }
        let shot_spent = list(&campaign["uses"])
            .iter()
            .any(|u| text(&u["shot"]).to_lowercase() == shot_key);
        let replaced = OPTIONS.iter().any(|&k| {
            state
                .get(format!("planB.{k}"))
                .is_some_and(|v| v != "" && v != k)
        });
        Ok(Self {
            ledger,
            campaign,
            mission,
            shot,
            shot_key,
            spent,
            shot_spent,
            replaced,
        })
    }
    fn active(&self) -> bool {
        !self.mission.is_empty() && !self.shot.is_empty() && !self.replaced
    }
}
pub(in crate::game) fn sync(g: &Game, state: &mut Value) -> Result<()> {
    if state.get(LEDGER).is_none() {
        return Ok(());
    }
    let current = State::read(g, state)?;
    if !current.replaced {
        for k in OPTIONS {
            state[k] = json!(current.spent.contains(&json!(k)))
        }
    }
    Ok(())
}
#[derive(Default)]
struct Participants {
    actor: Value,
    locked: bool,
    voters: Vec<Value>,
    proposal: Value,
}
fn participants(g: &Game, world: &World, state: &State) -> Result<Participants> {
    let mut p = Participants::default();
    if !state.active() {
        return Ok(p);
    }
    let identities = api::rows(
        g.db,
        "SELECT p.character_id,p.identity FROM core_plan_b_heroes p JOIN memberships m ON m.active_character_id=p.character_id WHERE m.room_id=?",
        [g.room()],
    )?;
    for hero in party(g, world)? {
        let mut data = api::select(&hero.row, &["id", "name"]);
        if let Some(k) = identities.iter().find(|k| k["character_id"] == hero.id()) {
            data["identity"] = k["identity"].clone()
        }
        let locked = !data["identity"].is_null()
            && list(&state.campaign["uses"])
                .iter()
                .any(|u| u["heroIdentity"] == data["identity"]);
        if hero.row["owner_account_id"] == g.user.id {
            p.actor = data.clone();
            p.locked = locked
        }
        if !locked {
            p.voters.push(data)
        }
    }
    let proposal = &state.campaign["proposal"];
    let saved = list(&proposal["voters"]);
    if proposal["shotKey"] == state.shot_key
        && saved.len() == p.voters.len()
        && p.voters.iter().all(|h| saved.contains(&h["identity"]))
    {
        p.proposal = proposal.clone()
    }
    Ok(p)
}
fn identity(g: &Game, hero: &Value) -> Result<Value> {
    if let Some(id) = hero.get("identity") {
        return Ok(id.clone());
    }
    let id = uuid::Uuid::new_v4().to_string();
    g.db.execute(
        "INSERT INTO core_plan_b_heroes(character_id,identity) VALUES(?,?)",
        params![n(&hero["id"]), id],
    )?;
    Ok(json!(id))
}
pub(in crate::game) fn view(g: &Game, world: &World, gm: bool, state: &Value) -> Result<Value> {
    let s = State::read(g, state)?;
    let participants = participants(g, world, &s)?;
    let p = &participants.proposal;
    let actor = &participants.actor;
    let history = list(&s.campaign["uses"])
        .iter()
        .map(|u| api::select(u, &["option", "shot", "description", "beneficiary"]))
        .collect::<Vec<_>>();
    let mut v = json!({"mission":s.mission,"shot":s.shot,"spent":s.spent,"shotSpent":s.shot_spent,"replaced":s.replaced,"managed":!s.ledger.is_empty(),"lockedOut":participants.locked,"history":history});
    if actor.is_object() {
        v["heroName"] = actor["name"].clone()
    }
    if !p.is_null() {
        let agreed = list(&p["agreed"]);
        let voters = participants
            .voters
            .iter()
            .map(|h| json!({"name":h["name"],"agreed":agreed.contains(&h["identity"])}))
            .collect::<Vec<_>>();
        v["proposal"] = json!({"option":p["option"],"description":p["description"],"voters":voters,"yourVote":agreed.contains(&actor["identity"]),"canCancel":gm||actor["identity"]==p["owner"]})
    }
    Ok(v)
}
fn change(g: &Game, world: &World, gm: bool, b: &Value, s: &mut State) -> Result<Option<Value>> {
    let stale = || conflict("This Plan B proposal is no longer available.");
    if s.mission.is_empty() || s.shot.is_empty() {
        return Err(conflict(
            "Name the Mission and Current Shot before activating a Plan B.",
        ));
    }
    if s.replaced {
        return Err(conflict(
            "Use the table’s rules for the selected replacement Plan Bs.",
        ));
    }
    if s.shot_spent {
        return Err(conflict("This Shot already used a Plan B."));
    }
    let Participants {
        actor,
        locked,
        voters,
        mut proposal,
    } = participants(g, world, s)?;
    let operation = text(&b["type"]);
    let mut activation = None;
    if operation == "cancel" {
        if proposal.is_null() {
            return Err(stale());
        }
        if !gm && actor["identity"] != proposal["owner"] {
            return Err(reject(
                403,
                "Only the proposer or Director can withdraw it.",
            ));
        }
        s.campaign.as_object_mut().unwrap().remove("proposal");
        return Ok(None);
    }
    if !actor.is_object() || locked {
        return Err(reject(
            403,
            "An eligible active Hero is required to activate or agree to a Plan B.",
        ));
    }
    if operation == "vote" {
        if proposal.is_null()
            || actor["identity"].is_null()
            || s.spent.contains(&proposal["option"])
        {
            return Err(stale());
        }
        let agreed = proposal["agreed"]
            .as_array_mut()
            .context("Invalid proposal")?;
        agreed.retain(|v| *v != actor["identity"]);
        if b["agree"] == true {
            agreed.push(actor["identity"].clone())
        }
    } else {
        if s.spent.contains(&b["option"]) {
            return Err(conflict(
                "This Plan B has already been spent in this campaign.",
            ));
        }
        if operation == "solo" {
            activation = Some(
                json!({"option":b["option"],"shot":s.shot,"description":b["description"],"heroIdentity":identity(g,&actor)?,"beneficiary":actor["name"]}),
            )
        } else {
            if !proposal.is_null() {
                return Err(conflict(
                    "Finish or withdraw the current proposal before making another.",
                ));
            }
            let owner = identity(g, &actor)?;
            let keys = voters
                .iter()
                .map(|h| {
                    if h["id"] == actor["id"] {
                        Ok(owner.clone())
                    } else {
                        identity(g, h)
                    }
                })
                .collect::<Result<Vec<_>>>()?;
            proposal = json!({"option":b["option"],"description":b["description"],"shotKey":s.shot_key,"owner":owner,"voters":keys,"agreed":[owner]});
        }
    }
    if activation.is_none()
        && proposal.is_object()
        && list(&proposal["voters"])
            .iter()
            .all(|id| list(&proposal["agreed"]).contains(id))
    {
        activation = Some(
            json!({"option":proposal["option"],"shot":s.shot,"description":proposal["description"]}),
        )
    }
    if let Some(ref a) = activation {
        s.campaign["uses"]
            .as_array_mut()
            .context("Missing uses")?
            .push(a.clone());
        s.campaign.as_object_mut().unwrap().remove("proposal");
    } else {
        s.campaign["proposal"] = proposal
    }
    Ok(activation)
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    const MESSAGE: &str = "Core Plan B is unavailable here.";
    let (world, gm) = page(g, MESSAGE)?;
    if !g.feature(g.room(), devils_contracts::SystemRuleFeature::PlanB)? {
        return Err(missing(MESSAGE));
    }
    if g.method() == "GET" {
        let (state, revision, _) = group::stored(g.db, g.room())?;
        return Ok(Output::ok(
            json!({"view":view(g,&world,gm,&state)?,"revision":revision}),
        ));
    }
    let b = input(g, "plan", "Choose a Plan B and describe what it does.")?;
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    let (mut state, rev, _) = group::stored(g.db, g.room())?;
    if b["revision"] != rev {
        return Err(conflict("The group changed. Review Plan B and try again."));
    }
    let mut s = State::read(g, &state)?;
    let activated = change(g, &world, gm, &b, &mut s)?;
    s.ledger.retain(|c| c["key"] != s.campaign["key"]);
    s.ledger.push(s.campaign);
    state[LEDGER] = Value::Array(s.ledger);
    sync(g, &mut state)?;
    let (revision, _) = group::store(g.db, g.room(), &state)?;
    let message = if let Some(a) = activated {
        let option = match text(&a["option"]) {
            "backup" => "Backup",
            "bullet" => "Bullet",
            _ => "Bluff",
        };
        let name = a["beneficiary"].as_str().unwrap_or("the group");
        Some(chat::insert(
            g,
            "system",
            &format!("Plan B — {option} activated for {name}."),
            a["description"].as_str(),
        )?)
    } else {
        None
    };
    tx.commit()?;
    if let Some(ref m) = message {
        broadcast(g, m)
    }
    send(g, ServerEvent::GroupUpdated);
    Ok(Output::ok(
        json!({"view":view(g,&world,gm,&state)?,"revision":revision}),
    ))
}
