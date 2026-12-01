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

## The lock

A protected profile starts locked: the app asks for its password before it shows anything. The host checks the
password, so the lock is not only a screen the page draws. The profile stays open until Nostroma closes, and the next
start asks again.

The lock is local. It stops someone at this keyboard. It does not stop someone who has your Windows account, who opens
the profile's folder, or who talks to the host directly: those files are not encrypted.

## Choose who works

Choosing a profile writes which one Nostroma starts as. The host takes its folders once, when it starts, so a chosen
profile takes effect **the next time Nostroma opens**: close it and open it again. The panel says so after you choose.

A protected profile still asks for its password on its own start, even the one you just chose.

## For a developer

The registry is `profiles.json` in the install folder (`server/profiles.mjs`): one entry per person, with its name and,
when it has one, its salt and hash. The active profile's folder is chosen at start (`server/store.mjs`), and the host
answers four calls:

- `GET /api/profile`: who is working, whether it is locked, and who else is here (never a salt or hash);
- `POST /api/profile/unlock`: opens the active profile for this run, or answers 401;
- `POST /api/profiles`: adds a profile, or answers 400 with a line for the person;
- `POST /api/profile/choose`: chooses who works the next time Nostroma opens, or answers 401.
