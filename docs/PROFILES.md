# Profiles: several people, one install

One Nostroma can hold more than one person. Each profile has its own chats, spaces, models and settings, and it can
have a password. An install that never adds a profile works exactly as before: the default profile is the folder that
install already uses.

## What a profile is

- **The default profile** is the install's own folder: `~/.nostroma` (or `NOSTROMA_HOME` when you set it). Every
  chat, space and model an install had before is here, and nothing is moved when you add another profile.
- **Any other profile** is a folder under `profiles/`: `~/.nostroma/profiles/<id>`, with its `data` folder (chats,
  spaces, settings) and its `models` folder.
- **The engine is not per profile.** One host serves one engine, so two people do not load two models. They take
  turns, one profile at a time.

A model file downloaded for one profile is not in another profile's folder. If two people want the same model, it is
downloaded twice, which is what keeps the folders apart.

## Add a profile, and a password

Open **Profiles** in the sidebar. Name the profile and, if you want one, give it a password of six characters or more.
Leave the password empty and the profile opens with a click.

Only a hash of the password is kept, with its own random salt (scrypt, `N = 16384`, `r = 8`, `p = 1`). The password
itself is never written to a file.

## Rename a profile, change its password, delete it

Every row in **Profiles** has **Edit**, which opens three things for that profile:

- **Save name**: trims the name, puts one space where there were several, and refuses past 40 characters. A name
  another profile already has is refused too. The folder and the password stay where they are.
- **Save password**: sets one, changes it, or removes it (leave the field empty, then **Save password**). Another
  person's password changes only with the one it already has; the profile this run opened as (marked **Working
  now**), while the run is unlocked, does not ask, because this run was entered with it. After a change the run stays
  open: the next start is the one that asks for the new password.
- **Delete this profile**: shows **Delete Ana and its folder?** with the profile's own name, and deletes only on the
  second click (**Delete**). The profile goes with its folder: chats, spaces and models go with it.

In a short window the editor scrolls inside itself: the profile's name row and **Cancel** stay above the block, and
its foot (the password button and **Delete this profile**) stays inside the dialog instead of falling past its edge.
The block takes what is left of the dialog's height, so a taller window leaves it as it is: at 431 px wide, a 560 px
dialog shows the whole block and a 240 px one scrolls it in 43 px.

The default profile can wear a password like any other (**Edit** on its row), and it is the one profile that is never
deleted. Neither is a profile in use: the one this run opened as (marked **Working now**), and the one chosen for
the next start, which is not in use until the host starts again. To delete the one you are using, choose another
profile, close Nostroma and open it as that one, then delete the old one.

Only a folder named after a profile's own id under `profiles/` is removed, so a registry entry edited by hand cannot
delete something outside the install.

The panel shows the answer of each of these beside the row it belongs to, error or confirmation, so a refused name is
read where it was typed.

## The lock

A protected profile starts locked: the app asks for its password before it shows anything. The host checks the
password, so the lock is not only a screen the page draws. The profile stays open until Nostroma closes, and the next
start asks again.

The lock is local. It stops someone at this keyboard. It does not stop someone who has your Windows account, who opens
the profile's folder, or who talks to the host directly: those files are not encrypted.

### Wrong passwords cost time

The count is per profile and it is saved with `profiles.json`, so closing Nostroma does not hand out fresh tries. The
first five wrong passwords are answered at once. The sixth waits 30 seconds, the seventh a minute, and each one after
that doubles until it stops at 15 minutes, which is the eleventh. While a wait lasts every password is refused, the
right one too, and nothing is counted: that is what makes it a limit and not a hint. The host answers 429 with the
time left, and the gate shows that line.

A right password clears the count, and so does setting a new one. A wrong **Current password** in **Edit** counts the
same as a wrong one at the gate, and choosing a protected profile counts too: one count per person, not one per screen.

## Choose who works

Choosing a profile writes which one Nostroma starts as. The host takes its folders once, when it starts, so a chosen
profile takes effect **the next time Nostroma opens**: close it and open it again. The panel says so after you choose.

**Working now** does not move when you choose: it stays on the profile this run opened as, and moves only when the host
starts again, because that is when the chosen profile's folder is the one in use. The row you chose says it starts next
and offers **Restart now** where the host can start again.

A protected profile asks for its password to be chosen, and then asks again on its own start: choosing it is one thing,
opening it is another. The wrong passwords of either place count in the same wait.

## For a developer

The registry is `profiles.json` in the install folder (`server/profiles.mjs`): one entry per person, with its name and,
when it has one, its salt and hash, plus the count of wrong passwords and when the wait ends. The active profile's
folder is chosen at start (`server/store.mjs`), and the host answers seven calls:

- `GET /api/profile`: the profile this run opened as, the one that starts next, whether it is locked, and who else is
  here (never a salt or hash);
- `POST /api/profile/unlock`: opens the active profile for this run; 401 for a wrong password, 429 while a wait lasts;
- `POST /api/profiles`: adds a profile, or answers 400 with a line for the person;
- `POST /api/profile/choose`: chooses who works the next time Nostroma opens; 401, or 429 while a wait lasts;
- `POST /api/profile/rename`: changes a name; 400 for a name that is empty, too long or already taken;
- `POST /api/profile/password`: sets, changes or removes a password, with the current one for another person's profile;
  400 when it is too short, 401 for a wrong current password, 429 while a wait lasts;
- `POST /api/profile/delete`: removes a profile with its folder; 400 for the default profile, the one working now, or
  an id that is not a folder under `profiles/`.

The panel shows that line in the language of the interface, with the time the host put in it, so the person does not
have to count the seconds.
