require("dotenv").config();
const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const Database = require("better-sqlite3");
const helmet = require("helmet");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const multer = require("multer");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
  console.error("Set a long random JWT_SECRET in .env before starting.");
  process.exit(1);
}
const DATA_DIR = path.join(__dirname, "data");
const UPLOAD_DIR = path.join(__dirname, "uploads");
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, "forme.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE,
 display_name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
 bio TEXT DEFAULT '', role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user','admin','super_admin')), status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS posts (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 body TEXT NOT NULL, media_path TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS likes (
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user_id, post_id)
);
CREATE TABLE IF NOT EXISTS comments (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE, body TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS stories (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 caption TEXT DEFAULT '', media_path TEXT, expires_at TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS story_views (
 story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 viewed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(story_id,user_id)
);
CREATE TABLE IF NOT EXISTS communities (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS community_members (
 community_id INTEGER NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(community_id,user_id)
);
CREATE TABLE IF NOT EXISTS conversations (
 id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS conversation_members (
 conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 PRIMARY KEY(conversation_id,user_id)
);
CREATE TABLE IF NOT EXISTS messages (
 id INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
 sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, body TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS reports (
 id INTEGER PRIMARY KEY AUTOINCREMENT, reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 target_type TEXT NOT NULL CHECK(target_type IN ('post','comment','user')), target_id INTEGER NOT NULL,
 reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','reviewing','resolved','dismissed')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, reviewed_by INTEGER REFERENCES users(id), reviewed_at TEXT
);
CREATE TABLE IF NOT EXISTS admin_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id INTEGER NOT NULL REFERENCES users(id),
 action TEXT NOT NULL, target_type TEXT, target_id INTEGER, details TEXT DEFAULT '',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, id);
CREATE INDEX IF NOT EXISTS idx_stories_expiry ON stories(expires_at);
CREATE TABLE IF NOT EXISTS community_posts (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 community_id INTEGER NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 body TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_community_posts ON community_posts(community_id, id DESC);

`);
// Lightweight migrations for databases created by earlier FORME SOCIAL builds.
const userColumns = db.prepare("PRAGMA table_info(users)").all().map(x => x.name);
if (!userColumns.includes('role')) db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'");
if (!userColumns.includes('status')) db.exec("ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active'");
// Bootstrap only an already-registered account explicitly named by the operator.
if (process.env.SUPER_ADMIN_EMAIL) {
  const result = db.prepare("UPDATE users SET role='super_admin', status='active' WHERE email=?").run(process.env.SUPER_ADMIN_EMAIL.trim().toLowerCase());
  if (!result.changes) console.warn('SUPER_ADMIN_EMAIL is set, but no matching registered account exists yet. Register it, then restart.');
}

const seedCommunities = [
 ["Strength & Conditioning", "Training plans, technique and strength progress."],
 ["Everyday Nutrition", "Balanced meals, food ideas and practical nutrition."],
 ["Running Club", "Routes, running goals and community motivation."],
 ["Mobility & Recovery", "Mobility routines, rest and recovery habits."],
 ["Motivation & Mindset", "Encouragement, consistency and positive daily goals."],
 ["General Discussion", "Open conversations, questions and community updates."],
 ["Goals & Progress", "Share milestones, habits and personal progress."]
];
const addCommunity = db.prepare("INSERT OR IGNORE INTO communities(name,description) VALUES(?,?)");
seedCommunities.forEach(x => addCommunity.run(...x));

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(",") : true }));
app.use(express.json({ limit: "1mb" }));
app.use("/uploads", express.static(UPLOAD_DIR, { maxAge: "1d" }));
app.use(express.static(path.join(__dirname, "public")));
app.use("/api/auth", rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false }));

const authRequired = (req, res, next) => {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  try {
    if (!token) throw new Error("Missing token");
    const claims = jwt.verify(token, JWT_SECRET);
    const current = db.prepare("SELECT id,username,role,status FROM users WHERE id=?").get(claims.id);
    if (!current || current.status !== 'active') return res.status(403).json({ error: 'Account unavailable.' });
    req.user = { id: current.id, username: current.username, role: current.role };
    next();
  } catch {
    res.status(401).json({ error: "Please sign in." });
  }
};
const optionalAuth = (req, res, next) => {
  const header = req.headers.authorization || "";
  try { req.user = header.startsWith("Bearer ") ? jwt.verify(header.slice(7), JWT_SECRET) : null; }
  catch { req.user = null; }
  next();
};
const clean = (v, max=2000) => typeof v === "string" ? v.trim().slice(0,max) : "";
const publicUser = u => ({ id:u.id, username:u.username, displayName:u.display_name, bio:u.bio || "" });
const makeToken = u => jwt.sign({ id:u.id, username:u.username }, JWT_SECRET, { expiresIn:"7d" });
const userById = id => db.prepare("SELECT id,username,display_name,email,bio FROM users WHERE id=?").get(id);
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req,_file,cb) => cb(null, UPLOAD_DIR),
    filename: (_req,file,cb) => cb(null, crypto.randomUUID() + path.extname(file.originalname).toLowerCase())
  }),
  limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: (_req,file,cb) => {
    const ok = /^(image\/(jpeg|png|webp|gif)|video\/(mp4|webm))$/.test(file.mimetype);
    cb(ok ? null : new Error("Only JPG, PNG, WEBP, GIF, MP4 or WEBM files are allowed."), ok);
  }
});

app.get("/api/health", (_req,res) => res.json({ ok:true, service:"FORME SOCIAL API", time:new Date().toISOString() }));

app.post("/api/auth/register", (req,res) => {
  const username = clean(req.body.username,24).toLowerCase();
  const displayName = clean(req.body.displayName,50);
  const email = clean(req.body.email,120).toLowerCase();
  const password = typeof req.body.password === "string" ? req.body.password : "";
  if (!/^[a-z0-9_]{3,24}$/.test(username)) return res.status(400).json({error:"Username must be 3–24 letters, numbers or underscores."});
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({error:"Enter a valid email."});
  if (password.length < 10) return res.status(400).json({error:"Password must be at least 10 characters."});
  if (!displayName) return res.status(400).json({error:"Display name is required."});
  try {
    const hash = bcrypt.hashSync(password,12);
    const result = db.prepare("INSERT INTO users(username,display_name,email,password_hash) VALUES(?,?,?,?)").run(username,displayName,email,hash);
    const u = userById(result.lastInsertRowid);
    res.status(201).json({ token:makeToken(u), user:publicUser(u), role:'user' });
  } catch (e) {
    if (String(e.message).includes("UNIQUE")) return res.status(409).json({error:"Username or email already exists."});
    res.status(500).json({error:"Could not create account."});
  }
});
app.post("/api/auth/login", (req,res) => {
  const identity = clean(req.body.identity,120).toLowerCase();
  const password = typeof req.body.password === "string" ? req.body.password : "";
  const u = db.prepare("SELECT * FROM users WHERE username=? OR email=?").get(identity,identity);
  if (!u || !bcrypt.compareSync(password,u.password_hash)) return res.status(401).json({error:"Incorrect login details."});
  if (u.status === 'suspended') return res.status(403).json({error:'This account is suspended.'});
  res.json({token:makeToken(u),user:publicUser(u),role:u.role});
});
app.get("/api/me", authRequired, (req,res) => {
  const u = userById(req.user.id);
  if (!u) return res.status(404).json({error:"User not found."});
  res.json({user:publicUser(u),email:u.email});
});
app.patch("/api/me", authRequired, (req,res) => {
  const displayName = clean(req.body.displayName,50), bio = clean(req.body.bio,240);
  if (!displayName) return res.status(400).json({error:"Display name is required."});
  db.prepare("UPDATE users SET display_name=?,bio=? WHERE id=?").run(displayName,bio,req.user.id);
  res.json({user:publicUser(userById(req.user.id))});
});
app.get("/api/users/:username", optionalAuth, (req,res) => {
  const u = db.prepare("SELECT id,username,display_name,bio FROM users WHERE username=?").get(clean(req.params.username,24).toLowerCase());
  if (!u) return res.status(404).json({error:"User not found."});
  res.json({user:publicUser(u)});
});

app.get("/api/posts", optionalAuth, (req,res) => {
  const rows = db.prepare(`
   SELECT p.id,p.body,p.media_path,p.created_at,u.id user_id,u.username,u.display_name,
   (SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id) like_count,
   (SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id) comment_count,
   EXISTS(SELECT 1 FROM likes l WHERE l.post_id=p.id AND l.user_id=?) liked
   FROM posts p JOIN users u ON u.id=p.user_id ORDER BY p.id DESC LIMIT 100
  `).all(req.user?.id || -1);
  res.json({posts:rows});
});
app.post("/api/posts", authRequired, upload.single("media"), (req,res) => {
  const body = clean(req.body.body,2000);
  if (!body && !req.file) return res.status(400).json({error:"Add text or media."});
  const media = req.file ? "/uploads/"+req.file.filename : null;
  const r = db.prepare("INSERT INTO posts(user_id,body,media_path) VALUES(?,?,?)").run(req.user.id,body,media);
  res.status(201).json({post:db.prepare("SELECT * FROM posts WHERE id=?").get(r.lastInsertRowid)});
});
app.delete("/api/posts/:id", authRequired, (req,res) => {
  const r = db.prepare("DELETE FROM posts WHERE id=? AND user_id=?").run(Number(req.params.id),req.user.id);
  if (!r.changes) return res.status(404).json({error:"Post not found or not yours."});
  res.json({ok:true});
});
app.post("/api/posts/:id/like", authRequired, (req,res) => {
  const id = Number(req.params.id);
  if (!db.prepare("SELECT id FROM posts WHERE id=?").get(id)) return res.status(404).json({error:"Post not found."});
  const existing = db.prepare("SELECT 1 FROM likes WHERE user_id=? AND post_id=?").get(req.user.id,id);
  if (existing) db.prepare("DELETE FROM likes WHERE user_id=? AND post_id=?").run(req.user.id,id);
  else db.prepare("INSERT INTO likes(user_id,post_id) VALUES(?,?)").run(req.user.id,id);
  const count = db.prepare("SELECT COUNT(*) n FROM likes WHERE post_id=?").get(id).n;
  res.json({liked:!existing,likeCount:count});
});
app.get("/api/posts/:id/comments", (_req,res) => {
  const comments = db.prepare("SELECT c.id,c.body,c.created_at,u.username,u.display_name FROM comments c JOIN users u ON u.id=c.user_id WHERE c.post_id=? ORDER BY c.id ASC").all(Number(_req.params.id));
  res.json({comments});
});
app.post("/api/posts/:id/comments", authRequired, (req,res) => {
  const body = clean(req.body.body,500);
  if (!body) return res.status(400).json({error:"Comment cannot be empty."});
  const r = db.prepare("INSERT INTO comments(user_id,post_id,body) VALUES(?,?,?)").run(req.user.id,Number(req.params.id),body);
  res.status(201).json({comment:db.prepare("SELECT * FROM comments WHERE id=?").get(r.lastInsertRowid)});
});

app.get("/api/stories", optionalAuth, (_req,res) => {
  db.prepare("DELETE FROM stories WHERE expires_at <= datetime('now')").run();
  const stories = db.prepare("SELECT s.id,s.caption,s.media_path,s.created_at,s.expires_at,u.username,u.display_name FROM stories s JOIN users u ON u.id=s.user_id WHERE s.expires_at>datetime('now') ORDER BY s.id DESC").all();
  res.json({stories});
});
app.post("/api/stories", authRequired, upload.single("media"), (req,res) => {
  const caption = clean(req.body.caption,300);
  if (!caption && !req.file) return res.status(400).json({error:"Add a caption or media."});
  const media = req.file ? "/uploads/"+req.file.filename : null;
  const r = db.prepare("INSERT INTO stories(user_id,caption,media_path,expires_at) VALUES(?,?,?,datetime('now','+24 hours'))").run(req.user.id,caption,media);
  res.status(201).json({story:db.prepare("SELECT * FROM stories WHERE id=?").get(r.lastInsertRowid)});
});
app.post("/api/stories/:id/view", authRequired, (req,res) => {
  const story = db.prepare("SELECT id FROM stories WHERE id=? AND expires_at>datetime('now')").get(Number(req.params.id));
  if (!story) return res.status(404).json({error:"Story unavailable."});
  db.prepare("INSERT OR IGNORE INTO story_views(story_id,user_id) VALUES(?,?)").run(story.id,req.user.id);
  res.json({ok:true});
});

app.get("/api/communities", optionalAuth, (req,res) => {
  const list = db.prepare(`SELECT c.*,(SELECT COUNT(*) FROM community_members m WHERE m.community_id=c.id) member_count,
  EXISTS(SELECT 1 FROM community_members m WHERE m.community_id=c.id AND m.user_id=?) joined
  FROM communities c ORDER BY c.name`).all(req.user?.id || -1);
  res.json({communities:list});
});
app.post("/api/communities/:id/join", authRequired, (req,res) => {
  const id = Number(req.params.id);
  if (!db.prepare("SELECT id FROM communities WHERE id=?").get(id)) return res.status(404).json({error:"Community not found."});
  const exists = db.prepare("SELECT 1 FROM community_members WHERE community_id=? AND user_id=?").get(id,req.user.id);
  if (exists) db.prepare("DELETE FROM community_members WHERE community_id=? AND user_id=?").run(id,req.user.id);
  else db.prepare("INSERT INTO community_members(community_id,user_id) VALUES(?,?)").run(id,req.user.id);
  res.json({joined:!exists});
});


app.get("/api/communities/:id/posts", optionalAuth, (req,res) => {
 const id=Number(req.params.id);
 if(!db.prepare("SELECT id FROM communities WHERE id=?").get(id)) return res.status(404).json({error:"Community not found."});
 const posts=db.prepare(`SELECT p.id,p.body,p.created_at,u.username,u.display_name FROM community_posts p JOIN users u ON u.id=p.user_id WHERE p.community_id=? ORDER BY p.id DESC LIMIT 100`).all(id);
 res.json({posts});
});
app.post("/api/communities/:id/posts", authRequired, (req,res) => {
 const id=Number(req.params.id), body=clean(req.body.body,1500);
 if(!body) return res.status(400).json({error:"Write a message first."});
 if(!db.prepare("SELECT id FROM communities WHERE id=?").get(id)) return res.status(404).json({error:"Community not found."});
 if(!db.prepare("SELECT 1 FROM community_members WHERE community_id=? AND user_id=?").get(id,req.user.id)) return res.status(403).json({error:"Join this community before posting."});
 const r=db.prepare("INSERT INTO community_posts(community_id,user_id,body) VALUES(?,?,?)").run(id,req.user.id,body);
 const post=db.prepare(`SELECT p.id,p.body,p.created_at,u.username,u.display_name FROM community_posts p JOIN users u ON u.id=p.user_id WHERE p.id=?`).get(r.lastInsertRowid);
 res.status(201).json({post});
});

app.post("/api/conversations", authRequired, (req,res) => {
  const otherId = Number(req.body.userId);
  if (!otherId || otherId === req.user.id || !userById(otherId)) return res.status(400).json({error:"Choose another valid user."});
  const existing = db.prepare(`SELECT c.id FROM conversations c
   JOIN conversation_members a ON a.conversation_id=c.id AND a.user_id=?
   JOIN conversation_members b ON b.conversation_id=c.id AND b.user_id=?
   WHERE (SELECT COUNT(*) FROM conversation_members x WHERE x.conversation_id=c.id)=2 LIMIT 1`).get(req.user.id,otherId);
  if (existing) return res.json({conversationId:existing.id});
  const create = db.transaction(() => {
    const r = db.prepare("INSERT INTO conversations DEFAULT VALUES").run();
    const add = db.prepare("INSERT INTO conversation_members(conversation_id,user_id) VALUES(?,?)");
    add.run(r.lastInsertRowid,req.user.id); add.run(r.lastInsertRowid,otherId);
    return r.lastInsertRowid;
  });
  res.status(201).json({conversationId:create()});
});
app.get("/api/conversations", authRequired, (req,res) => {
  const rows = db.prepare(`SELECT c.id,c.created_at,
    (SELECT m.body FROM messages m WHERE m.conversation_id=c.id ORDER BY m.id DESC LIMIT 1) last_message
    FROM conversations c JOIN conversation_members cm ON cm.conversation_id=c.id
    WHERE cm.user_id=? ORDER BY c.id DESC`).all(req.user.id);
  res.json({conversations:rows});
});
app.get("/api/conversations/:id/messages", authRequired, (req,res) => {
  const id = Number(req.params.id);
  const member = db.prepare("SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?").get(id,req.user.id);
  if (!member) return res.status(403).json({error:"Not a member of this conversation."});
  const messages = db.prepare("SELECT m.id,m.body,m.created_at,m.sender_id,u.username,u.display_name FROM messages m JOIN users u ON u.id=m.sender_id WHERE m.conversation_id=? ORDER BY m.id ASC LIMIT 200").all(id);
  res.json({messages});
});
app.post("/api/conversations/:id/messages", authRequired, (req,res) => {
  const id = Number(req.params.id), body = clean(req.body.body,2000);
  if (!body) return res.status(400).json({error:"Message cannot be empty."});
  const member = db.prepare("SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?").get(id,req.user.id);
  if (!member) return res.status(403).json({error:"Not a member of this conversation."});
  const r = db.prepare("INSERT INTO messages(conversation_id,sender_id,body) VALUES(?,?,?)").run(id,req.user.id,body);
  res.status(201).json({message:db.prepare("SELECT * FROM messages WHERE id=?").get(r.lastInsertRowid)});
});


// User-submitted reports. Admin actions are always authorized server-side.
app.post("/api/reports", authRequired, (req,res) => {
  const targetType = clean(req.body.targetType,20), targetId = Number(req.body.targetId), reason = clean(req.body.reason,500);
  if (!['post','comment','user'].includes(targetType) || !Number.isInteger(targetId) || targetId < 1 || !reason) return res.status(400).json({error:'Choose valid content and provide a reason.'});
  const r = db.prepare("INSERT INTO reports(reporter_id,target_type,target_id,reason) VALUES(?,?,?,?)").run(req.user.id,targetType,targetId,reason);
  res.status(201).json({reportId:r.lastInsertRowid});
});
const staffOnly = (req,res,next) => req.user?.role === 'admin' || req.user?.role === 'super_admin' ? next() : res.status(403).json({error:'Admin access required.'});
const superOnly = (req,res,next) => req.user?.role === 'super_admin' ? next() : res.status(403).json({error:'Super Admin access required.'});
const audit = (actor,action,type,id,details='') => db.prepare("INSERT INTO admin_audit(actor_id,action,target_type,target_id,details) VALUES(?,?,?,?,?)").run(actor,action,type,id,String(details).slice(0,500));
app.get('/api/admin/me', authRequired, staffOnly, (req,res) => res.json({id:req.user.id,username:req.user.username,role:req.user.role}));
app.get('/api/admin/dashboard', authRequired, staffOnly, (_req,res) => {
  const count = table => db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
  res.json({users:count('users'),activeUsers:db.prepare("SELECT COUNT(*) n FROM users WHERE status='active'").get().n,suspendedUsers:db.prepare("SELECT COUNT(*) n FROM users WHERE status='suspended'").get().n,posts:count('posts'),stories:db.prepare("SELECT COUNT(*) n FROM stories WHERE expires_at>datetime('now')").get().n,communities:count('communities'),reportsOpen:db.prepare("SELECT COUNT(*) n FROM reports WHERE status IN ('open','reviewing')").get().n,comments:count('comments')});
});
app.get('/api/admin/users', authRequired, staffOnly, (req,res) => {
  const q = clean(req.query.q,80); const rows = db.prepare(`SELECT id,username,display_name,email,role,status,created_at FROM users WHERE username LIKE ? OR email LIKE ? OR display_name LIKE ? ORDER BY id DESC LIMIT 200`).all(`%${q}%`,`%${q}%`,`%${q}%`);
  res.json({users:rows});
});
app.patch('/api/admin/users/:id/status', authRequired, staffOnly, (req,res) => {
  const id=Number(req.params.id), status=clean(req.body.status,20); const target=db.prepare('SELECT id,role FROM users WHERE id=?').get(id);
  if (!target) return res.status(404).json({error:'User not found.'});
  if (id===req.user.id) return res.status(400).json({error:'You cannot change your own account status.'});
  if (target.role==='super_admin') return res.status(403).json({error:'Super Admin accounts cannot be suspended here.'});
  if (!['active','suspended'].includes(status)) return res.status(400).json({error:'Invalid status.'});
  db.prepare('UPDATE users SET status=? WHERE id=?').run(status,id); audit(req.user.id,'user_status_changed','user',id,status); res.json({ok:true});
});
app.patch('/api/admin/users/:id/role', authRequired, superOnly, (req,res) => {
  const id=Number(req.params.id), role=clean(req.body.role,20); const target=db.prepare('SELECT id,role FROM users WHERE id=?').get(id);
  if (!target) return res.status(404).json({error:'User not found.'});
  if (id===req.user.id) return res.status(400).json({error:'You cannot change your own role.'});
  if (!['user','admin'].includes(role)) return res.status(400).json({error:'Role must be user or admin.'});
  db.prepare('UPDATE users SET role=? WHERE id=?').run(role,id); audit(req.user.id,'user_role_changed','user',id,role); res.json({ok:true});
});
app.get('/api/admin/reports', authRequired, staffOnly, (req,res) => {
  const status=clean(req.query.status,20); const where=['open','reviewing','resolved','dismissed'].includes(status)?'WHERE r.status=?':'';
  const rows=db.prepare(`SELECT r.*,u.username reporter FROM reports r JOIN users u ON u.id=r.reporter_id ${where} ORDER BY r.id DESC LIMIT 250`).all(...(where?[status]:[])); res.json({reports:rows});
});
app.patch('/api/admin/reports/:id', authRequired, staffOnly, (req,res) => {
  const id=Number(req.params.id), status=clean(req.body.status,20); if(!['reviewing','resolved','dismissed','open'].includes(status)) return res.status(400).json({error:'Invalid report status.'});
  const r=db.prepare("UPDATE reports SET status=?,reviewed_by=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=?").run(status,req.user.id,id); if(!r.changes) return res.status(404).json({error:'Report not found.'}); audit(req.user.id,'report_status_changed','report',id,status); res.json({ok:true});
});
app.delete('/api/admin/posts/:id', authRequired, staffOnly, (req,res) => {
  const id=Number(req.params.id); const r=db.prepare('DELETE FROM posts WHERE id=?').run(id); if(!r.changes) return res.status(404).json({error:'Post not found.'}); audit(req.user.id,'post_removed','post',id); res.json({ok:true});
});
app.delete('/api/admin/comments/:id', authRequired, staffOnly, (req,res) => {
  const id=Number(req.params.id); const r=db.prepare('DELETE FROM comments WHERE id=?').run(id); if(!r.changes) return res.status(404).json({error:'Comment not found.'}); audit(req.user.id,'comment_removed','comment',id); res.json({ok:true});
});
app.get('/api/admin/audit', authRequired, superOnly, (_req,res) => {
  const rows=db.prepare('SELECT a.*,u.username actor FROM admin_audit a JOIN users u ON u.id=a.actor_id ORDER BY a.id DESC LIMIT 200').all(); res.json({logs:rows});
});

app.use((err,_req,res,_next) => {
  console.error(err.message);
  if (err instanceof multer.MulterError) return res.status(400).json({error:err.message});
  res.status(400).json({error:err.message || "Request failed."});
});
app.get("*", (req,res,next) => {
  if (req.path.startsWith("/api/")) return next();
  res.sendFile(path.join(__dirname,"public","index.html"));
});
app.listen(PORT, () => console.log(`FORME SOCIAL running at http://localhost:${PORT}`));
