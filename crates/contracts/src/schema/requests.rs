use super::*;

pub fn requests() -> HashMap<&'static str, Shape> {
    HashMap::from([
        ("account.login", account_login()),
        ("account.setup", account_setup()),
        ("account.create", account_create()),
        ("account.manage", account_manage()),
        ("account.invite", account_invite()),
        ("account.password", account_password()),
        ("account.open", account_open()),
        ("account.reset", account_reset()),
        ("roll", roll()),
        ("calendarAdvance", calendar_advance()),
        ("character", character()),
        ("linked", linked()),
        ("manual", manual()),
        ("edit", edit()),
        ("creation.roll", creation_roll()),
        ("creation.creation", creation_creation()),
        ("creation.finish", creation_finish()),
        ("sheet.shop", sheet_shop()),
        ("sheet.spend", sheet_spend()),
        ("sheet.recovery", sheet_recovery()),
        ("sheet.entry-marks", sheet_entry_marks()),
        ("sheet.advancement", sheet_advancement()),
        ("item", item()),
        ("group", group()),
        ("order", order()),
        ("obligations", obligations()),
        ("assets", assets()),
        ("sheet", sheet()),
        ("combatantAdd", combatant_add()),
        ("combatantPatch", combatant_patch()),
        ("encounterCreate", encounter_create()),
        ("encounterEdit", encounter_edit()),
        ("cards", cards()),
        ("check", check()),
        ("attack", attack()),
        ("level", level()),
        ("cast", cast()),
        ("mercurial", mercurial()),
        ("cover", cover()),
        ("protection", protection()),
        ("keep", keep()),
        ("timeout", timeout()),
        ("chase", chase()),
        ("chases", chases()),
        ("feats", feats()),
        ("featState", feat_state()),
        ("advancement", advancement()),
        ("milestone", milestone()),
        ("plan", plan()),
        ("ledger", ledger()),
        ("supporting", supporting()),
        ("roster", roster()),
    ])
}

fn account_login() -> Shape {
    strip(vec![
        ("username", string(vec![Check::Trim, min(1)])),
        ("password", nonempty()),
    ])
}

fn account_setup() -> Shape {
    strip(vec![
        ("username", string(vec![Check::Trim, min(2), max(32)])),
        ("password", new_password()),
    ])
}

fn account_create() -> Shape {
    strip(vec![
        ("username", string(vec![Check::Trim, min(2), max(32)])),
        ("password", new_password()),
        (
            "role",
            default(choices(&["admin", "gm", "player"]), json!("player")),
        ),
        ("roomId", optional(positive_integer())),
    ])
}

fn account_manage() -> Shape {
    strip(vec![
        (
            "username",
            string(vec![
                Check::Trim,
                min(2),
                max(32),
                pattern(
                    r"^[a-zA-Z0-9._-]+$",
                    false,
                    Some("Use letters, numbers, dots, dashes, or underscores."),
                ),
            ]),
        ),
        ("password", new_password()),
        (
            "role",
            default(choices(&["admin", "gm", "player"]), json!("player")),
        ),
    ])
}

fn account_invite() -> Shape {
    strip(vec![(
        "username",
        string(vec![
            Check::Trim,
            min(2),
            max(32),
            pattern(
                r"^[a-zA-Z0-9._-]+$",
                false,
                Some("Use letters, numbers, dots, dashes, or underscores."),
            ),
        ]),
    )])
}

fn account_password() -> Shape {
    strip(vec![("password", new_password())])
}

fn account_open() -> Shape {
    strip(vec![(
        "token",
        string(vec![matches(r"^[A-Za-z0-9_-]{43}$")]),
    )])
}

fn account_reset() -> Shape {
    strip(vec![
        ("token", string(vec![matches(r"^[A-Za-z0-9_-]{43}$")])),
        ("password", new_password()),
    ])
}

fn roll() -> Shape {
    strip(vec![
        ("expression", optional(string(vec![min(1), max(24)]))),
        (
            "sheetRoll",
            optional(strict(vec![
                ("id", string(vec![max(40)])),
                ("characterId", positive_integer()),
            ])),
        ),
        ("crewCharacterId", optional(positive_integer())),
        ("crewApproach", optional(choices(&["emotions", "swords"]))),
        (
            "resultMode",
            optional(choices(&["separate", "kh1", "kl1", "dh1", "dl1"])),
        ),
        (
            "customDie",
            optional(string(vec![matches(r"^[a-z][a-z0-9-]{0,31}$")])),
        ),
        ("count", optional(integer(1, 20))),
        ("private", default(Shape::Boolean, json!(false))),
        ("invisible", default(Shape::Boolean, json!(false))),
        (
            "matchingPool",
            optional(strict(vec![
                ("turn", choices(&["action", "reaction"])),
                ("gamble", default(Shape::Boolean, json!(false))),
                ("dangerous", optional(Shape::Boolean)),
                ("targetId", optional(positive_integer())),
                (
                    "shootingRisk",
                    optional(strict(vec![
                        ("melee", array(positive_integer(), None, Some(32))),
                        ("nearby", array(positive_integer(), None, Some(32))),
                    ])),
                ),
                ("chaseId", optional(uuid())),
                ("chaseActionTurn", optional(positive_integer())),
                ("chaseSpecialId", optional(uuid())),
                (
                    "treatment",
                    optional(strict(vec![("sceneId", uuid()), ("targetId", uuid())])),
                ),
                (
                    "heroHealing",
                    optional(strict(vec![
                        ("sceneId", uuid()),
                        ("targetId", positive_integer()),
                        ("condition", string(vec![min(1), max(80)])),
                    ])),
                ),
                (
                    "repair",
                    optional(strict(vec![
                        ("sceneId", uuid()),
                        (
                            "target",
                            union(vec![
                                strict(vec![
                                    ("kind", choices(&["shared", "personal"])),
                                    ("id", positive_integer()),
                                ]),
                                strict(vec![("kind", literal("object")), ("id", uuid())]),
                            ]),
                        ),
                    ])),
                ),
                (
                    "supporting",
                    optional(strict(vec![
                        ("id", uuid()),
                        (
                            "attribute",
                            choices(&["brawn", "nerves", "smooth", "focus", "crime"]),
                        ),
                    ])),
                ),
                (
                    "difficulty",
                    optional(choices(&[
                        "basic",
                        "double-basic",
                        "critical",
                        "double-critical",
                        "extreme",
                        "double-extreme",
                        "impossible",
                    ])),
                ),
                (
                    "hero",
                    optional(strict(vec![
                        ("id", positive_integer()),
                        ("attribute", string(vec![min(1), max(32)])),
                        ("skill", string(vec![min(1), max(32)])),
                        ("modifier", integer(-20, 20)),
                        ("reckless", Shape::Boolean),
                        (
                            "jamWeapon",
                            optional(strict(vec![
                                ("index", nonnegative()),
                                ("label", nonempty()),
                                ("requestId", uuid()),
                            ])),
                        ),
                        (
                            "shot",
                            optional(strict(vec![
                                ("index", nonnegative()),
                                ("label", nonempty()),
                                ("requestId", uuid()),
                                (
                                    "range",
                                    optional(choices(&[
                                        "melee",
                                        "close",
                                        "medium",
                                        "long",
                                        "out-of-range",
                                    ])),
                                ),
                                ("carefree", optional(choices(&["one-handed", "two-handed"]))),
                                (
                                    "fullAutoRange",
                                    optional(choices(&[
                                        "melee",
                                        "close",
                                        "medium",
                                        "long",
                                        "out-of-range",
                                    ])),
                                ),
                                (
                                    "second",
                                    optional(strict(vec![
                                        ("index", nonnegative()),
                                        ("label", nonempty()),
                                    ])),
                                ),
                            ])),
                        ),
                        (
                            "coveringFire",
                            optional(strict(vec![
                                ("index", nonnegative()),
                                ("label", nonempty()),
                                ("requestId", uuid()),
                                (
                                    "range",
                                    choices(&["melee", "close", "medium", "long", "out-of-range"]),
                                ),
                                ("carefree", optional(Shape::Boolean)),
                            ])),
                        ),
                        (
                            "aimWeapon",
                            optional(strict(vec![
                                ("index", nonnegative()),
                                ("label", nonempty()),
                                ("requestId", uuid()),
                            ])),
                        ),
                        ("reactionRequestId", optional(uuid())),
                        (
                            "sacrifice",
                            optional(strict(vec![
                                ("index", nonnegative()),
                                ("label", nonempty()),
                                ("requestId", uuid()),
                            ])),
                        ),
                        (
                            "adrenaline",
                            optional(strict(vec![
                                ("dice", integer(0, 6)),
                                ("clearDistracted", Shape::Boolean),
                                ("expected", integer(0, 6)),
                                ("requestId", uuid()),
                            ])),
                        ),
                    ])),
                ),
            ])),
        ),
        (
            "matchingFollowUp",
            optional(strict(vec![
                ("token", uuid()),
                ("rollerId", optional(positive_integer())),
                ("move", choices(&["reroll", "free-reroll", "all-in"])),
                ("riskFace", optional(integer(1, 6))),
            ])),
        ),
        (
            "save",
            optional(strip(vec![
                ("target", integer(1, 20)),
                ("label", trimmed(40)),
                (
                    "position",
                    choices(&["normal", "advantage", "disadvantage"]),
                ),
                (
                    "opposition",
                    optional(strict(vec![
                        ("mode", choices(&["active", "open"])),
                        ("label", trimmed(40)),
                        ("target", integer(1, 20)),
                        ("netDice", integer(-19, 19)),
                        (
                            "source",
                            optional(strict(vec![
                                ("characterId", positive_integer()),
                                ("field", string(vec![min(1), max(120)])),
                                ("use", optional(string(vec![min(1), max(120)]))),
                            ])),
                        ),
                    ])),
                ),
                (
                    "source",
                    optional(strict(vec![
                        ("characterId", positive_integer()),
                        ("field", string(vec![min(1), max(120)])),
                        ("use", optional(string(vec![min(1), max(120)]))),
                    ])),
                ),
                (
                    "pool",
                    optional(strict(vec![
                        ("favorable", nonnegative_safe_integer()),
                        ("unfavorable", nonnegative_safe_integer()),
                    ])),
                ),
            ])),
        ),
        (
            "check",
            optional(strip(vec![
                ("difficulty", number(vec![Check::Int])),
                ("label", trimmed(40)),
            ])),
        ),
        (
            "attack",
            optional(strip(vec![
                ("label", trimmed(100)),
                ("damage", trimmed(24)),
            ])),
        ),
    ])
}

fn calendar_advance() -> Shape {
    strict(vec![
        (
            "count",
            optional(number(vec![Check::Int, gt(0), at_most(1000000)])),
        ),
        (
            "unit",
            default(choices(&["segment", "day"]), json!("segment")),
        ),
    ])
}

fn character() -> Shape {
    strip(vec![
        ("name", trimmed(80)),
        (
            "sheet",
            default(
                refine(Refinement::CharacterSheet, record(text(), Shape::Unknown)),
                json!({}),
            ),
        ),
        ("startCreation", optional(Shape::Boolean)),
        ("dccFunnel", optional(Shape::Boolean)),
        (
            "dccBuildLevel",
            optional(union(vec![literal(0), literal(1), literal(2)])),
        ),
        (
            "dccManual",
            optional(record(
                string(vec![max(200)]),
                union(vec![
                    string(vec![max(200)]),
                    number(vec![
                        Check::Int,
                        at_least(-9_007_199_254_740_991.0),
                        at_most(9_007_199_254_740_991.0),
                    ]),
                ]),
            )),
        ),
        ("dccAlignment", optional(label())),
        (
            "coreHero",
            optional(strict(vec![
                ("role", string(vec![min(1), max(160)])),
                ("trope", string(vec![min(1), max(160)])),
                ("tropeAttribute", string(vec![min(1), max(40)])),
                ("age", choices(&["Young", "Adult", "Old"])),
                ("job", string(vec![Check::Trim, max(160)])),
                ("catchphrase", string(vec![Check::Trim, max(240)])),
                ("flaw", string(vec![Check::Trim, max(240)])),
                ("freeSkills", fixed(string(vec![min(1), max(40)]), 2)),
                (
                    "roleFeats",
                    array(string(vec![min(1), max(160)]), Some(1), Some(2)),
                ),
                ("tropeFeat", string(vec![min(1), max(160)])),
                ("oldFeat", optional(string(vec![min(1), max(160)]))),
                ("experience", optional(string(vec![Check::Trim, max(160)]))),
                (
                    "gear",
                    array(
                        strict(vec![
                            ("choice", nonnegative()),
                            ("name", optional(string(vec![Check::Trim, max(120)]))),
                        ]),
                        None,
                        Some(16),
                    ),
                ),
            ])),
        ),
        ("unassigned", default(Shape::Boolean, json!(false))),
        ("ruleContext", optional(rule_context())),
    ])
}

fn linked() -> Shape {
    strict(vec![
        ("modeId", nonempty()),
        ("name", trimmed(80)),
        ("ruleContext", optional(rule_context())),
        (
            "sheet",
            default(
                refine(Refinement::LinkedSheet, record(text(), Shape::Unknown)),
                json!({}),
            ),
        ),
    ])
}

fn manual() -> Shape {
    strip(vec![
        ("level", union(vec![literal(0), literal(1), literal(2)])),
        (
            "answers",
            record(
                string(vec![max(200)]),
                union(vec![
                    string(vec![max(200)]),
                    number(vec![
                        Check::Int,
                        at_least(-9_007_199_254_740_991.0),
                        at_most(9_007_199_254_740_991.0),
                    ]),
                ]),
            ),
        ),
        (
            "rollMercurialAt",
            optional(union(vec![literal(1), literal(2)])),
        ),
    ])
}

fn edit() -> Shape {
    refine(
        Refinement::Edit,
        strip(vec![
            ("name", optional(trimmed(80))),
            (
                "sheet",
                optional(refine(
                    Refinement::CharacterSheet,
                    record(text(), Shape::Unknown),
                )),
            ),
            (
                "revision",
                optional(string(vec![Check::Length { value: 64 }])),
            ),
            ("dccArmorTotalsApplied", optional(Shape::Boolean)),
            ("startingAlignment", optional(label())),
            (
                "expectedMeterCounts",
                optional(refine(
                    Refinement::CharacterSheet,
                    record(text(), Shape::Unknown),
                )),
            ),
            (
                "expectedEncounterValues",
                optional(refine(
                    Refinement::CharacterSheet,
                    record(text(), Shape::Unknown),
                )),
            ),
            (
                "expectedSharedFields",
                optional(refine(
                    Refinement::CharacterSheet,
                    record(text(), Shape::Unknown),
                )),
            ),
            ("ruleContext", optional(rule_context())),
            ("expectedRuleContext", optional(rule_context())),
        ]),
    )
}

fn creation_roll() -> Shape {
    default(
        strip(vec![
            (
                "revision",
                optional(string(vec![Check::Length { value: 64 }])),
            ),
            ("stepId", optional(string(vec![max(80)]))),
            ("choice", optional(string(vec![max(200)]))),
            ("expectedRuns", optional(nonnegative())),
            (
                "reviewedRatings",
                optional(record(text(), nullable(number(vec![Check::Finite])))),
            ),
            (
                "selectedRatings",
                optional(array(string(vec![max(120)]), None, Some(100))),
            ),
            (
                "selectedEntries",
                optional(array(string(vec![max(120)]), None, Some(100))),
            ),
            (
                "markedEntries",
                optional(array(string(vec![max(120)]), None, Some(100))),
            ),
            ("deferIfFull", optional(Shape::Boolean)),
        ]),
        json!({}),
    )
}

fn creation_creation() -> Shape {
    strict(vec![
        (
            "revision",
            optional(string(vec![Check::Length { value: 64 }])),
        ),
        ("stepId", string(vec![max(80)])),
        (
            "assign",
            optional(array(integer(-100, 1000), None, Some(20))),
        ),
        (
            "array",
            optional(array(integer(-100, 1000), None, Some(20))),
        ),
        ("text", optional(string(vec![max(2000)]))),
        (
            "take",
            optional(array(string(vec![max(400)]), None, Some(50))),
        ),
        (
            "describe",
            optional(array(string(vec![max(400)]), None, Some(50))),
        ),
        (
            "entry",
            optional(array(string(vec![max(400)]), None, Some(50))),
        ),
        ("skip", optional(Shape::Boolean)),
    ])
}

fn creation_finish() -> Shape {
    strip(vec![
        ("manual", optional(Shape::Boolean)),
        ("revision", optional(string(vec![max(64)]))),
    ])
}

fn sheet_shop() -> Shape {
    strip(vec![
        ("name", optional(trimmed(80))),
        (
            "purchases",
            record(
                text(),
                number(vec![
                    Check::Int,
                    gt(0),
                    at_least(-9_007_199_254_740_991.0),
                    at_most(9_007_199_254_740_991.0),
                ]),
            ),
        ),
    ])
}

fn sheet_spend() -> Shape {
    strict(vec![
        ("field", text()),
        ("option", text()),
        ("expected", nonnegative_safe_integer()),
        ("requestId", uuid()),
    ])
}

fn sheet_recovery() -> Shape {
    strict(vec![
        ("section", text()),
        ("option", text()),
        ("condition", optional(text())),
        ("bonuses", array(text(), None, None)),
        ("lastReport", text()),
        ("requestId", uuid()),
    ])
}

fn sheet_entry_marks() -> Shape {
    strict(vec![
        ("field", text()),
        ("expected", array(Shape::Unknown, None, None)),
        ("marked", array(nonnegative(), None, None)),
    ])
}

fn sheet_advancement() -> Shape {
    strict(vec![
        ("section", text()),
        ("ratings", record(text(), number(vec![]))),
        ("lastReport", text()),
    ])
}

fn item() -> Shape {
    strip(vec![
        ("listKey", string(vec![min(1), max(80)])),
        ("name", trimmed(120)),
        (
            "spec",
            default(string(vec![Check::Trim, max(200)]), json!("")),
        ),
        (
            "detail",
            default(string(vec![Check::Trim, max(2000)]), json!("")),
        ),
        (
            "cost",
            default(string(vec![Check::Trim, max(60)]), json!("")),
        ),
        (
            "category",
            default(string(vec![Check::Trim, max(120)]), json!("")),
        ),
    ])
}

fn group() -> Shape {
    strip(vec![
        (
            "state",
            refine(Refinement::GroupState, record(text(), Shape::Unknown)),
        ),
        ("revision", optional(nonnegative())),
        ("updatedAt", optional(nullable(text()))),
    ])
}

fn order() -> Shape {
    strip(vec![
        ("kind", choices(&["hirelings", "assets", "obligations"])),
        ("ids", array(positive_integer(), None, Some(500))),
    ])
}

fn obligations() -> Shape {
    strip(vec![
        ("name", optional(string(vec![Check::Trim, max(120)]))),
        ("owedTo", optional(string(vec![Check::Trim, max(120)]))),
        ("amount", optional(string(vec![Check::Trim, max(60)]))),
        ("details", optional(string(vec![max(4000)]))),
        ("revision", optional(nonnegative())),
    ])
}

fn assets() -> Shape {
    strip(vec![
        ("name", optional(string(vec![Check::Trim, max(120)]))),
        (
            "sheet",
            optional(refine(
                Refinement::GroupSheet,
                record(text(), Shape::Unknown),
            )),
        ),
        ("revision", optional(nonnegative())),
        ("kind", default(trimmed(40), json!("starship"))),
    ])
}

fn sheet() -> Shape {
    strip(vec![
        ("name", optional(string(vec![Check::Trim, max(120)]))),
        (
            "sheet",
            optional(refine(
                Refinement::GroupSheet,
                record(text(), Shape::Unknown),
            )),
        ),
        ("revision", optional(nonnegative())),
    ])
}

fn combatant_add() -> Shape {
    strip(vec![
        ("kind", choices(&["character", "hireling", "npc"])),
        ("characterId", optional(positive_integer())),
        ("hirelingId", optional(positive_integer())),
        ("npcId", optional(positive_integer())),
        ("catalogName", optional(trimmed(200))),
        ("catalogId", optional(trimmed(240))),
        (
            "newNpc",
            optional(strip(vec![
                ("name", trimmed(100)),
                ("notes", default(string(vec![max(10000)]), json!(""))),
                (
                    "statblock",
                    default(
                        record(text(), union(vec![text(), number(vec![])])),
                        json!({}),
                    ),
                ),
            ])),
        ),
        ("name", optional(trimmed(120))),
        ("side", optional(string(vec![min(1), max(40)]))),
        ("sortOrder", default(number(vec![Check::Int]), json!(0))),
    ])
}

fn combatant_patch() -> Shape {
    refine(
        Refinement::Nonempty,
        strict(vec![
            ("name", optional(trimmed(120))),
            ("side", optional(string(vec![min(1), max(40)]))),
            ("initiative", optional(nullable(number(vec![Check::Int])))),
            ("actsFirstTurn", optional(nullable(Shape::Boolean))),
            ("sortOrder", optional(number(vec![Check::Int]))),
            ("included", optional(Shape::Boolean)),
            ("conditions", optional(string(vec![max(2000)]))),
            (
                "npcEdit",
                optional(strip(vec![
                    ("name", trimmed(120)),
                    ("current", nullable(nonnegative())),
                    ("originalCurrent", nullable(number(vec![]))),
                    ("originalName", text()),
                    (
                        "originalFields",
                        record(text(), union(vec![number(vec![]), text()])),
                    ),
                    (
                        "fields",
                        record(text(), union(vec![number(vec![]), text()])),
                    ),
                ])),
            ),
            (
                "statblockText",
                optional(strict(vec![
                    ("key", text()),
                    ("value", string(vec![max(10000)])),
                ])),
            ),
            ("hpCurrent", optional(number(vec![Check::Int]))),
            (
                "resourceValues",
                optional(refine(
                    Refinement::Nonempty,
                    record(text(), number(vec![Check::Finite])),
                )),
            ),
            ("attributes", optional(record(text(), nonnegative()))),
            ("zoneId", optional(nullable(positive_integer()))),
            (
                "mapPosition",
                optional(nullable(strip(vec![
                    ("x", number(vec![at_least(0), at_most(1)])),
                    ("y", number(vec![at_least(0), at_most(1)])),
                ]))),
            ),
            ("criticalDamage", optional(Shape::Boolean)),
        ]),
    )
}

fn encounter_create() -> Shape {
    strip(vec![
        ("name", trimmed(120)),
        ("notes", default(string(vec![max(10000)]), json!(""))),
        ("mediaId", optional(nullable(positive_integer()))),
        (
            "individualInitiative",
            default(Shape::Boolean, json!(false)),
        ),
    ])
}

fn encounter_edit() -> Shape {
    refine(
        Refinement::Nonempty,
        strip(vec![
            ("name", optional(trimmed(120))),
            ("notes", optional(string(vec![max(10000)]))),
            ("mediaId", optional(nullable(positive_integer()))),
            ("display", optional(choices(&["map", "zones"]))),
            ("individualInitiative", optional(Shape::Boolean)),
            (
                "coreAdrenalineDelta",
                optional(union(vec![literal(-1), literal(1)])),
            ),
        ]),
    )
}

fn cards() -> Shape {
    tagged(
        "action",
        vec![
            (
                "deal",
                strict(vec![
                    ("action", literal("deal")),
                    ("drawFor", optional(positive_integer())),
                    ("revision", nonnegative()),
                    (
                        "picks",
                        optional(deck(
                            strict(vec![
                                ("combatantId", positive_integer()),
                                ("retain", optional(literal(true))),
                                ("rank", positive_integer()),
                            ]),
                            None,
                        )),
                    ),
                    (
                        "groups",
                        optional(deck(array(positive_integer(), Some(2), None), None)),
                    ),
                ]),
            ),
            (
                "keep",
                strict(vec![
                    ("action", literal("keep")),
                    ("revision", nonnegative()),
                    ("rank", positive_integer()),
                ]),
            ),
            (
                "wait",
                strict(vec![
                    ("action", literal("wait")),
                    ("revision", nonnegative()),
                    ("rank", positive_integer()),
                    ("target", positive_integer()),
                ]),
            ),
            (
                "mark",
                strict(vec![
                    ("action", literal("mark")),
                    ("combatantId", optional(positive_integer())),
                    ("revision", nonnegative()),
                    ("rank", positive_integer()),
                    ("used", nullable(choices(&["turn", "reaction"]))),
                ]),
            ),
        ],
    )
}

fn check() -> Shape {
    strip(vec![
        (
            "key",
            choices(&[
                "reflexSave",
                "fortitudeSave",
                "willSave",
                "strength",
                "agility",
                "stamina",
                "personality",
                "intelligence",
                "luck",
                "initiative",
                "sneakSilently",
                "hideInShadows",
                "pickPocket",
                "climbSheerSurfaces",
                "pickLock",
                "findTrap",
                "disableTrap",
                "forgeDocument",
                "disguiseSelf",
                "readLanguages",
                "handlePoison",
            ]),
        ),
        ("actionSides", optional(number(vec![Check::Int]))),
        ("twoHanded", optional(Shape::Boolean)),
        ("applyArmor", optional(Shape::Boolean)),
        (
            "training",
            optional(choices(&["Trained", "Untrained", "Partial"])),
        ),
        ("adjustment", optional(integer(-100, 100))),
        ("dc", optional(integer(-100, 100))),
    ])
}

fn attack() -> Shape {
    strip(vec![
        ("itemId", optional(string(vec![min(1), max(100)]))),
        ("weapon", trimmed(500)),
        ("sides", number(vec![Check::Int])),
        ("mode", choices(&["melee", "missile"])),
        ("adjustment", integer(-100, 100)),
        (
            "damage",
            union(vec![
                string(vec![pattern(
                    r"^(?:[1-9]|1\d|20)?d(?:100|66|44|30|24|20|16|14|12|10|8|7|6|5|4|3)(?:[+-]\d{1,2})?$",
                    true,
                    None,
                )]),
                string(vec![matches(r"^\d{1,3}$")]),
            ]),
        ),
        ("backstab", default(Shape::Boolean, json!(false))),
        (
            "mightyDeed",
            optional(strict(vec![
                ("name", label()),
                ("description", optional(trimmed(300))),
            ])),
        ),
        ("sameRound", default(Shape::Boolean, json!(false))),
        (
            "offhand",
            optional(strip(vec![
                ("itemId", optional(string(vec![min(1), max(100)]))),
                ("weapon", trimmed(500)),
                ("sides", number(vec![Check::Int])),
                (
                    "damage",
                    union(vec![
                        string(vec![pattern(
                            r"^(?:[1-9]|1\d|20)?d(?:100|66|44|30|24|20|16|14|12|10|8|7|6|5|4|3)(?:[+-]\d{1,2})?$",
                            true,
                            None,
                        )]),
                        string(vec![matches(r"^\d{1,3}$")]),
                    ]),
                ),
            ])),
        ),
        ("closeRange", default(Shape::Boolean, json!(false))),
        ("ac", optional(integer(-100, 100))),
    ])
}

fn level() -> Shape {
    strict(vec![
        (
            "choices",
            strict(vec![
                ("class", string(vec![min(1), max(160)])),
                ("alignment", string(vec![min(1), max(160)])),
                ("ancestry", optional(string(vec![min(1), max(160)]))),
                ("currentLevel", optional(integer(1, 100))),
                ("survivor", optional(Shape::Boolean)),
                ("hpRoll", optional(positive_integer())),
                ("luckyWeapon", optional(string(vec![Check::Trim, max(100)]))),
                ("title", optional(string(vec![Check::Trim, max(160)]))),
                ("luckySpell", optional(string(vec![Check::Trim, max(160)]))),
                ("deity", optional(string(vec![max(160)]))),
                (
                    "learnedForms",
                    optional(record(
                        string(vec![max(160)]),
                        string(vec![Check::Trim, max(160)]),
                    )),
                ),
                (
                    "wizardStarting",
                    optional(array(string(vec![min(1), max(160)]), None, Some(20))),
                ),
                ("divineGrants", optional(array(label(), None, Some(20)))),
                (
                    "divineGrantsByLevel",
                    optional(array(array(label(), None, Some(20)), None, Some(5))),
                ),
                ("seed", string(vec![matches(r"^[a-f0-9]{32}$")])),
            ]),
        ),
        ("rollMercurial", optional(Shape::Boolean)),
        (
            "studySpell",
            optional(strip(vec![
                ("name", string(vec![min(1), max(160)])),
                ("rank", integer(1, 5)),
            ])),
        ),
        (
            "confirm",
            optional(string(vec![Check::Length { value: 64 }])),
        ),
    ])
}

fn cast() -> Shape {
    strict(vec![
        ("spell", trimmed(200)),
        ("sides", positive_integer()),
        ("adjustment", integer(-100, 100)),
        ("target", optional(label())),
        ("reverse", default(Shape::Boolean, json!(false))),
        (
            "draftId",
            optional(string(vec![matches(r"^[a-f0-9]{32}$")])),
        ),
        (
            "karmic",
            optional(record(string(vec![matches(r"^[0-9]+$")]), integer(-5, 5))),
        ),
        (
            "burn",
            optional(strict(vec![
                ("strength", integer(0, 100)),
                ("agility", integer(0, 100)),
                ("stamina", integer(0, 100)),
            ])),
        ),
    ])
}

fn mercurial() -> Shape {
    strict(vec![
        ("spell", trimmed(200)),
        ("index", nonnegative()),
        (
            "draftId",
            optional(string(vec![matches(r"^[a-f0-9]{32}$")])),
        ),
        ("sourceId", optional(positive_integer())),
        ("option", nonnegative()),
        ("expectedEffect", optional(string(vec![max(200)]))),
        ("targetBonus", default(integer(-100, 100), json!(0))),
        (
            "creature",
            default(string(vec![Check::Trim, max(100)]), json!("")),
        ),
        ("lacksSpell", default(Shape::Boolean, json!(false))),
        (
            "expression",
            default(
                string(vec![matches(r"^\d{0,2}d\d{1,3}([+-]\d{1,2})?$")]),
                json!("1d6"),
            ),
        ),
    ])
}

fn cover() -> Shape {
    strict(vec![
        ("targetId", positive_integer()),
        ("recipientId", positive_integer()),
        ("actionTurn", nonnegative()),
        ("level", choices(&["none", "partial", "total"])),
    ])
}

fn protection() -> Shape {
    strict(vec![
        ("token", uuid()),
        ("request", optional(Shape::Boolean)),
    ])
}

fn keep() -> Shape {
    strict(vec![
        ("token", uuid()),
        (
            "difficulty",
            optional(choices(&[
                "basic",
                "double-basic",
                "critical",
                "double-critical",
                "extreme",
                "double-extreme",
                "impossible",
            ])),
        ),
        ("applyGamble", optional(Shape::Boolean)),
        ("applyShootingGamble", optional(Shape::Boolean)),
        ("applyDanger", optional(Shape::Boolean)),
        ("damageControl", optional(integer(0, 18))),
        ("applyAttack", optional(Shape::Boolean)),
        ("attackHitLimit", optional(integer(1, 27))),
        ("combo", optional(integer(1, 6))),
        ("punchReload", optional(Shape::Boolean)),
        (
            "coverMove",
            optional(strict(vec![
                ("level", choices(&["none", "partial", "total"])),
                ("recipients", array(positive_integer(), Some(1), Some(2))),
            ])),
        ),
        ("supportingLoss", optional(Shape::Boolean)),
        (
            "protect",
            optional(array(
                strict(vec![("id", uuid()), ("count", integer(1, 2))]),
                None,
                Some(27),
            )),
        ),
        ("rollerId", optional(positive_integer())),
        ("useDefaults", optional(Shape::Boolean)),
    ])
}

fn timeout() -> Shape {
    tagged(
        "type",
        vec![
            (
                "start",
                strict(vec![
                    ("type", literal("start")),
                    ("showdown", Shape::Boolean),
                    ("newDay", optional(Shape::Boolean)),
                ]),
            ),
            (
                "record",
                strict(vec![
                    ("type", literal("record")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                    ("kind", choices(&["investigate", "fix", "shop", "work"])),
                    ("detail", optional(string(vec![Check::Trim, max(160)]))),
                ]),
            ),
            (
                "heal",
                strict(vec![
                    ("type", literal("heal")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                    ("targetId", positive_integer()),
                    ("condition", string(vec![min(1), max(80)])),
                ]),
            ),
            (
                "add-repair",
                strict(vec![
                    ("type", literal("add-repair")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                    ("name", trimmed(100)),
                    (
                        "difficulty",
                        optional(choices(&[
                            "basic",
                            "double-basic",
                            "critical",
                            "double-critical",
                            "extreme",
                            "double-extreme",
                            "impossible",
                        ])),
                    ),
                ]),
            ),
            (
                "remove-repair",
                strict(vec![
                    ("type", literal("remove-repair")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                    ("id", uuid()),
                ]),
            ),
            (
                "fix-object",
                strict(vec![
                    ("type", literal("fix-object")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                    ("id", uuid()),
                ]),
            ),
            (
                "new-recovery-day",
                strict(vec![
                    ("type", literal("new-recovery-day")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                ]),
            ),
            (
                "ask-to-confide",
                strict(vec![
                    ("type", literal("ask-to-confide")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                    ("listenerId", positive_integer()),
                    ("condition", string(vec![min(1), max(80)])),
                ]),
            ),
            (
                "answer-confide",
                strict(vec![
                    ("type", literal("answer-confide")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                    ("id", uuid()),
                    ("accept", Shape::Boolean),
                ]),
            ),
            (
                "set-shop",
                strict(vec![
                    ("type", literal("set-shop")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                    (
                        "shop",
                        nullable(strict(vec![
                            ("seller", trimmed(80)),
                            ("pricing", choices(&["standard", "black-market"])),
                            ("stock", optional(array(trimmed(180), None, Some(150)))),
                            ("usedArmorLost", integer(0, 2)),
                            ("acceptsResale", optional(Shape::Boolean)),
                        ])),
                    ),
                ]),
            ),
            (
                "add-shop-offer",
                strict(vec![
                    ("type", literal("add-shop-offer")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                    (
                        "offer",
                        strict(vec![
                            ("name", trimmed(100)),
                            ("kind", choices(&["gear", "service"])),
                            ("price", integer(1, 3)),
                        ]),
                    ),
                ]),
            ),
            (
                "remove-shop-offer",
                strict(vec![
                    ("type", literal("remove-shop-offer")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                    ("id", uuid()),
                ]),
            ),
            (
                "authorize-ride-sale",
                strict(vec![
                    ("type", literal("authorize-ride-sale")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                    ("id", positive_integer()),
                    ("originalPrice", optional(integer(1, 3))),
                ]),
            ),
            (
                "withdraw-ride-sale",
                strict(vec![
                    ("type", literal("withdraw-ride-sale")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                    ("id", positive_integer()),
                ]),
            ),
            (
                "price-personal-ride",
                strict(vec![
                    ("type", literal("price-personal-ride")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                    (
                        "ride",
                        strict(vec![
                            ("heroId", positive_integer()),
                            ("quote", string(vec![matches(r"^[a-f0-9]{64}$")])),
                        ]),
                    ),
                    ("originalPrice", integer(1, 3)),
                ]),
            ),
            (
                "buy",
                strict(vec![
                    ("type", literal("buy")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                    ("itemIds", array(trimmed(180), Some(1), Some(5))),
                    ("destination", choices(&["inventory", "storage"])),
                    ("personalRide", optional(Shape::Boolean)),
                    ("expectedCash", integer(0, 5)),
                    ("expectedTotal", integer(1, 5)),
                ]),
            ),
            (
                "sell",
                strict(vec![
                    ("type", literal("sell")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                    (
                        "slots",
                        array(
                            strict(vec![
                                ("list", choices(&["inventory", "storage"])),
                                ("index", nonnegative()),
                                ("label", string(vec![min(1), max(500)])),
                            ]),
                            None,
                            Some(32),
                        ),
                    ),
                    (
                        "rides",
                        optional(array(
                            strict(vec![
                                ("id", positive_integer()),
                                ("revision", nonnegative()),
                            ]),
                            None,
                            Some(15),
                        )),
                    ),
                    (
                        "personalRide",
                        optional(strict(vec![
                            ("heroId", positive_integer()),
                            ("quote", string(vec![matches(r"^[a-f0-9]{64}$")])),
                        ])),
                    ),
                    ("expectedCash", integer(0, 5)),
                    ("expectedPayout", integer(1, 5)),
                ]),
            ),
            (
                "pass",
                strict(vec![
                    ("type", literal("pass")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                ]),
            ),
            (
                "vote",
                strict(vec![
                    ("type", literal("vote")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                    ("agree", Shape::Boolean),
                ]),
            ),
            (
                "extend",
                strict(vec![
                    ("type", literal("extend")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                ]),
            ),
            (
                "end",
                strict(vec![
                    ("type", literal("end")),
                    ("sceneId", uuid()),
                    ("revision", nonnegative()),
                ]),
            ),
        ],
    )
}

fn chase() -> Shape {
    tagged(
        "type",
        vec![
            (
                "start",
                strict(vec![
                    ("type", literal("start")),
                    ("name", trimmed(100)),
                    ("need", integer(6, 18)),
                    ("revealNeed", Shape::Boolean),
                    ("rideId", optional(positive_integer())),
                    ("driverId", optional(positive_integer())),
                    (
                        "rides",
                        optional(array(
                            strict(vec![
                                ("rideId", positive_integer()),
                                ("driverId", positive_integer()),
                                ("heroes", array(positive_integer(), Some(1), Some(24))),
                            ]),
                            None,
                            Some(24),
                        )),
                    ),
                    ("heroes", array(positive_integer(), Some(1), Some(24))),
                    ("speedModifier", integer(-3, 1)),
                    ("countdown", optional(integer(2, 4))),
                    (
                        "hotBoxes",
                        array(
                            union(vec![literal(3), literal(6), literal(9)]),
                            None,
                            Some(3),
                        ),
                    ),
                    ("eraseAtZero", Shape::Boolean),
                ]),
            ),
            (
                "advance",
                strict(vec![
                    ("type", literal("advance")),
                    ("chaseId", uuid()),
                    ("version", nonnegative()),
                    (
                        "reactionDifficulty",
                        optional(choices(&[
                            "basic",
                            "double-basic",
                            "critical",
                            "double-critical",
                            "extreme",
                            "double-extreme",
                            "impossible",
                        ])),
                    ),
                ]),
            ),
            (
                "countdown",
                strict(vec![
                    ("type", literal("countdown")),
                    ("chaseId", uuid()),
                    ("version", nonnegative()),
                    ("turns", integer(2, 4)),
                ]),
            ),
            (
                "minimum-speed",
                strict(vec![
                    ("type", literal("minimum-speed")),
                    ("chaseId", uuid()),
                    ("version", nonnegative()),
                ]),
            ),
            (
                "spend",
                strict(vec![
                    ("type", literal("spend")),
                    ("chaseId", uuid()),
                    ("version", nonnegative()),
                    ("cost", integer(1, 3)),
                    ("label", trimmed(100)),
                ]),
            ),
            (
                "special",
                strict(vec![
                    ("type", literal("special")),
                    ("chaseId", uuid()),
                    ("version", nonnegative()),
                    (
                        "action",
                        choices(&[
                            "bump",
                            "fiery-rain",
                            "obstacle",
                            "rush-hour",
                            "faster",
                            "jay-walker",
                            "scramble",
                            "malfunction",
                            "explosive-weapons",
                            "sixty-seconds",
                        ]),
                    ),
                    ("rideId", optional(positive_integer())),
                    ("heroId", optional(positive_integer())),
                ]),
            ),
            (
                "driver-choice",
                strict(vec![
                    ("type", literal("driver-choice")),
                    ("chaseId", uuid()),
                    ("version", nonnegative()),
                    ("choice", choices(&["brake", "continue"])),
                ]),
            ),
            (
                "save-ride",
                strict(vec![
                    ("type", literal("save-ride")),
                    ("chaseId", uuid()),
                    ("version", nonnegative()),
                    ("rideId", positive_integer()),
                    ("expectedSpotlight", integer(1, 3)),
                ]),
            ),
            (
                "confirm-ride-loss",
                strict(vec![
                    ("type", literal("confirm-ride-loss")),
                    ("chaseId", uuid()),
                    ("version", nonnegative()),
                    ("rideId", positive_integer()),
                ]),
            ),
            (
                "car-jump",
                strict(vec![
                    ("type", literal("car-jump")),
                    ("chaseId", uuid()),
                    ("version", nonnegative()),
                    ("goal", choices(&["speed", "barrier"])),
                    ("expectedAdrenaline", integer(1, 6)),
                ]),
            ),
            (
                "crazy-stunt",
                strict(vec![
                    ("type", literal("crazy-stunt")),
                    ("chaseId", uuid()),
                    ("version", nonnegative()),
                    ("expectedAdrenaline", integer(1, 6)),
                ]),
            ),
            (
                "resolve-special-manually",
                strict(vec![
                    ("type", literal("resolve-special-manually")),
                    ("chaseId", uuid()),
                    ("version", nonnegative()),
                ]),
            ),
            (
                "withdraw",
                strict(vec![
                    ("type", literal("withdraw")),
                    ("chaseId", uuid()),
                    ("version", nonnegative()),
                ]),
            ),
            (
                "stop-ride",
                strict(vec![
                    ("type", literal("stop-ride")),
                    ("chaseId", uuid()),
                    ("version", nonnegative()),
                    ("rideId", positive_integer()),
                ]),
            ),
            (
                "change-driver",
                strict(vec![
                    ("type", literal("change-driver")),
                    ("chaseId", uuid()),
                    ("version", nonnegative()),
                    ("rideId", positive_integer()),
                    ("driverId", positive_integer()),
                ]),
            ),
            (
                "shortcut",
                strict(vec![
                    ("type", literal("shortcut")),
                    ("chaseId", uuid()),
                    ("version", nonnegative()),
                ]),
            ),
            (
                "leave",
                strict(vec![
                    ("type", literal("leave")),
                    ("chaseId", uuid()),
                    ("version", nonnegative()),
                ]),
            ),
        ],
    )
}

fn chases() -> Shape {
    array(
        fallback_null(nullable(strip(vec![
            ("id", uuid()),
            ("version", nonnegative()),
            ("name", text()),
            ("turn", choices(&["action", "reaction"])),
            ("actionTurn", positive_integer()),
            ("need", integer(6, 18)),
            ("revealNeed", Shape::Boolean),
            ("filled", integer(0, 18)),
            ("speed", integer(0, 6)),
            ("highSpeed", Shape::Boolean),
            ("driverId", optional(positive_integer())),
            ("rideId", optional(positive_integer())),
            (
                "rides",
                optional(array(
                    strict(vec![
                        ("rideId", positive_integer()),
                        ("driverId", positive_integer()),
                        ("heroes", array(positive_integer(), Some(1), Some(24))),
                        ("name", text()),
                        ("status", optional(choices(&["stopped", "destroyed"]))),
                    ]),
                    None,
                    None,
                )),
            ),
            ("heroes", array(positive_integer(), None, None)),
            ("rolled", array(positive_integer(), None, None)),
            ("countdown", optional(integer(0, 4))),
            ("hotBoxes", array(number(vec![]), None, None)),
            ("adrenaline", nonnegative()),
            ("minimumSpeed", Shape::Boolean),
            ("minimumRoll", optional(integer(1, 6))),
            ("minimumTarget", optional(literal(4))),
            ("actionDeadline", optional(positive_integer())),
            (
                "actionSkips",
                default(record(text(), positive_integer()), json!({})),
            ),
            (
                "reactionPenalties",
                default(record(text(), nonnegative()), json!({})),
            ),
            (
                "special",
                optional(strip(vec![
                    ("id", uuid()),
                    (
                        "action",
                        choices(&[
                            "bump",
                            "fiery-rain",
                            "obstacle",
                            "rush-hour",
                            "faster",
                            "jay-walker",
                            "scramble",
                            "malfunction",
                            "explosive-weapons",
                            "sixty-seconds",
                        ]),
                    ),
                    ("rideId", positive_integer()),
                    ("heroes", array(positive_integer(), Some(1), Some(24))),
                ])),
            ),
            ("rideRescueId", optional(positive_integer())),
            (
                "fullThrottleAwarded",
                default(array(positive_integer(), None, None), json!([])),
            ),
            ("eraseAtZero", Shape::Boolean),
            (
                "reactionDifficulty",
                choices(&[
                    "basic",
                    "double-basic",
                    "critical",
                    "double-critical",
                    "extreme",
                    "double-extreme",
                    "impossible",
                ]),
            ),
            ("result", optional(choices(&["won", "lost"]))),
            ("note", optional(text())),
        ]))),
        None,
        None,
    )
}

fn feats() -> Shape {
    tagged(
        "type",
        vec![
            (
                "start-session",
                strict(vec![
                    ("type", literal("start-session")),
                    ("revision", nonnegative()),
                    ("name", trimmed(80)),
                    ("excluded", array(positive_integer(), None, Some(100))),
                ]),
            ),
            (
                "prepare",
                strict(vec![
                    ("type", literal("prepare")),
                    ("revision", nonnegative()),
                    ("expectedAdrenaline", integer(1, 6)),
                    ("kind", choices(&["gear", "information"])),
                    ("detail", label()),
                ]),
            ),
            (
                "phone",
                strict(vec![
                    ("type", literal("phone")),
                    ("revision", nonnegative()),
                    ("expectedAdrenaline", integer(1, 6)),
                    ("request", contact_request()),
                ]),
            ),
        ],
    )
}

fn feat_state() -> Shape {
    strip(vec![
        ("sessionKeys", array(text(), None, None)),
        (
            "session",
            optional(strip(vec![
                ("name", text()),
                (
                    "grants",
                    array(
                        strip(vec![("hero", text()), ("cash", number(vec![]))]),
                        None,
                        None,
                    ),
                ),
            ])),
        ),
        (
            "contacts",
            array(
                strip(vec![
                    ("id", uuid()),
                    ("heroId", positive_integer()),
                    ("hero", text()),
                    ("request", contact_request()),
                ]),
                None,
                None,
            ),
        ),
    ])
}

fn advancement() -> Shape {
    strict(vec![
        ("grantId", positive_integer()),
        (
            "choice",
            tagged(
                "type",
                vec![
                    (
                        "advance",
                        strict(vec![
                            ("type", literal("advance")),
                            ("skills", fixed(string(vec![min(1), max(160)]), 2)),
                            ("feat", string(vec![min(1), max(160)])),
                        ]),
                    ),
                    (
                        "refine",
                        strict(vec![
                            ("type", literal("refine")),
                            (
                                "remove",
                                array(string(vec![min(1), max(160)]), None, Some(2)),
                            ),
                            ("add", array(string(vec![min(1), max(160)]), None, Some(2))),
                            (
                                "swap",
                                optional(strict(vec![
                                    ("index", nonnegative()),
                                    ("expected", string(vec![min(1), max(4096)])),
                                    ("feat", string(vec![min(1), max(160)])),
                                ])),
                            ),
                        ]),
                    ),
                    (
                        "campaign-change",
                        strict(vec![
                            ("type", literal("campaign-change")),
                            (
                                "identity",
                                optional(strict(vec![
                                    ("field", choices(&["role", "trope"])),
                                    ("value", string(vec![min(1), max(160)])),
                                ])),
                            ),
                            (
                                "swap",
                                optional(strict(vec![
                                    ("index", nonnegative()),
                                    ("expected", string(vec![min(1), max(4096)])),
                                    ("feat", string(vec![min(1), max(160)])),
                                ])),
                            ),
                        ]),
                    ),
                ],
            ),
        ),
    ])
}

fn milestone() -> Shape {
    strict(vec![
        (
            "milestone",
            choices(&["turning-point", "showdown", "between-campaigns"]),
        ),
        ("label", trimmed(120)),
    ])
}

fn plan() -> Shape {
    tagged(
        "type",
        vec![
            (
                "propose",
                strict(vec![
                    ("type", literal("propose")),
                    ("option", choices(&["backup", "bullet", "bluff"])),
                    ("description", trimmed(280)),
                    ("revision", nonnegative()),
                ]),
            ),
            (
                "solo",
                strict(vec![
                    ("type", literal("solo")),
                    ("option", choices(&["backup", "bullet", "bluff"])),
                    ("description", trimmed(280)),
                    ("revision", nonnegative()),
                ]),
            ),
            (
                "vote",
                strict(vec![
                    ("type", literal("vote")),
                    ("agree", Shape::Boolean),
                    ("revision", nonnegative()),
                ]),
            ),
            (
                "cancel",
                strict(vec![
                    ("type", literal("cancel")),
                    ("revision", nonnegative()),
                ]),
            ),
        ],
    )
}

fn ledger() -> Shape {
    array(
        strip(vec![
            ("key", text()),
            (
                "legacy",
                array(choices(&["backup", "bullet", "bluff"]), None, None),
            ),
            (
                "uses",
                array(
                    strip(vec![
                        ("option", choices(&["backup", "bullet", "bluff"])),
                        ("description", trimmed(280)),
                        ("shot", text()),
                        ("heroIdentity", optional(uuid())),
                        ("beneficiary", optional(text())),
                    ]),
                    None,
                    Some(3),
                ),
            ),
            (
                "proposal",
                optional(strip(vec![
                    ("option", choices(&["backup", "bullet", "bluff"])),
                    ("description", trimmed(280)),
                    ("shotKey", text()),
                    ("owner", uuid()),
                    ("voters", array(uuid(), None, None)),
                    ("agreed", array(uuid(), None, None)),
                ])),
            ),
        ]),
        None,
        None,
    )
}

fn supporting() -> Shape {
    tagged(
        "type",
        vec![
            (
                "add",
                strict(vec![
                    ("type", literal("add")),
                    ("revision", nonnegative()),
                    ("profile", profile()),
                ]),
            ),
            (
                "edit",
                strict(vec![
                    ("type", literal("edit")),
                    ("id", uuid()),
                    ("revision", nonnegative()),
                    ("profile", profile()),
                ]),
            ),
            (
                "lose-grit",
                strict(vec![
                    ("type", literal("lose-grit")),
                    ("id", uuid()),
                    ("revision", nonnegative()),
                ]),
            ),
            (
                "left-for-dead",
                strict(vec![
                    ("type", literal("left-for-dead")),
                    ("id", uuid()),
                    ("revision", nonnegative()),
                ]),
            ),
            (
                "sacrifice",
                strict(vec![
                    ("type", literal("sacrifice")),
                    ("id", uuid()),
                    ("revision", nonnegative()),
                    ("benefit", choices(&["extreme", "narrative"])),
                    ("deed", trimmed(400)),
                ]),
            ),
            (
                "rescue",
                strict(vec![
                    ("type", literal("rescue")),
                    ("id", uuid()),
                    ("revision", nonnegative()),
                    ("expectedSpotlight", integer(1, 3)),
                ]),
            ),
        ],
    )
}

fn roster() -> Shape {
    array(
        strict(vec![
            ("name", trimmed(100)),
            ("help", trimmed(280)),
            ("flaw", trimmed(280)),
            ("introduced", Shape::Boolean),
            ("flawRevealed", Shape::Boolean),
            ("withParty", Shape::Boolean),
            ("attributes", supporting_attributes()),
            ("id", uuid()),
            ("grit", integer(0, 3)),
            (
                "fate",
                choices(&["active", "awaiting-rescue", "left-for-dead"]),
            ),
        ]),
        None,
        Some(200),
    )
}

fn new_password() -> Shape {
    string(vec![
        Check::Min {
            value: 14.0,
            inclusive: None,
            message: Some("Passwords must contain at least 14 characters.".into()),
        },
        max(128),
    ])
}

fn nonnegative_safe_integer() -> Shape {
    number(vec![
        Check::Int,
        at_least(0),
        at_least(-9_007_199_254_740_991.0),
        at_most(9_007_199_254_740_991.0),
    ])
}

fn rule_context() -> Shape {
    strict(vec![
        ("profile", nonempty()),
        ("modules", array(nonempty(), None, Some(256))),
        ("resolutions", record(text(), nonempty())),
    ])
}

fn supporting_attributes() -> Shape {
    refine(
        Refinement::Attributes,
        strict(vec![
            ("brawn", integer(3, 5)),
            ("nerves", integer(3, 5)),
            ("smooth", integer(3, 5)),
            ("focus", integer(3, 5)),
            ("crime", integer(3, 5)),
        ]),
    )
}

fn profile() -> Shape {
    strict(vec![
        ("name", trimmed(100)),
        ("help", trimmed(280)),
        ("flaw", trimmed(280)),
        ("introduced", Shape::Boolean),
        ("flawRevealed", Shape::Boolean),
        ("withParty", Shape::Boolean),
        ("attributes", supporting_attributes()),
    ])
}

fn contact_request() -> Shape {
    tagged(
        "kind",
        vec![
            (
                "cash",
                strict(vec![
                    ("kind", literal("cash")),
                    ("amount", integer(1, 3)),
                    ("contact", trimmed(80)),
                ]),
            ),
            (
                "information",
                strict(vec![
                    ("kind", literal("information")),
                    ("detail", label()),
                    ("contact", trimmed(80)),
                ]),
            ),
            (
                "favor",
                strict(vec![
                    ("kind", literal("favor")),
                    ("detail", label()),
                    ("contact", trimmed(80)),
                ]),
            ),
            (
                "ride",
                strict(vec![
                    ("kind", literal("ride")),
                    ("detail", label()),
                    ("contact", trimmed(80)),
                ]),
            ),
        ],
    )
}

fn trimmed(limit: usize) -> Shape {
    string(vec![Check::Trim, min(1), max(limit)])
}
