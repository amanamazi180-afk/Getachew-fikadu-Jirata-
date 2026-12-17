-- The worker creates these by itself. Safe to run again: nothing is erased except non-Telebirr accounts.
CREATE TABLE IF NOT EXISTS lt_users(tg_id INTEGER PRIMARY KEY,name TEXT,balance INTEGER DEFAULT 0,phone TEXT,created_at INTEGER,lang TEXT);
CREATE TABLE IF NOT EXISTS gf_lotteries(id INTEGER PRIMARY KEY AUTOINCREMENT,title TEXT,sub TEXT,image TEXT,price INTEGER,total INTEGER,close_at INTEGER,status TEXT DEFAULT 'open',winner INTEGER);
CREATE TABLE IF NOT EXISTS gf_orders(id INTEGER PRIMARY KEY AUTOINCREMENT,lottery_id INTEGER,tg_id INTEGER,name TEXT,phone TEXT,nums TEXT,amount INTEGER,txid TEXT,sender TEXT,status TEXT DEFAULT 'pending',created_at INTEGER);
CREATE TABLE IF NOT EXISTS gf_tickets(lottery_id INTEGER,number INTEGER,order_id INTEGER,PRIMARY KEY(lottery_id,number));
CREATE TABLE IF NOT EXISTS gf_accounts(method TEXT PRIMARY KEY,number TEXT,holder TEXT);
CREATE TABLE IF NOT EXISTS gf_bans(tg_id INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS gf_admins(tg_id INTEGER PRIMARY KEY);
INSERT OR IGNORE INTO gf_accounts VALUES('Telebirr','0924242419','Getachew');
DELETE FROM gf_accounts WHERE method<>'Telebirr';
