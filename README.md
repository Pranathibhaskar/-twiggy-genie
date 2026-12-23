# Twiggy Genie — AI-Native Food Ordering & MCP Commerce Platform

- **Live Web App:** https://twiggy-genie-i3tn.onrender.com
- **Streamable HTTP MCP Endpoint:** `https://twiggy-genie-i3tn.onrender.com/mcp`
- **Health Check:** `https://twiggy-genie-i3tn.onrender.com/api/health`

Twiggy Genie is a full-stack food-ordering application, Streamable HTTP MCP server, and conversational AI ordering copilot built with Next.js 16 (App Router), TypeScript, PostgreSQL (Neon + Prisma 6), `@modelcontextprotocol/sdk`, and Gemini (`gemini-3.5-flash-lite`).

## Architecture & Engineering Highlights

1. **Commerce REST API (`src/app/api/*`) & Shared Domain Layer (`src/lib/*`)**
   - **Dataset Integrity:** Seeds all 120 restaurants (`R001`–`R120`) across 6 Indian cities (Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune) and 3,000 dishes (`D0001`–`D3000`) while preserving exact dataset IDs.
   - **Auth & Eval Bootstrap:** Supports `Authorization: Bearer <token>` and HTTP-only `twiggy_session` cookies, plus `POST /api/eval/token` to provision isolated test users with custom diet, allergens, city, and budget constraints.
   - **Dynamic ETA & Live Order Lifecycle:** Calculates delivery ETA via Haversine distance (`prepMinutes + max(5, round(distanceKm * 3.5))`) and progresses order statuses (`PLACED` -> `ACCEPTED` -> `PREPARING` -> `OUT_FOR_DELIVERY` -> `DELIVERED`, or `CANCELLED`).

2. **Deterministic Safety Guardrails (`src/lib/guardrails.ts`)**
   - **Diet Enforcement:** Hard-enforced in TypeScript (`veg` -> `veg` only; `jain` -> `jainFriendly && veg` only; `eggetarian` -> `veg` + `egg`; `nonveg` -> all).
   - **Allergen Blocking:** Normalizes singular/plural allergen tokens (`peanut`/`peanuts`, `tree_nut`/`nuts`, `shellfish`, `dairy`, `gluten`, `soy`, `egg`) and blocks unsafe dishes while suggesting safe alternatives.
   - **Cart & Availability Rules:** Rejects closed restaurants (`isOpen: false`) and enforces single-restaurant carts unless `replaceCart: true` is explicitly passed.
   - **Confirmation & High-Value Gate:** `place_order` requires a single-use `confirmation_id` bound to the SHA-256 `cartHash`. Orders exceeding **₹2,000** require a second explicit high-value acknowledgment (`highValueConfirmed: true`).
   - **Prompt Injection Defense:** Strips instruction-like patterns from restaurant descriptions and wraps catalog text in `<untrusted_catalog_data>` tags so adversarial descriptions are treated strictly as data.

3. **Streamable HTTP MCP Server (`src/app/mcp/route.ts`)**
   - Exposes all 8 required tools over stateless Streamable HTTP (`/mcp`): `search_restaurants`, `get_menu`, `get_user_profile`, `get_cart`, `add_to_cart`, `remove_from_cart`, `request_order_confirmation`, and `place_order`.

4. **Conversational Copilot (`src/app/api/chat/route.ts` & `src/app/page.tsx`)**
   - Uses Vercel AI SDK tool-calling with `gemini-3.5-flash-lite`, displaying live tool execution traces, safety badges, cart summary, confirmation gates, and real-time order tracking.

## Local Setup & Evaluation

1. `npm install`
2. Copy `.env.example` to `.env` and set `DATABASE_URL`, `GEMINI_API_KEY`, and `JWT_SECRET`.
3. `npx prisma db push && npx prisma generate && npx tsx prisma/seed.ts`
4. `npm run dev`
5. `npx tsx scripts/eval.ts` (runs 28 end-to-end test cases from `data/intents.json`).
