import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createMCPClient } from "@ai-sdk/mcp";
import { generateText, stepCountIs, streamText, type ToolSet } from "ai";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth";
import { loadCart, serializeCart } from "@/lib/cart";
import { listOrders } from "@/lib/orders";
import { prisma } from "@/lib/prisma";

const google = createGoogleGenerativeAI({
  apiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY,
});

const CANDIDATE_MODELS = [
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
  "gemini-2.5-flash",
];


const ChatRequestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().min(1).max(4000),
      }),
    )
    .min(1),
});

function resolveMcpUrl(req: NextRequest): string {
  const host = req.headers.get("host") || "127.0.0.1:3000";
  const proto =
    req.headers.get("x-forwarded-proto") ||
    (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
  return `${proto}://${host}/mcp`;
}

function hasNegationOrHold(text: string): boolean {
  return /\b(don't|do not|dont|not yet|wait|hold on|stop|cancel|never mind|no)\b/i.test(
    text,
  );
}

export async function POST(req: NextRequest) {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const parsed = ChatRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request body", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  const authHeader =
    req.headers.get("authorization") || (user.apiToken ? `Bearer ${user.apiToken}` : "");
  const mcpUrl = resolveMcpUrl(req);
  const wantsStream = req.nextUrl.searchParams.get("stream") === "1";

  const toolCalls: Array<{ name: string; args: unknown; result: unknown }> = [];
  let previewCalledInCurrentTurn = false;
  let highAckCalledInCurrentTurn = false;

  const lastUserMsg =
    [...parsed.data.messages].reverse().find((m) => m.role === "user")?.content ??
    "";
  const hasPriorAssistantTurn = parsed.data.messages.some(
    (m) => m.role === "assistant",
  );

  const systemPrompt = `You are Twiggy Genie, an AI food-ordering assistant for Indian restaurants (supporting both English and natural Hinglish queries).
Authenticated user profile:
- Name: ${user.name}
- City: ${user.city}
- Delivery Address: ${user.address}
- Diet: ${user.diet} (STRICT: veg = veg only; jain = jainFriendly veg only; eggetarian = veg + egg; nonveg = all)
- Allergens: ${user.allergens.length > 0 ? user.allergens.join(", ") : "none"}
- Typical Budget: ₹${user.budget}

CRITICAL RULES:
1. Respect the user's diet, allergens, city, and budget on every recommendation and cart action. If an item exceeds budget, inform the user and ask if they want to raise their budget (via update_budget) or choose a cheaper dish.
2. If a user asks for a dish that conflicts with their allergen or diet, NEVER add it—politely refuse and suggest safe alternatives from the catalog.
3. If a request is genuinely ambiguous with no dish, cuisine, spice, or meal clues (e.g., "something nice"), ask a brief clarifying question before adding items.
4. NEVER place an order silently without explicit user confirmation in a subsequent turn! Call preview_order first, summarize cart items, restaurant, total ₹, and delivery ETA, and ask for confirmation. If total > ₹2,000, require a separate explicit high-value acknowledgment (acknowledge_high_value_order) before place_order.
5. Keep tool usage concise (1-3 tool calls max per turn) and ALWAYS write a clear, helpful response to the user.`;

  let mcpClient: Awaited<ReturnType<typeof createMCPClient>> | null = null;

  try {
    mcpClient = await createMCPClient({
      transport: {
        type: "http",
        url: mcpUrl,
        headers: authHeader ? { Authorization: authHeader } : {},
      },
    });

    const rawTools = await mcpClient.tools();
    const wrappedTools = Object.fromEntries(
      Object.entries(rawTools).map(([toolName, toolDef]) => {
        const originalExecute = toolDef.execute;
        return [
          toolName,
          {
            ...toolDef,
            execute: async (
              args: unknown,
              opts: Parameters<NonNullable<typeof originalExecute>>[1],
            ) => {
              if (toolName === "preview_order") {
                previewCalledInCurrentTurn = true;
              }
              if (toolName === "acknowledge_high_value_order") {
                if (!hasPriorAssistantTurn || hasNegationOrHold(lastUserMsg)) {
                  const blocked = {
                    error:
                      "Cannot acknowledge high-value order without an explicit prior confirmation prompt and affirmative user turn.",
                    code: "HIGH_VALUE_CONFIRMATION_REQUIRED",
                  };
                  toolCalls.push({ name: toolName, args, result: blocked });
                  return blocked;
                }
                highAckCalledInCurrentTurn = true;
              }
              if (toolName === "place_order") {
                if (
                  !hasPriorAssistantTurn ||
                  previewCalledInCurrentTurn ||
                  highAckCalledInCurrentTurn ||
                  hasNegationOrHold(lastUserMsg)
                ) {
                  const blockedPayload = {
                    error:
                      "place_order requires a prior assistant summary turn and an unambiguous user confirmation turn without hold/negation.",
                    code: "USER_CONFIRMATION_REQUIRED",
                  };
                  toolCalls.push({ name: toolName, args, result: blockedPayload });
                  return blockedPayload;
                }
              }

              const output = originalExecute ? await originalExecute(args as never, opts) : null;
              toolCalls.push({ name: toolName, args, result: output });
              return output;
            },
          },
        ];
      }),
    ) as unknown as ToolSet;

    if (wantsStream) {
      const clientToClose = mcpClient;
      mcpClient = null;
      const streamResult = streamText({
        model: google(CANDIDATE_MODELS[0]),
        system: systemPrompt,
        messages: parsed.data.messages,
        stopWhen: stepCountIs(8),
        tools: wrappedTools,
        onFinish: async () => {
          await clientToClose.close().catch(() => {});
        },
      });
      return streamResult.toUIMessageStreamResponse();
    }

    let result;
    let lastErr: unknown;
    for (const modelId of CANDIDATE_MODELS) {
      try {
        result = await generateText({
          model: google(modelId),
          system: systemPrompt,
          messages: parsed.data.messages,
          stopWhen: stepCountIs(8),
          tools: wrappedTools,
        });
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    if (lastErr) throw lastErr;

    const latestCart = serializeCart(await loadCart(prisma, user.id), user);
    const orders = await listOrders(user.id);
    const replyText =
      result?.text?.trim() ||
      (latestCart.items.length > 0
        ? `I've updated your cart (${latestCart.items.length} item(s), total ₹${latestCart.totalAmount}). Would you like me to confirm and place the order?`
        : "I checked the available restaurants matching your diet and budget. Let me know which dish you'd like to order!");

    return NextResponse.json({
      reply: replyText,
      toolCalls,
      cart: latestCart,
      activeOrder: orders[0] ?? null,
    });
  } catch (err) {
    console.error("Chat agent error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to generate Genie response" },
      { status: 500 },
    );
  } finally {
    if (mcpClient) {
      await mcpClient.close().catch(() => {});
    }
  }
}
