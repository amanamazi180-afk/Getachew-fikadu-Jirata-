const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: {
  "content-type": "application/json", "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type,x-init-data" } });
const now = () => Math.floor(Date.now() / 1000);
const norm = p => "251" + String(p || "").replace(/\D/g, "").slice(-9);
async function hmac(key, msg) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(msg));
}
async function verify(initData, token) {
  const p = new URLSearchParams(initData || ""); const h = p.get("hash"); if (!h) return null;
  p.delete("hash");
  const str = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => k + "=" + v).join("\n");
  if (hex(await hmac(await hmac(enc.encode("WebAppData"), token), str)) !== h) return null;
  if (now() - Number(p.get("auth_date")) > 86400) return null;
  return JSON.parse(p.get("user"));
}
const tg = (env, m, b) => fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${m}`,
  b instanceof FormData ? { method: "POST", body: b } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
const say = (env, chat_id, text, extra = {}) => tg(env, "sendMessage", { chat_id, text, ...extra });

// admins: the owner (ADMIN_ID) plus everyone in gf_admins
const extraAdmins = async env => (await env.DB.prepare("SELECT tg_id FROM gf_admins").all()).results.map(r => String(r.tg_id));
const isAdmin = async (env, id) => String(id) === String(env.ADMIN_ID) || (await extraAdmins(env)).includes(String(id));
const allAdmins = async env => [...new Set([String(env.ADMIN_ID), ...(await extraAdmins(env))])];

const ABOUT = "🚗 Getachew Fikadu Jirata\n\nBaga gara Bot keenyaa dhuftan.\nወደ Bot'ችን እንኳን በደህና መጡ።\nWelcome to our Bot.";

let ready = false;
async function init(env, ctx) {
  if (ready) return;
  const q = s => env.DB.prepare(s);
  await env.DB.batch([
    q("CREATE TABLE IF NOT EXISTS lt_users(tg_id INTEGER PRIMARY KEY,name TEXT,balance INTEGER DEFAULT 0,phone TEXT,created_at INTEGER)"),
    q("CREATE TABLE IF NOT EXISTS gf_lotteries(id INTEGER PRIMARY KEY AUTOINCREMENT,title TEXT,sub TEXT,image TEXT,price INTEGER,total INTEGER,close_at INTEGER,status TEXT DEFAULT 'open',winner INTEGER)"),
    q("CREATE TABLE IF NOT EXISTS gf_orders(id INTEGER PRIMARY KEY AUTOINCREMENT,lottery_id INTEGER,tg_id INTEGER,name TEXT,phone TEXT,nums TEXT,amount INTEGER,txid TEXT,sender TEXT,status TEXT DEFAULT 'pending',created_at INTEGER)"),
    q("CREATE TABLE IF NOT EXISTS gf_tickets(lottery_id INTEGER,number INTEGER,order_id INTEGER,PRIMARY KEY(lottery_id,number))"),
    q("CREATE TABLE IF NOT EXISTS gf_accounts(method TEXT PRIMARY KEY,number TEXT,holder TEXT)"),
    q("CREATE TABLE IF NOT EXISTS gf_bans(tg_id INTEGER PRIMARY KEY)"),
    q("CREATE TABLE IF NOT EXISTS gf_admins(tg_id INTEGER PRIMARY KEY)"),
    q("INSERT OR IGNORE INTO gf_accounts VALUES('Telebirr','0924242419','Getachew')"),
    q("DELETE FROM gf_accounts WHERE method<>'Telebirr'")]);
  try { await q("ALTER TABLE lt_users ADD COLUMN lang TEXT").run(); } catch (e) {}
  // same app button for every subscriber
  ctx.waitUntil(Promise.all([
    tg(env, "setChatMenuButton", { menu_button: { type: "web_app", text: "Open", web_app: { url: env.WEBAPP_URL } } }),
    tg(env, "setMyDescription", { description: ABOUT }),
    tg(env, "setMyCommands", { commands: [{ command: "start", description: "Start" }, { command: "language", description: "Language / ቋንቋ / Afaan" }] })]));
  ready = true;
}

async function api(req, env, ctx, path) {
  const db = env.DB, url = new URL(req.url), q = s => db.prepare(s);
  if (path === "/lotteries") {
    const { results } = await q("SELECT l.*,(SELECT COUNT(*) FROM gf_tickets t WHERE t.lottery_id=l.id) sold FROM gf_lotteries l WHERE status='open' ORDER BY id DESC").all();
    // send a short photo link instead of the whole photo, so the list loads fast
    return J(results.map(x => (x.image || "").startsWith("data:") ? { ...x, image: `${url.origin}/api/img?id=${x.id}&v=${x.image.length}` } : x));
  }
  if (path === "/img") {
    const r = await q("SELECT image FROM gf_lotteries WHERE id=?").bind(+url.searchParams.get("id")).first();
    const x = /^data:(image\/[\w.+-]+);base64,(.*)$/.exec((r && r.image) || "");
    if (!x) return J({ error: "Not found" }, 404);
    return new Response(Uint8Array.from(atob(x[2]), c => c.charCodeAt(0)), { headers: { "content-type": x[1], "cache-control": "public,max-age=31536000" } });
  }
  if (path === "/taken") {
    const { results } = await q("SELECT t.number n,o.status s FROM gf_tickets t JOIN gf_orders o ON o.id=t.order_id WHERE t.lottery_id=?").bind(+url.searchParams.get("id")).all();
    return J(results);
  }
  if (path === "/accounts") return J((await q("SELECT * FROM gf_accounts").all()).results);
  if (path === "/winners") {
    const { results } = await q("SELECT l.title,l.sub prize,l.winner number,o.name,o.phone,l.close_at t FROM gf_lotteries l JOIN gf_tickets t ON t.lottery_id=l.id AND t.number=l.winner JOIN gf_orders o ON o.id=t.order_id WHERE l.status='drawn' ORDER BY l.id DESC LIMIT 10").all();
    return J(results.map(x => ({ ...x, phone: String(x.phone).slice(0, 6) + "***" + String(x.phone).slice(-2) })));
  }
  if (path === "/tickets") {
    const { results } = await q("SELECT o.id,o.nums,o.amount,o.status,o.created_at,l.title FROM gf_orders o JOIN gf_lotteries l ON l.id=o.lottery_id WHERE o.phone=? ORDER BY o.id DESC").bind(norm(url.searchParams.get("phone"))).all();
    return J(results);
  }
  if (path === "/me") {
    const u = await verify(req.headers.get("x-init-data"), env.BOT_TOKEN);
    if (!u) return J({ error: "Open this page from the bot" }, 401);
    const r = await q("SELECT phone FROM lt_users WHERE tg_id=?").bind(u.id).first();
    return J({ id: u.id, phone: r && r.phone ? norm(r.phone) : "" });
  }
  if (path === "/order" && req.method === "POST") {
    const u = await verify(req.headers.get("x-init-data"), env.BOT_TOKEN);
    if (!u) return J({ error: "Open this page from the bot" }, 401);
    if (await q("SELECT 1 FROM gf_bans WHERE tg_id=?").bind(u.id).first()) return J({ error: "Your account is blocked. Contact support." }, 403);
    const f = await req.formData();
    const lid = +f.get("lottery_id"), nums = JSON.parse(f.get("numbers") || "[]");
    const name = String(f.get("name") || "").trim(), phone = norm(f.get("phone"));
    const txid = String(f.get("txid") || "").trim().slice(0, 60), sender = String(f.get("sender") || "").trim().slice(0, 40);
    const file = f.get("receipt");
    const l = await q("SELECT * FROM gf_lotteries WHERE id=?").bind(lid).first();
    if (!l || l.status !== "open" || now() >= l.close_at) return J({ error: "This lottery is closed" }, 400);
    if (name.length < 2) return J({ error: "Enter your full name" }, 400);
    if (!Array.isArray(nums) || !nums.length || nums.length > 20 || new Set(nums).size !== nums.length ||
        nums.some(n => !Number.isInteger(n) || n < 1 || n > l.total)) return J({ error: "Invalid numbers" }, 400);
    if (!txid && !(file && file.size)) return J({ error: "Send the receipt photo or the transaction ID" }, 400);
    if (file && file.size > 10e6) return J({ error: "Photo is too large" }, 400);
    const amount = nums.length * l.price;
    const r = await q("INSERT INTO gf_orders(lottery_id,tg_id,name,phone,nums,amount,txid,sender,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
      .bind(lid, u.id, name, phone, nums.join(","), amount, txid, sender, now()).run();
    const oid = r.meta.last_row_id;
    try {
      await db.batch(nums.map(n => q("INSERT INTO gf_tickets(lottery_id,number,order_id) VALUES(?,?,?)").bind(lid, n, oid)));
    } catch (e) {
      await q("DELETE FROM gf_orders WHERE id=?").bind(oid).run();
      return J({ error: "Some numbers were just taken. Pick again." }, 409);
    }
    const list = nums.map(n => "#" + n).join(", ");
    const cap = `Order #${oid}\n${l.title}\nNumbers: ${list}\nAmount: ${amount.toLocaleString()} Birr\nName: ${name}\nPhone: ${phone}\nTransaction ID: ${txid || "-"}\nSender account: ${sender || "-"}`;
    const kb = { inline_keyboard: [[{ text: "Approve", callback_data: "a:" + oid }, { text: "Reject", callback_data: "r:" + oid }]] };
    ctx.waitUntil((async () => {
      await say(env, u.id, `We received your order #${oid} (${list}). We will confirm it after checking your payment.`);
      for (const a of await allAdmins(env)) {
        if (file && file.size) {
          const fd = new FormData();
          fd.append("chat_id", a); fd.append("photo", file, "receipt.jpg");
          fd.append("caption", cap); fd.append("reply_markup", JSON.stringify(kb));
          await tg(env, "sendPhoto", fd);
        } else await say(env, a, cap, { reply_markup: kb });
      }
    })());
    return J({ ok: true, id: oid });
  }
  if (path.startsWith("/admin/")) {
    const u = await verify(req.headers.get("x-init-data"), env.BOT_TOKEN);
    if (!u || !(await isAdmin(env, u.id))) return J({ error: "Admins only" }, 403);
    const b = req.method === "POST" ? await req.json() : {};
    if (path === "/admin/overview") {
      const lots = (await q("SELECT l.*,(SELECT COUNT(DISTINCT o.phone) FROM gf_orders o WHERE o.lottery_id=l.id AND o.status!='rejected') buyers,(SELECT COUNT(*) FROM gf_tickets t WHERE t.lottery_id=l.id) sold,(SELECT COALESCE(SUM(o.amount),0) FROM gf_orders o WHERE o.lottery_id=l.id AND o.status='confirmed') revenue,(SELECT COUNT(*) FROM gf_orders o WHERE o.lottery_id=l.id AND o.status='pending') pending FROM gf_lotteries l ORDER BY l.id DESC").all()).results;
      const accounts = (await q("SELECT * FROM gf_accounts").all()).results;
      const users = (await q("SELECT u.tg_id,u.name,u.phone,(SELECT 1 FROM gf_bans x WHERE x.tg_id=u.tg_id) banned FROM lt_users u ORDER BY u.created_at DESC LIMIT 300").all()).results;
      return J({ lots, accounts, users });
    }
    if (path === "/admin/lottery") {
      const price = +b.price, total = +b.total, hours = +b.hours;
      if (!String(b.title || "").trim() || !(price > 0) || !(total > 0)) return J({ error: "Title, price and tickets are required" }, 400);
      if (b.image && b.image.length > 900000) return J({ error: "Photo is too large" }, 400);
      if (b.id) {
        await q("UPDATE gf_lotteries SET title=?,sub=?,price=?,total=?,status=COALESCE(?,status) WHERE id=?").bind(b.title.trim(), b.sub || "", price, total, b.status || null, +b.id).run();
        if (b.image) await q("UPDATE gf_lotteries SET image=? WHERE id=?").bind(b.image, +b.id).run();
        if (hours > 0) await q("UPDATE gf_lotteries SET close_at=? WHERE id=?").bind(now() + Math.floor(hours * 3600), +b.id).run();
      } else {
        if (!(hours > 0)) return J({ error: "Enter the hours open" }, 400);
        await q("INSERT INTO gf_lotteries(title,sub,image,price,total,close_at) VALUES(?,?,?,?,?,?)").bind(b.title.trim(), b.sub || "", b.image || "", price, total, now() + Math.floor(hours * 3600)).run();
      }
      return J({ ok: true });
    }
    if (path === "/admin/account") {
      if (b.method !== "Telebirr") return J({ error: "Only Telebirr is allowed" }, 400);
      if (b.del) await q("DELETE FROM gf_accounts WHERE method=?").bind(b.method).run();
      else {
        if (!b.number) return J({ error: "Enter the Telebirr number" }, 400);
        await q("INSERT INTO gf_accounts(method,number,holder) VALUES(?,?,?) ON CONFLICT(method) DO UPDATE SET number=excluded.number,holder=excluded.holder").bind(b.method, b.number.trim(), (b.holder || "").trim()).run();
      }
      return J({ ok: true });
    }
    if (path === "/admin/ban") {
      if (b.ban) await q("INSERT OR IGNORE INTO gf_bans VALUES(?)").bind(+b.tg_id).run();
      else await q("DELETE FROM gf_bans WHERE tg_id=?").bind(+b.tg_id).run();
      return J({ ok: true });
    }
  }
  return J({ error: "Not found" }, 404);
}

async function decide(env, cb) {
  const answer = text => tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text });
  if (!(await isAdmin(env, cb.from.id))) return answer("Not allowed");
  const [act, id] = cb.data.split(":");
  const o = await env.DB.prepare("SELECT * FROM gf_orders WHERE id=?").bind(+id).first();
  // only the first admin to tap changes the order
  const r = await env.DB.prepare("UPDATE gf_orders SET status=? WHERE id=? AND status='pending'").bind(act === "a" ? "confirmed" : "rejected", +id).run();
  if (!o || !r.meta.changes) return answer("Already handled");
  if (act === "a") {
    await say(env, o.tg_id, `Order #${o.id} approved. Your tickets: ${o.nums.split(",").map(n => "#" + n).join(", ")}. Good luck!`);
  } else {
    await env.DB.prepare("DELETE FROM gf_tickets WHERE order_id=?").bind(o.id).run();
    await say(env, o.tg_id, `Order #${o.id} was rejected. Contact support if this is a mistake.`);
  }
  await answer(act === "a" ? "Approved" : "Rejected");
  return tg(env, "editMessageReplyMarkup", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, reply_markup: { inline_keyboard: [] } });
}

async function admin(env, chat, t) {
  const [cmd, ...r] = t.split(" "), arg = r.join(" ").trim();
  if (cmd === "/admins") return say(env, chat, "Owner: " + env.ADMIN_ID + "\nAdmins: " + ((await extraAdmins(env)).join(", ") || "none"));
  if (cmd === "/addadmin" || cmd === "/removeadmin") {
    if (!/^\d+$/.test(arg)) return say(env, chat, "Use: " + cmd + " <user id>. The person gets their ID by sending /id to the bot.");
    await env.DB.prepare(cmd === "/addadmin" ? "INSERT OR IGNORE INTO gf_admins VALUES(?)" : "DELETE FROM gf_admins WHERE tg_id=?").bind(+arg).run();
    return say(env, chat, (cmd === "/addadmin" ? "Admin added: " : "Admin removed: ") + arg);
  }
  if (cmd === "/newlottery") {
    const [title, sub, price, total, hours, image] = arg.split("|").map(s => s.trim());
    if (!title || !+price || !+total || !+hours)
      return say(env, chat, "Use: /newlottery 16 Gech Mekina Ekub|2017 MODEL|6000|4500|168|https://image-url\n(title|subtitle|price|tickets|hours open|image)");
    await env.DB.prepare("INSERT INTO gf_lotteries(title,sub,image,price,total,close_at) VALUES(?,?,?,?,?,?)")
      .bind(title, sub || "", image || "", +price, +total, now() + Math.floor(+hours * 3600)).run();
    return say(env, chat, "Lottery created.");
  }
  if (cmd === "/draw") {
    const l = await env.DB.prepare("SELECT * FROM gf_lotteries WHERE id=? AND status='open'").bind(+arg).first();
    if (!l) return say(env, chat, "Use: /draw <lottery id>");
    const { results } = await env.DB.prepare("SELECT t.number,o.tg_id,o.name,o.phone FROM gf_tickets t JOIN gf_orders o ON o.id=t.order_id WHERE t.lottery_id=? AND o.status='confirmed'").bind(l.id).all();
    if (!results.length) return say(env, chat, "No confirmed tickets.");
    const b = new Uint32Array(1); crypto.getRandomValues(b);
    const w = results[b[0] % results.length];
    await env.DB.prepare("UPDATE gf_lotteries SET status='drawn',winner=? WHERE id=?").bind(w.number, l.id).run();
    await say(env, chat, `Winner: #${w.number}\n${w.name}\n${w.phone}`);
    return say(env, w.tg_id, `Congratulations! Ticket #${w.number} won ${l.title}.`);
  }
  if (cmd === "/stats") {
    const u = await env.DB.prepare("SELECT COUNT(*) c FROM lt_users").first();
    const p = await env.DB.prepare("SELECT COUNT(*) c FROM gf_orders WHERE status='pending'").first();
    return say(env, chat, `Users: ${u.c}\nPending orders: ${p.c}`);
  }
}

const LANGS = { om: 1, am: 1, en: 1 };
const APP = "3️⃣ Getachew Fikadu app 🚗";
// [message, invite button]
const WEL = {
  en: ["👇 Tap the button below to open the app.", "✉️ Invite friends"],
  am: ["👇 መተግበሪያውን ለመክፈት ከታች ያለውን ቁልፍ ይጫኑ።", "✉️ ጓደኞችን ይጋብዙ"],
  om: ["👇 Appii banuuf button armaan gadii tuqaa.", "✉️ Hiriyoota afeeraa"] };
const HEAD = "🚗 Getachew Fikadu Jirata\n\n";
const pickLang = (env, chat) => say(env, chat, HEAD + "Maaloo Afaan filadhaa.\nእባክዎ ቋንቋዎን ይምረጡ።\nPlease select your language.", {
  reply_markup: { inline_keyboard: [[{ text: "🇪🇹 Afaan Oromo", callback_data: "l:om" }], [{ text: "🇪🇹 አማርኛ", callback_data: "l:am" }], [{ text: "🇬🇧 English", callback_data: "l:en" }]] } });
let botName = "";
const welcome = async (env, chat, lang) => {
  const w = WEL[lang] || WEL.en;
  if (!botName) botName = (await (await tg(env, "getMe", {})).json()).result?.username || "";
  const rows = [[{ text: APP, web_app: { url: env.WEBAPP_URL + "?lang=" + lang } }]];
  if (botName) rows.push([{ text: w[1], url: "https://t.me/share/url?url=" + encodeURIComponent("https://t.me/" + botName) + "&text=" + encodeURIComponent("🚗 Getachew Fikadu Jirata") }]);
  if (await isAdmin(env, chat)) rows.push([{ text: "Admin", web_app: { url: env.WEBAPP_URL.replace(/[^/]*$/, "admin.html") } }]);
  return say(env, chat, w[0], { reply_markup: { inline_keyboard: rows } });
};

async function webhook(req, env) {
  const u = await req.json(), db = env.DB;
  if (u.callback_query) {
    const cb = u.callback_query;
    if (cb.data.startsWith("l:")) {
      const lang = cb.data.slice(2);
      if (LANGS[lang]) {
        await db.prepare("INSERT INTO lt_users(tg_id,name,balance,lang,created_at) VALUES(?,?,0,?,?) ON CONFLICT(tg_id) DO UPDATE SET lang=excluded.lang").bind(cb.from.id, cb.from.first_name || "", lang, now()).run();
        await tg(env, "answerCallbackQuery", { callback_query_id: cb.id });
        await welcome(env, cb.from.id, lang);
      }
    } else if (cb.data === "cl") {
      await tg(env, "answerCallbackQuery", { callback_query_id: cb.id });
      await pickLang(env, cb.from.id);
    } else await decide(env, cb);
    return J({ ok: true });
  }
  const m = u.message; if (!m || !m.text) return J({ ok: true });
  const chat = m.chat.id, t = m.text.trim();
  if (t.startsWith("/start")) {
    const r = await db.prepare("SELECT lang FROM lt_users WHERE tg_id=?").bind(chat).first();
    if (r && r.lang) await welcome(env, chat, r.lang); else await pickLang(env, chat);
  } else if (t === "/language") await pickLang(env, chat);
  else if (t === "/id") await say(env, chat, "Your ID: " + chat);
  else if (await isAdmin(env, chat)) await admin(env, chat, t);
  return J({ ok: true });
}

export default {
  async fetch(req, env, ctx) {
    const u = new URL(req.url);
    if (req.method === "OPTIONS") return J({});
    const hook = u.pathname === "/webhook/" + env.WEBHOOK_SECRET && req.method === "POST";
    try {
      await init(env, ctx);
      if (u.pathname.startsWith("/api/")) return await api(req, env, ctx, u.pathname.slice(4));
      if (hook) return await webhook(req, env);
    } catch (e) {
      // answer 200 to Telegram so one bad message never blocks the bot
      return hook ? J({ ok: true }) : J({ error: "Server error" }, 500);
    }
    return J({ ok: true });
  },
};
