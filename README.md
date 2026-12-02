# Smart Library Management System

A web app for running a small library, with separate portals for **admins** and **students**.

**Live demo:** https://smartlibrarymanagementsystem-nu.vercel.app

## Features

**Admin**
- Add, edit and delete books
- Issue and return books, with automatic overdue fines
- View registered students and their loans
- Reports: low stock, most borrowed books, pending reservations

**Student**
- Browse and search the catalogue, and filter by category
- Borrow and return books (limit of 3 at a time, 7-day loans)
- Reserve out-of-stock books. When a copy is returned, the next person in the queue gets it automatically.
- View borrowing history and get recommendations by category

Each student ID belongs to one student, so an existing ID can't be taken over with a different name.

## Tech stack

- **Backend:** Node.js, Express
- **Database:** Turso (libSQL, SQLite-compatible)
- **Sessions:** signed cookies
- **Frontend:** vanilla HTML, CSS and JavaScript
- **Hosting:** Vercel (serverless function for the API)

## Project structure

```
public/        Frontend pages, styles and scripts
api/index.js   Vercel serverless entry point
app.js         Express routes and business rules
db.js          Database layer (Turso, or a local file for development)
server.js      Local development server
seed.js        Loads demo data
vercel.json    Vercel routing
```

## Run locally

```bash
npm install
npm run seed     # optional: loads demo books, students and loans
npm start        # http://localhost:3000
```

Locally the app uses a SQLite file (`database.sqlite`), so no database setup is needed.

## Environment variables

Used when deployed (set them in your hosting dashboard, never commit them):

| Variable | Purpose |
|---|---|
| `TURSO_DATABASE_URL` | Turso database address |
| `TURSO_AUTH_TOKEN` | Turso access token |
| `ADMIN_PASSWORD` | Password for the admin login |
| `SESSION_SECRET` | Secret used to sign login cookies |

## Demo data

`npm run seed` adds 40 books, 14 students, loan history and sample reservations.
Students sign in with a student ID and full name.
