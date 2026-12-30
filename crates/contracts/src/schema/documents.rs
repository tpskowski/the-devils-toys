use super::*;

pub fn documents() -> HashMap<&'static str, Shape> {
    HashMap::from([
        ("system", system()),
        ("theme", theme()),
        ("listing", listing()),
        ("tableSet", table_set()),
    ])
}

fn system() -> Shape {
    strict(vec![
        ("coreHeroCreation", optional(core_hero_creation())),
        (
            "dccAdvancement",
            optional(constrain(Constraint::Advancement, dcc_advancement())),
        ),
        ("composition", optional(composition())),
        ("id", string(vec![matches(r"^[a-z][a-z0-9-]{1,31}$")])),
        ("name", nonempty()),
        ("shortName", nonempty()),
        ("glyph", nonempty()),
        (
            "defaultTheme",
            constrain(
                Constraint::RetiredTheme,
                choices(&[
                    "used",
                    "grim",
                    "shinji",
                    "production-type",
                    "roanapur-1995",
                    "chinese-cigarettes",
                    "classic-dungeons",
                    "christmas-town",
                    "paper",
                    "jacaranda",
                    "heroic",
                    "digital",
                ]),
            ),
        ),
        ("defaultCharacterWizardOnEntry", optional(Shape::Boolean)),
        ("tagline", text()),
        ("rollRulesQuery", text()),
        (
            "sounds",
            optional(constrain(
                Constraint::UniqueIds,
                array(sounds(), None, None),
            )),
        ),
        ("sourceDocuments", array(source_documents(), Some(1), None)),
        ("contentModules", array(content_modules(), None, None)),
        ("imports", array(text(), None, None)),
        ("compatibility", optional(compatibility())),
        ("partyLabel", nonempty()),
        ("characterSheet", character_sheet()),
        (
            "entryCatalogues",
            optional(array(entry_catalogues(), None, None)),
        ),
        ("groupPage", optional(group_page())),
        (
            "warningRules",
            array(
                tagged(
                    "kind",
                    vec![
                        ("inventory-load", inventory_load()),
                        ("range", range()),
                        ("flag", flag()),
                        ("list-occupancy", list_occupancy()),
                        ("compare", compare()),
                    ],
                ),
                None,
                None,
            ),
        ),
        ("initiative", initiative()),
        ("npcStatblock", npc_statblock()),
        ("attributeDamage", optional(attribute_damage())),
        ("rangedWeaponIcon", choices(&["gun", "bow"])),
        ("traitCatalog", optional(trait_catalog())),
        ("abilities", array(text(), None, None)),
        ("gmOnlyHeadings", array(text(), None, None)),
        ("npcCatalog", npc_catalog()),
        ("viceCatalog", optional(vice_catalog())),
        ("tableCatalog", table_catalog()),
        (
            "optionalRules",
            optional(constrain(
                Constraint::UniqueIds,
                array(
                    constrain(Constraint::RequiredRule, optional_rules()),
                    None,
                    None,
                ),
            )),
        ),
        ("classReservation", optional(class_reservation())),
        ("portraits", optional(portraits())),
        ("nameGenerator", optional(name_generator())),
        (
            "characterCreation",
            optional(constrain(Constraint::Creation, character_creation())),
        ),
        ("dice3d", optional(dice3d())),
        ("dice", dice_rules()),
    ])
}

fn core_hero_creation() -> Shape {
    strict(vec![
        ("attributes", fixed(core_hero_creation_attributes(), 5)),
        ("skills", fixed(skills(), 20)),
        ("roles", array(roles(), Some(1), None)),
        ("tropes", array(tropes(), Some(1), None)),
        ("feats", array(feats(), Some(1), None)),
        ("youngFeat", nonempty()),
    ])
}

fn core_hero_creation_attributes() -> Shape {
    strict(vec![("key", nonempty()), ("label", nonempty())])
}

fn skills() -> Shape {
    strict(vec![("key", nonempty()), ("label", nonempty())])
}

fn roles() -> Shape {
    strict(vec![
        ("id", nonempty()),
        ("label", nonempty()),
        ("attributes", fixed(nonempty(), 1)),
        ("skills", fixed(nonempty(), 10)),
        ("feats", fixed(nonempty(), 6)),
        ("gear", array(gear(), Some(1), Some(16))),
    ])
}

fn gear() -> Shape {
    strict(vec![
        ("label", nonempty()),
        ("choices", array(gear_choices(), Some(1), None)),
    ])
}

fn gear_choices() -> Shape {
    strict(vec![
        ("label", nonempty()),
        ("rideSpeed", optional(integer(0, 1))),
        ("nameRequired", optional(Shape::Boolean)),
        ("mag", optional(nonempty())),
    ])
}

fn tropes() -> Shape {
    strict(vec![
        ("id", nonempty()),
        ("label", nonempty()),
        ("attributes", fixed(nonempty(), 2)),
        ("skills", fixed(nonempty(), 8)),
        ("feats", fixed(nonempty(), 4)),
    ])
}

fn feats() -> Shape {
    strict(vec![("catalogueId", nonempty()), ("title", nonempty())])
}

fn dcc_advancement() -> Shape {
    strict(vec![
        ("play", optional(play())),
        ("inventory", optional(inventory())),
        (
            "combat",
            optional(constrain(
                Constraint::ManeuverTable,
                constrain(Constraint::Combat, combat()),
            )),
        ),
        ("modifiers", fixed(integer(-100, 100), 16)),
        ("creation", creation()),
        (
            "xp",
            constrain(
                Constraint::Ascending,
                array(positive_integer(), Some(1), Some(100)),
            ),
        ),
        (
            "classes",
            record(string(vec![matches(r"^[a-z][a-z0-9-]*$")]), classes()),
        ),
        ("magic", fixed(magic(), 16)),
        (
            "skills",
            record(
                label(),
                record(
                    string(vec![matches(r"^[a-z][a-zA-Z0-9]*$")]),
                    array(
                        union(vec![
                            integer(-100, 100),
                            string(vec![matches(r"^\d*d\d+(?:\+\d+)?$")]),
                        ]),
                        Some(1),
                        Some(100),
                    ),
                ),
            ),
        ),
        ("deities", record(label(), deities())),
        (
            "languages",
            record(
                label(),
                constrain(Constraint::Language, record(label(), integer(1, 100))),
            ),
        ),
        ("occupations", array(label(), Some(1), None)),
        ("arcaneSpells", fixed(array(label(), Some(1), None), 5)),
        ("clericSpells", array(label(), Some(1), None)),
    ])
}

fn play() -> Shape {
    strict(vec![
        ("initiativeTies", array(initiative_ties(), None, Some(10))),
        ("powers", array(powers(), None, None)),
        ("abilitySections", array(label(), None, None)),
        (
            "equipmentRules",
            record(label(), string(vec![Check::Trim, min(1), max(4000)])),
        ),
        ("aliases", record(label(), label())),
        ("showAllDice", Shape::Boolean),
        ("occupationDamage", record(label(), label())),
        ("citations", record(label(), citations())),
        ("checks", checks()),
        (
            "portraits",
            record(
                label(),
                string(vec![
                    max(64000),
                    matches(r"^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$"),
                ]),
            ),
        ),
        (
            "captions",
            record(label(), string(vec![Check::Trim, min(1), max(4000)])),
        ),
        (
            "abilityHeadings",
            record(label(), string(vec![Check::Trim, min(1), max(4000)])),
        ),
        (
            "abilityOverrides",
            record(
                label(),
                record(label(), string(vec![Check::Trim, min(1), max(4000)])),
            ),
        ),
        (
            "abilityChapters",
            record(label(), string(vec![Check::Trim, min(1), max(4000)])),
        ),
        (
            "abilityHelp",
            record(label(), string(vec![Check::Trim, min(1), max(4000)])),
        ),
        (
            "luckHelp",
            record(label(), string(vec![Check::Trim, min(1), max(4000)])),
        ),
        (
            "luckLinks",
            record(label(), array(luck_links(), None, None)),
        ),
        ("spells", spells()),
    ])
}

fn initiative_ties() -> Shape {
    strict(vec![
        ("fields", array(label(), Some(1), None)),
        ("kind", choices(&["number", "diceCount"])),
    ])
}

fn powers() -> Shape {
    strict(vec![
        ("key", label()),
        ("heading", label()),
        ("name", label()),
        ("start", label()),
        ("end", array(label(), Some(1), None)),
    ])
}

fn citations() -> Shape {
    strict(vec![("heading", label()), ("label", label())])
}

fn checks() -> Shape {
    strict(vec![
        ("base", constrain(Constraint::DieSides, integer(1, 100))),
        (
            "untrained",
            constrain(Constraint::DieSides, integer(1, 100)),
        ),
        ("partialBonus", integer(-100, 100)),
        (
            "twoHanded",
            constrain(Constraint::DieSides, integer(1, 100)),
        ),
        (
            "skillDice",
            array(constrain(Constraint::DieSides, integer(1, 100)), None, None),
        ),
        ("skillClasses", array(label(), Some(1), None)),
    ])
}

fn luck_links() -> Shape {
    strict(vec![("anchor", label()), ("label", label())])
}

fn spells() -> Shape {
    strict(vec![
        ("studyBase", integer(-100, 100)),
        (
            "studySides",
            constrain(Constraint::DieSides, integer(1, 100)),
        ),
        ("studyWeeks", integer(1, 100)),
        ("swapDivisor", integer(1, 100)),
        ("burnCritical", integer(1, 100)),
        ("extraThreshold", integer(1, 100)),
        ("extraHigh", integer(1, 100)),
        (
            "extraDice",
            tuple(vec![
                number(vec![Check::Int, at_least(1), at_most(100), at_most(20)]),
                constrain(Constraint::DieSides, integer(1, 100)),
            ]),
        ),
        (
            "extraRolls",
            number(vec![Check::Int, at_least(1), at_most(100), at_most(2)]),
        ),
        (
            "burnHelp",
            array(string(vec![min(1), max(2000)]), None, Some(12)),
        ),
        ("studyHelp", string(vec![min(1), max(3000)])),
        ("grantHelp", string(vec![min(1), max(3000)])),
        (
            "actions",
            record(
                string(vec![matches(r"^[0-9]+$")]),
                array(actions(), Some(1), Some(8)),
            ),
        ),
        ("books", books()),
        ("targets", record(label(), array(label(), Some(1), None))),
        ("splitDie", integer(1, 100)),
        ("karma", integer(1, 100)),
        ("loss", integer(1, 100)),
        ("persistentCondition", integer(1, 100)),
        ("burst", integer(1, 100)),
        ("variableDie", integer(1, 100)),
        ("dispel", integer(1, 100)),
        ("randomElement", integer(1, 100)),
        ("reverseForms", record(label(), label())),
        (
            "descriptions",
            record(label(), string(vec![Check::Trim, min(1), max(4000)])),
        ),
        ("patrons", array(patrons(), None, None)),
        (
            "minimumBurn",
            record(
                label(),
                number(vec![Check::Int, at_least(-100), at_most(100), at_least(0)]),
            ),
        ),
        ("borrowedPenalty", integer(-100, 100)),
        ("borrowedLossMax", integer(-100, 100)),
        (
            "borrowedFumble",
            constrain(Constraint::Borrowed, array(label(), Some(1), None)),
        ),
        ("fumbleTrigger", label()),
        (
            "fumbleSides",
            constrain(Constraint::DieSides, integer(1, 100)),
        ),
        ("fumbleHeadings", array(label(), Some(1), None)),
        ("failedBurn", label()),
        ("burstEnd", integer(1, 100)),
        ("burstEndLabel", label()),
        ("dieShifts", record(label(), integer(-100, 100))),
        (
            "dispelledDice",
            record(label(), constrain(Constraint::DieSides, integer(1, 100))),
        ),
        ("reverseSteps", integer(-100, 100)),
        (
            "disapprovalSides",
            constrain(Constraint::DieSides, integer(1, 100)),
        ),
        ("criticalFace", integer(1, 100)),
        ("fumbleFace", integer(1, 100)),
    ])
}

fn actions() -> Shape {
    strict(vec![
        ("label", label()),
        ("target", optional(label())),
        (
            "steps",
            array(
                constrain(Constraint::Bounds, constrain(Constraint::Roll, steps())),
                Some(1),
                Some(32),
            ),
        ),
    ])
}

fn steps() -> Shape {
    strict(vec![
        (
            "op",
            choices(&["roll", "save", "chance", "entry", "text", "draw", "set"]),
        ),
        (
            "when",
            optional(union(vec![
                tuple(vec![
                    label(),
                    choices(&["eq", "between", "ge"]),
                    integer(-100, 100),
                    optional(integer(-100, 100)),
                ]),
                tuple(vec![label(), choices(&["eq", "ge"]), integer(-100, 100)]),
            ])),
        ),
        ("key", optional(label())),
        ("label", optional(label())),
        (
            "sides",
            optional(constrain(Constraint::DieSides, integer(1, 100))),
        ),
        (
            "count",
            optional(union(vec![
                number(vec![Check::Int, at_least(1), at_most(100), at_most(20)]),
                literal("rank"),
            ])),
        ),
        ("value", optional(union(vec![integer(-100, 100), label()]))),
        ("bonus", optional(union(vec![integer(-100, 100), label()]))),
        ("add", optional(union(vec![integer(-100, 100), label()]))),
        ("divide", optional(integer(1, 100))),
        ("multiply", optional(integer(-100, 100))),
    ])
}

fn books() -> Shape {
    strict(vec![("divine", label()), ("arcane", label())])
}

fn patrons() -> Shape {
    strict(vec![
        ("patron", label()),
        ("spells", array(label(), Some(1), None)),
    ])
}

fn inventory() -> Shape {
    strict(vec![
        (
            "unarmoredFumble",
            string(vec![matches(r"^\d*d\d+(?:\+\d+)?$")]),
        ),
        ("armor", record(label(), armor())),
    ])
}

fn armor() -> Shape {
    strict(vec![
        ("ac", integer(-100, 100)),
        ("speed", integer(-100, 100)),
        ("penalty", integer(-100, 100)),
        ("fumble", string(vec![matches(r"^\d*d\d+(?:\+\d+)?$")])),
        ("shield", Shape::Boolean),
    ])
}

fn combat() -> Shape {
    strict(vec![
        (
            "dice",
            constrain(
                Constraint::Ascending,
                array(
                    constrain(Constraint::DieSides, integer(1, 100)),
                    Some(1),
                    None,
                ),
            ),
        ),
        ("baseDie", integer(1, 100)),
        ("fumbleFace", integer(1, 100)),
        (
            "untrainedFromLevel",
            number(vec![Check::Int, at_least(-100), at_most(100), at_least(0)]),
        ),
        (
            "weaponFamilies",
            record(label(), array(label(), None, None)),
        ),
        (
            "backstabWeapons",
            record(label(), string(vec![matches(r"^\d*d\d+(?:\+\d+)?$")])),
        ),
        ("twoHandedWeapons", optional(array(label(), None, None))),
        (
            "equipmentAttacks",
            optional(record(label(), equipment_attacks())),
        ),
        ("twoWeaponFighting", optional(two_weapon_fighting())),
        ("pairedAttacks", optional(record(label(), paired_attacks()))),
        ("maneuver", optional(maneuver())),
        (
            "mightyDeeds",
            optional(array(
                constrain(Constraint::Context, mighty_deeds()),
                None,
                Some(32),
            )),
        ),
        ("reuseDeedClasses", optional(array(label(), None, None))),
        ("backstabClasses", array(label(), None, None)),
        ("backstabCritical", Shape::Boolean),
        ("missileWeapons", array(label(), None, None)),
        ("closeStrengthWeapons", array(label(), None, None)),
        ("ammunition", array(label(), None, None)),
        ("classWeapons", record(label(), array(label(), None, None))),
        (
            "augurEffects",
            record(label(), choices(&["startingWeapon", "critical", "fumble"])),
        ),
        ("fumbleTable", label()),
        (
            "tables",
            record(label(), array(combat_tables(), Some(1), None)),
        ),
    ])
}

fn equipment_attacks() -> Shape {
    strict(vec![
        ("requires", choices(&["shield", "armor"])),
        ("name", label()),
        ("sides", constrain(Constraint::DieSides, integer(1, 100))),
        ("damage", string(vec![matches(r"^\d*d\d+(?:\+\d+)?$")])),
        ("oncePerRound", Shape::Boolean),
    ])
}

fn two_weapon_fighting() -> Shape {
    strict(vec![
        ("lightweightWeapons", array(label(), None, None)),
        (
            "bands",
            constrain(Constraint::Agility, array(bands(), Some(1), None)),
        ),
    ])
}

fn bands() -> Shape {
    strict(vec![
        (
            "minAgility",
            number(vec![Check::Int, at_least(-100), at_most(100), at_least(0)]),
        ),
        ("primarySteps", integer(-100, 100)),
        ("offhandSteps", integer(-100, 100)),
        ("critical", choices(&["none", "maximum", "normal"])),
    ])
}

fn paired_attacks() -> Shape {
    strict(vec![
        ("agilityCutoff", integer(1, 100)),
        ("criticalFace", integer(1, 100)),
        ("primarySteps", integer(-100, 100)),
        ("highAgilityPrimarySteps", integer(-100, 100)),
        ("offhandSteps", integer(-100, 100)),
    ])
}

fn maneuver() -> Shape {
    strict(vec![
        ("title", label()),
        ("label", label()),
        ("minimum", integer(1, 100)),
        (
            "help",
            array(string(vec![Check::Trim, min(1), max(2000)]), None, Some(8)),
        ),
        (
            "dialog",
            optional(constrain(Constraint::Dialog, maneuver_dialog())),
        ),
    ])
}

fn maneuver_dialog() -> Shape {
    let paint = || optional(choices(&["ink", "metal", "cut", "none"]));
    let path = strict(vec![
        (
            "d",
            string(vec![
                max(512),
                matches(r"^[Mm][MmLlHhVvCcSsQqTtAaZz0-9., +\-]+$"),
            ]),
        ),
        ("fill", paint()),
        ("stroke", paint()),
        ("width", optional(number(vec![gt(0), at_most(12)]))),
        (
            "rotate",
            optional(number(vec![at_least(-360), at_most(360)])),
        ),
    ]);
    let choice = strict(vec![
        ("value", union(vec![literal(""), label()])),
        ("label", label()),
        ("wide", optional(Shape::Boolean)),
        ("hint", optional(label())),
        ("roundHint", optional(label())),
        ("detail", optional(label())),
        ("icon", optional(array(path, Some(1), Some(24)))),
        ("previews", optional(array(label(), Some(1), Some(32)))),
        (
            "input",
            optional(strict(vec![
                ("label", label()),
                ("required", Shape::Boolean),
            ])),
        ),
    ]);
    let colors = [
        "paper", "ink", "line", "button", "metal", "active", "contrast", "accent", "roll",
    ];
    strict(vec![
        ("title", label()),
        ("helpLabel", label()),
        ("groupLabel", label()),
        ("chooseLabel", label()),
        ("backLabel", label()),
        ("rollLabel", label()),
        ("pairedLabel", label()),
        ("unreachable", label()),
        (
            "instructions",
            strict(vec![
                ("new", label()),
                ("reuse", label()),
                ("automatic", label()),
            ]),
        ),
        (
            "columns",
            number(vec![Check::Int, at_least(1), at_most(100), at_most(3)]),
        ),
        ("width", integer(300, 960)),
        (
            "buttonHeight",
            number(vec![Check::Int, at_least(1), at_most(100), at_least(40)]),
        ),
        (
            "iconSize",
            number(vec![
                Check::Int,
                at_least(1),
                at_most(100),
                at_least(16),
                at_most(80),
            ]),
        ),
        (
            "colors",
            strict(
                colors
                    .into_iter()
                    .map(|key| (key, string(vec![matches(r"^#[a-fA-F0-9]{6}$")])))
                    .collect(),
            ),
        ),
        ("choices", array(choice, Some(2), Some(34))),
    ])
}

fn mighty_deeds() -> Shape {
    strict(vec![
        ("name", label()),
        (
            "effects",
            array(
                string(vec![Check::Trim, min(1), max(4000)]),
                Some(1),
                Some(32),
            ),
        ),
        (
            "contextStart",
            optional(array(
                number(vec![Check::Int, at_least(-100), at_most(100), at_least(0)]),
                None,
                Some(32),
            )),
        ),
    ])
}

fn combat_tables() -> Shape {
    strict(vec![
        ("min", optional(integer(-100, 100))),
        ("max", optional(integer(-100, 100))),
        ("text", string(vec![min(1), max(4000)])),
        ("miss", optional(Shape::Boolean)),
    ])
}

fn creation() -> Shape {
    strict(vec![
        (
            "occupationDescriptions",
            optional(record(
                label(),
                string(vec![Check::Trim, min(1), max(2000)]),
            )),
        ),
        (
            "minimumHpGain",
            number(vec![Check::Int, at_least(-100), at_most(100), at_least(0)]),
        ),
        ("survivorPromotion", Shape::Boolean),
        ("startingPurchaseIds", optional(array(label(), None, None))),
        (
            "statAbilities",
            record(
                label(),
                choices(&[
                    "strength",
                    "agility",
                    "stamina",
                    "personality",
                    "intelligence",
                    "luck",
                ]),
            ),
        ),
        (
            "abilityOrder",
            constrain(
                Constraint::Unique,
                fixed(
                    choices(&[
                        "strength",
                        "agility",
                        "stamina",
                        "personality",
                        "intelligence",
                        "luck",
                    ]),
                    6,
                ),
            ),
        ),
        ("levelOneStart", level_one_start()),
        (
            "coinValues",
            record(string(vec![matches(r"^[a-z]+$")]), integer(1, 1000000)),
        ),
        ("changeCoins", array(label(), Some(1), None)),
        ("mercurial", mercurial()),
        ("luckyWeaponHelp", string(vec![max(500)])),
        ("notes", notes()),
        ("spellNotes", spell_notes()),
        ("ancestries", record(label(), ancestries())),
        ("commonLanguage", label()),
        ("literacyMinimum", integer(1, 100)),
        ("languageMinimum", integer(1, 100)),
        ("baseArmorClass", integer(1, 100)),
        ("speedLuckMultiplier", integer(-100, 100)),
        ("baseCombat", base_combat()),
        (
            "fumbleDice",
            record(text(), string(vec![matches(r"^\d*d\d+(?:\+\d+)?$")])),
        ),
        ("cropOccupation", label()),
        ("livestock", array(label(), Some(1), None)),
        ("cart", label()),
        ("ammunition", array(ammunition(), None, None)),
        ("augurNames", record(label(), array(label(), Some(1), None))),
        (
            "thiefChecks",
            optional(record(
                choices(&[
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
                thief_checks(),
            )),
        ),
        (
            "skillAbilities",
            record(
                label(),
                choices(&[
                    "strength",
                    "agility",
                    "stamina",
                    "personality",
                    "intelligence",
                    "luck",
                ]),
            ),
        ),
        ("pairedSpells", tuple(vec![label(), label()])),
        ("dependentSpell", label()),
        ("abilityDice", tuple(vec![integer(1, 100), integer(1, 100)])),
        ("hpDie", integer(1, 100)),
        ("copperDice", tuple(vec![integer(1, 100), integer(1, 100)])),
        ("augurTable", label()),
        ("occupationTable", label()),
        ("equipmentTable", label()),
        ("languageTables", record(label(), label())),
        ("tongues", record(label(), label())),
        ("instafunnel", optional(instafunnel())),
        (
            "alignmentDescriptions",
            record(label(), string(vec![min(1), max(1000)])),
        ),
        ("crops", array(label(), Some(1), None)),
        ("animals", array(label(), Some(1), None)),
        ("loads", array(label(), Some(1), None)),
        ("armor", record(label(), integer(1, 100))),
        ("augurs", augurs()),
    ])
}

fn level_one_start() -> Shape {
    strict(vec![
        ("replaceStartingPurse", Shape::Boolean),
        ("omitRandomEquipment", Shape::Boolean),
        ("goldUnit", label()),
    ])
}

fn mercurial() -> Shape {
    strict(vec![
        ("sides", integer(1, 100)),
        ("luckMultiplier", integer(-100, 100)),
    ])
}

fn notes() -> Shape {
    strict(vec![
        ("lowIntelligence", string(vec![min(1), max(1000)])),
        ("divine", string(vec![min(1), max(1000)])),
    ])
}

fn spell_notes() -> Shape {
    strict(vec![("divine", label()), ("arcane", label())])
}

fn ancestries() -> Shape {
    strict(vec![
        ("prefixes", array(label(), None, None)),
        ("speed", integer(1, 100)),
        ("language", string(vec![max(160)])),
        ("note", string(vec![max(500)])),
    ])
}

fn base_combat() -> Shape {
    strict(vec![
        ("actionDice", string(vec![matches(r"^\d*d\d+(?:\+\d+)?$")])),
        ("criticalDie", string(vec![matches(r"^\d*d\d+(?:\+\d+)?$")])),
        ("criticalTable", label()),
        ("attack", label()),
    ])
}

fn ammunition() -> Shape {
    strict(vec![
        ("contains", label()),
        ("sides", integer(1, 100)),
        ("label", string(vec![max(160)])),
    ])
}

fn thief_checks() -> Shape {
    strict(vec![
        ("help", string(vec![Check::Trim, min(1), max(600)])),
        ("presets", array(presets(), Some(1), Some(20))),
        ("armor", optional(Shape::Boolean)),
        ("fixedDc", optional(integer(-100, 100))),
        ("failure", optional(label())),
        ("naturalOne", optional(label())),
    ])
}

fn presets() -> Shape {
    strict(vec![("dc", integer(-100, 100)), ("label", label())])
}

fn instafunnel() -> Shape {
    strip(vec![
        ("monster", array(label(), Some(1), None)),
        ("trap", array(label(), Some(1), None)),
        ("event", array(label(), Some(1), None)),
    ])
}

fn augurs() -> Shape {
    strict(vec![
        ("languages", array(integer(1, 100), None, None)),
        ("hp", array(integer(1, 100), None, None)),
        ("speed", array(integer(1, 100), None, None)),
        ("reflexSave", array(integer(1, 100), None, None)),
        ("fortitudeSave", array(integer(1, 100), None, None)),
        ("willSave", array(integer(1, 100), None, None)),
        ("armorClass", array(integer(1, 100), None, None)),
        ("initiative", array(integer(1, 100), None, None)),
        ("meleeAttack", array(integer(1, 100), None, None)),
        ("missileAttack", array(integer(1, 100), None, None)),
        ("meleeDamage", array(integer(1, 100), None, None)),
        ("missileDamage", array(integer(1, 100), None, None)),
    ])
}

fn classes() -> Shape {
    strict(vec![
        ("promotion", promotion()),
        ("hitDie", integer(1, 100)),
        ("startingGold", optional(starting_gold())),
        ("rows", array(classes_rows(), Some(1), Some(100))),
        ("titles", record(label(), array(label(), None, Some(100)))),
    ])
}

fn promotion() -> Shape {
    strict(vec![
        ("ancestry", label()),
        (
            "notes",
            optional(array(string(vec![min(1), max(1000)]), None, None)),
        ),
        (
            "firstLevelNotes",
            optional(array(string(vec![min(1), max(1000)]), None, None)),
        ),
        (
            "laterNotes",
            optional(array(string(vec![min(1), max(1000)]), None, None)),
        ),
        (
            "castingAbility",
            optional(choices(&[
                "strength",
                "agility",
                "stamina",
                "personality",
                "intelligence",
                "luck",
            ])),
        ),
        ("luckyWeapon", optional(Shape::Boolean)),
        ("luckySpell", optional(Shape::Boolean)),
        ("freePatronPair", optional(Shape::Boolean)),
        ("initiativePerLevel", optional(Shape::Boolean)),
        ("nightlyLuck", optional(Shape::Boolean)),
        (
            "shieldBash",
            optional(string(vec![matches(r"^\d*d\d+(?:\+\d+)?$")])),
        ),
        ("language", optional(label())),
        ("languageRolls", optional(choices(&["one", "modifier"]))),
    ])
}

fn starting_gold() -> Shape {
    strict(vec![
        ("count", integer(1, 100)),
        ("sides", integer(1, 100)),
        (
            "levelTwoBonus",
            optional(union(vec![integer(0, 10000), level_two_bonus()])),
        ),
    ])
}

fn level_two_bonus() -> Shape {
    strict(vec![
        ("count", integer(1, 100)),
        ("sides", integer(1, 100)),
        ("multiplier", integer(1, 100)),
    ])
}

fn classes_rows() -> Shape {
    strict(vec![
        (
            "attack",
            string(vec![matches(r"^\+(?:\d+|d\d+(?:\+\d+)?)$")]),
        ),
        ("criticalDie", string(vec![matches(r"^\d*d\d+(?:\+\d+)?$")])),
        ("criticalTable", label()),
        (
            "actionDice",
            string(vec![matches(r"^\d+d\d+(?:\+\d+d\d+)*$")]),
        ),
        ("reflexSave", integer(-100, 100)),
        ("fortitudeSave", integer(-100, 100)),
        ("willSave", integer(-100, 100)),
        ("criticalThreatRange", optional(label())),
        (
            "luckDie",
            optional(string(vec![matches(r"^\d*d\d+(?:\+\d+)?$")])),
        ),
        ("stealth", optional(integer(-100, 100))),
        (
            "divineSpells",
            optional(fixed(
                number(vec![Check::Int, at_least(-100), at_most(100), at_least(0)]),
                5,
            )),
        ),
        (
            "spellCapacity",
            optional(number(vec![
                Check::Int,
                at_least(-100),
                at_most(100),
                at_least(0),
            ])),
        ),
        (
            "maxSpellLevel",
            optional(number(vec![
                Check::Int,
                at_least(1),
                at_most(100),
                at_most(5),
            ])),
        ),
    ])
}

fn magic() -> Shape {
    strict(vec![
        ("extra", integer(-100, 100)),
        (
            "maximum",
            number(vec![
                Check::Int,
                at_least(-100),
                at_most(100),
                at_least(0),
                at_most(5),
            ]),
        ),
    ])
}

fn deities() -> Shape {
    strict(vec![
        ("names", array(label(), Some(1), None)),
        ("weapons", label()),
    ])
}

fn composition() -> Shape {
    strict(vec![
        ("offerSupplements", optional(Shape::Boolean)),
        ("defaultBase", nonempty()),
        ("modes", optional(array(modes(), None, None))),
        ("bases", array(bases(), Some(1), None)),
        ("modules", array(modules(), None, None)),
        (
            "mechanicVariants",
            optional(array(mechanic_variants(), None, None)),
        ),
    ])
}

fn modes() -> Shape {
    strict(vec![
        ("id", nonempty()),
        ("label", nonempty()),
        ("moduleId", nonempty()),
        ("default", nonempty()),
        ("choices", array(modes_choices(), Some(1), None)),
    ])
}

fn modes_choices() -> Shape {
    strict(vec![
        ("id", nonempty()),
        ("label", nonempty()),
        ("characterResolutions", optional(record(text(), nonempty()))),
        ("characterLink", optional(character_link())),
    ])
}

fn character_link() -> Shape {
    strict(vec![
        ("label", nonempty()),
        ("sharedFields", array(nonempty(), Some(1), None)),
        ("characterResolutions", optional(record(text(), nonempty()))),
    ])
}

fn bases() -> Shape {
    strict(vec![
        ("id", nonempty()),
        ("label", nonempty()),
        ("modules", array(nonempty(), Some(1), None)),
        ("characterRequires", optional(array(nonempty(), None, None))),
        (
            "characterSignature",
            optional(array(nonempty(), None, None)),
        ),
        ("mechanics", optional(record(text(), nonempty()))),
        ("characterSheet", optional(character_sheet())),
        ("groupPage", optional(group_page())),
        ("dice", optional(dice_rules())),
    ])
}

fn character_sheet() -> Shape {
    strict(vec![
        ("sections", array(character_sheet_sections(), None, None)),
        ("lists", array(lists(), None, None)),
        (
            "layout",
            optional(union(vec![sheet_layout(), layout_alternative()])),
        ),
    ])
}

fn character_sheet_sections() -> Shape {
    strict(vec![
        ("id", nonempty()),
        ("label", text()),
        (
            "layout",
            optional(choices(&["paired-current-max", "meters"])),
        ),
        ("hideHeader", optional(Shape::Boolean)),
        ("advancement", optional(advancement())),
        ("recovery", optional(sheet_recovery())),
        ("rulesQuery", optional(text())),
        ("fields", array(sheet_field(), None, None)),
    ])
}

fn advancement() -> Shape {
    strict(vec![
        ("label", nonempty()),
        (
            "sides",
            union(devils_tables::SIDES.into_iter().map(literal).collect()),
        ),
        ("maximum", positive_integer()),
        ("ratings", array(nonempty(), Some(1), None)),
        ("markSuffix", nonempty()),
        ("reportField", nonempty()),
        ("rewardField", nonempty()),
    ])
}

fn sheet_recovery() -> Shape {
    strict(vec![
        ("label", nonempty()),
        ("pools", array(pools(), Some(1), None)),
        ("clear", array(nonempty(), None, None)),
        ("limits", optional(array(limits(), None, None))),
        ("partial", optional(partial())),
    ])
}

fn pools() -> Shape {
    strict(vec![("current", nonempty()), ("maximum", nonempty())])
}

fn limits() -> Shape {
    strict(vec![
        ("field", nonempty()),
        ("allow", array(nonempty(), None, None)),
    ])
}

fn partial() -> Shape {
    strict(vec![
        ("reportField", nonempty()),
        ("options", array(partial_options(), Some(1), None)),
    ])
}

fn partial_options() -> Shape {
    strict(vec![
        ("label", nonempty()),
        ("usedField", nonempty()),
        ("clearOne", optional(Shape::Boolean)),
        ("rolls", array(rolls(), Some(1), None)),
    ])
}

fn rolls() -> Shape {
    strict(vec![
        ("current", nonempty()),
        (
            "sides",
            union(devils_tables::SIDES.into_iter().map(literal).collect()),
        ),
        ("bonusDice", optional(array(nonempty(), None, Some(8)))),
    ])
}

fn sheet_field() -> Shape {
    strict(vec![
        ("key", nonempty()),
        ("label", text()),
        (
            "kind",
            choices(&["text", "number", "checkbox", "textarea", "entries", "vices"]),
        ),
        ("rulesQuery", optional(text())),
        ("placeholder", optional(text())),
        (
            "spendOptions",
            optional(array(spend_options(), Some(1), None)),
        ),
        ("entryMarking", optional(entry_marking())),
        ("options", optional(array(fields_options(), Some(1), None))),
        (
            "defaultValue",
            optional(union(vec![
                text(),
                number(vec![Check::Finite]),
                Shape::Boolean,
            ])),
        ),
        ("inEncounter", optional(Shape::Boolean)),
        ("meter", optional(meter())),
        ("roll", optional(meter_roll())),
    ])
}

fn spend_options() -> Shape {
    strict(vec![
        ("label", nonempty()),
        (
            "cost",
            number(vec![
                Check::Int,
                gt(0),
                at_least(-9_007_199_254_740_991.0),
                at_most(9_007_199_254_740_991.0),
            ]),
        ),
    ])
}

fn entry_marking() -> Shape {
    strict(vec![
        ("label", nonempty()),
        ("action", nonempty()),
        ("categories", array(nonempty(), Some(1), None)),
        ("field", nonempty()),
        ("ladder", array(mark_ladder(), Some(1), None)),
    ])
}

fn mark_ladder() -> Shape {
    strict(vec![
        ("atLeast", number(vec![Check::Int])),
        ("value", nonnegative()),
    ])
}

fn fields_options() -> Shape {
    strict(vec![
        ("value", nonempty()),
        ("label", nonempty()),
        ("rulesQuery", optional(nonempty())),
    ])
}

fn meter() -> Shape {
    strict(vec![
        ("max", integer(1, 24)),
        ("capacityKey", optional(nonempty())),
        ("clickable", optional(Shape::Boolean)),
        ("hideLabel", optional(Shape::Boolean)),
        (
            "shape",
            choices(&["diamond", "box", "circle", "shield", "bolt", "dollar"]),
        ),
        (
            "presentation",
            optional(choices(&["badge", "strip", "cylinder"])),
        ),
        (
            "spinSound",
            optional(string(vec![matches(r"^[a-z][a-z0-9-]*$")])),
        ),
        ("caption", optional(nonempty())),
        ("check", optional(check())),
        ("hint", optional(nonempty())),
        ("markers", optional(array(markers(), None, None))),
    ])
}

fn check() -> Shape {
    strict(vec![
        ("label", nonempty()),
        ("sides", integer(2, 100)),
        ("successLabel", nonempty()),
        ("failureLabel", nonempty()),
        ("successSound", string(vec![matches(r"^[a-z][a-z0-9-]*$")])),
        ("failureSound", string(vec![matches(r"^[a-z][a-z0-9-]*$")])),
    ])
}

fn markers() -> Shape {
    strict(vec![
        ("at", integer(1, 24)),
        ("label", nonempty()),
        ("reminder", optional(nonempty())),
    ])
}

fn meter_roll() -> Shape {
    strict(vec![
        ("kind", literal("save")),
        ("label", text()),
        ("unfavorableWhen", optional(nonempty())),
    ])
}

fn lists() -> Shape {
    strict(vec![
        ("key", nonempty()),
        ("label", text()),
        ("slots", array(text(), None, None)),
        ("rulesQuery", optional(text())),
        ("slotTypes", optional(array(text(), None, None))),
        ("groupStarts", optional(array(nonnegative(), None, None))),
        ("editInDialog", optional(Shape::Boolean)),
        ("itemHeadings", optional(array(text(), None, None))),
        ("skipCategories", optional(array(text(), None, None))),
        ("weaponCategories", optional(array(text(), None, None))),
        ("weaponRange", optional(weapon_range())),
    ])
}

fn weapon_range() -> Shape {
    strict(vec![
        ("melee", array(text(), None, None)),
        ("ranged", array(text(), None, None)),
    ])
}

fn sheet_layout() -> Shape {
    strict(vec![
        ("kind", literal("rails")),
        ("playFields", optional(array(nonempty(), None, None))),
        ("headerSection", optional(nonempty())),
        ("fullWidthEntries", optional(array(nonempty(), None, None))),
        ("left", optional(array(text(), None, None))),
        ("feature", optional(array(text(), None, None))),
        ("right", optional(layout_right())),
    ])
}

fn layout_right() -> Shape {
    strict(vec![
        ("sections", optional(array(text(), None, None))),
        ("lists", optional(array(text(), None, None))),
    ])
}

fn layout_alternative() -> Shape {
    strict(vec![
        ("kind", literal("folio")),
        ("title", nonempty()),
        ("identity", nonempty()),
        ("stats", array(nonempty(), None, None)),
        ("main", array(nonempty(), None, None)),
        ("aside", array(nonempty(), None, None)),
    ])
}

fn group_page() -> Shape {
    strict(vec![
        ("label", optional(nonempty())),
        ("sections", array(group_page_sections(), None, None)),
        ("hirelings", optional(hirelings())),
        ("obligations", optional(obligations())),
        ("starshipSheet", optional(starship_sheet())),
        ("groupAssets", optional(array(group_assets(), None, None))),
    ])
}

fn group_page_sections() -> Shape {
    strict(vec![
        ("id", nonempty()),
        ("label", text()),
        ("visibility", optional(literal("gm"))),
        ("fields", array(group_field(), None, None)),
    ])
}

fn group_field() -> Shape {
    strict(vec![
        ("key", nonempty()),
        ("label", text()),
        (
            "kind",
            choices(&["text", "number", "checkbox", "textarea", "entries", "vices"]),
        ),
        ("rulesQuery", optional(text())),
        ("placeholder", optional(text())),
        (
            "spendOptions",
            optional(array(spend_options(), Some(1), None)),
        ),
        ("entryMarking", optional(entry_marking())),
        ("options", optional(array(fields_options(), Some(1), None))),
        (
            "defaultValue",
            optional(union(vec![
                text(),
                number(vec![Check::Finite]),
                Shape::Boolean,
            ])),
        ),
        ("inEncounter", optional(Shape::Boolean)),
        ("meter", optional(meter())),
        ("roll", optional(meter_roll())),
    ])
}

fn hirelings() -> Shape {
    strict(vec![
        ("label", text()),
        ("singularLabel", text()),
        ("rulesQuery", text()),
        ("creationHint", text()),
        ("creationRoll", optional(creation_roll())),
        ("sheet", character_sheet()),
        ("levelUpHint", text()),
    ])
}

fn creation_roll() -> Shape {
    strict(vec![
        ("abilities", array(abilities(), None, None)),
        ("hitProtection", abilities()),
        ("weapon", text()),
        ("finishingTouches", optional(finishing_touches())),
    ])
}

fn abilities() -> Shape {
    strict(vec![
        ("currentKey", nonempty()),
        ("maximumKey", nonempty()),
        ("dice", nonempty()),
    ])
}

fn finishing_touches() -> Shape {
    strict(vec![
        ("section", text()),
        ("details", array(text(), None, None)),
        ("firstNames", array(text(), None, None)),
        ("lastName", text()),
    ])
}

fn obligations() -> Shape {
    strict(vec![
        ("label", text()),
        ("singularLabel", text()),
        ("emptyHint", optional(text())),
        ("rulesQuery", optional(text())),
    ])
}

fn starship_sheet() -> Shape {
    strict(vec![
        ("sections", array(character_sheet_sections(), None, None)),
        ("lists", array(lists(), None, None)),
        (
            "layout",
            optional(union(vec![sheet_layout(), layout_alternative()])),
        ),
        ("sizes", optional(array(sizes(), None, None))),
        (
            "baseValues",
            optional(record(text(), union(vec![text(), number(vec![])]))),
        ),
        ("partsList", optional(text())),
        ("parts", optional(array(parts(), None, None))),
    ])
}

fn sizes() -> Shape {
    strict(vec![
        ("id", nonempty()),
        ("label", text()),
        ("holds", nonnegative()),
        ("fixed", record(text(), union(vec![text(), number(vec![])]))),
        ("note", optional(text())),
    ])
}

fn parts() -> Shape {
    strict(vec![
        ("category", text()),
        ("name", text()),
        ("spec", text()),
        ("detail", text()),
        ("cost", text()),
        ("bulky", Shape::Boolean),
        ("label", text()),
    ])
}

fn group_assets() -> Shape {
    strict(vec![
        ("kind", nonempty()),
        ("label", text()),
        ("singularLabel", text()),
        ("emptyHint", optional(text())),
        ("rulesQuery", optional(text())),
        ("profiles", optional(array(profiles(), Some(1), None))),
        ("defaultProfile", optional(nonempty())),
        (
            "defaultProfilesByBase",
            optional(record(text(), nonempty())),
        ),
        ("sheet", starship_sheet()),
    ])
}

fn profiles() -> Shape {
    strict(vec![
        ("id", nonempty()),
        ("label", nonempty()),
        ("requires", array(nonempty(), None, None)),
        ("sheet", starship_sheet()),
    ])
}

fn dice_rules() -> Shape {
    strict(vec![
        ("sheetRolls", optional(sheet_rolls())),
        ("results", optional(results())),
        ("freeRoll", optional(free_roll())),
        (
            "defaultSides",
            optional(union(vec![
                literal(4),
                literal(6),
                literal(8),
                literal(10),
                literal(12),
                literal(20),
            ])),
        ),
        ("rollHint", optional(text())),
        ("matchingPool", optional(literal("directors-cut"))),
        ("save", optional(dice_save())),
        ("damage", optional(damage())),
        (
            "skillCheck",
            optional(constrain(Constraint::TierThreshold, skill_check())),
        ),
    ])
}

fn free_roll() -> Shape {
    strict(vec![
        ("allDiceByDefault", optional(Shape::Boolean)),
        ("sides", optional(free_roll_sides())),
    ])
}

fn free_roll_sides() -> Shape {
    strict(vec![
        ("3", optional(Shape::Boolean)),
        ("4", optional(Shape::Boolean)),
        ("5", optional(Shape::Boolean)),
        ("6", optional(Shape::Boolean)),
        ("7", optional(Shape::Boolean)),
        ("8", optional(Shape::Boolean)),
        ("10", optional(Shape::Boolean)),
        ("12", optional(Shape::Boolean)),
        ("14", optional(Shape::Boolean)),
        ("16", optional(Shape::Boolean)),
        ("20", optional(Shape::Boolean)),
        ("24", optional(Shape::Boolean)),
        ("30", optional(Shape::Boolean)),
        ("44", optional(Shape::Boolean)),
        ("66", optional(Shape::Boolean)),
        ("100", optional(Shape::Boolean)),
    ])
}

fn dice_save() -> Shape {
    strict(vec![
        ("sides", literal(20)),
        ("success", choices(&["equal-or-under", "equal-or-over"])),
        ("automaticSuccess", number(vec![Check::Int])),
        ("automaticFailure", number(vec![Check::Int])),
        ("automaticLabels", optional(automatic_labels())),
        ("poolLabels", optional(pool_labels())),
        ("opposedBest", optional(choices(&["lower", "higher"]))),
        ("push", optional(push())),
        ("types", array(types(), None, None)),
        ("outcomes", outcomes()),
    ])
}

fn automatic_labels() -> Shape {
    strict(vec![("success", text()), ("failure", text())])
}

fn pool_labels() -> Shape {
    strict(vec![("favorable", nonempty()), ("unfavorable", nonempty())])
}

fn push() -> Shape {
    strict(vec![
        ("module", nonempty()),
        ("conditions", array(nonempty(), Some(1), None)),
        (
            "excludedUses",
            record(text(), array(nonempty(), Some(1), None)),
        ),
    ])
}

fn types() -> Shape {
    strict(vec![("id", nonempty()), ("label", text())])
}

fn outcomes() -> Shape {
    strict(vec![
        ("normal", automatic_labels()),
        ("advantage", optional(automatic_labels())),
        ("disadvantage", optional(automatic_labels())),
    ])
}

fn damage() -> Shape {
    strict(vec![
        ("impairedSides", literal(4)),
        ("enhancedSides", literal(12)),
        ("multipleRolls", literal("keep-highest")),
    ])
}

fn skill_check() -> Shape {
    constrain(
        Constraint::ResultCoverage,
        strict(vec![
            (
                "dice",
                string(vec![matches(
                    r"^(?:[1-9]|1[0-9]|20)d(?:4|6|8|10|12|20|100)$",
                )]),
            ),
            (
                "results",
                optional(array(
                    constrain(
                        Constraint::ResultBounds,
                        strict(vec![
                            (
                                "id",
                                string(vec![matches(r"^[a-zA-Z][a-zA-Z0-9_-]{0,39}$")]),
                            ),
                            ("label", string(vec![Check::Trim, min(1), max(200)])),
                            ("source", choices(&["total", "natural"])),
                            ("equals", optional(number(vec![Check::Int]))),
                            ("equalsField", optional(string(vec![min(1)]))),
                            ("min", optional(number(vec![Check::Int]))),
                            ("max", optional(number(vec![Check::Int]))),
                            (
                                "priority",
                                optional(number(vec![Check::Int, at_least(-1000), at_most(1000)])),
                            ),
                            ("passed", optional(Shape::Boolean)),
                            ("style", optional(choices(&["crit", "success", "failure"]))),
                        ]),
                    ),
                    Some(1),
                    Some(64),
                )),
            ),
            (
                "modifierLimits",
                optional(constrain(
                    Constraint::ModifierLimits,
                    strict(vec![
                        (
                            "min",
                            number(vec![Check::Int, at_least(-100), at_most(100)]),
                        ),
                        (
                            "max",
                            number(vec![Check::Int, at_least(-100), at_most(100)]),
                        ),
                    ]),
                )),
            ),
            ("success", literal("equal-or-over")),
            ("defaultDifficulty", number(vec![Check::Int])),
            ("label", string(vec![Check::Trim, min(1), max(40)])),
            (
                "tiers",
                optional(strict(vec![
                    ("miss", string(vec![Check::Trim, min(1), max(40)])),
                    ("weakHit", string(vec![Check::Trim, min(1), max(40)])),
                    ("strongHit", string(vec![Check::Trim, min(1), max(40)])),
                    (
                        "strongHitAt",
                        number(vec![Check::Int, at_least(2), at_most(30)]),
                    ),
                    (
                        "modifierLimits",
                        optional(constrain(
                            Constraint::ModifierLimits,
                            strict(vec![
                                (
                                    "min",
                                    number(vec![Check::Int, at_least(-100), at_most(100)]),
                                ),
                                (
                                    "max",
                                    number(vec![Check::Int, at_least(-100), at_most(100)]),
                                ),
                            ]),
                        )),
                    ),
                ])),
            ),
        ]),
    )
}
fn modules() -> Shape {
    strict(vec![
        ("id", nonempty()),
        ("label", nonempty()),
        (
            "kind",
            choices(&["base", "book", "flick", "crossover", "role", "mechanic"]),
        ),
        ("requires", array(nonempty(), None, None)),
        ("conflictsWith", optional(array(nonempty(), None, None))),
        ("contentModules", array(nonempty(), None, None)),
        ("freeRoll", optional(free_roll())),
        ("crossoverOnly", optional(Shape::Boolean)),
        ("mechanics", optional(array(mechanics(), None, None))),
        (
            "characterOptions",
            optional(array(character_options(), None, None)),
        ),
        ("characterSheet", optional(modules_character_sheet())),
        ("groupPage", optional(group_page())),
        (
            "groupFieldOptions",
            optional(array(group_field_options(), None, None)),
        ),
    ])
}

fn mechanics() -> Shape {
    strict(vec![
        ("id", nonempty()),
        ("variant", nonempty()),
        ("scope", choices(&["room", "character"])),
    ])
}

fn character_options() -> Shape {
    strict(vec![
        ("id", nonempty()),
        ("label", nonempty()),
        ("fieldKey", nonempty()),
        ("requires", array(nonempty(), None, None)),
        ("rulesQuery", optional(nonempty())),
        ("sourceLabel", optional(nonempty())),
        ("combinesWith", optional(combines_with())),
        ("additionalChoice", optional(additional_choice())),
        ("aliases", optional(array(nonempty(), None, None))),
    ])
}

fn combines_with() -> Shape {
    strict(vec![
        ("fieldKey", nonempty()),
        ("additionalFields", optional(array(nonempty(), None, None))),
        ("label", nonempty()),
    ])
}

fn additional_choice() -> Shape {
    strict(vec![
        ("fieldKey", nonempty()),
        ("key", nonempty()),
        ("label", nonempty()),
    ])
}

fn modules_character_sheet() -> Shape {
    strict(vec![
        ("protect", optional(Shape::Boolean)),
        ("addToSheet", optional(nonempty())),
        (
            "spendOptions",
            optional(record(nonempty(), array(spend_options(), Some(1), None))),
        ),
        (
            "entryCategories",
            optional(record(nonempty(), array(nonempty(), Some(1), None))),
        ),
        ("specialties", optional(specialties())),
        (
            "sections",
            optional(array(character_sheet_sections(), None, None)),
        ),
        ("lists", optional(array(lists(), None, None))),
        ("scope", optional(choices(&["room", "character"]))),
        (
            "defaultValues",
            optional(record(
                nonempty(),
                union(vec![text(), number(vec![Check::Finite]), Shape::Boolean]),
            )),
        ),
        (
            "meterMarkerOverrides",
            optional(array(meter_marker_overrides(), None, None)),
        ),
    ])
}

fn specialties() -> Shape {
    strict(vec![
        ("step", string(vec![matches(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")])),
        ("group", nonempty()),
        ("like", nonempty()),
        ("ratings", record(nonempty(), array(nonempty(), None, None))),
    ])
}

fn meter_marker_overrides() -> Shape {
    strict(vec![
        ("fieldKey", nonempty()),
        ("whenChecked", nonempty()),
        ("at", integer(1, 24)),
        ("label", nonempty()),
        ("reminder", optional(nonempty())),
    ])
}

fn group_field_options() -> Shape {
    strict(vec![
        ("key", nonempty()),
        ("options", array(fields_options(), None, None)),
        ("removeValues", optional(array(nonempty(), None, None))),
    ])
}

fn mechanic_variants() -> Shape {
    strict(vec![
        ("mechanic", nonempty()),
        ("variant", nonempty()),
        ("requires", array(nonempty(), None, None)),
        (
            "characterSheet",
            optional(mechanic_variants_character_sheet()),
        ),
        ("groupPage", optional(group_page())),
        ("groupPageChanges", optional(group_page_changes())),
    ])
}

fn mechanic_variants_character_sheet() -> Shape {
    strict(vec![
        ("removeFields", optional(array(nonempty(), None, None))),
        ("removeSections", optional(array(nonempty(), None, None))),
        (
            "sections",
            optional(array(character_sheet_sections(), None, None)),
        ),
        ("fields", optional(array(variant_field(), None, None))),
        ("placements", optional(array(placements(), None, None))),
    ])
}

fn variant_field() -> Shape {
    strict(vec![("sectionId", nonempty()), ("field", sheet_field())])
}

fn placements() -> Shape {
    strict(vec![
        ("sectionId", nonempty()),
        ("region", choices(&["stats", "main", "aside"])),
    ])
}

fn group_page_changes() -> Shape {
    strict(vec![
        ("removeSections", optional(array(nonempty(), None, None))),
        ("removeFields", optional(array(nonempty(), None, None))),
        (
            "sections",
            optional(array(group_page_sections(), None, None)),
        ),
        ("fields", optional(array(group_change_field(), None, None))),
    ])
}

fn group_change_field() -> Shape {
    strict(vec![("sectionId", nonempty()), ("field", group_field())])
}

fn sounds() -> Shape {
    strict(vec![
        ("id", string(vec![matches(r"^[a-z][a-z0-9-]*$")])),
        (
            "file",
            string(vec![matches(r"^[a-z0-9][a-z0-9_-]*\.(mp3|wav|ogg)$")]),
        ),
        ("title", nonempty()),
        ("attribution", nonempty()),
        (
            "sourceUrl",
            string(vec![Check::Url, matches(r"^https?:\/\/")]),
        ),
        ("license", nonempty()),
        (
            "licenseUrl",
            string(vec![Check::Url, matches(r"^https?:\/\/")]),
        ),
    ])
}

fn source_documents() -> Shape {
    strict(vec![
        ("id", nonempty()),
        ("markdownFile", nonempty()),
        ("canonicalFile", optional(text())),
        ("correctionsFile", optional(text())),
        ("tablesFile", optional(text())),
        ("tablesRequires", optional(array(nonempty(), None, None))),
        ("license", nonempty()),
    ])
}

fn content_modules() -> Shape {
    strict(vec![
        ("id", nonempty()),
        ("label", text()),
        ("sourceDocumentId", nonempty()),
        ("rootHeadings", array(text(), None, None)),
        ("classification", choices(&["gm", "player"])),
        ("compatibility", optional(compatibility())),
        ("storageNamespace", nonempty()),
        ("provides", array(text(), None, None)),
        ("requires", array(text(), None, None)),
        ("conflictsWith", optional(array(text(), None, None))),
        (
            "characterSheet",
            optional(content_modules_character_sheet()),
        ),
    ])
}

fn compatibility() -> Shape {
    strict(vec![
        ("family", nonempty()),
        ("version", number(vec![Check::Int])),
    ])
}

fn content_modules_character_sheet() -> Shape {
    strict(vec![
        (
            "sections",
            optional(array(character_sheet_sections(), None, None)),
        ),
        ("lists", optional(array(lists(), None, None))),
    ])
}

fn entry_catalogues() -> Shape {
    strict(vec![
        ("fieldKey", nonempty()),
        ("options", array(entry_catalogues_options(), None, None)),
    ])
}

fn entry_catalogues_options() -> Shape {
    strict(vec![
        ("id", nonempty()),
        ("title", nonempty()),
        ("text", nonempty()),
        ("sourceLabel", optional(nonempty())),
        ("startingChoice", optional(starting_choice())),
        ("requires", optional(array(nonempty(), None, None))),
        ("providers", optional(array(nonempty(), Some(1), None))),
    ])
}

fn starting_choice() -> Shape {
    strict(vec![
        ("step", string(vec![matches(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")])),
        ("rating", optional(nonempty())),
    ])
}

fn inventory_load() -> Shape {
    strict(vec![
        ("kind", literal("inventory-load")),
        ("listKey", nonempty()),
        ("capacityField", nonempty()),
        ("capacityDivisor", positive_integer()),
        ("itemWeights", record(nonempty(), nonnegative())),
        ("capacityItem", optional(capacity_item())),
        ("groups", array(inventory_load_groups(), None, None)),
        ("message", nonempty()),
    ])
}

fn capacity_item() -> Shape {
    strict(vec![("name", nonempty()), ("bonus", positive_integer())])
}

fn inventory_load_groups() -> Shape {
    strict(vec![
        ("fields", array(nonempty(), Some(1), None)),
        ("perItem", positive_integer()),
        ("rounding", choices(&["up", "down"])),
    ])
}

fn range() -> Shape {
    strict(vec![
        ("kind", literal("range")),
        ("key", nonempty()),
        ("min", optional(number(vec![]))),
        ("max", optional(number(vec![]))),
        ("message", nonempty()),
    ])
}

fn flag() -> Shape {
    strict(vec![
        ("kind", literal("flag")),
        ("key", nonempty()),
        ("equals", Shape::Boolean),
        ("message", nonempty()),
    ])
}

fn list_occupancy() -> Shape {
    strict(vec![
        ("kind", literal("list-occupancy")),
        ("listKey", nonempty()),
        ("tiers", array(tiers(), Some(1), None)),
    ])
}

fn tiers() -> Shape {
    strict(vec![
        ("atLeast", number(vec![Check::Int])),
        ("message", nonempty()),
    ])
}

fn compare() -> Shape {
    strict(vec![
        ("kind", literal("compare")),
        ("key", nonempty()),
        ("against", nonempty()),
        ("operator", choices(&[">", "<"])),
        ("scale", optional(number(vec![]))),
        ("offset", optional(number(vec![]))),
        ("message", nonempty()),
        ("beyond", optional(beyond())),
    ])
}

fn beyond() -> Shape {
    strict(vec![("offset", number(vec![])), ("message", nonempty())])
}

fn initiative() -> Shape {
    strict(vec![
        ("model", choices(&["none", "side", "individual", "cards"])),
        ("cards", optional(cards())),
        ("sides", optional(array(initiative_sides(), None, None))),
        ("sideOrder", optional(choices(&["fixed", "roll"]))),
        ("roll", optional(initiative_roll())),
        ("entrySave", optional(entry_save())),
        ("tieBreak", optional(literal("party-wins"))),
        ("allowIndividualVariant", optional(Shape::Boolean)),
        ("note", optional(text())),
    ])
}

fn cards() -> Shape {
    strict(vec![
        ("size", integer(2, 100)),
        ("slotsFrom", nonempty()),
        ("firstRoundPicks", optional(Shape::Boolean)),
        ("retainLabel", optional(nonempty())),
        ("drawTwoLabel", optional(nonempty())),
        ("waiting", optional(Shape::Boolean)),
        ("npcGroups", optional(Shape::Boolean)),
    ])
}

fn initiative_sides() -> Shape {
    strict(vec![("id", nonempty()), ("label", text())])
}

fn initiative_roll() -> Shape {
    strict(vec![
        ("dice", nonempty()),
        ("modifierFrom", optional(choices(&["best-dex", "dex"]))),
        ("label", text()),
    ])
}

fn entry_save() -> Shape {
    strict(vec![
        ("label", text()),
        ("appliesTo", literal("party")),
        (
            "onFailure",
            choices(&["after-opponents", "skip-first-turn"]),
        ),
        ("description", text()),
    ])
}

fn npc_statblock() -> Shape {
    strict(vec![
        ("hitPointsKey", nonempty()),
        ("attackTables", optional(attack_tables())),
        ("armorKey", optional(text())),
        ("parser", optional(choices(&["inline", "labelled"]))),
        ("weaponKeys", optional(array(text(), None, None))),
        ("weaponRange", optional(weapon_range())),
        ("fields", array(npc_field(), Some(1), None)),
    ])
}

fn attack_tables() -> Shape {
    strict(vec![
        ("preventRepeat", optional(Shape::Boolean)),
        ("field", nonempty()),
        ("byValue", record(nonempty(), nonempty())),
    ])
}

fn npc_field() -> Shape {
    strict(vec![
        ("key", nonempty()),
        ("label", text()),
        ("kind", choices(&["number", "text"])),
        ("inSummary", optional(Shape::Boolean)),
        ("editableInEncounter", optional(Shape::Boolean)),
    ])
}

fn attribute_damage() -> Shape {
    strict(vec![
        ("label", text()),
        ("note", optional(text())),
        ("criticalDamage", optional(critical_damage())),
        (
            "attributes",
            array(attribute_damage_attributes(), None, None),
        ),
    ])
}

fn critical_damage() -> Shape {
    strict(vec![
        ("attributeId", nonempty()),
        ("key", nonempty()),
        ("label", text()),
    ])
}

fn attribute_damage_attributes() -> Shape {
    strict(vec![
        ("id", nonempty()),
        ("label", text()),
        ("currentKey", nonempty()),
        ("maximumKey", nonempty()),
        ("statblockKey", optional(text())),
    ])
}

fn trait_catalog() -> Shape {
    strict(vec![("headings", array(text(), None, None))])
}

fn npc_catalog() -> Shape {
    strict(vec![
        ("heading", text()),
        ("entryLevel", integer(1, 6)),
        ("exclude", array(text(), None, None)),
        ("entries", optional(array(entries(), None, None))),
    ])
}

fn entries() -> Shape {
    strict(vec![
        ("id", nonempty()),
        ("name", nonempty()),
        ("markdown", text()),
        (
            "statblock",
            record(text(), union(vec![text(), number(vec![])])),
        ),
        ("requires", optional(array(nonempty(), None, None))),
    ])
}

fn vice_catalog() -> Shape {
    strict(vec![("column", nonempty())])
}

fn table_catalog() -> Shape {
    strict(vec![
        ("label", text()),
        ("exclude", array(text(), None, None)),
        ("tags", array(text(), None, None)),
    ])
}

fn optional_rules() -> Shape {
    strict(vec![
        ("id", string(vec![matches(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")])),
        ("label", nonempty()),
        ("hint", optional(text())),
        (
            "feature",
            choices(&[
                "tags",
                "core-mission-heat",
                "core-plan-b",
                "core-combat-rolls",
            ]),
        ),
        ("default", Shape::Boolean),
        ("required", optional(Shape::Boolean)),
        ("rulesQuery", optional(text())),
    ])
}

fn character_creation() -> Shape {
    strict(vec![
        ("label", nonempty()),
        ("rulesQuery", optional(text())),
        ("guidedFinish", optional(Shape::Boolean)),
        ("packetGuide", optional(packet_guide())),
        (
            "steps",
            array(
                tagged(
                    "kind",
                    vec![
                        ("roll-scores", roll_scores()),
                        ("roll-table", roll_table()),
                        ("packet", packet()),
                        ("grant", grant()),
                        ("derive", derive_step()),
                        ("set", select_set()),
                        ("text", select_text()),
                        ("rules", creation_rules()),
                        ("save", steps_save()),
                    ],
                ),
                Some(1),
                None,
            ),
        ),
    ])
}

fn roll_scores() -> Shape {
    strict(vec![
        ("id", string(vec![matches(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")])),
        ("label", nonempty()),
        ("hint", optional(text())),
        ("rulesQuery", optional(text())),
        ("optional", optional(Shape::Boolean)),
        ("kind", literal("roll-scores")),
        ("scores", array(score(), Some(1), None)),
        ("sequential", optional(Shape::Boolean)),
        (
            "rearrange",
            optional(tagged(
                "kind",
                vec![("swap", swap()), ("substitute", substitute())],
            )),
        ),
        ("array", optional(score_array())),
    ])
}

fn score() -> Shape {
    strict(vec![
        ("label", nonempty()),
        ("dice", nonempty()),
        ("currentKey", nonempty()),
        ("maximumKey", optional(nonempty())),
    ])
}

fn swap() -> Shape {
    strict(vec![
        ("kind", literal("swap")),
        ("count", positive_integer()),
    ])
}

fn substitute() -> Shape {
    strict(vec![
        ("kind", literal("substitute")),
        ("value", number(vec![Check::Int])),
        ("count", positive_integer()),
    ])
}

fn score_array() -> Shape {
    strict(vec![
        ("values", array(number(vec![Check::Int]), Some(1), None)),
        ("label", optional(nonempty())),
    ])
}

fn roll_table() -> Shape {
    strict(vec![
        ("id", string(vec![matches(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")])),
        ("label", nonempty()),
        ("hint", optional(text())),
        ("rulesQuery", optional(text())),
        ("optional", optional(Shape::Boolean)),
        ("kind", literal("roll-table")),
        ("section", nonempty()),
        (
            "tables",
            array(
                constrain(
                    Constraint::Column,
                    constrain(
                        Constraint::Position,
                        constrain(
                            Constraint::Table,
                            constrain(Constraint::Choose, roll_table_tables()),
                        ),
                    ),
                ),
                Some(1),
                None,
            ),
        ),
        ("joinInto", optional(join_into())),
        ("entryInto", optional(entry_into())),
        ("editable", optional(editable())),
    ])
}

fn roll_table_tables() -> Shape {
    strict(vec![
        ("table", optional(nonempty())),
        ("firstOf", optional(array(nonempty(), Some(1), None))),
        (
            "fromPacket",
            optional(string(vec![matches(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")])),
        ),
        ("position", optional(positive_integer())),
        ("column", optional(nonempty())),
        ("columnFirstOf", optional(array(nonempty(), Some(1), None))),
        ("choose", optional(Shape::Boolean)),
        ("field", optional(nonempty())),
        ("stowInto", optional(nonempty())),
        (
            "fromStep",
            optional(string(vec![matches(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")])),
        ),
    ])
}

fn join_into() -> Shape {
    strict(vec![
        ("field", nonempty()),
        ("separator", text()),
        ("prefixWith", optional(choices(&["table", "column"]))),
    ])
}

fn entry_into() -> Shape {
    strict(vec![("field", nonempty())])
}

fn editable() -> Shape {
    strict(vec![
        ("placeholder", optional(text())),
        ("multiline", optional(Shape::Boolean)),
        ("stowInto", optional(nonempty())),
        ("listSuggestions", optional(Shape::Boolean)),
    ])
}

fn packet() -> Shape {
    strict(vec![
        ("id", string(vec![matches(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")])),
        ("label", nonempty()),
        ("hint", optional(text())),
        ("rulesQuery", optional(text())),
        ("optional", optional(Shape::Boolean)),
        ("kind", literal("packet")),
        (
            "additionalSections",
            optional(array(nonempty(), Some(1), None)),
        ),
        ("drawTables", optional(array(nonempty(), Some(1), None))),
        ("under", nonempty()),
        ("dice", optional(nonempty())),
        ("prose", optional(nonempty())),
        ("grantFrom", optional(nonempty())),
        ("rollTablesUnder", optional(Shape::Boolean)),
        ("reuse", optional(array(packet_reuse(), None, None))),
        ("listKey", optional(nonempty())),
        ("offerTableResults", optional(Shape::Boolean)),
        ("into", optional(packet_target())),
    ])
}

fn packet_reuse() -> Shape {
    strict(vec![
        ("position", positive_integer()),
        (
            "fromStep",
            string(vec![matches(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")]),
        ),
    ])
}

fn packet_target() -> Shape {
    strict(vec![
        ("field", optional(nonempty())),
        ("joinInto", optional(join_into())),
    ])
}

fn grant() -> Shape {
    strict(vec![
        ("id", string(vec![matches(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")])),
        ("label", nonempty()),
        ("hint", optional(text())),
        ("rulesQuery", optional(text())),
        ("optional", optional(Shape::Boolean)),
        ("kind", literal("grant")),
        (
            "requiredEntriesFrom",
            optional(record(text(), union(vec![nonnegative(), literal("all")]))),
        ),
        ("entryChoices", optional(entry_choices())),
        ("loadouts", optional(loadouts())),
        ("listKey", optional(nonempty())),
        ("items", optional(array(nonempty(), None, None))),
        ("roll", optional(array(set_roll(), None, None))),
        (
            "reviewFrom",
            optional(array(
                string(vec![matches(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")]),
                Some(1),
                None,
            )),
        ),
        ("describeInto", optional(describe_into())),
        ("entryInto", optional(entry_into())),
    ])
}

fn entry_choices() -> Shape {
    strict(vec![
        ("requires", requires()),
        (
            "ratingStep",
            string(vec![matches(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")]),
        ),
        ("common", array(nonempty(), None, None)),
        ("byRating", record(text(), array(nonempty(), None, None))),
        ("maximum", nonnegative()),
        ("entryText", nonempty()),
        ("marking", optional(marking())),
    ])
}

fn requires() -> Shape {
    strict(vec![("field", nonempty()), ("value", nonempty())])
}

fn marking() -> Shape {
    strict(vec![
        ("label", nonempty()),
        ("field", nonempty()),
        ("ladder", array(marking_ladder(), Some(1), None)),
    ])
}

fn marking_ladder() -> Shape {
    strict(vec![("atLeast", number(vec![])), ("value", nonnegative())])
}

fn loadouts() -> Shape {
    strict(vec![
        ("field", nonempty()),
        ("dice", nonempty()),
        ("groups", record(text(), loadouts_groups())),
    ])
}

fn loadouts_groups() -> Shape {
    strict(vec![
        ("roll", array(loadout_roll(), None, None)),
        ("sets", array(sets(), Some(1), None)),
    ])
}

fn loadout_roll() -> Shape {
    strict(vec![
        ("dice", nonempty()),
        ("field", nonempty()),
        ("label", nonempty()),
    ])
}

fn sets() -> Shape {
    strict(vec![
        ("name", nonempty()),
        (
            "lists",
            record(
                text(),
                array(
                    union(vec![nonempty(), array(nonempty(), Some(1), None)]),
                    None,
                    None,
                ),
            ),
        ),
    ])
}

fn set_roll() -> Shape {
    strict(vec![
        ("dice", nonempty()),
        ("field", nonempty()),
        ("label", nonempty()),
    ])
}

fn describe_into() -> Shape {
    strict(vec![("field", nonempty()), ("separator", text())])
}

fn derive_step() -> Shape {
    strict(vec![
        ("id", string(vec![matches(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")])),
        ("label", nonempty()),
        ("hint", optional(text())),
        ("rulesQuery", optional(text())),
        ("optional", optional(Shape::Boolean)),
        ("kind", literal("derive")),
        ("derive", array(derive_value(), Some(1), None)),
        ("selection", optional(selection())),
        ("reviewChanges", optional(Shape::Boolean)),
        ("automatic", optional(Shape::Boolean)),
    ])
}

fn derive_value() -> Shape {
    strict(vec![
        ("key", nonempty()),
        (
            "op",
            choices(&[
                "copy",
                "constant",
                "sum",
                "difference",
                "lookup",
                "equipment-armor",
            ]),
        ),
        ("from", optional(array(nonempty(), None, None))),
        ("pick", optional(choices(&["highest", "lowest", "total"]))),
        ("value", optional(number(vec![]))),
        ("ladder", optional(array(derive_ladder(), None, None))),
        ("offsetByChoice", optional(offset_by_choice())),
        ("maximum", optional(number(vec![Check::Finite]))),
    ])
}

fn derive_ladder() -> Shape {
    strict(vec![("atLeast", number(vec![])), ("value", number(vec![]))])
}

fn offset_by_choice() -> Shape {
    strict(vec![
        ("field", nonempty()),
        ("values", record(nonempty(), number(vec![Check::Finite]))),
    ])
}

fn selection() -> Shape {
    strict(vec![
        ("multiplier", positive_integer()),
        ("countField", nonempty()),
        ("counts", record(text(), positive_integer())),
        ("groupField", nonempty()),
        ("groupMinimum", nonnegative()),
        ("groups", record(text(), selection_groups())),
    ])
}

fn selection_groups() -> Shape {
    strict(vec![
        ("fields", array(nonempty(), None, None)),
        (
            "specialties",
            optional(record(text(), array(nonempty(), None, None))),
        ),
    ])
}

fn select_set() -> Shape {
    strict(vec![
        ("id", string(vec![matches(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")])),
        ("label", nonempty()),
        ("hint", optional(text())),
        ("rulesQuery", optional(text())),
        ("optional", optional(Shape::Boolean)),
        ("kind", literal("set")),
        (
            "values",
            record(text(), union(vec![number(vec![]), text(), Shape::Boolean])),
        ),
        ("defaults", optional(Shape::Boolean)),
        ("automatic", optional(Shape::Boolean)),
    ])
}

fn select_text() -> Shape {
    strict(vec![
        ("id", string(vec![matches(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")])),
        ("label", nonempty()),
        ("hint", optional(text())),
        ("rulesQuery", optional(text())),
        ("optional", optional(Shape::Boolean)),
        ("kind", literal("text")),
        ("field", nonempty()),
        ("placeholder", optional(text())),
        (
            "options",
            optional(array(selection_options(), Some(1), None)),
        ),
        (
            "defaultValue",
            optional(union(vec![
                text(),
                number(vec![Check::Finite]),
                Shape::Boolean,
            ])),
        ),
        ("multiline", optional(Shape::Boolean)),
    ])
}

fn selection_options() -> Shape {
    strict(vec![("value", nonempty()), ("label", nonempty())])
}

fn creation_rules() -> Shape {
    strict(vec![
        ("id", string(vec![matches(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")])),
        ("label", nonempty()),
        ("hint", optional(text())),
        ("rulesQuery", optional(text())),
        ("optional", optional(Shape::Boolean)),
        ("kind", literal("rules")),
    ])
}

fn steps_save() -> Shape {
    strict(vec![
        ("id", string(vec![matches(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")])),
        ("label", nonempty()),
        ("hint", optional(text())),
        ("rulesQuery", optional(text())),
        ("optional", optional(Shape::Boolean)),
        ("kind", literal("save")),
        ("key", nonempty()),
        ("type", nonempty()),
        ("on", choices(&["success", "failure"])),
        (
            "then",
            array(
                tagged(
                    "kind",
                    vec![
                        ("roll-scores", roll_scores()),
                        ("roll-table", roll_table()),
                        ("packet", packet()),
                        ("grant", grant()),
                        ("derive", derive_step()),
                        ("set", select_set()),
                        ("text", select_text()),
                        ("rules", creation_rules()),
                    ],
                ),
                None,
                None,
            ),
        ),
    ])
}

fn dice3d() -> Shape {
    strict(vec![
        ("version", literal(1)),
        (
            "dice",
            optional(constrain(
                Constraint::UniqueIds,
                array(
                    constrain(Constraint::CustomDie, custom_dice()),
                    None,
                    Some(24),
                ),
            )),
        ),
        ("presentation", optional(presentation())),
    ])
}

fn custom_dice() -> Shape {
    strict(vec![
        ("id", string(vec![matches(r"^[a-z][a-z0-9-]{0,31}$")])),
        ("name", string(vec![Check::Trim, min(1), max(60)])),
        (
            "shape",
            optional(union(vec![
                literal(3),
                literal(4),
                literal(5),
                literal(6),
                literal(7),
                literal(8),
                literal(10),
                literal(12),
                literal(14),
                literal(16),
                literal(20),
                literal(24),
                literal(30),
            ])),
        ),
        ("geometry", optional(geometry())),
        (
            "resultFaces",
            optional(array(integer(0, 63), Some(2), Some(64))),
        ),
        ("values", array(integer(-999, 999), Some(2), Some(64))),
    ])
}

fn geometry() -> Shape {
    strict(vec![
        (
            "vertices",
            array(
                tuple(vec![
                    number(vec![Check::Finite, at_least(-10), at_most(10)]),
                    number(vec![Check::Finite, at_least(-10), at_most(10)]),
                    number(vec![Check::Finite, at_least(-10), at_most(10)]),
                ]),
                Some(4),
                Some(64),
            ),
        ),
        (
            "faces",
            array(array(integer(0, 63), Some(3), Some(32)), Some(4), Some(64)),
        ),
    ])
}

fn presentation() -> Shape {
    strict(vec![
        (
            "shapes",
            optional(union(vec![
                literal("standard"),
                constrain(
                    Constraint::Unique,
                    array(
                        union(vec![
                            literal(3),
                            literal(4),
                            literal(5),
                            literal(6),
                            literal(7),
                            literal(8),
                            literal(10),
                            literal(12),
                            literal(14),
                            literal(16),
                            literal(20),
                            literal(24),
                            literal(30),
                        ]),
                        None,
                        Some(13),
                    ),
                ),
            ])),
        ),
        ("customDice", optional(Shape::Boolean)),
    ])
}

fn theme() -> Shape {
    strict(vec![
        ("format", literal(1)),
        (
            "id",
            string(vec![matches(r"^installed-[a-z][a-z0-9-]{0,47}$")]),
        ),
        ("name", string(vec![Check::Trim, min(1), max(64)])),
        (
            "version",
            string(vec![matches(r"^\d{1,6}(?:\.\d{1,6}){0,3}$")]),
        ),
        ("description", optional(string(vec![max(1024)]))),
        ("author", optional(string(vec![max(200)]))),
        ("license", optional(string(vec![max(200)]))),
        ("minApi", optional(positive_integer())),
        (
            "stylesheets",
            optional(array(
                string(vec![
                    max(150),
                    matches(r"^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[a-zA-Z0-9]+)*$"),
                ]),
                None,
                Some(8),
            )),
        ),
        (
            "typography",
            optional(record(
                choices(&[
                    "application",
                    "heading",
                    "body",
                    "button",
                    "menu-item",
                    "display",
                    "condensed",
                    "numeric",
                    "mono",
                    "dice-result",
                    "label",
                    "multilingual",
                ]),
                string(vec![matches(r"^[A-Za-z][A-Za-z0-9-]{0,31}$")]),
            )),
        ),
        (
            "icons",
            optional(record(
                choices(&["dice", "menu", "book", "add", "save", "search"]),
                string(vec![
                    max(150),
                    matches(r"^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[a-zA-Z0-9]+)*$"),
                ]),
            )),
        ),
        ("effects", optional(effects())),
        (
            "homepage",
            optional(string(vec![Check::Url, max(2048), matches(r"^https:\/\/")])),
        ),
        (
            "source",
            optional(string(vec![Check::Url, max(2048), matches(r"^https:\/\/")])),
        ),
        ("copyright", optional(string(vec![max(512)]))),
        (
            "preview",
            optional(string(vec![
                max(150),
                matches(r"^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[a-zA-Z0-9]+)*$"),
            ])),
        ),
        (
            "notices",
            optional(array(
                string(vec![
                    max(150),
                    matches(r"^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[a-zA-Z0-9]+)*$"),
                ]),
                None,
                Some(16),
            )),
        ),
        ("room", optional(room())),
        ("dice", optional(theme_dice())),
        ("assets", optional(array(assets(), None, Some(96)))),
        ("fonts", optional(array(fonts(), None, Some(24)))),
        ("variants", optional(array(variants(), None, Some(8)))),
    ])
}

fn effects() -> Shape {
    strict(vec![
        (
            "scanlines",
            optional(number(vec![at_least(0), at_most(0.09)])),
        ),
        (
            "vignette",
            optional(number(vec![at_least(0), at_most(0.25)])),
        ),
        (
            "pulse",
            optional(string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ),
        ("corners", optional(choices(&["cut", "round", "plain"]))),
        ("segments", optional(integer(2, 40))),
    ])
}

fn room() -> Shape {
    strict(vec![
        ("scheme", choices(&["light", "dark"])),
        ("colors", theme_colors()),
    ])
}

fn theme_colors() -> Shape {
    strict(vec![
        ("bg", string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ("surface", string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ("rail", string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ("text", string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ("muted", string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ("line", string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ("accent", string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ("accent-soft", string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ("button-text", string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ("friendly", string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ("hostile", string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ("dice-match-1", string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ("dice-match-2", string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ("dice-match-3", string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ("dice-match-4", string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
    ])
}

fn theme_dice() -> Shape {
    strict(vec![
        ("body", string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ("ink", string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ("accent", string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ("finish", choices(&["matte", "satin", "gloss"])),
        (
            "texture",
            optional(string(vec![
                max(150),
                matches(r"^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[a-zA-Z0-9]+)*$"),
            ])),
        ),
    ])
}

fn assets() -> Shape {
    strict(vec![
        (
            "path",
            string(vec![
                max(150),
                matches(r"^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[a-zA-Z0-9]+)*$"),
            ]),
        ),
        ("license", optional(string(vec![max(512)]))),
        ("credit", optional(string(vec![max(512)]))),
    ])
}

fn fonts() -> Shape {
    strict(vec![
        (
            "family",
            string(vec![matches(r"^[A-Za-z][A-Za-z0-9-]{0,31}$")]),
        ),
        (
            "path",
            string(vec![
                max(150),
                matches(r"^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[a-zA-Z0-9]+)*$"),
            ]),
        ),
        ("weight", optional(integer(100, 900))),
        ("style", optional(choices(&["normal", "italic"]))),
        (
            "fallback",
            optional(choices(&["serif", "sans-serif", "monospace", "system-ui"])),
        ),
    ])
}

fn variants() -> Shape {
    strict(vec![
        ("id", string(vec![matches(r"^[a-z][a-z0-9-]{0,31}$")])),
        ("name", string(vec![Check::Trim, min(1), max(64)])),
        ("colors", optional(variant_colors())),
        ("scheme", optional(choices(&["light", "dark"]))),
        (
            "stylesheets",
            optional(array(
                string(vec![
                    max(150),
                    matches(r"^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[a-zA-Z0-9]+)*$"),
                ]),
                None,
                Some(8),
            )),
        ),
        (
            "typography",
            optional(record(
                choices(&[
                    "application",
                    "heading",
                    "body",
                    "button",
                    "menu-item",
                    "display",
                    "condensed",
                    "numeric",
                    "mono",
                    "dice-result",
                    "label",
                    "multilingual",
                ]),
                string(vec![matches(r"^[A-Za-z][A-Za-z0-9-]{0,31}$")]),
            )),
        ),
        (
            "icons",
            optional(record(
                choices(&["dice", "menu", "book", "add", "save", "search"]),
                string(vec![
                    max(150),
                    matches(r"^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[a-zA-Z0-9]+)*$"),
                ]),
            )),
        ),
        ("effects", optional(effects())),
    ])
}

fn variant_colors() -> Shape {
    strict(vec![
        ("bg", optional(string(vec![matches(r"^#[a-fA-F0-9]{6}$")]))),
        (
            "surface",
            optional(string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ),
        (
            "rail",
            optional(string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ),
        (
            "text",
            optional(string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ),
        (
            "muted",
            optional(string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ),
        (
            "line",
            optional(string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ),
        (
            "accent",
            optional(string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ),
        (
            "accent-soft",
            optional(string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ),
        (
            "button-text",
            optional(string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ),
        (
            "friendly",
            optional(string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ),
        (
            "hostile",
            optional(string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ),
        (
            "dice-match-1",
            optional(string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ),
        (
            "dice-match-2",
            optional(string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ),
        (
            "dice-match-3",
            optional(string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ),
        (
            "dice-match-4",
            optional(string(vec![matches(r"^#[a-fA-F0-9]{6}$")])),
        ),
    ])
}

fn listing() -> Shape {
    strict(vec![
        (
            "id",
            string(vec![matches(r"^installed-[a-z][a-z0-9-]{0,47}$")]),
        ),
        ("name", string(vec![Check::Trim, min(1), max(64)])),
        (
            "version",
            string(vec![matches(r"^\d{1,6}(?:\.\d{1,6}){0,3}$")]),
        ),
        ("description", optional(string(vec![max(1024)]))),
        ("author", optional(string(vec![max(200)]))),
        ("license", optional(string(vec![max(200)]))),
        ("minApi", optional(positive_integer())),
        (
            "url",
            string(vec![Check::Url, max(2048), matches(r"^https:\/\/")]),
        ),
        ("sha256", string(vec![matches(r"^[a-f0-9]{64}$")])),
        (
            "preview",
            optional(string(vec![Check::Url, max(2048), matches(r"^https:\/\/")])),
        ),
        ("releaseNotes", optional(string(vec![max(2048)]))),
    ])
}

fn table_set() -> Shape {
    strip(vec![
        ("formatVersion", literal(1)),
        ("setName", text()),
        ("sourceDocument", optional(text())),
        (
            "tables",
            array(
                constrain(Constraint::StoredRows, table_set_tables()),
                None,
                None,
            ),
        ),
    ])
}

fn table_set_tables() -> Shape {
    strip(vec![
        ("id", nonempty()),
        ("name", nonempty()),
        ("section", text()),
        ("category", text()),
        (
            "dice",
            string(vec![pattern(
                r"^(?:[1-9]\d?)?d(?:100|66|44|30|24|20|16|14|12|10|8|7|6|5|4|3)$",
                true,
                None,
            )]),
        ),
        ("columns", array(text(), Some(1), None)),
        ("tags", array(text(), None, None)),
        ("rows", array(tables_rows(), None, None)),
        ("classification", optional(choices(&["player", "gm"]))),
        ("requires", optional(array(nonempty(), None, None))),
        ("origin", optional(origin())),
    ])
}

fn tables_rows() -> Shape {
    strip(vec![
        ("label", text()),
        ("min", number(vec![Check::Int])),
        ("max", number(vec![Check::Int])),
        ("cells", array(text(), None, None)),
        ("nextTableId", optional(text())),
    ])
}

fn origin() -> Shape {
    strip(vec![
        ("heading", nullable(heading())),
        ("headingPath", array(text(), None, None)),
        ("tagsLine", nullable(nonnegative())),
        ("tableStart", nonnegative()),
        ("tableEnd", nonnegative()),
        ("dieColumn", text()),
        ("dice", text()),
        ("soleTable", Shape::Boolean),
        ("markdownFile", optional(text())),
    ])
}

fn heading() -> Shape {
    strip(vec![
        ("line", nonnegative()),
        ("level", integer(1, 6)),
        ("text", text()),
    ])
}

fn class_reservation() -> Shape {
    strict(vec![
        ("field", string(vec![min(1)])),
        ("label", string(vec![Check::Trim, min(1), max(40)])),
        ("exclusive", optional(Shape::Boolean)),
        (
            "values",
            optional(array(
                string(vec![Check::Trim, min(1), max(200)]),
                Some(1),
                Some(300),
            )),
        ),
    ])
}

fn portraits() -> Shape {
    strict(vec![
        ("field", string(vec![min(1)])),
        ("title", string(vec![min(1)])),
        ("appearance", optional(choices(&["theme", "floral"]))),
        (
            "gallery",
            array(
                number(vec![Check::Int, at_least(1), at_most(99)]),
                None,
                Some(99),
            ),
        ),
        (
            "portraitPrefix",
            string(vec![matches(r"^[a-z0-9-]{1,40}$")]),
        ),
        (
            "profiles",
            array(
                strict(vec![
                    ("name", string(vec![min(1)])),
                    (
                        "portrait",
                        optional(number(vec![Check::Int, at_least(1), at_most(99)])),
                    ),
                    ("mirror", optional(Shape::Boolean)),
                ]),
                None,
                Some(300),
            ),
        ),
        ("mirrorLabel", optional(string(vec![min(1)]))),
    ])
}

fn name_generator() -> Shape {
    strict(vec![
        (
            "templates",
            array(
                string(vec![Check::Trim, min(1), max(80)]),
                Some(1),
                Some(64),
            ),
        ),
        (
            "pools",
            array(
                strict(vec![
                    ("id", string(vec![matches(r"^[a-z][a-z0-9-]{0,39}$")])),
                    (
                        "values",
                        array(
                            string(vec![Check::Trim, min(1), max(80)]),
                            Some(1),
                            Some(500),
                        ),
                    ),
                    (
                        "when",
                        optional(strict(vec![
                            ("field", string(vec![min(1)])),
                            ("equals", string(vec![min(1)])),
                        ])),
                    ),
                ]),
                Some(1),
                Some(64),
            ),
        ),
    ])
}

fn packet_guide() -> Shape {
    strict(vec![
        ("packetStep", string(vec![Check::Trim, min(1), max(800)])),
        ("exclusive", optional(Shape::Boolean)),
        (
            "resetSteps",
            array(string(vec![Check::Trim, min(1), max(800)]), None, Some(100)),
        ),
        (
            "presentation",
            optional(strict(vec![
                ("appearance", optional(choices(&["theme", "floral"]))),
                ("title", string(vec![Check::Trim, min(1), max(800)])),
                ("subtitle", string(vec![Check::Trim, min(1), max(800)])),
                ("invitation", string(vec![Check::Trim, min(1), max(800)])),
                ("resumeLabel", string(vec![Check::Trim, min(1), max(800)])),
                ("changeWarning", string(vec![Check::Trim, min(1), max(800)])),
                ("entriesLabel", string(vec![Check::Trim, min(1), max(800)])),
                (
                    "namePlaceholder",
                    string(vec![Check::Trim, min(1), max(800)]),
                ),
                ("pronounStep", string(vec![Check::Trim, min(1), max(800)])),
                (
                    "mirrorLabel",
                    optional(string(vec![Check::Trim, min(1), max(800)])),
                ),
                (
                    "mirrorHint",
                    optional(string(vec![Check::Trim, min(1), max(800)])),
                ),
                (
                    "lineup",
                    array(string(vec![Check::Trim, min(1), max(800)]), None, Some(100)),
                ),
                (
                    "gallery",
                    optional(array(
                        number(vec![Check::Int, at_least(1), at_most(99)]),
                        None,
                        Some(100),
                    )),
                ),
                (
                    "portraitPrefix",
                    optional(string(vec![matches(r"^[a-z0-9-]{1,40}$")])),
                ),
                (
                    "names",
                    optional(strict(vec![
                        (
                            "given",
                            array(
                                strict(vec![
                                    ("match", string(vec![Check::Trim, min(1), max(800)])),
                                    (
                                        "names",
                                        array(
                                            string(vec![Check::Trim, min(1), max(800)]),
                                            Some(1),
                                            Some(100),
                                        ),
                                    ),
                                ]),
                                Some(1),
                                Some(8),
                            ),
                        ),
                        (
                            "surnames",
                            array(
                                string(vec![Check::Trim, min(1), max(800)]),
                                Some(1),
                                Some(100),
                            ),
                        ),
                    ])),
                ),
                (
                    "profiles",
                    array(
                        strict(vec![
                            ("name", string(vec![Check::Trim, min(1), max(200)])),
                            ("count", number(vec![Check::Int, at_least(1), at_most(50)])),
                            (
                                "fixed",
                                array(string(vec![Check::Trim, min(1), max(800)]), None, Some(50)),
                            ),
                            (
                                "summary",
                                optional(string(vec![Check::Trim, min(1), max(800)])),
                            ),
                            (
                                "noteCard",
                                optional(string(vec![Check::Trim, min(1), max(800)])),
                            ),
                            (
                                "noteLabel",
                                optional(string(vec![Check::Trim, min(1), max(800)])),
                            ),
                            (
                                "prompt",
                                optional(string(vec![Check::Trim, min(1), max(800)])),
                            ),
                            (
                                "identityHint",
                                optional(string(vec![Check::Trim, min(1), max(800)])),
                            ),
                            (
                                "entryHint",
                                optional(string(vec![Check::Trim, min(1), max(800)])),
                            ),
                            (
                                "portrait",
                                optional(number(vec![Check::Int, at_least(1), at_most(99)])),
                            ),
                            ("mirror", optional(Shape::Boolean)),
                        ]),
                        Some(1),
                        Some(100),
                    ),
                ),
                (
                    "pages",
                    array(
                        strict(vec![
                            (
                                "kind",
                                choices(&[
                                    "choice", "portrait", "identity", "fields", "entries", "review",
                                ]),
                            ),
                            ("step", string(vec![Check::Trim, min(1), max(800)])),
                            ("label", string(vec![Check::Trim, min(1), max(800)])),
                            ("title", string(vec![Check::Trim, min(1), max(800)])),
                            (
                                "hint",
                                optional(string(vec![Check::Trim, min(1), max(800)])),
                            ),
                            (
                                "inputs",
                                optional(array(
                                    strict(vec![
                                        ("step", string(vec![Check::Trim, min(1), max(800)])),
                                        ("label", string(vec![Check::Trim, min(1), max(800)])),
                                        (
                                            "placeholder",
                                            string(vec![Check::Trim, min(1), max(800)]),
                                        ),
                                        (
                                            "rows",
                                            optional(number(vec![
                                                Check::Int,
                                                at_least(1),
                                                at_most(99),
                                            ])),
                                        ),
                                        ("notes", optional(Shape::Boolean)),
                                        (
                                            "suggestions",
                                            optional(string(vec![Check::Trim, min(1), max(800)])),
                                        ),
                                        ("pick", optional(Shape::Boolean)),
                                    ]),
                                    Some(1),
                                    Some(16),
                                )),
                            ),
                        ]),
                        None,
                        Some(40),
                    ),
                ),
            ])),
        ),
    ])
}

fn sheet_rolls() -> Shape {
    constrain(
        Constraint::UniqueIds,
        array(
            strict(vec![
                ("id", string(vec![matches(r"^[a-z][a-z0-9-]{0,39}$")])),
                ("label", string(vec![Check::Trim, min(1), max(40)])),
                (
                    "expression",
                    string(vec![matches(
                        r"^(?:[1-9]|1[0-9]|20)d(?:4|6|8|10|12|20|100)(?:[+-][0-9]{1,3})?$",
                    )]),
                ),
            ]),
            None,
            Some(20),
        ),
    )
}

fn results() -> Shape {
    array(
        constrain(
            Constraint::ResultBounds,
            strict(vec![
                (
                    "id",
                    string(vec![matches(r"^[a-zA-Z][a-zA-Z0-9_-]{0,39}$")]),
                ),
                ("label", string(vec![Check::Trim, min(1), max(200)])),
                ("source", choices(&["total", "natural"])),
                ("equals", optional(number(vec![Check::Int]))),
                ("equalsField", optional(string(vec![min(1)]))),
                ("min", optional(number(vec![Check::Int]))),
                ("max", optional(number(vec![Check::Int]))),
                (
                    "priority",
                    optional(number(vec![Check::Int, at_least(-1000), at_most(1000)])),
                ),
                ("passed", optional(Shape::Boolean)),
                ("style", optional(choices(&["crit", "success", "failure"]))),
                ("sides", number(vec![Check::Int, at_least(2), at_most(100)])),
                (
                    "count",
                    optional(number(vec![Check::Int, at_least(1), at_most(20)])),
                ),
                (
                    "modes",
                    array(
                        choices(&["free", "skill", "save", "sheet", "separate"]),
                        Some(1),
                        Some(5),
                    ),
                ),
            ]),
        ),
        None,
        Some(64),
    )
}
