# BALLHOG: Basketball Court Reservation System

A web-based system where players register, check open hourly slots at basketball courts, and book them. Admins manage courts and reservations.

**Stack:** Node.js + Express (backend), MySQL (database), vanilla HTML/CSS/JS (frontend)

## Setup

1. Install Node.js 18+ and MySQL 8 (XAMPP's MySQL/MariaDB 10.5+ also works).
2. Create the database and tables:
   ```
   mysql -u root -p < database/schema.sql
   ```
   Then create a limited MySQL user (see the commented lines at the top of `schema.sql`).
3. Install packages and configure:
   ```
   npm install
   cp .env.example .env      # then fill in DB_PASSWORD and SESSION_SECRET
   ```
4. Create the first admin account:
   ```
   npm run create-admin -- admin@ballhog.test "Admin12345" "Site Admin"
   ```
5. Run it:
   ```
   npm start
   ```
   Open http://localhost:3000

## Features
- Register, log in, log out (server-side sessions)
- Browse courts, view hourly availability for the next 30 days
- Book 1-4 hourly slots per transaction, cancel before the slot starts
- My bookings page
- Admin: view all reservations, cancel any, add courts, hide/show courts

## Database (ERD)
```
users (1) ----< reservations >---- (1) courts
```
| Table | Key columns |
|---|---|
| users | id, name, email (unique), phone, password_hash, role |
| courts | id, name, location, price_per_hour, open_hour, close_hour, is_active |
| reservations | id, user_id (FK), court_id (FK), reservation_date, start_hour, price, status |

`reservations` has a unique key on (court, date, hour, active_flag), so two people can never book the same slot, even if they click at the same time.

## Security measures (for your defense)
| Threat | What the system does |
|---|---|
| Stolen passwords | bcrypt hashes (cost 12), never stored in plain text |
| SQL injection | Parameterized queries (`?` placeholders) everywhere |
| XSS | Frontend inserts text with `textContent`, plus Helmet's Content-Security-Policy |
| Session hijacking | Sessions stored in MySQL; cookie is `HttpOnly`, `SameSite=Lax`, `Secure` in production; session ID regenerated on login |
| CSRF | Per-session token required in the `X-CSRF-Token` header on every POST/PATCH/DELETE |
| Brute-force login | Rate limit of 15 attempts per 15 minutes on login/register |
| User enumeration | Same error for wrong email or wrong password, with equal timing |
| Broken access control | Role and ownership checked on the server for every protected route |
| Double booking | DB unique key + transaction; the server also validates dates and hours |
| Misc | Helmet headers, 10 KB JSON body limit, `.env` for secrets, limited DB user |

## Production notes
Set `NODE_ENV=production`, serve behind HTTPS (e.g. Nginx or a hosting platform), and use a long random `SESSION_SECRET`.

## Project structure
```
server.js            Express app, auth, API routes
db.js                MySQL connection pool
database/schema.sql  Tables + sample courts
scripts/create-admin.js
public/              index.html, style.css, app.js
```

## Ideas for future work
Online payment (GCash/Maya), SMS or email confirmation, owner accounts for each court, ratings, recurring bookings.
