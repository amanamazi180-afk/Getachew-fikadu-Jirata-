const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: {
  "content-type": "application/json", "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type,x-init-data" } });
const now = () => Math.floor(Date.now() / 1000);

async function hmac(key, msg) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(msg));
}
async function verify(initData, token) {
  const p = new URLSearchParams(initData || "");
  const h = p.get("hash"); if (!h) return null;
  p.delete("hash");
  const str = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => k + "=" + v).join("\n");
  const secret = await hmac(enc.encode("WebAppData"), token);
  if (hex(await hmac(secret, str)) !== h) return null;
  if (now() - Number(p.get("auth_date")) > 86400) return null;
  return JSON.parse(p.get("user"));
}
const tg = (env, method, body) => fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const say = (env, chat_id, text, extra = {}) => tg(env, "sendMessage", { chat_id, text, ...extra });
const current = env => env.DB.prepare("SELECT * FROM lt_lotteries ORDER BY id DESC LIMIT 1").first();
const isOpen = (l, taken) => l && l.status === "open" && now() < l.close_at && taken < l.total;

const askPhone = (env, chat) => say(env, chat,
  "Please share your phone number to continue. Tap the button below.", {
    reply_markup: { keyboard: [[{ text: "Share my phone number", request_contact: true }]],
      resize_keyboard: true, one_time_keyboard: true } });

const playButton = async (env, chat) => {
  const l = await current(env);
  return say(env, chat, l ? `Win a ${l.title}. Tap the button to pick your numbers.` : "Welcome.", {
    reply_markup: { inline_keyboard: [[{ text: "Play now", web_app: { url: env.WEBAPP_URL } }]] } });
};

async function auth(req, env) {
  const u = await verify(req.headers.get("x-init-data"), env.BOT_TOKEN);
  if (!u) return null;
  await env.DB.prepare(
    "INSERT INTO lt_users(tg_id,name,balance,created_at) VALUES(?,?,0,?) ON CONFLICT(tg_id) DO UPDATE SET name=excluded.name")
    .bind(u.id, u.first_name || "", now()).run();
  return u;
}

const hasPhone = async (env, id) => {
  const r = await env.DB.prepare("SELECT phone FROM lt_users WHERE tg_id=?").bind(id).first();
  return !!(r && r.phone);
};

async function state(req, env) {
  const u = await auth(req, env);
  if (!u) return J({ error: "Open this page from the bot" }, 401);
  if (!(await hasPhone(env, u.id))) return J({ error: "Please share your phone number in the bot first. Send /start." }, 403);
  const l = await current(env);
  if (!l) return J({ error: "No lottery yet" }, 404);
  const { results } = await env.DB.prepare("SELECT number FROM lt_tickets WHERE lottery_id=?").bind(l.id).all();
  const taken = results.map(r => r.number);
  const b = await env.DB.prepare("SELECT balance FROM lt_users WHERE tg_id=?").bind(u.id).first();
  const { results: accounts } = await env.DB.prepare("SELECT method,number,holder FROM lt_accounts").all();
  return J({ title: l.title, price: l.price, total: l.total, close_at: l.close_at,
    open: isOpen(l, taken.length), taken, balance: b ? b.balance : 0, accounts });
}

async function buy(req, env) {
  const u = await auth(req, env);
  if (!u) return J({ error: "Open this page from the bot" }, 401);
  if (!(await hasPhone(env, u.id))) return J({ error: "Please share your phone number in the bot first. Send /start." }, 403);
  const l = await current(env);
  const { numbers } = await req.json();
  if (!l || l.status !== "open" || now() >= l.close_at) return J({ error: "This lottery is closed" }, 400);
  if (!Array.isArray(numbers) || numbers.length < 1 || numbers.length > 20 ||
      new Set(numbers).size !== numbers.length ||
      numbers.some(n => !Number.isInteger(n) || n < 1 || n > l.total))
    return J({ error: "Invalid numbers" }, 400);
  const amount = numbers.length * l.price;
  const d = await env.DB.prepare("UPDATE lt_users SET balance=balance-? WHERE tg_id=? AND balance>=?")
    .bind(amount, u.id, amount).run();
  if (!d.meta.changes) return J({ error: "Not enough balance. Tap Deposit." }, 402);
  const r = await env.DB.prepare("INSERT INTO lt_orders(lottery_id,tg_id,qty,amount,created_at) VALUES(?,?,?,?,?)")
    .bind(l.id, u.id, numbers.length, amount, now()).run();
  const oid = r.meta.last_row_id;
  try {
    await env.DB.batch(numbers.map(n =>
      env.DB.prepare("INSERT INTO lt_tickets(lottery_id,number,order_id,tg_id) VALUES(?,?,?,?)").bind(l.id, n, oid, u.id)));
  } catch (e) {
    await env.DB.batch([
      env.DB.prepare("UPDATE lt_users SET balance=balance+? WHERE tg_id=?").bind(amount, u.id),
      env.DB.prepare("DELETE FROM lt_orders WHERE id=?").bind(oid)]);
    return J({ error: "Some numbers were just taken. Pick again." }, 409);
  }
  await say(env, u.id, `Tickets bought: ${numbers.map(n => "#" + n).join(", ")}\n${amount.toLocaleString()} Birr paid. Good luck!`);
  return J({ ok: true, numbers });
}

async function deposit(req, env) {
  const u = await auth(req, env);
  if (!u) return J({ error: "Open this page from the bot" }, 401);
  if (!(await hasPhone(env, u.id))) return J({ error: "Please share your phone number in the bot first. Send /start." }, 403);
  const { amount, method, ref } = await req.json();
  const a = await env.DB.prepare("SELECT method FROM lt_accounts WHERE method=?").bind(method).first();
  if (!a) return J({ error: "Unknown payment method" }, 400);
  if (!Number.isInteger(amount) || amount < 100 || amount > 1000000) return J({ error: "Minimum deposit is 100 Birr" }, 400);
  if (typeof ref !== "string" || ref.trim().length < 4 || ref.length > 60) return J({ error: "Enter the transaction reference" }, 400);
  let r;
  try {
    r = await env.DB.prepare("INSERT INTO lt_deposits(tg_id,amount,method,ref,created_at) VALUES(?,?,?,?,?)")
      .bind(u.id, amount, method, ref.trim(), now()).run();
  } catch (e) { return J({ error: "This reference was already used" }, 409); }
  const id = r.meta.last_row_id;
  const ph = await env.DB.prepare("SELECT phone FROM lt_users WHERE tg_id=?").bind(u.id).first();
  await say(env, env.ADMIN_ID,
    `Deposit #${id}: ${amount.toLocaleString()} Birr via ${method}\nRef: ${ref.trim()}\nFrom: ${u.first_name} (${u.id}) ${ph && ph.phone ? ph.phone : ""}\n/approve ${id}   /reject ${id}`);
  return J({ ok: true, id });
}

async function draw(env, l) {
  const { results } = await env.DB.prepare(
    "SELECT t.number,t.tg_id,u.name,u.phone FROM lt_tickets t LEFT JOIN lt_users u ON u.tg_id=t.tg_id WHERE t.lottery_id=?")
    .bind(l.id).all();
  if (!results.length) return null;
  const b = new Uint32Array(1); crypto.getRandomValues(b);
  const w = results[b[0] % results.length];
  await env.DB.prepare("UPDATE lt_lotteries SET status='drawn',winner_number=? WHERE id=?").bind(w.number, l.id).run();
  return w;
}

async function admin(env, chat, t) {
  const [cmd, ...rest] = t.split(" ");
  const arg = rest.join(" ").trim();
  if (cmd === "/newlottery") {
    const [title, price, total, hours] = arg.split("|").map(s => s.trim());
    if (!title || !+price || !+total || !+hours)
      return say(env, chat, "Use: /newlottery BYD Sealion 06|3500|4500|168\n(title|price|tickets|hours open)");
    await env.DB.prepare("UPDATE lt_lotteries SET status='closed' WHERE status='open'").run();
    await env.DB.prepare("INSERT INTO lt_lotteries(title,price,total,close_at) VALUES(?,?,?,?)")
      .bind(title, +price, +total, now() + Math.floor(+hours * 3600)).run();
    return say(env, chat, "Lottery created.");
  }
  if (cmd === "/deposits") {
    const { results } = await env.DB.prepare("SELECT * FROM lt_deposits WHERE status='pending' ORDER BY id LIMIT 20").all();
    return say(env, chat, results.length
      ? results.map(d => `#${d.id}: ${d.amount} Birr ${d.method} ref ${d.ref} (user ${d.tg_id})`).join("\n")
      : "No pending deposits.");
  }
  if (cmd === "/approve" || cmd === "/reject") {
    const d = await env.DB.prepare("SELECT * FROM lt_deposits WHERE id=? AND status='pending'").bind(+arg).first();
    if (!d) return say(env, chat, "Deposit not found or already handled.");
    if (cmd === "/approve") {
      await env.DB.batch([
        env.DB.prepare("UPDATE lt_deposits SET status='approved' WHERE id=?").bind(d.id),
        env.DB.prepare("UPDATE lt_users SET balance=balance+? WHERE tg_id=?").bind(d.amount, d.tg_id)]);
      await say(env, d.tg_id, `Deposit approved: ${d.amount.toLocaleString()} Birr added to your balance.`);
    } else {
      await env.DB.prepare("UPDATE lt_deposits SET status='rejected' WHERE id=?").bind(d.id).run();
      await say(env, d.tg_id, `Deposit #${d.id} was rejected. Contact support if this is a mistake.`);
    }
    return say(env, chat, `Done: #${d.id}`);
  }
  if (cmd === "/setacct") {
    const [method, number, ...h] = arg.split(" ");
    if (!method || !number) return say(env, chat, "Use: /setacct CBE 1000123456789 kidus");
    const r = await env.DB.prepare("UPDATE lt_accounts SET number=?,holder=? WHERE method=? COLLATE NOCASE")
      .bind(number, h.join(" ") || "kidus", method).run();
    return say(env, chat, r.meta.changes ? "Account updated. It shows in the app immediately." : "Method not found.");
  }
  if (cmd === "/draw") {
    const l = await current(env);
    if (!l || l.status === "drawn") return say(env, chat, "Nothing to draw.");
    const w = await draw(env, l);
    if (!w) return say(env, chat, "No tickets sold.");
    await say(env, chat, `Winner: #${w.number} (${w.name}, id ${w.tg_id}, phone ${w.phone || "-"})`);
    return say(env, w.tg_id, `Congratulations! Ticket #${w.number} won the ${l.title}.`);
  }
  if (cmd === "/stats") {
    const u = await env.DB.prepare("SELECT COUNT(*) c FROM lt_users").first();
    const t = await env.DB.prepare("SELECT COUNT(*) c FROM lt_tickets WHERE lottery_id=(SELECT MAX(id) FROM lt_lotteries)").first();
    return say(env, chat, `Users: ${u.c}\nTickets sold (current lottery): ${t.c}`);
  }
}

async function webhook(req, env) {
  const u = await req.json();
  const m = u.message; if (!m) return J({ ok: true });
  const chat = m.chat.id;

  // the player pressed the share-phone button
  if (m.contact) {
    if (m.contact.user_id !== m.from.id) {
      await say(env, chat, "Please share your own phone number using the button.");
      return J({ ok: true });
    }
    await env.DB.prepare(
      "INSERT INTO lt_users(tg_id,name,balance,phone,created_at) VALUES(?,?,0,?,?) ON CONFLICT(tg_id) DO UPDATE SET phone=excluded.phone")
      .bind(chat, m.from.first_name || "", m.contact.phone_number, now()).run();
    await say(env, chat, "Thank you! Your phone number is saved.", { reply_markup: { remove_keyboard: true } });
    await playButton(env, chat);
    return J({ ok: true });
  }

  if (!m.text) return J({ ok: true });
  const t = m.text.trim();
  if (t.startsWith("/start")) {
    if (!(await hasPhone(env, chat))) await askPhone(env, chat);
    else await playButton(env, chat);
  } else if (t === "/wallet") {
    const b = await env.DB.prepare("SELECT balance FROM lt_users WHERE tg_id=?").bind(chat).first();
    await say(env, chat, `Balance: ${(b ? b.balance : 0).toLocaleString()} Birr`);
  } else if (t === "/mytickets") {
    const r = await env.DB.prepare(
      "SELECT group_concat(number) n FROM lt_tickets WHERE tg_id=? AND lottery_id=(SELECT MAX(id) FROM lt_lotteries)").bind(chat).first();
    await say(env, chat, r && r.n ? "Your numbers: " + r.n.split(",").map(n => "#" + n).join(", ") : "You have no tickets yet.");
  } else if (String(chat) === String(env.ADMIN_ID)) {
    await admin(env, chat, t);
  }
  return J({ ok: true });
}

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (req.method === "OPTIONS") return J({});
    try {
      if (u.pathname === "/api/state") return await state(req, env);
      if (u.pathname === "/api/buy" && req.method === "POST") return await buy(req, env);
      if (u.pathname === "/api/deposit" && req.method === "POST") return await deposit(req, env);
      if (u.pathname === "/webhook/" + env.WEBHOOK_SECRET && req.method === "POST") return await webhook(req, env);
    } catch (e) { return J({ error: "Server error" }, 500); }
    return J({ ok: true });
  },
};
