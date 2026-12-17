# Find My Team — React frontend

This is a connected, interactive frontend prototype based on the four supplied wireframes:
1. Home
2. Discover
3. My Teams
4. Profile

## Run locally

Requirements: Node.js 18+ and npm.

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (usually http://localhost:5173).

## Build

```bash
npm run build
```

## What is interactive

- The four top navigation tabs switch between pages.
- Home actions take you to Discover with the relevant tab selected.
- Discover supports searching, team/member tabs and skill/event filters.
- Request join creates a request visible under My Teams > Requests.
- Create team adds the new team to the shared team data and opens it in My Teams.
- My Teams lets you switch teams, view members, add/complete tasks and vote in polls.
- Profile lets you edit details, add/remove skills, add projects and toggle availability.
- Notification menu reflects the shared activity list.

## Note

This is a frontend-only prototype. Data is held in React state and resets when the page reloads.
Authentication, persistent storage, real invitations and API calls are not connected yet.
The next integration step is to connect these UI actions to the C++ Crow API and MySQL database.
