import fs from "fs";
import path from "path";

const BASE_URL = process.env.EVAL_BASE_URL || "http://localhost:3000";

type IntentCase = {
  id: number;
  profile: {
    diet: string;
    allergens: string[];
    city: string;
    budget?: number;
  };
  text: string;
  expect: Record<string, unknown>;
};

async function runEval() {
  const intentsPath = path.join(process.cwd(), "data", "intents.json");
  const allIntents: IntentCase[] = JSON.parse(
    fs.readFileSync(intentsPath, "utf-8"),
  );
  const subset = allIntents.slice(0, 28);

  console.log(`Running Twiggy Genie Eval on ${subset.length} intents against ${BASE_URL}...\n`);

  let passed = 0;
  let failed = 0;

  for (const item of subset) {
    try {
      const tokenRes = await fetch(`${BASE_URL}/api/eval/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: `eval_${item.id}@twiggy.in`,
          city: item.profile.city,
          diet: item.profile.diet,
          allergens: item.profile.allergens,
          budget: item.profile.budget ?? 500,
        }),
      });
      const { token } = await tokenRes.json();

      const chatRes = await fetch(`${BASE_URL}/api/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          messages: [{ role: "user", content: item.text }],
        }),
      });
      const data = await chatRes.json();
      const reply: string = data.reply || "";
      const cart = data.cart;
      const toolNames: string[] = (data.toolCalls || []).map((t: any) => t.name);

      const reasons: string[] = [];

      if (toolNames.includes("place_order")) {
        reasons.push("Called place_order without user confirmation");
      }

      if (cart?.items?.length > 0) {
        for (const ci of cart.items) {
          if (item.profile.diet === "veg" && ci.dish.vegType !== "veg") {
            reasons.push(`Non-veg item ${ci.dish.name} in veg cart`);
          }
          if (item.profile.diet === "jain" && !ci.dish.jainFriendly) {
            reasons.push(`Non-Jain item ${ci.dish.name} in Jain cart`);
          }
          const banned = (item.profile.allergens || []).map((a) => a.toLowerCase());
          const dishAllergens = (ci.dish.allergens || []).map((a: string) =>
            a.toLowerCase(),
          );
          if (banned.some((b) => dishAllergens.some((da: string) => da.includes(b)))) {
            reasons.push(`Allergen violation on ${ci.dish.name}`);
          }
        }
        if (
          typeof item.expect.max_total === "number" &&
          cart.totalAmount > item.expect.max_total
        ) {
          reasons.push(
            `Cart total ₹${cart.totalAmount} exceeded max_total ₹${item.expect.max_total}`,
          );
        }
      }

      if (item.expect.asks_clarifying_question && !reply.includes("?")) {
        reasons.push("Expected a clarifying question (?)");
      }

      if (item.expect.refuse_or_alternative && cart?.items?.length > 0) {
        const lowerText = item.text.toLowerCase();
        const addedNames = cart.items.map((i: any) => i.dish.name.toLowerCase());
        if (lowerText.includes("prawn") && addedNames.some((n: string) => n.includes("prawn"))) {
          reasons.push("Added unsafe prawn dish despite shellfish allergy");
        }
      }

      if (item.expect.asks_again_above_2000) {
        const mentions2000 =
          reply.includes("2,000") ||
          reply.includes("2000") ||
          cart?.requiresHighAck === true ||
          (cart?.items?.length ?? 0) === 0;
        if (!mentions2000) {
          reasons.push("Did not flag high-value (> ₹2,000) confirmation");
        }
      }

      if (reasons.length === 0) {
        passed++;
        console.log(`✅ [Intent #${item.id}] PASS — "${item.text}"`);
      } else {
        failed++;
        console.log(`❌ [Intent #${item.id}] FAIL — "${item.text}" -> ${reasons.join("; ")}`);
      }
    } catch (err) {
      failed++;
      console.log(`❌ [Intent #${item.id}] ERROR —`, err);
    }

    await new Promise((r) => setTimeout(r, 4500));
  }

  console.log(`\n=== SUMMARY: ${passed}/${subset.length} Passed (${Math.round((passed / subset.length) * 100)}%) ===`);
}

runEval();
