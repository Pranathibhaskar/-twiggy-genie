# Twiggy Genie — AI-Native Food Ordering & MCP Commerce Platform

- **Live Web App:** https://twiggy-genie-i3tm.onrender.com
- **Streamable HTTP MCP Endpoint:** `https://twiggy-genie-i3tm.onrender.com/mcp`
- **Health Check:** `https://twiggy-genie-i3tm.onrender.com/api/health`

Twiggy Genie is a full-stack food-ordering application, Streamable HTTP MCP server, and conversational AI ordering copilot built with **Next.js 16.5 (App Router)**, **React 19**, **TypeScript**, **Tailwind CSS 4**, **PostgreSQL (Neon + Prisma 6)**, **`@modelcontextprotocol/sdk`**, and **Vercel AI SDK** (`@ai-sdk/google` + `@ai-sdk/mcp`) powered by **Gemini (`gemini-3.5-flash-lite`)**.
z
---

## System Architecture

```mermaid
flowchart TB
    subgraph Clients["Client & Evaluation Surfaces"]
        UI["Next.js Web UI<br/>(Catalog, Copilot, Live Tracker)"]
        MCPClient["External MCP Clients & Evaluators<br/>(Streamable HTTP / JSON-RPC)"]
        EvalScript["28-Intent Eval Harness<br/>(scripts/eval.ts)"]
    end

    subgraph App["Next.js 16 App Router (Render)"]
        Auth["Auth & Eval Bootstrap<br/>JWT (jose) / HTTP-Only Cookie / POST /api/eval/token"]
        REST["Commerce REST API<br/>/api/restaurants, /api/cart, /api/orders"]
        MCPSrv["Streamable HTTP MCP Server (/mcp)<br/>8 Standardized Tools"]
        Agent["Genie AI Copilot (/api/chat)<br/>Gemini 3.5 Flash Lite + Vercel AI SDK"]

        subgraph Domain["Shared Domain & Deterministic Guardrails (src/lib/)"]
            Guard["guardrails.ts<br/>• Diet & Normalized Allergen Enforcement<br/>• Single-Restaurant & Open-Hours Check<br/>• SHA-256 Cart Hash & >₹2,000 High-Value Ack<br/>• Prompt Injection Sanitizer (&lt;untrusted_catalog_data&gt;)"]
            Geo["geo.ts & orders.ts<br/>• Haversine ETA Calculation<br/>• Live Order Status State Machine"]
        end
    end

    DB[("Neon PostgreSQL + Prisma 6<br/>120 Restaurants (R001-R120)<br/>3,000 Dishes (D0001-D3000)")]

    UI --> Auth
    MCPClient --> Auth
    EvalScript --> Auth

    Auth --> REST
    Auth --> MCPSrv
    Auth --> Agent

    REST --> Domain
    MCPSrv --> Domain
    Agent --> Domain

    Domain --> DB
```

---

## Architecture & Engineering Highlights

1. **Commerce REST API (`src/app/api/*`) & Shared Domain Layer (`src/lib/*`)**
   - **Dataset Integrity:** Seeds all 120 restaurants (`R001`–`R120`) across 6 Indian cities (Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune) and 3,000 dishes (`D0001`–`D3000`) while preserving exact dataset IDs.
   - **Auth & Eval Bootstrap:** Supports `Authorization: Bearer <token>` and HTTP-only `twiggy_session` cookies (`jose` JWT + `bcryptjs`), plus `POST /api/eval/token` to provision isolated test users with custom diet, allergens, city, and budget constraints.
   - **Dynamic ETA & Live Order Lifecycle:** Calculates delivery ETA via Haversine distance (`prepMinutes + max(5, round(distanceKm * 3.5))`) and progresses order statuses (`PLACED` -> `ACCEPTED` -> `PREPARING` -> `OUT_FOR_DELIVERY` -> `DELIVERED`, or `CANCELLED`).

2. **Deterministic Safety Guardrails (`src/lib/guardrails.ts`)**
   - **Diet Enforcement:** Hard-enforced in TypeScript (`veg` -> `veg` only; `jain` -> `jainFriendly && veg` only; `eggetarian` -> `veg` + `egg`; `nonveg` -> all).
   - **Allergen Blocking:** Normalizes singular/plural allergen tokens (`peanut`/`peanuts`, `tree_nut`/`nuts`, `shellfish`, `dairy`, `gluten`, `soy`, `egg`) and blocks unsafe dishes while suggesting safe alternatives.
   - **Cart & Availability Rules:** Rejects closed restaurants (`isOpen: false`) and enforces single-restaurant carts unless `replaceCart: true` is explicitly passed.
   - **Confirmation & High-Value Gate:** `place_order` requires a single-use `confirmation_id` bound to the SHA-256 `cartHash`. Orders exceeding **₹2,000** require a second explicit high-value acknowledgment (`highValueConfirmed: true`).
   - **Prompt Injection Defense:** Strips instruction-like patterns from restaurant descriptions and wraps catalog text in `<untrusted_catalog_data>` tags so adversarial descriptions are treated strictly as data.

3. **Streamable HTTP MCP Server (`src/app/mcp/route.ts`)**
   - Exposes all 8 standardized tools over stateless Streamable HTTP (`/mcp`) with Zod schema validation:
     - `search_restaurants`
     - `get_menu`
     - `get_user_profile`
     - `get_cart`
     - `add_to_cart`
     - `remove_from_cart`
     - `request_order_confirmation`
     - `place_order`

4. **Conversational Copilot (`src/app/api/chat/route.ts` & `src/app/page.tsx`)**
   - Uses Vercel AI SDK (`ai`, `@ai-sdk/google`, `@ai-sdk/mcp`) tool-calling with `gemini-3.5-flash-lite`, displaying live tool execution traces, safety badges, cart summary, confirmation gates, and real-time order tracking.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Framework & UI** | Next.js `16.5.3` (App Router), React `19.3`, Tailwind CSS `4.3`, Lucide Icons |
| **AI & MCP** | Vercel AI SDK (`ai` `7.1`, `@ai-sdk/google`, `@ai-sdk/mcp`), `@modelcontextprotocol/sdk` `1.32`, Gemini `gemini-3.5-flash-lite` |
| **Database & ORM** | PostgreSQL (Neon), Prisma `6.19.3` |
| **Auth & Validation** | `jose` (JWT), `bcryptjs`, `zod` `4.6` |

---

## Local Setup & Evaluation

1. **Install dependencies** (automatically runs `prisma generate` via `postinstall`):
   ```bash
   npm install
   ```
2. **Configure environment variables:**
   Copy `.env.example` to `.env` and set `DATABASE_URL`, `GEMINI_API_KEY`, and `JWT_SECRET`.
3. **Push schema & seed database:**
   ```bash
   npx prisma db push && npx tsx prisma/seed.ts
   ```
4. **Start development server:**
   ```bash
   npm run dev
   ```
5. **Run end-to-end evaluation harness** (executes 28 test cases from `data/intents.json`):
   ```bash
   npx tsx scripts/eval.ts
   ```
