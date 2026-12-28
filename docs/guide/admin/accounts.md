# Accounts

[← Back to the admin guide](README.md)

Everything here lives under **Players & characters**, in the rail's Manage
section. GMs see it too, with a narrower view; what follows is what an admin
sees.

![The Players & characters screen](../images/admin-accounts.png)

## The roster

An admin's roster is **every account on the server except their own**. A GM's is
much smaller: the player-level accounts they created, plus the players in rooms
they run.

Your own account is never in the list. That is why you cannot reset your own
password or change your own role — see
[First run](first-run.md#make-a-second-admin-today).

## Personal API Keys

Open the account menu at the bottom of the game sidebar and choose **API Keys** to connect
[The Devil's CLI](https://github.com/tpskowski/the-devils-cli) to a running game.
Each account can create and revoke its own keys. Give each device or script
a separate name and expiry. The key is displayed once. Paste it at the hidden
prompt from `tdt auth login` and keep it out of chat, scripts and shell history.

Run `tdt room list --configurable` to find rooms you can prepare. A key uses
the account's current permissions for supported commands. An admin who hasn't
joined a room must acknowledge viewing private content with `--view-private`.
An admin seated as a player stays a player through the CLI, even while their
browser temporarily has admin access in that room.

On a server reporting `cli.gm` in `tdt status --json`, a key can also run
sessions in rooms where its owner is the GM. This includes inviting and removing
players, editing and deleting sheets, reading private notes, managing encounters,
and rolling dice. Existing keys gain these operations when the server updates.
Review keys before upgrading and revoke any that should no longer have access.
Copying NPCs or items between rooms requires the GM seat in both rooms.

Use `tdt auth logout` to revoke the saved key. If you lose the device, revoke
its key from the browser. Signing out of the browser leaves keys active.
Resetting the account password revokes all its keys.

## Creating an account

**Add an account** takes a username, an initial password, and a role.

- Usernames are 2–32 characters, and may contain letters, numbers, dots,
  dashes, and underscores.
- Passwords are 14–128 characters, with no required capitals, numbers, or symbols.
  You can share a password reset link so the account holder chooses their own.
- **Only an admin may create a game master or another admin.** A GM creating an
  account can only make a player.

Room access is a separate step, in the account's own record. You can create
every account you need before any room exists.

### Provisioning accounts from the command line

Run the accounts CLI on the server machine, using the same `DEVILS_TOYS_DATA_DIR` as the app.
You can provision accounts after building, before the server starts, or while it is running.
For sandbox setup, supply the username and password in the environment:

```sh
npm run accounts -- ensure "$DEVILS_TOYS_GM_USERNAME" --role admin --password-env DEVILS_TOYS_GM_PASSWORD
```

The argument to `--password-env` is the variable's name. Its value must be a single
line. Leading and trailing spaces are part of the password. To enter and confirm the
password at a hidden prompt, omit that option:

```sh
npm run accounts -- ensure Warden --role gm
```

Choose `admin` for the privileges of the first GM created through browser setup.
The other roles are `gm` and `player`. Creating any account closes browser setup,
so include an admin when provisioning a fresh database.

If the username already has the requested role, the command succeeds and preserves
its password and sessions. A different existing role produces an error. Use the
password reset or role management workflows for deliberate changes.

## Invitations, and what they quietly do

The other way in is an invitation link, made by a room's GM from inside the
room. That flow is the player's, and it is documented in
[Joining a table](../joining.md). Two things about it are the admin's business:

**An invitation creates the account immediately.** The moment the link is made,
the account exists with an unguessable placeholder password, and the username is
taken. An invited name you see on the roster with no rooms and no activity is
probably an invitation nobody has redeemed yet.

**Revoking an invitation does not remove the account.** It invalidates the link.
The account stays, holding its username.

Links expire 30 days after they are made, and each one can be redeemed once.
The token is stored hashed, so an admin reading the database cannot recover a
link that has already been handed out — reissue instead.

## Resetting a password

From the account's record, choose **Create reset link** and **Copy link** to
share it privately. The link works once and expires after 24 hours. Creating a
new link replaces the previous one; changing the password also invalidates it.
Opening it signs the current browser session out, even if it belongs to another
account. The recipient chooses and confirms a password, then signs in normally.
Saving signs the target account out everywhere. Merely creating or opening the
link does not change the target account's password.

The direct **Reset password** form is also available. It does two things:

1. Replaces the password.
2. **Signs that account out everywhere**, dropping its sessions and
   disconnecting it from any room it is sitting in.

An admin can reset any account, including another admin's. A GM can reset only a
player-level account they manage; the application says so plainly rather than
failing quietly.

### When nobody can sign in

If the last admin forgets their password there is no way back in through the
application — a server with no usable admin cannot install a system, make a room,
or add an account. Recovery is from the machine the database is on, which is the
right place for it: whoever can read that file can already read every session in
it.

```bash
npm run accounts list
npm run accounts reset <username>
```

Run it wherever the server's data directory is, setting `DEVILS_TOYS_DATA_DIR` if
it is not the default. It asks for the password rather than taking it as an
argument — an argument is visible to every other process on the machine and is
written to your shell history — and it signs the account out everywhere, exactly
as a reset in the application does. See [Operating the server](operating.md).

## Changing a role

**Admins only.** Choose the role on the account's record and save.

Promoting is uneventful. Demoting a game master to a player is not, because a
GM may be the only person who can run their rooms:

> Downgrading this account will transfer their room / rooms to you. Confirm the
> role change to continue.

Confirming does exactly that, for every room they run:

- **you** become the room's GM;
- **they** stay in the room as a player;
- the room's recorded creator becomes you.

The demoted account is signed out so it cannot keep acting on the old role from
a page it already had open.

This moves **every** room the account runs, to whoever clicked. To hand over one
table rather than all of them — or to hand one to somebody who is not the admin
doing the handing — use the GM chair on the room's own record instead
([Rooms](rooms.md#who-a-rooms-gm-is-and-how-that-changes)).

## Rooms

The **Rooms** tab of the same screen is the register of rooms: opening one,
choosing who runs it, assigning its players, and deleting it. Room access can be
given from either end — an account's record lists the rooms, a room's record
lists the accounts — and the two write the same memberships. See
[Rooms](rooms.md#the-rooms-section).

## Characters

The **Characters** tab of the same screen prepares character records before a
campaign starts. Choose its room when creating the character. You can assign its player later. On upgrade, older sheets with no recorded room are preserved in an archived “Unassigned characters” room for their system.

Give the player access to the room _before_ assigning them a character in it.
Full sheets stay where they belong, on the room's own Characters screen.

## What you cannot do

There is no delete-account action in the application. An account that should stop
being used is demoted to player and removed from its rooms; the row stays, and so
does its username. That is usually what you want: a room names its creator, a
message names its author, and deleting the account would leave those pointing at
nothing.

`npm run accounts delete <username>` exists for an account that has genuinely
done nothing — a mistyped username, an invitation never used. It refuses an
account that created a room, wrote a message, uploaded anything, or made a table
set, naming what is in the way, and it refuses to delete the only admin.

---

[← Back to the admin guide](README.md) · [Rooms →](rooms.md)
