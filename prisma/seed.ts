import { PrismaClient } from "@prisma/client";
import fs from "fs";
import path from "path";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const dataDir = path.join(process.cwd(), "data");
  const restaurantsRaw = JSON.parse(
    fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf-8")
  );
  const dishesRaw = JSON.parse(
    fs.readFileSync(path.join(dataDir, "dishes.json"), "utf-8")
  );

  console.log(`Seeding ${restaurantsRaw.length} restaurants...`);
  for (const r of restaurantsRaw) {
    await prisma.restaurant.upsert({
      where: { id: r.id },
      update: {
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: r.description,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        openHours: r.open_hours,
        isOpen: Boolean(r.is_open),
        priceBand: r.price_band,
      },
      create: {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: r.description,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        openHours: r.open_hours,
        isOpen: Boolean(r.is_open),
        priceBand: r.price_band,
      },
    });
  }

  console.log(`Seeding ${dishesRaw.length} dishes...`);
  await prisma.dish.deleteMany({});
  await prisma.dish.createMany({
    data: dishesRaw.map((d: any) => ({
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      vegType: d.veg_type,
      jainFriendly: Boolean(d.jain_friendly),
      spiceLevel: d.spice_level,
      allergens: Array.isArray(d.allergens) ? d.allergens : [],
      price: d.price,
      prepMinutes: d.prep_minutes,
      rating: d.rating,
    })),
  });

  // Default demo user for UI & README evaluation
  const passwordHash = await bcrypt.hash("demo1234", 10);
  await prisma.user.upsert({
    where: { email: "demo@twiggy.in" },
    update: {},
    create: {
      email: "demo@twiggy.in",
      passwordHash,
      name: "Demo Foodie",
      city: "Bengaluru",
      address: "Indiranagar 100ft Road, Bengaluru",
      lat: 12.9784,
      lng: 77.6408,
      diet: "veg",
      allergens: ["peanut"],
      budget: 500,
      apiToken: "twiggy_demo_token_2026",
    },
  });

  console.log("Seed completed successfully!");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
