-- Tables use the lt_ prefix so they never clash with the old bingo tables
CREATE TABLE IF NOT EXISTS lt_users(
  tg_id INTEGER PRIMARY KEY, name TEXT, balance INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS lt_deposits(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tg_id INTEGER NOT NULL, amount INTEGER NOT NULL,
  method TEXT NOT NULL, ref TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS lt_dep_ref ON lt_deposits(method, ref);
CREATE TABLE IF NOT EXISTS lt_accounts(method TEXT PRIMARY KEY, number TEXT NOT NULL, holder TEXT NOT NULL);
INSERT OR IGNORE INTO lt_accounts VALUES('CBE','XXXX','kidus'),('Telebirr','XXXX','kidus'),('M-Pesa','XXXX','kidus'),('E-birr','XXXX','kidus');
CREATE TABLE IF NOT EXISTS lt_lotteries(
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, price INTEGER NOT NULL, total INTEGER NOT NULL,
  close_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'open', winner_number INTEGER);
CREATE TABLE IF NOT EXISTS lt_orders(
  id INTEGER PRIMARY KEY AUTOINCREMENT, lottery_id INTEGER NOT NULL, tg_id INTEGER NOT NULL,
  qty INTEGER NOT NULL, amount INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS lt_tickets(
  lottery_id INTEGER NOT NULL, number INTEGER NOT NULL, order_id INTEGER NOT NULL, tg_id INTEGER NOT NULL,
  PRIMARY KEY(lottery_id, number));
