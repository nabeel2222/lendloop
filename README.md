# LendLoop — Neighborhood Tool-Lending Board

> Borrow what you need. Lend what you don’t.

## Architecture
- **Frontend:** Next.js (App Router) + TypeScript + Clerk authentication (`src/app/`)
- **Backend & RBAC:** Convex (`convex/schema.ts`, `convex/tools.ts`, `convex/requests.ts`, `convex/http.ts`)
- **Automation:** n8n (`docker-compose.yml` + exported workflows in `n8n/workflows/`)

## Local Setup
1. Copy `.env.example` to `.env.local` and fill in Clerk, Convex, and `LENDLOOP_HMAC_SECRET`.
2. Start n8n:
   ```bash
   docker compose up -d
   ```
   Import `n8n/workflows/request-notification.json` and `n8n/workflows/overdue-reminders.json` in `http://localhost:5678`.
3. Install dependencies & start Convex + Next.js:
   ```bash
   npm install
   npx convex dev
   npm run dev
   ```

## Security & Data-Minimization Decisions
- **Public view data minimization:** `tools.listPublic` strips `ownerId`, emails, and user metadata, returning only `{ _id, name, category }`.
- **Server-side RBAC in Convex:** Every mutation checks `ctx.auth.getUserIdentity()`. `admin` can delete any listing, view all loans, and toggle `trustedLender`; `user` can only mutate their own listings and borrow requests involving their own tools.
- **Bidirectional HMAC-SHA256 signing:** Convex signs outbound n8n webhooks (`X-LendLoop-Signature`), and n8n signs inbound `GET /overdue-loans` and `POST /overdue-reminders` requests using `LENDLOOP_HMAC_SECRET` from environment variables (never hardcoded).
- **Idempotent write-backs & retries:** `recordReminderInternal` stores `lastReminderKey` (`${requestId}:${today}`) to prevent duplicate reminders on retries, and n8n HTTP nodes are configured with 3 retries.

## What I Would Change for Production
- Enforce rate limiting and replay-window timestamp checks (`±5m` tolerance on `timestamp` header) on Convex HTTP endpoints.
- Configure a dedicated n8n Error Workflow alerting Slack/PagerDuty and dead-letter queue for failed webhooks.
- Sync Clerk user creation/updates via a verified Clerk webhook (`svix` signature) into Convex `users`.
