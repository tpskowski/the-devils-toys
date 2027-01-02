# First run

[← Back to the admin guide](README.md)

## Standing the server up

The Rust executable serves the API and browser client together. Run `devils-toys serve --host 127.0.0.1` from the extracted package and open `http://127.0.0.1:4000`.

For a source checkout, install Rust, a C toolchain, Node.js 22.5 or newer and npm 10 or newer. From the repository root run the following commands.

```bash
npm ci && npm run build && npm start
```

The README covers frontend development and Docker Compose.

Before you put it in front of anyone, decide where its data lives — see
[Operating the server](operating.md#where-the-data-lives). Moving it later is
easy, but only while you remember it is a decision you made.

## Claiming the first account

Open the server in a browser. With an empty database you are offered a one-time
setup screen rather than a sign-in — the button reads **Create the first GM** —
and that account is made a **server admin** as well as a GM. It is the only
account ever created this way.

- Usernames are 2–32 characters.
- Passwords are at least 14 characters.

There is no email, no confirmation step, and no recovery question. The password
you choose here is the only way back in.

**Claim it immediately.** Between the server starting and you filling in that
form, the setup screen is open to whoever reaches it first. If the server is
reachable from anywhere but your own machine, do not start it and walk away.

Once an account exists the setup route is closed for good and returns
`Server setup is already complete.` It does not reopen if you later delete every
account, so do not.

## What to do next

1. Create the accounts your table needs — see [Accounts](accounts.md). You can
   make them all up front; room access can wait.
2. Make yourself or someone else a **Game master**, then create a room. An admin
   can create rooms too, but the account role that is _for_ running tables is
   game master.
3. Set up the room from **Room Config** — see [Rooms](rooms.md).
4. Send each player an invitation link from inside the room.

## Make a second admin, today

**There is no self-service password change.** Nobody — player, GM, or admin —
can change their own password from inside the application. Every reset is
performed _on_ an account _by_ somebody else, from the Players & characters
screen, which never lists you to yourself.

You also cannot change your own role.

Put those together and a server with one admin has a single point of failure
that no amount of care in the application can rescue: lose that password and
there is no route back in. An admin can reset any other account's password,
including another admin's.

**So make a second admin account now and keep its password somewhere safe.**
That is the difference between an inconvenience and restoring from a backup.
