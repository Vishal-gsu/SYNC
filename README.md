# Sync

Sync is the internal workspace for an organisation. People on the same team stay in sync while they work: the project, the outreach, the calls, the meetings, and the next step live in one place.

![Sync workspace](docs/sync-preview.png)

Open [docs/overview.html](docs/overview.html) for the colour overview.

## What the team uses it for

- **Projects.** A piece of work has an owner, members, and a board everyone can read.
- **Pipeline.** People the team is reaching move from first contact toward a decision. The row shows where they are.
- **Mail.** Letters go out through a queue on the sender’s own mailbox. The queue keeps a steady pace: about 30 messages a minute, a size budget across five minutes, and a daily recipient ceiling. If one mailbox must wait for a fresh sign-in, the other mailboxes keep going. A person already queued is not sent the same letter twice.
- **Calling.** Phone follow-up uses the same people. A number shared by more than one person stays visible as a group.
- **Meetings and calendar.** The team schedules the room and keeps the week in view.
- **Tasks.** Work that still has to be done sits with the people who own it.
- **Import.** A spreadsheet of people can be brought in and reviewed before anyone is contacted.
- **Roles.** The project owner chooses who may send, call, and manage the work.

Sign-in uses the organisation’s Microsoft account. The session stays in a cookie. The login code is posted back in the request body, so the return address stays short.

## Run it locally

Backend:

```bash
cd backend
python -m venv venv
source venv/bin/activate
pip install -r requirements.txt
```

Copy `backend/.env.example` to `backend/.env` and fill in the database and Microsoft values on that machine. Then:

```bash
python -m uvicorn main:app --host 127.0.0.1 --port 8005
```

Frontend, in a second terminal:

```bash
cd frontend
npm install
npm run dev -- --port 3005
```

The site is served under `/sync`.

## What stays off this repository

`backend/.env` and `frontend/.env.local` hold passwords and Microsoft secrets. They are not in git and they are not in `sync-source.zip`. `backend/.env.example` and `frontend/.env.example` list the keys with empty placeholders.

## Later versions

This repository is the project history. The next version is a new commit on `main`. Pack an updated `sync-source.zip` the same way: source, the env templates, and no real `.env`.
