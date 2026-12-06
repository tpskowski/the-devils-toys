# Room Config

[← Back to the GM guide](README.md)

**Room Config** in the rail's Manage section. It opens in its own tab, on its
own address, carrying the room you already had open or asking which one.

It is the wide version of the room's own controls, and it is where a room is set
up rather than run. Nothing in it replaces anything in the room — the two are
additive.

## Disabling a book or module

Archive the room, then open **Room Config → Module cleanup**. Clear the saved modules you want to remove and save your changes. Archiving changes the room’s status. Take a [server backup](../admin/operating.md#backups) first if you need to restore its contents. The confirmation lists the modules the room will lose, including dependencies. Assets still supplied by another enabled module stay available.

Disabling a module permanently removes its identifiable room content, including customized NPC templates, their tracked copies and spawned combatants, and group assets that require a removed kind or profile. Re-enabling it restores the system defaults. Older copies saved without a source have no reliable module association.

Characters can use several modules. An incompatible player-owned character leaves the active roster and encounters in this room. Its owner keeps the sheet. An incompatible unclaimed character in this room’s pool is deleted.

Before installing a system release that removes a module, archive every room using that module, including rooms that enable it through a base or another book. The installer lists the active rooms that still need archiving. Rooms using only retained modules can stay active.

A system upgrade that removes a module also deletes customized NPCs and tracked copies sourced exclusively from that module, including their encounter entries. NPCs transferred to another enabled module retain their room edits. Other room assets use the GM-confirmed removal process above.

## The sections a room has

The list down the left follows the room's system and its settings, so no two
rooms necessarily offer the same thing.

| Section                         | Always there?                               |
| ------------------------------- | ------------------------------------------- |
| **Library**                     | Yes                                         |
| **Wiki**                        | Only once the room's Wiki setting is on     |
| **NPCs**                        | Yes                                         |
| **Items & weapons**             | Yes                                         |
| **Calendar**                    | Only once the room's Calendar setting is on |
| **Playlists**                   | Only once the room's Music setting is on    |
| **Hirelings** / **Freelancers** | Only where the system has them              |
| **Starship** / **Group assets** | Only where the system has them              |
| **Campaign**                    | Yes                                         |

A section your **system** does not have is left out entirely, because there is
nothing you could do to gain it. A section your **room** has switched off is
listed and marked, with the switch that turns it on — that is where you would go
looking for it.

## Library

Every map, scene, and reference the room owns.

![The Library in Room Config](../images/gm-config-library.png)

Upload with **Add files**, having chosen what to file them as. Maps and scenes
take PNG, JPEG, or WebP; references take those **and Markdown**, which is how
you get a written handout rather than a picture of one.

The columns are worth reading properly:

- **Filed as** — Map, Scene, or Reference. Change it by selecting rows and using
  the bulk bar. A Markdown file can only ever be a Reference.
- **Visible** — an eye you can click. Open means the room can see it; closed
  means it cannot. This is the single switch that decides whether a player sees
  a handout, or sees the active map at all.
- **In use** — whether this is the room's current map or scene.
- **Make active** / **Reveal** — the action that puts it in front of the table.
- **Tags** — only in a room whose system offers tags and has them switched on.
  Type your own words on any asset and the search box finds by them, which is
  how a library of two hundred handouts stays usable.

Selecting rows with the checkboxes gives you a bulk bar for refiling, showing,
hiding, and deleting several at once.

**Unused** filters to assets nothing is pointing at: a reference the room has
never revealed, or an image filed as a map or scene that has never been the
active one. It is the tidy-up view.

Two things to hold apart, because they catch people out:

> **Active** is which map the room is on. **Visible** is whether players can see
> it. A map can be active and hidden, which is exactly what you want while you
> are getting one ready.

An encounter map is a third thing again — putting a map on the encounter board
shows it to the table whether or not the Library has revealed it, and reveals
nothing elsewhere.

### Map legends

With the Wiki on, each map row has a **Legend** picker. Choose a page already in
the room, or **Write one** to make a page named for that map; a page can be the
legend of one map only. The legend button appears on that map at the table.

The map's eye and the legend page's sharing are separate. A map may be visible
while its legend remains a private GM note, and a player receives no legend in
that case. Sharing the page makes its legend available without changing the
map's visibility. The Wiki's pages, private ownership, and links are covered in
[The wiki](../wiki.md).

## Wiki

The Wiki section is the wide working surface for the room notebook. GMs can
write, edit, move, and delete every page and folder; a player can do those things
only to their own. Every new page starts private. The **Share** and **Unshare**
controls are deliberately GM-only, because making a page visible changes what
the table knows.

The page tree and search are access-aware: another player's private page is not
listed or searchable. A visible page can sit under a privately owned folder;
the readable path is retained without handing another player control of that
folder.

For how the editor's `@` chips respect NPC, asset, and page visibility, and how
to resolve a save conflict, see [The wiki](../wiki.md).

## Items & weapons

Your room's own additions to its system's gear.

The system's catalogue lives in the application and is never written to. What
you do here is an overlay on top of it: entries you add, entries you retire, and
entries you customise by copying and retiring the original in one step.

![Items and weapons](../images/gm-config-items.png)

- **Add an item** takes a name, the parenthetical, a cost, and a description.
  The panel shows you **how it will be read** before you save — whether it
  counts as a weapon, and what damage, traits, and reach it will carry.
- **Retiring** an entry only takes it out of the pickers. Slots hold plain text,
  so gear already written on a sheet stays exactly where it is.
- Nothing you do here touches any other room.

### A thing you will hit immediately

**Only Monolith ships with a gear catalogue.** Cairn and Cities Without Number
have empty ones, so in those rooms the weapon pickers — on character slots and
on NPC statblocks — have nothing to offer until _you_ add something here.

That is not a fault, and nothing is broken. It means that in a Cairn room, gear
is free text by default, and this section is how you build a catalogue if you
want one. Add a weapon here and it appears in every picker in the room.

## Calendar

Builds the calendar the room's clock then runs.

![The Calendar section](../images/gm-config-calendar.png)

Months, weekdays, and parts of a day are named rows you can rename, reorder, add
to, and remove — not one comma-separated line. Holidays and recurring events are
a table below, each either weekly or a yearly holiday on a given month and day.

**Lasts** is how many days the event runs from the day it starts on. Give a feast
three and it sits on all three of its days, numbered `1/3`, `2/3`, `3/3`; a run
beginning near the end of a month finishes in the next one rather than stopping
at the month's edge.

There are five ways an event can repeat. A **holiday** is a day of a named
month, every year. A **monthly** event is a day of every month. A **weekly**
event is a day of the week. **Every other week** and **every X days** are
counted instead: they name a date they pass through — month, year, and day —
and then repeat every other week, or every however many days you set, counting
forward and back from it. Counting from a date you choose is what lets you say
_which_ of the alternating weeks the event lands on; before, that was decided by
counting weeks from the calendar's own year one, which you could not see or move.

"Every other week" is two of **your** weeks, not fourteen days. On a five-day
week it repeats every ten.

**Day** means different things down the column, and this is the one place the
table can mislead you: for a **weekly** event it is the day of the **week**, and
for everything else it is the day of the **month**. Give a weekly event day 15 in
a seven-day week and there is no such weekday for it to fall on, so it never
happens — the row says so beneath the field rather than leaving you to wonder why
nothing appears on the calendar.

**Players** is the show/hide switch, and it is a real one. An event set to
Hidden is taken out of the calendar before it is sent to a player, rather than
sent to them and covered up — so it is not in their room, not in what their
browser is told when you advance the clock, and not in the calendar they would
get by asking the server for it. On your own page it is drawn dashed with a
struck-through eye, so you can see what the table cannot. Set it back to Shown
on the day the town finds out.

**Parts per day** is what decides how far one click of the clock moves: set it
to one and advancing moves a whole day; set it to three and each click moves
dawn to noon to dusk.

Where the numbers and the name lists disagree — five days a week but four names
— it says so and still saves, because a calendar with an unnamed weekday is
workable.

Advancing the clock is not here. That is a live act, and it stays in the room.

## Playlists

Named, ordered lists of the room's music, beside the room's music itself.

![The Playlists section](../images/gm-config-playlists.png)

**Add MP3s** puts music in the room without leaving the panel — one file or a
selection — and the tags are read as each one arrives. A file the server refuses
is named and the rest of the selection still lands.

A playlist is a view over the library rather than a gate on it: a track in no
playlist is still in the room and still playable. The room's music is grouped by
album in track order, and this is also where you fix what the tag reader got
wrong — artist, title, album, and track number.

Building a running order takes drag-and-drop, or the arrows beside each track,
and you can add everything at once or an album at a time.

Choosing which playlist is playing stays in the room, with the rest of the
transport.

## Hirelings, and what the party owns

The party's hired help and its shared property — a ship, a debt — depending on
what the system has.

![The Hirelings section](../images/gm-config-hirelings.png)

Each is a roster with a sheet, a picture, and an order: create, duplicate,
reorder, delete. Hirelings can be rolled up from the system's own creation
rules rather than filled in by hand.

**These are yours alone.** Players can read them on the Group tab and cannot
change them.

## NPCs

Covered in [NPCs and encounters](npcs-and-encounters.md).

## What your system offers

The bottom of the rail lists the optional rules your system has, if it has any:
the parts of the game the book offers rather than imposes. They are the same
switches the room's own settings carry, and they are here because setting a room
up is when you decide them.

They change this panel as well as the room. Switch **Tags** on and the Library
gains a Tags column and every NPC gains a tag field; switch it off and both go
away again, with the words kept for if you change your mind.

## Working with someone else

A save carries the revision it was built from. If somebody else saved first, the
panel tells you what changed and offers you the choice, rather than silently
overwriting them or failing with an error and losing what you typed.

## Campaign

Importing a whole room’s worth of prepared material — maps, scenes, handouts,
music, a cast, prepared fights, gear, the calendar — from one zip, and exporting
this room as one. It writes to every other section on this list, which is why it
sits at the bottom of it.

Nothing lands until you have seen what it would do: the upload is read first and
summarised, and you confirm or walk away. Importing the same campaign again later
brings across what its author has corrected and leaves what you have changed
since exactly as you left it.

It has [a page of its own](campaigns.md), including how to build one.

## Next

[NPCs and encounters →](npcs-and-encounters.md)
