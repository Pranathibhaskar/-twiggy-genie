"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";

type UserProfile = {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: string;
  allergens: string[];
  budget: number;
};

type Dish = {
  id: string;
  restaurantId: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
  dietAllowed?: boolean;
  allergenSafe?: boolean;
  etaMinutes?: number;
};

type Restaurant = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
  distanceKm?: number;
  compatibleDishCount?: number;
  dishes?: Dish[];
};

type CartState = {
  restaurant: {
    id: string;
    name: string;
    city: string;
    isOpen: boolean;
  } | null;
  items: Array<{
    id: string;
    dishId: string;
    quantity: number;
    lineTotal: number;
    dish: Dish;
  }>;
  totalAmount: number;
  cartHash: string;
  distanceKm: number | null;
  requiresHighAck: boolean;
  itemCount: number;
};

type OrderState = {
  id: string;
  status: string;
  totalAmount: number;
  etaMinutes: number;
  deliveryAddress: string;
  createdAt: string;
  restaurant: { name: string; city: string };
  items: Array<{ id: string; name: string; price: number; quantity: number }>;
};

type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  toolCalls?: Array<{ name: string; args: unknown; result: unknown }>;
};

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ORDER_STEPS = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

export default function TwiggyGeniePage() {
  const [token, setToken] = useState<string>("");
  const [user, setUser] = useState<UserProfile | null>(null);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [selectedRestaurant, setSelectedRestaurant] = useState<{
    restaurant: Restaurant;
    dishes: Dish[];
  } | null>(null);
  const [cart, setCart] = useState<CartState | null>(null);
  const [activeOrder, setActiveOrder] = useState<OrderState | null>(null);

  const [cityFilter, setCityFilter] = useState<string>("Bengaluru");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [loadingMenu, setLoadingMenu] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [timeChip, setTimeChip] = useState<string>("Light Jain lunch");

  // Profile editor state
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [editDiet, setEditDiet] = useState("veg");
  const [editAllergens, setEditAllergens] = useState("peanut");
  const [editBudget, setEditBudget] = useState(500);
  const [editCity, setEditCity] = useState("Bengaluru");

  // Auth modal state (Sign Up / Log In)
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authName, setAuthName] = useState("");
  const [authCity, setAuthCity] = useState("Bengaluru");
  const [authDiet, setAuthDiet] = useState("veg");
  const [authAllergens, setAuthAllergens] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Voice ordering state
  const [isListening, setIsListening] = useState(false);
  const [voiceTtsEnabled, setVoiceTtsEnabled] = useState(false);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

  // Chat state
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: "assistant",
      content:
        "Namaste! I am Twiggy Genie. Tell me what you are craving—in English or Hinglish, by text or voice—and I will find safe dishes matching your diet & allergies.",
    },
  ]);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);

  // Checkout confirmation state
  const [pendingConfirmation, setPendingConfirmation] = useState<{
    confirmationId: string;
    totalAmount: number;
    requiresHighAck: boolean;
    highAckConfirmed: boolean;
  } | null>(null);

  // Compute time-of-day chip after mount to keep SSR deterministic
  useEffect(() => {
    const hour = new Date().getHours();
    if (hour < 11) setTimeChip("South Indian breakfast under ₹250");
    else if (hour < 16) setTimeChip("Light Jain lunch");
    else if (hour < 19) setTimeChip("Evening chai & snacks");
    else setTimeChip("Kuch mast North Indian dinner dikhao");
  }, []);

  const authHeaders = useCallback(
    (tok: string) => ({
      "Content-Type": "application/json",
      Authorization: `Bearer ${tok}`,
    }),
    [],
  );

  const syncUserState = useCallback((u: UserProfile, tok: string) => {
    setToken(tok);
    setUser(u);
    setCityFilter(u.city);
    setEditCity(u.city);
    setEditDiet(u.diet);
    setEditAllergens((u.allergens || []).join(", "));
    setEditBudget(u.budget);
  }, []);

  // Bootstrap zero-friction session on load
  useEffect(() => {
    const saved = window.localStorage.getItem("twiggy_token");
    async function initSession() {
      if (saved) {
        const meRes = await fetch("/api/auth/me", {
          headers: { Authorization: `Bearer ${saved}` },
        });
        if (meRes.ok) {
          const data = await meRes.json();
          syncUserState(data.user, saved);
          return;
        }
      }

      const evalRes = await fetch("/api/eval/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          city: "Bengaluru",
          diet: "veg",
          allergens: ["peanut"],
          budget: 500,
        }),
      });
      if (evalRes.ok) {
        const data = await evalRes.json();
        window.localStorage.setItem("twiggy_token", data.token);
        syncUserState(data.user, data.token);
      }
    }
    initSession();
  }, [syncUserState]);

  const refreshData = useCallback(
    async (tok: string, city: string, q: string) => {
      if (!tok) return;
      const params = new URLSearchParams();
      if (city) params.set("city", city);
      if (q.trim()) params.set("query", q.trim());

      const [restRes, cartRes, ordRes] = await Promise.all([
        fetch(`/api/restaurants?${params.toString()}`, {
          headers: { Authorization: `Bearer ${tok}` },
        }),
        fetch("/api/cart", {
          headers: { Authorization: `Bearer ${tok}` },
        }),
        fetch("/api/orders", {
          headers: { Authorization: `Bearer ${tok}` },
        }),
      ]);

      if (restRes.ok) {
        const d = await restRes.json();
        setRestaurants(d.restaurants || d.data?.restaurants || []);
      }
      if (cartRes.ok) {
        const d = await cartRes.json();
        setCart(d.cart || d.data || d);
      }
      if (ordRes.ok) {
        const d = await ordRes.json();
        const list = d.orders || d.data?.orders || d.data || [];
        if (Array.isArray(list) && list.length > 0) {
          setActiveOrder(list[0]);
        } else {
          setActiveOrder(null);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (token) {
      refreshData(token, cityFilter, searchQuery);
    }
  }, [token, cityFilter, searchQuery, refreshData]);

  // Poll active order every 5 seconds
  useEffect(() => {
    if (!token || !activeOrder) return;
    if (
      activeOrder.status === "DELIVERED" ||
      activeOrder.status === "CANCELLED"
    ) {
      return;
    }
    const timer = setInterval(async () => {
      const res = await fetch(`/api/orders/${activeOrder.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const d = await res.json();
        setActiveOrder(d.order || d.data || d);
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [token, activeOrder]);

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      const endpoint =
        authMode === "login" ? "/api/auth/login" : "/api/auth/register";
      const payload =
        authMode === "login"
          ? { email: authEmail.trim(), password: authPassword }
          : {
              email: authEmail.trim(),
              password: authPassword,
              name: authName.trim() || "Twiggy Diner",
              city: authCity,
              diet: authDiet,
              allergens: authAllergens
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
              budget: 500,
            };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const d = await res.json();
      if (!res.ok) {
        setAuthError(d.error || "Authentication failed");
        return;
      }

      window.localStorage.setItem("twiggy_token", d.token);
      syncUserState(d.user, d.token);
      setShowAuthModal(false);
      setSelectedRestaurant(null);
      setPendingConfirmation(null);
      await refreshData(d.token, d.user.city, searchQuery);
    } finally {
      setAuthSubmitting(false);
    }
  }

  async function openMenu(restaurantId: string) {
    if (!token) return;
    setLoadingMenu(true);
    setStatusBanner(null);
    try {
      const res = await fetch(`/api/restaurants/${restaurantId}/menu`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const d = await res.json();
        setSelectedRestaurant(d.data || d);
      }
    } finally {
      setLoadingMenu(false);
    }
  }

  async function handleAddToCart(dishId: string, replaceCart = false) {
    if (!token) return;
    setStatusBanner(null);
    const res = await fetch("/api/cart", {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify({ dishId, quantity: 1, replaceCart }),
    });
    const d = await res.json();
    if (!res.ok) {
      if (d.code === "CART_RESTAURANT_CONFLICT") {
        const ok = window.confirm(
          "Your cart has items from another restaurant. Replace cart with this dish?",
        );
        if (ok) return handleAddToCart(dishId, true);
      }
      setStatusBanner(d.error || "Could not add item to cart");
      return;
    }
    setCart(d.cart || d.data || d);
    setPendingConfirmation(null);
  }

  async function handleRemoveFromCart(dishId: string) {
    if (!token) return;
    const res = await fetch(`/api/cart/${dishId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const d = await res.json();
      setCart(d.cart || d.data || d);
      setPendingConfirmation(null);
    }
  }

  async function handleRequestConfirm(highValueConfirmed = false) {
    if (!token) return;
    setStatusBanner(null);
    const res = await fetch("/api/cart/confirm", {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify({ highValueConfirmed }),
    });
    const d = await res.json();
    if (!res.ok) {
      setStatusBanner(d.error || "Confirmation failed");
      return;
    }
    const payload = d.data || d;
    setPendingConfirmation({
      confirmationId: payload.confirmationId,
      totalAmount: payload.totalAmount,
      requiresHighAck: payload.requiresHighAck,
      highAckConfirmed: payload.highAckConfirmed,
    });
  }

  async function handlePlaceOrder() {
    if (!token || !pendingConfirmation) return;
    setStatusBanner(null);
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify({
        confirmationId: pendingConfirmation.confirmationId,
        highValueConfirmed: pendingConfirmation.highAckConfirmed,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      setStatusBanner(d.error || "Failed to place order");
      return;
    }
    setActiveOrder(d.order || d.data || d);
    setPendingConfirmation(null);
    await refreshData(token, cityFilter, searchQuery);
  }

  async function handleCancelOrder() {
    if (!token || !activeOrder) return;
    const res = await fetch(`/api/orders/${activeOrder.id}/cancel`, {
      method: "POST",
      headers: authHeaders(token),
    });
    const d = await res.json();
    if (res.ok) {
      setActiveOrder(d.order || d.data || d);
    } else {
      setStatusBanner(d.error || "Unable to cancel order");
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    const allergensList = editAllergens
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const res = await fetch("/api/profile", {
      method: "PATCH",
      headers: authHeaders(token),
      body: JSON.stringify({
        city: editCity,
        diet: editDiet,
        allergens: allergensList,
        budget: Number(editBudget) || 500,
      }),
    });
    if (res.ok) {
      const d = await res.json();
      const updated = d.user || d.data?.user || d.data;
      setUser(updated);
      setCityFilter(updated.city);
      setShowProfileModal(false);
      setSelectedRestaurant(null);
      await refreshData(token, updated.city, searchQuery);
    }
  }

  function speakText(text: string) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const clean = text.replace(/[*#_`]/g, "").slice(0, 320);
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = "en-IN";
    window.speechSynthesis.speak(utterance);
  }

  function toggleVoiceInput() {
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    const SpeechRec =
      (
        window as unknown as {
          SpeechRecognition?: new () => unknown;
          webkitSpeechRecognition?: new () => unknown;
        }
      ).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown })
        .webkitSpeechRecognition;

    if (!SpeechRec) {
      setStatusBanner(
        "Voice recognition is not supported in this browser. Try Chrome or Edge.",
      );
      return;
    }

    const recognition = new SpeechRec() as {
      lang: string;
      interimResults: boolean;
      maxAlternatives: number;
      onresult: (event: {
        results: ArrayLike<ArrayLike<{ transcript: string }>>;
      }) => void;
      onerror: () => void;
      onend: () => void;
      start: () => void;
      stop: () => void;
    };

    recognition.lang = "en-IN";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setChatInput(transcript);
        sendChatMessage(transcript);
      }
    };
    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);

    recognitionRef.current = recognition;
    setIsListening(true);
    recognition.start();
  }

  async function sendChatMessage(textToSend?: string) {
    const content = (textToSend ?? chatInput).trim();
    if (!content || !token || chatLoading) return;

    const nextMessages: ChatMessage[] = [...messages, { role: "user", content }];
    setMessages(nextMessages);
    setChatInput("");
    setChatLoading(true);
    setStatusBanner(null);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: authHeaders(token),
        body: JSON.stringify({
          messages: nextMessages.map((m) => ({
            role: m.role,
            content: m.content,
          })),
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setMessages([
          ...nextMessages,
          {
            role: "assistant",
            content: `Error: ${d.error || "Could not reach Twiggy Genie."}`,
          },
        ]);
        return;
      }
      const replyText = d.reply || "Done!";
      setMessages([
        ...nextMessages,
        {
          role: "assistant",
          content: replyText,
          toolCalls: d.toolCalls,
        },
      ]);
      if (voiceTtsEnabled) {
        speakText(replyText);
      }
      if (d.cart) setCart(d.cart);
      if (d.activeOrder) setActiveOrder(d.activeOrder);
    } finally {
      setChatLoading(false);
    }
  }

  const quickChips = [
    "Spicy veg under ₹300 in 30 mins",
    timeChip,
    "Check my cart",
  ];

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-stone-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-500 text-lg font-bold text-white shadow-sm">
              TG
            </span>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-stone-900">
                Twiggy Genie
              </h1>
              <p className="text-xs text-stone-500">
                AI Food Ordering &bull; Streamable HTTP MCP Commerce
              </p>
            </div>
          </div>

          {user && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full bg-emerald-100 px-2.5 py-1 font-semibold text-emerald-800 uppercase">
                {user.diet}
              </span>
              <span className="rounded-full bg-amber-100 px-2.5 py-1 font-medium text-amber-800">
                Allergens:{" "}
                {user.allergens.length > 0 ? user.allergens.join(", ") : "None"}
              </span>
              <span className="rounded-full bg-stone-100 px-2.5 py-1 font-medium text-stone-700">
                {user.city} &bull; ₹{user.budget}
              </span>
              <button
                onClick={() => setShowProfileModal(true)}
                className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 font-semibold text-stone-700 hover:bg-stone-100"
              >
                Edit Profile
              </button>
              <button
                onClick={() => {
                  setAuthError(null);
                  setShowAuthModal(true);
                }}
                className="rounded-lg bg-stone-900 px-3 py-1.5 font-semibold text-white hover:bg-stone-800"
              >
                {user.email.endsWith("@twiggy.eval")
                  ? "Sign Up / Log In"
                  : user.name}
              </button>
            </div>
          )}
        </div>
      </header>

      {statusBanner && (
        <div className="mx-auto mt-3 max-w-7xl px-4">
          <div className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800">
            <span>{statusBanner}</span>
            <button
              onClick={() => setStatusBanner(null)}
              className="ml-4 font-bold text-red-600"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Main 3-Column Workspace */}
      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-12">
        {/* Left/Center: Restaurant & Menu Browser (7 cols) */}
        <section className="space-y-4 lg:col-span-7">
          <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              {CITIES.map((c) => (
                <button
                  key={c}
                  onClick={() => {
                    setCityFilter(c);
                    setSelectedRestaurant(null);
                  }}
                  className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                    cityFilter === c
                      ? "bg-orange-500 text-white"
                      : "bg-stone-100 text-stone-700 hover:bg-stone-200"
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search restaurants or cuisines (e.g., South Indian, Biryani, Chaat)..."
              className="mt-3 w-full rounded-xl border border-stone-300 px-3.5 py-2 text-sm focus:border-orange-500 focus:outline-none"
            />
          </div>

          {selectedRestaurant ? (
            <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
              <button
                onClick={() => setSelectedRestaurant(null)}
                className="mb-3 text-xs font-semibold text-orange-600 hover:underline"
              >
                ← Back to {cityFilter} Restaurants
              </button>
              <div className="flex items-start justify-between border-b border-stone-100 pb-4">
                <div>
                  <h2 className="text-xl font-bold">
                    {selectedRestaurant.restaurant.name}
                  </h2>
                  <p className="text-xs text-stone-500">
                    {selectedRestaurant.restaurant.cuisine} &bull;{" "}
                    {selectedRestaurant.restaurant.city} &bull; Hours:{" "}
                    {selectedRestaurant.restaurant.openHours}
                  </p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                    selectedRestaurant.restaurant.isOpen
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-red-100 text-red-700"
                  }`}
                >
                  {selectedRestaurant.restaurant.isOpen ? "Open" : "Closed"}
                </span>
              </div>

              <div className="mt-4 divide-y divide-stone-100">
                {selectedRestaurant.dishes.map((dish) => {
                  const safe =
                    dish.dietAllowed !== false && dish.allergenSafe !== false;
                  return (
                    <div
                      key={dish.id}
                      className="flex items-center justify-between gap-4 py-3"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-stone-900">
                            {dish.name}
                          </span>
                          <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-stone-700">
                            {dish.vegType}
                          </span>
                          {dish.jainFriendly && (
                            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                              JAIN
                            </span>
                          )}
                          <span className="text-xs text-stone-500">
                            Spice {dish.spiceLevel}/5 &bull; {dish.etaMinutes}{" "}
                            mins
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-bold text-stone-800">
                            ₹{dish.price}
                          </span>
                          {dish.allergens.length > 0 && (
                            <span className="text-amber-700">
                              Allergens: {dish.allergens.join(", ")}
                            </span>
                          )}
                          {!safe && (
                            <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">
                              Blocked by Profile
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        disabled={
                          !safe || !selectedRestaurant.restaurant.isOpen
                        }
                        onClick={() => handleAddToCart(dish.id)}
                        className="rounded-xl bg-orange-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-orange-600 disabled:cursor-not-allowed disabled:bg-stone-200 disabled:text-stone-400"
                      >
                        + Add
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {loadingMenu && (
                <p className="text-sm text-stone-500">Loading menu...</p>
              )}
              {restaurants.map((r) => (
                <div
                  key={r.id}
                  onClick={() => openMenu(r.id)}
                  className="cursor-pointer rounded-2xl border border-stone-200 bg-white p-4 shadow-sm transition hover:border-orange-400"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-mono text-stone-400">
                        {r.id}
                      </span>
                      <h3 className="font-bold text-stone-900">{r.name}</h3>
                      <p className="text-xs text-stone-500">
                        {r.cuisine} &bull; {"₹".repeat(r.priceBand)}
                      </p>
                    </div>
                    <span className="rounded-lg bg-emerald-50 px-2 py-1 text-xs font-bold text-emerald-700">
                      ★ {r.rating}
                    </span>
                  </div>
                  <div className="mt-3 flex items-center justify-between text-xs text-stone-500">
                    <span>
                      {r.distanceKm ? `${r.distanceKm} km away` : r.city}
                    </span>
                    <span
                      className={
                        r.isOpen
                          ? "font-semibold text-emerald-600"
                          : "font-semibold text-red-500"
                      }
                    >
                      {r.isOpen ? "Open Now" : "Closed"}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Right: Genie AI Copilot + Cart & Order Tracker (5 cols) */}
        <aside className="space-y-5 lg:col-span-5">
          {/* Genie AI Copilot */}
          <div className="flex h-[460px] flex-col rounded-2xl border border-stone-200 bg-white shadow-sm">
            <div className="border-b border-stone-100 px-4 py-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-stone-900">
                  ✨ Twiggy Genie Copilot
                </h2>
                <button
                  type="button"
                  onClick={() => setVoiceTtsEnabled((v) => !v)}
                  title="Toggle spoken voice responses"
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition ${
                    voiceTtsEnabled
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-stone-100 text-stone-500 hover:bg-stone-200"
                  }`}
                >
                  {voiceTtsEnabled ? "🔊 Voice On" : "🔇 Voice Off"}
                </button>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {quickChips.map((chip) => (
                  <button
                    key={chip}
                    onClick={() => sendChatMessage(chip)}
                    className="rounded-full bg-orange-50 px-2.5 py-1 text-[11px] font-medium text-orange-700 hover:bg-orange-100"
                  >
                    {chip}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-4 text-sm">
              {messages.map((m, i) => (
                <div
                  key={i}
                  className={`flex flex-col ${
                    m.role === "user" ? "items-end" : "items-start"
                  }`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 whitespace-pre-wrap ${
                      m.role === "user"
                        ? "bg-orange-500 text-white"
                        : "bg-stone-100 text-stone-800"
                    }`}
                  >
                    {m.content}
                  </div>
                  {m.toolCalls && m.toolCalls.length > 0 && (
                    <div className="mt-1.5 flex max-w-[90%] flex-wrap gap-1">
                      {m.toolCalls.map((tc, idx) => (
                        <details
                          key={idx}
                          className="rounded border border-stone-200 bg-stone-50 px-2 py-0.5 font-mono text-[10px] text-stone-600"
                        >
                          <summary className="cursor-pointer select-none font-semibold text-orange-700">
                            ⚡ MCP: {tc.name}
                          </summary>
                          <pre className="mt-1 max-h-28 overflow-auto text-[9px] text-stone-500">
                            {JSON.stringify(tc.args, null, 2)}
                          </pre>
                        </details>
                      ))}
                    </div>
                  )}
                </div>
              ))}
              {chatLoading && (
                <p className="text-xs italic text-stone-400">
                  Genie is calling MCP tools & checking safety guardrails...
                </p>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendChatMessage();
              }}
              className="flex gap-2 border-t border-stone-100 p-3"
            >
              <button
                type="button"
                onClick={toggleVoiceInput}
                title="Speak your order in English or Hinglish"
                className={`rounded-xl px-3 py-2 text-xs font-bold transition ${
                  isListening
                    ? "animate-pulse bg-red-500 text-white"
                    : "border border-stone-300 bg-stone-50 text-stone-700 hover:bg-stone-100"
                }`}
              >
                {isListening ? "⏹" : "🎤"}
              </button>
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Ask Genie (English or Hinglish)..."
                className="flex-1 rounded-xl border border-stone-300 px-3 py-2 text-xs focus:border-orange-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={chatLoading}
                className="rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-600 disabled:opacity-50"
              >
                Send
              </button>
            </form>
          </div>

          {/* Cart & Checkout Gate */}
          <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-stone-900">
                Your Cart {cart?.restaurant ? `• ${cart.restaurant.name}` : ""}
              </h2>
              <span className="text-xs font-bold text-orange-600">
                Total: ₹{cart?.totalAmount ?? 0}
              </span>
            </div>

            {!cart || cart.items.length === 0 ? (
              <p className="mt-2 text-xs text-stone-500">
                Cart is empty. Add items from a restaurant or ask Genie!
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {cart.items.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between text-xs"
                  >
                    <span>
                      {item.quantity}× {item.dish.name}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">₹{item.lineTotal}</span>
                      <button
                        onClick={() => handleRemoveFromCart(item.dishId)}
                        className="text-red-500 hover:underline"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}

                <div className="border-t border-stone-100 pt-3">
                  {!pendingConfirmation ? (
                    <button
                      onClick={() => handleRequestConfirm(false)}
                      className="w-full rounded-xl bg-stone-900 py-2 text-xs font-semibold text-white hover:bg-stone-800"
                    >
                      Review & Confirm Order (₹{cart.totalAmount})
                    </button>
                  ) : pendingConfirmation.requiresHighAck &&
                    !pendingConfirmation.highAckConfirmed ? (
                    <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs">
                      <p className="font-semibold text-amber-900">
                        High-Value Order Warning (&gt; ₹2,000): Total is ₹
                        {pendingConfirmation.totalAmount}.
                      </p>
                      <button
                        onClick={() => handleRequestConfirm(true)}
                        className="w-full rounded-lg bg-amber-600 py-2 font-semibold text-white hover:bg-amber-700"
                      >
                        Acknowledge High-Value Order
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={handlePlaceOrder}
                      className="w-full rounded-xl bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      ✓ Place Confirmed Order (₹{pendingConfirmation.totalAmount}
                      )
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Live Order Tracker */}
          {activeOrder && (
            <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-stone-900">
                    Live Order Tracker
                  </h2>
                  <p className="text-xs text-stone-500">
                    {activeOrder.restaurant?.name} &bull; ETA{" "}
                    {activeOrder.etaMinutes} mins &bull; ₹
                    {activeOrder.totalAmount}
                  </p>
                </div>
                <span className="rounded-full bg-orange-100 px-2.5 py-1 text-[11px] font-bold text-orange-800">
                  {activeOrder.status}
                </span>
              </div>

              <div className="mt-3 grid grid-cols-5 gap-1">
                {ORDER_STEPS.map((step, idx) => {
                  const currentIdx = ORDER_STEPS.indexOf(activeOrder.status);
                  const active =
                    activeOrder.status !== "CANCELLED" && idx <= currentIdx;
                  return (
                    <div key={step} className="text-center">
                      <div
                        className={`h-1.5 rounded-full ${
                          active ? "bg-emerald-500" : "bg-stone-200"
                        }`}
                      />
                      <span className="mt-1 block text-[9px] font-medium text-stone-500">
                        {step.replace(/_/g, " ")}
                      </span>
                    </div>
                  );
                })}
              </div>

              {(activeOrder.status === "PLACED" ||
                activeOrder.status === "ACCEPTED") && (
                <button
                  onClick={handleCancelOrder}
                  className="mt-3 w-full rounded-lg border border-red-200 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50"
                >
                  Cancel Order
                </button>
              )}
            </div>
          )}
        </aside>
      </main>

      {/* Profile Modal */}
      {showProfileModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={handleSaveProfile}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl"
          >
            <h3 className="text-lg font-bold">Dietary & Delivery Profile</h3>
            <div>
              <label className="block text-xs font-semibold text-stone-600">
                City
              </label>
              <select
                value={editCity}
                onChange={(e) => setEditCity(e.target.value)}
                className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-600">
                Diet Preference
              </label>
              <select
                value={editDiet}
                onChange={(e) => setEditDiet(e.target.value)}
                className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
              >
                <option value="veg">Vegetarian (veg)</option>
                <option value="jain">Jain (jainFriendly only)</option>
                <option value="eggetarian">Eggetarian (veg + egg)</option>
                <option value="nonveg">Non-Veg (all)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-600">
                Allergens (comma-separated: peanut, shellfish, dairy, gluten,
                tree_nut, soy, egg)
              </label>
              <input
                type="text"
                value={editAllergens}
                onChange={(e) => setEditAllergens(e.target.value)}
                className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-600">
                Default Budget (₹)
              </label>
              <input
                type="number"
                value={editBudget}
                onChange={(e) => setEditBudget(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                className="rounded-xl border border-stone-300 px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white"
              >
                Save Profile
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Auth Modal (Sign Up / Log In) */}
      {showAuthModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={handleAuthSubmit}
            className="w-full max-w-md space-y-3 rounded-2xl bg-white p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">
                {authMode === "login"
                  ? "Log In to Twiggy Genie"
                  : "Create Twiggy Genie Account"}
              </h3>
              <button
                type="button"
                onClick={() => setShowAuthModal(false)}
                className="text-sm font-bold text-stone-400 hover:text-stone-700"
              >
                ✕
              </button>
            </div>

            {authError && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
                {authError}
              </p>
            )}

            {authMode === "register" && (
              <div>
                <label className="block text-xs font-semibold text-stone-600">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={authName}
                  onChange={(e) => setAuthName(e.target.value)}
                  placeholder="Aarav Sharma"
                  className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-stone-600">
                Email
              </label>
              <input
                type="email"
                required
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="aarav@example.com"
                className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-600">
                Password
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="••••••••"
                className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
              />
            </div>

            {authMode === "register" && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-stone-600">
                    City
                  </label>
                  <select
                    value={authCity}
                    onChange={(e) => setAuthCity(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-600">
                    Diet
                  </label>
                  <select
                    value={authDiet}
                    onChange={(e) => setAuthDiet(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
                  >
                    <option value="veg">Veg</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-Veg</option>
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-stone-600">
                    Allergens (optional, comma-separated)
                  </label>
                  <input
                    type="text"
                    value={authAllergens}
                    onChange={(e) => setAuthAllergens(e.target.value)}
                    placeholder="peanut, shellfish"
                    className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={authSubmitting}
              className="w-full rounded-xl bg-orange-500 py-2.5 text-xs font-semibold text-white hover:bg-orange-600 disabled:opacity-50"
            >
              {authSubmitting
                ? "Please wait..."
                : authMode === "login"
                  ? "Log In"
                  : "Create Account"}
            </button>

            <p className="text-center text-xs text-stone-500">
              {authMode === "login" ? (
                <>
                  New to Twiggy Genie?{" "}
                  <button
                    type="button"
                    onClick={() => setAuthMode("register")}
                    className="font-semibold text-orange-600 hover:underline"
                  >
                    Create an account
                  </button>
                </>
              ) : (
                <>
                  Already have an account?{" "}
                  <button
                    type="button"
                    onClick={() => setAuthMode("login")}
                    className="font-semibold text-orange-600 hover:underline"
                  >
                    Log in
                  </button>
                </>
              )}
            </p>
          </form>
        </div>
      )}
    </div>
  );
}
