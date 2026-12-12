# Rooms

[← Back to the admin guide](README.md)

## The Rooms section

**Management → Rooms** in the rail is the register of rooms you can manage, showing
what each one is played on, who runs it, and who sits at it. A GM sees the same
screen holding only the rooms they run.

Three things happen here that happen nowhere else:

- **Opening a room for somebody else.** The create form takes a name, a system,
  and — for an admin — the account that will run it. A GM's form has no such
  field: a GM makes rooms for themselves.
- **Assigning its players.** Choose any existing player, GM or admin account
  under **Players at this table**. They join with player permissions. Only the
  room's current GM is excluded from the choices.
- **Handing the room to a different GM**, below.

Deleting a room is here too, and is the same permanent deletion the room's own
settings offers.

## At the live table

Only members can open a live room, read its chat, or join its presence.
An admin seated as a player enters immediately with the same view as any
other player. Changing seats clears the previous view, including private
rolls and hidden media.

To manage a room where you play, choose **Assume admin** in the top bar
and confirm. You can then use the GM controls, read private rolls and hidden
notes, and open the room in Room Config and Management. The GM keeps their
seat and your active character stays selected.

Access applies to this room across tabs in the current sign-in. Choose
**Return to player** in the top bar to switch back. Signing out or losing
your player seat also ends the temporary access.

## Opening Room Config

**Room Config** is where a room is set up rather than run. It opens from the
rail's Manage section, at its own address, carrying the room you already had
open or asking which one.

![The Room Config room picker, as an admin](../images/admin-room-config.png)

What each role finds there:

- a **player** reaches nothing;
- a **GM** reaches the rooms they are GM of;
- an **admin** can open rooms they run, rooms where they have assumed admin
  access, and rooms they have not joined.
  A privacy screen appears before another GM's content loads. Choose
  **View private content** to continue or **Back to rooms** to leave.
  Reloading or switching rooms resets that choice.

Archived rooms are listed too, and marked. Retiring a room is exactly when
somebody wants to go and tidy it up.

## What "without joining" means

This is the part worth being precise about, because it is a privacy promise as
much as a convenience.

Reaching a room as an admin **does not add you to it**. You appear in no room's
presence, you receive none of its chat, and the players see no sign that you are
there. Membership is untouched.

**An admin or GM who joins as a player has player permissions in that room.**
The room stays out of Room Config and the management register while they play.
The room's GM can remove that membership under **Players at this table**.

**Management → Characters** initially shows characters from rooms you run.
This includes rooms where you have assumed admin access. Admins can reveal
characters from other rooms they manage. Rooms still in player mode stay hidden.

## Archiving

Archiving is a GM's action, in the room's own settings, not an admin-only one.
An archived room drops out of the main room list into an **Archived** section
and can be restored from the same place.

Room settings show how many characters will be archived. Characters with another active room stay available there. Restoring a room also restores its characters.

**Prefer archiving to deleting.** It is the reversible one.

## Deleting a room

**Admins only.** It is in the room's settings and on the room's record under
**Management → Rooms**, behind a **Permanent deletion** disclosure in both, and
you must type the room's name to arm the button.

> Delete this room and all of its messages, memberships, and stored room data.
> This cannot be undone.

That is accurate, and broader than it sounds. Deleting a room removes its
uploaded files from disk as well as its rows: every map, scene, reference, and
audio track, plus the portraits belonging to its hirelings and shared assets.
It also removes its Wiki pages, folders, links, and map legends.

What is _not_ deleted:

- **Accounts.** Members lose the room, not their sign-in.
- **Characters with another active room.** Both deletion screens show how many characters will be deleted with the room, including player-owned sheets.

There is no undo and no trash. If you are not certain, archive it, and delete it
next month when you still feel the same way.

## Who a room's GM is, and how that changes

A room acquires a GM in three ways:

1. **Whoever created it** becomes its GM.
2. **An admin names one** when they open the room, or hands the room over
   afterwards from **Management → Rooms**.
3. **Whoever demotes its GM to player** inherits it — see
   [Accounts](accounts.md#changing-a-role).

Adding somebody to a room still always adds them as a **player**. The GM chair
is a separate control, on the room's own record, and only an admin sees it.

Handing a table over takes one action:

1. Open **Management → Rooms** and select the room.
2. Choose the incoming GM under **Game master** and assign it.

What that does, and it says so before it does it:

- the account you chose becomes the room's GM;
- the outgoing GM **stays at the table as a player**, rather than being turned
  out of it;
- the room's recorded creator becomes the new GM.

Only a game master or admin account can be seated. A player-level account is not
offered, because demoting an account to player already takes its rooms away —
seating one would be undone the next time anybody looked.

The incoming GM sees the change where they sit: they are not signed out, and
neither is the outgoing one.

An outgoing admin now has player permissions in that room.

---

[← Accounts](accounts.md) · [Operating the server →](operating.md)
